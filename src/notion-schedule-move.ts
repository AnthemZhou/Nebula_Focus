import {Modal,Notice,Platform,type App} from 'obsidian';
import {fitMobileSheet} from './mobile-sheet';
import {noteHeader} from './note-source';
import {patchProperties} from './notion-rule-refresh';
import {calendarParts,calendarValue} from './notion-datetime-cell';
import {datePair,editableInterval} from './record-date';
import type {RecordService} from './record-api';
import {availableDay,dateWritable,eventPeriod,type Scheduled,type Unscheduled} from './notion-schedule-model';
import {dayOf,dayISO,floatingTime,schedulePair} from './notion-schedule-time';
import {strings,type CardSettings} from './notion-view-model';

type Entry=Scheduled|Unscheduled;
type Values=Record<string,unknown>;
type OnMove=(item:Entry,day:number,undo:()=>Promise<void>)=>void;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function rangeOf(values:Values,key:string) {
  const source=values.nf_date_ranges;
  if (source && typeof source==='object' && Object.hasOwn(source,key)) return (source as Values)[key];
}
function shifted(raw:unknown,by:number) {
  const floating=floatingTime(raw);
  if (floating && typeof raw==='string') {
    if (!availableDay(floating.index+by)) throw Error('超出可用日期范围');
    return dayISO(floating.index+by)+raw.slice(10);
  }
  const original=calendarParts(raw);
  if (!original?.day || typeof raw!=='string') throw Error('日期格式需核对');
  const target=dayOf(original.day)+by;
  if (!availableDay(target)) throw Error('超出可用日期范围');
  const day=dayISO(target);
  if (!original.time) return day;
  const fraction=raw.match(/\.\d+/)?.[0];
  const clock=original.time.length===5 && fraction?original.time+':00':original.time;
  const time=calendarValue(day,clock);
  if (!time) throw Error('新日期没有对应的本地时间');
  // Preserve subsecond precision even when the new date crosses a DST edge.
  return fraction?time.replace(/([+-]\d{2}:\d{2})$/,fraction+'$1'):time;
}

function canMove(settings:CardSettings,item:Entry,key:string,end?:string) {
  if ('reason' in item && item.reason) return false;
  const {row}=item,values=row.values;
  if (values.nf_source_collection!==settings.collection || !row.entry.file.path.startsWith(settings.folder+'/')) return false;
  for (const k of end?[key,end]:[key]) {
    const type=row.schema?.[k]?.type;
    if (!dateWritable(settings,k) || type && type!=='date' && type!=='datetime' ||
        strings(values.nf_unavailable_fields).includes(k)) return false;
    const range=editableInterval(values[k],values.nf_date_ranges,k);
    if (range===false || end && range || values[k] instanceof Date) return false;
  }
  return !end || end!==key;
}

/** Compare only fields this operation owns. A concurrent note edit or a
 * formula refresh must neither block undo nor get reverted by it. */
function patch(text:string,expected:Values,changes:Map<string,unknown>,key:string,range:unknown,end?:string) {
  const values=noteHeader(text).properties;
  if (values.nf_source_collection!==expected.nf_source_collection || values.nf_source_id!==expected.nf_source_id ||
      (end?[key,end]:[key]).some(k=>!same(values[k],expected[k]) || !same(rangeOf(values,k),rangeOf(expected,k)) ||
        editableInterval(values[k],values.nf_date_ranges,k)===false || strings(values.nf_unavailable_fields).includes(k)))
    throw Error('日期或记录已变化，请刷新后重试');
  const updates=new Map(changes);
  if (range) updates.set('nf_date_ranges',{...values.nf_date_ranges as Values,[key]:range});
  return patchProperties(text,updates);
}

export async function moveSchedule(app:App,service:RecordService,settings:CardSettings,item:Entry,
  key:string,target:number,end?:string,active=()=>true) {
  const {row}=item,file=row.entry.file,path=file.path,before=row.values;
  if (!Number.isInteger(target) || !availableDay(target) || !canMove(settings,item,key,end))
    throw Error('当前日期不可编辑');
  const changes=new Map<string,unknown>();
  const range=rangeOf(before,key);
  let movedRange:unknown;
  if ('from' in item) {
    const by=target-item.from;
    if (!by) return;
    const start=shifted(before[key],by);
    changes.set(key,start);
    if (end && before[end]) {
      const finish=shifted(before[end],by);
      if ((start.length===10)===(finish.length===10) && !schedulePair(start,finish)) throw Error('新日期区间无效');
      changes.set(end,finish);
    }
    if (range) {
      const finish=shifted((range as Values).end,by);
      if (!datePair(start,finish)) throw Error('新日期区间无效');
      movedRange={...range,start,end:finish};
    }
  } else changes.set(key,dayISO(target));
  const assertPath=()=>{
    if (app.vault.getFileByPath(path)!==file || file.path!==path) throw Error('记录已移动，请刷新后重试');
  };
  return service.queueWrite(async()=>{
    assertPath();
    let original='',written='';
    await app.vault.process(file,text=>{
      assertPath();
      if (!active()) throw Error('视图已变化，未改期');
      original=text;
      written=patch(text,before,changes,key,movedRange,end);
      return written;
    });
    const saved=noteHeader(written).properties;
    const previous=new Map([...changes.keys()].map(k=>[k,before[k]??null]));
    return ()=>service.queueWrite(async()=>{
      assertPath();
      await app.vault.process(file,text=>{
        assertPath();
        return text===written?original:patch(text,saved,previous,key,range,end);
      });
    });
  });
}

class ChangeDay extends Modal {
  private release?:()=>void;
  constructor(app:App,private item:Entry,private initial:number,private accept:(day:number)=>Promise<void>) {super(app);}
  onOpen() {
    const el=this.contentEl,item=this.item;
    this.release=fitMobileSheet(el);
    this.setTitle('from' in item?'改期':'安排日期');
    const form=el.createDiv({cls:'nf-change-date'});
    form.createEl('strong',{text:item.row.title});
    if ('from' in item) form.createEl('small',{text:eventPeriod(item)+' · 保留时间和跨度'});
    const label=form.createEl('label',{text:'开始日期'});
    const date=label.createEl('input',{type:'date',attr:{min:'0001-01-01',max:'9999-12-31'}});
    date.value=dayISO(this.initial);
    const preview=form.createEl('small',{cls:'nf-change-period',attr:{'aria-live':'polite'}});
    const error=form.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
    const bar=el.createDiv({cls:'modal-button-container'});
    const cancel=bar.createEl('button',{text:'取消'});
    cancel.onclick=()=>this.close();
    const save=bar.createEl('button',{cls:'mod-cta',text:'确定'});
    const refresh=()=>{
      const from=dayOf(date.value),to='from' in item?from+item.to-item.from:from;
      const valid=availableDay(from) && availableDay(to);
      save.disabled=!valid || 'from' in item && from===item.from;
      preview.setText(!save.disabled && 'from' in item ? '改期后 · '+eventPeriod({...item,from,to}):'');
      error.setText(date.value && !valid?'日期区间超出范围':'');
    };
    date.oninput=date.onchange=refresh;
    refresh();
    save.onclick=()=>{
      if (save.disabled) return;
      save.disabled=cancel.disabled=date.disabled=true;
      void this.accept(dayOf(date.value)).then(()=>this.close()).catch((e:unknown)=>{
        error.setText(e instanceof Error?e.message:'未能改期');
        save.disabled=cancel.disabled=date.disabled=false;
      });
    };
  }
  onClose(){this.release?.();this.contentEl.empty();}
}

export class ScheduleMoves {
  private dragged?:{item:Scheduled;offset:number};
  private dialog?:ChangeDay;
  private closed=false;
  constructor(private app:App,private service:()=>RecordService,private settings:CardSettings,
    private key:string,private end:string|undefined,private moved:OnMove) {}
  close() {this.closed=true;this.dragged=undefined;this.dialog?.close();}
  editable(item:Entry) {return !this.closed && canMove(this.settings,item,this.key,this.end);}
  async move(item:Entry,day:number) {
    if (!this.editable(item)) throw Error('视图已更新，请重新选择条目');
    const undo=await moveSchedule(this.app,this.service(),this.settings,item,this.key,day,this.end,()=>!this.closed);
    if (undo && !this.closed) this.moved(item,day,undo);
  }
  edit(item:Entry,day:number) {
    if (!this.editable(item)) return;
    this.dialog?.close();
    this.dialog=new ChangeDay(this.app,item,'from' in item?item.from:day,target=>this.move(item,target));
    this.dialog.open();
  }
  draggable(el:HTMLElement,item:Scheduled,day:number) {
    if (Platform?.isMobileApp || !this.editable(item)) return;
    el.draggable=true;
    el.ondragstart=e=>{
      e.stopPropagation();
      this.dragged={item,offset:day-item.from};
      e.dataTransfer?.setData('text/plain',item.row.title);
      if (e.dataTransfer) e.dataTransfer.effectAllowed='move';
    };
    el.ondragend=()=>{this.dragged=undefined;};
  }
  dropZone(el:HTMLElement,day:number) {
    if (Platform?.isMobileApp) return;
    el.ondragover=e=>{
      if (!this.dragged) return;
      e.preventDefault();e.stopPropagation();
      el.addClass('is-drop');
    };
    el.ondragleave=()=>el.removeClass('is-drop');
    el.ondrop=e=>{
      el.removeClass('is-drop');
      const drag=this.dragged;
      if (!drag) return;
      e.preventDefault();e.stopPropagation();
      this.dragged=undefined;
      void this.move(drag.item,day-drag.offset).catch((err:unknown)=>new Notice(err instanceof Error?err.message:'未能改期'));
    };
  }
}
