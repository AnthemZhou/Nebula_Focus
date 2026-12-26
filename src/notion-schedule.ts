import {setIcon,type App,type BasesViewConfig} from 'obsidian';
import {AddCard} from './notion-card-actions';
import type {ScheduleZoom} from './notion-import-layout';
import {renderMonth} from './notion-month';
import {itemsInSlice,renderTimeline,sliceLabel,type TimeSlice} from './notion-timeline';
import {dateWritable,eventPeriod,nearestEntry,onDay,scheduleProperties,scheduleRows,weekDay,
  type Scheduled,type Unscheduled} from './notion-schedule-model';
import {ScheduleMoves} from './notion-schedule-move';
import {advance,civilTime,clampDay,dayISO,dayOf,dayTitle,monthDay,nearestVisible,rangeOf,weekdayText} from './notion-schedule-time';
import type {CardRow,CardSettings} from './notion-view-model';
import type {RecordService} from './record-api';

type Choice=Scheduled|Unscheduled;
type Undo=(to:string,action:()=>Promise<void>)=>void;
type Peek=(ordered:CardRow[],index:number,settings:CardSettings)=>void;
const scales:Record<ScheduleZoom,string>={hours:'小时',day:'天',week:'周',bi_week:'两周',month:'月',quarter:'季度',year:'年','5_years':'五年'};
function compactDates(item:Scheduled) {
  if (dayISO(item.from).slice(0,4)!==dayISO(item.to).slice(0,4)) return eventPeriod(item);
  return monthDay(item.from)+(item.time?' '+item.time:'')+' – '+monthDay(item.to)+(item.until?' '+item.until:'');
}
function action(parent:HTMLElement,label:string,icon?:string) {
  const button=parent.createEl('button',{attr:{'aria-label':label,title:label}});
  if (icon) setIcon(button,icon);
  else button.setText(label);
  return button;
}
function choice(parent:HTMLElement,label:string,choices:string[],selected:string,name:(value:string)=>string) {
  const input=parent.createEl('select',{cls:'dropdown',attr:{title:label,'aria-label':label}});
  for (const value of choices) input.createEl('option',{value,text:name(value)});
  input.value=selected;
  return input;
}
function agenda(parent:HTMLElement,entries:Choice[],waiting:boolean,focus:number,moves:ScheduleMoves,
  open:(event:MouseEvent,record:Choice)=>void,add?:(day:number)=>void,range?:{slice:TimeSlice;clear:()=>void}) {
  const list=parent.createDiv({cls:'nf-agenda'});
  const head=list.createDiv({cls:'nf-agenda-heading'});
  const label=waiting?'未安排':range?sliceLabel(range.slice):dayTitle(focus)+' 星期'+weekdayText(focus);
  head.createEl('strong',{text:label,attr:{'aria-live':'polite'}});
  head.createSpan({cls:'nf-group-count',text:String(entries.length)});
  if (range) action(head,'退出时段筛选','x').onclick=range.clear;
  else if (add && !waiting) action(head,dayTitle(focus)+' 新建条目','plus').onclick=()=>add(focus);
  if (!entries.length) list.createDiv({cls:'nf-agenda-empty',text:waiting?'所有条目都已有日期':range?'这个时段没有安排':'这一天没有安排'});
  const more=list.createEl('button',{cls:'nf-agenda-more'});
  let count=0;
  const batch=()=>{
    const stop=Math.min(count+36,entries.length);
    for (;count<stop;count++) {
      const item=entries[count],{row}=item;
      const cell=list.createDiv({cls:'nf-agenda-item'});
      const link=cell.createEl('button',{cls:'nf-agenda-open'});
      const detail='from' in item?range && range.slice.length>1 && item.from===item.to?eventPeriod(item):item.from!==item.to?compactDates(item):item.time?
        item.time+(item.until?' – '+item.until:''):'全天':item.reason ?? '尚未设置日期';
      link.createSpan({text:row.title});
      link.createEl('small',{text:detail});
      link.onclick=e=>open(e,item);
      if (moves.editable(item)) {
        const edit=action(cell,(waiting?'安排日期':'改期')+' · '+row.title,'calendar-clock');
        edit.addClass('nf-agenda-edit');
        edit.onclick=()=>moves.edit(item,focus);
      }
      if ('from' in item) moves.draggable(cell,item,item.from);
    }
    if (count===entries.length) more.remove();
    else {more.setText('显示更多 · 还有 '+(entries.length-count)+' 条');list.append(more);}
  };
  more.onclick=batch;
  batch();
  return list;
}

export class ScheduleView {
  private anchor?:number;
  private slice?:TimeSlice;
  private origin?:string;
  private waiting=false;
  private expanded=false;
  private limit=60;
  private folded=new Set<string>();
  private moves?:ScheduleMoves;
  private editScope?:string;
  private navigation=0;
  private frame?:()=>void;
  private previous?:{id:string;scroll:number;top:number};
  private ruler?:HTMLElement;
  constructor(private app:App,private records:()=>RecordService,private offer:Undo,private peek:Peek) {}
  close() {
    this.releaseFrame();
    this.moves?.close();this.moves=undefined;
    this.navigation++;
  }
  private releaseFrame() {
    this.frame?.();this.frame=undefined;
    if (this.ruler && this.previous) {
      this.previous.scroll=this.ruler.scrollLeft;
      this.previous.top=this.ruler.scrollTop;
    }
    this.ruler=undefined;
  }
  private moveActions(settings:CardSettings,key:string,end:string|undefined,scope:string) {
    // A formula refresh elsewhere must not dismiss the user's open date picker.
    // A change to its database, fields or write policy must invalidate it.
    if (this.moves && this.editScope===scope) return this.moves;
    this.moves?.close();
    this.editScope=scope;
    this.slice=undefined;
    this.navigation++;
    return this.moves=new ScheduleMoves(this.app,this.records,settings,key,end,(item,target,undo)=>{
      const start='from' in item && (this.anchor==null || item.from>this.anchor || item.to<this.anchor)?item.from:this.anchor;
      const waiting=this.waiting,slice=this.slice,version=++this.navigation;
      this.anchor=target;
      this.slice=undefined;
      this.waiting=false;
      this.offer(dayTitle(target),async()=>{
        await undo();
        if (version!==this.navigation) return;
        this.anchor=start;
        this.slice=slice;
        this.waiting=waiting;
      });
    });
  }
  draw(root:HTMLElement,config:BasesViewConfig,settings:CardSettings,rows:CardRow[],missing?:Set<CardRow>) {
    this.releaseFrame();
    const {layout}=settings;
    const timeline=layout.kind==='timeline';
    const keys=scheduleProperties(settings,rows);
    const key=layout.defaultDate??keys[0],end=layout.endDate;
    const zoom=layout.zoom && Object.hasOwn(scales,layout.zoom) ? layout.zoom : 'month';
    const sunday=layout.weekStart==='sunday',weekends=timeline || layout.weekends!==false;
    const {items,waiting}=scheduleRows(rows,key,end,missing);
    const today=civilTime(new Date())!.index;
    const identity=JSON.stringify([config.name,layout.database,settings.folder,settings.collection,layout.sourceView,key,end]);
    if (this.origin!==identity) {
      this.origin=identity;
      const center=layout.centerTimestamp==null?undefined:civilTime(new Date(layout.centerTimestamp))?.index;
      this.anchor=center??nearestEntry(items,today,weekends)??today;
      this.expanded=false;
      this.waiting=!items.length && !!waiting.length;
      this.folded.clear();this.limit=60;
    }
    if (!waiting.length) this.waiting=false;
    const focus=this.anchor=nearestVisible(this.anchor??today,weekends);
    const range=rangeOf(focus,zoom,sunday);
    const first=clampDay(range.first),last=clampDay(range.last);
    const refresh=()=>{
      if (!root.parentElement) return;
      root.empty();
      this.draw(root,config,settings,rows,missing);
    };
    const select=(date:number,keyboard=false,showAgenda=false,slice?:TimeSlice)=>{
      this.navigation++;
      this.slice=slice;
      this.anchor=date;this.waiting=false;this.limit=60;
      refresh();
      if (keyboard) root.querySelector<HTMLButtonElement>(timeline?'.nf-time-tick[tabindex="0"]':'.nf-day-number[aria-pressed="true"]')?.focus();
      if (showAgenda) {
        const agenda=root.querySelector<HTMLElement>('.nf-agenda');
        if (!agenda) return;
        const top=agenda.getBoundingClientRect().top-root.getBoundingClientRect().top;
        const space=Math.min(190,agenda.offsetHeight,root.clientHeight);
        if (top+space>root.clientHeight) root.scrollTop+=top+space-root.clientHeight;
      }
    };
    const scope=JSON.stringify([identity,settings.fields[key],end && settings.fields[end],zoom,weekends]);
    const moves=this.moveActions(settings,key,end,scope);
    const add=config.get('nebulaAllowCreate')!==false && dateWritable(settings,key)?
      (date:number)=>new AddCard(this.app,this.records(),settings,config.name,undefined,undefined,{key,date:dayISO(date)}).open():undefined;
    const open=(event:MouseEvent,item:Choice)=>{
      const mode=config.get('nfCardOpen'),tab=event.ctrlKey || event.metaKey || mode==='tab';
      if (tab || mode==='page' || mode!=='peek' && !layout.database) {
        void this.app.workspace.getLeaf(tab?'tab':false).openFile(item.row.entry.file);
        return;
      }
      const ordered=('from' in item?items:waiting).map(data=>data.row);
      const columns=new Set(settings.columns);
      for (const k of [key,end]) if (k && !/^(file|formula)\./.test(k)) columns.add(`note.${k}`);
      this.peek(ordered,ordered.indexOf(item.row),{...settings,columns:[...columns]});
    };
    const pane=root.createDiv({cls:'nf-schedule'});
    const tools=pane.createDiv({cls:'nf-schedule-tools'});
    const dates=tools.createDiv({cls:'nf-schedule-period'});
    const jump=dates.createEl('label',{attr:{title:range.label+' · 跳转到日期'}});
    jump.createSpan({cls:'nf-schedule-long',text:range.label});
    const compact=jump.createSpan({cls:'nf-schedule-short'});
    const iso=dayISO(focus);
    compact.createEl('small',{text:iso.slice(0,4)+'年'});
    compact.createSpan({text:zoom==='day'||zoom==='hours'?iso.slice(5).replace('-','/'):
      zoom==='quarter'?'Q'+Math.ceil(Number(iso.slice(5,7))/3):zoom==='5_years'?'至'+dayISO(last).slice(0,4):
      zoom==='year'?'全年':Number(iso.slice(5,7))+'月'});
    setIcon(jump.createSpan(),'chevron-down');
    const date=jump.createEl('input',{type:'date',attr:{'aria-label':'跳转到日期',min:'0001-01-01',max:'9999-12-31'}});
    date.value=dayISO(focus);
    date.onchange=()=>{if (date.value && Number.isFinite(dayOf(date.value))) select(dayOf(date.value));};
    const nav=dates.createDiv({cls:'nf-schedule-nav'});
    for (const step of [-1,0,1]) {
      const next=step===0?today:advance(focus,zoom,step);
      const unit=zoom==='hours'||zoom==='day'?'一天':zoom==='month'?'个月':zoom==='quarter'?'个季度':scales[zoom];
      const button=action(nav,step===0?'今天':(step<0?'上':'下')+unit,step===0?undefined:step<0?'chevron-left':'chevron-right');
      button.disabled=!!step && next===focus;
      button.onclick=()=>{
        select(next);
        root.querySelectorAll<HTMLButtonElement>('.nf-schedule-nav button')[step+1]?.focus({preventScroll:true});
      };
    }
    const compactMenu=action(dates,'日程选项'+(waiting.length?' · 未安排 '+waiting.length+' 条':''),'sliders-horizontal');
    compactMenu.addClass('nf-schedule-options');
    if (waiting.length) compactMenu.createSpan({text:String(Math.min(waiting.length,99)),attr:{'aria-hidden':'true'}});
    const display=tools.createDiv({cls:'nf-schedule-display'});
    const expand=()=>{
      compactMenu.setAttribute('aria-expanded',String(this.expanded||this.waiting));
      display.toggleClass('is-expanded',this.expanded||this.waiting);
    };
    compactMenu.onclick=()=>{
      if (this.waiting) {this.navigation++;this.waiting=this.expanded=false;refresh();return;}
      this.expanded=!this.expanded;expand();
    };
    expand();
    const fields=choice(display,'日期字段',keys,key,value=>value==='file.ctime'?'创建时间':value==='file.mtime'?'修改时间':value.replace(/^formula\./,''));
    fields.addClass('nf-schedule-key');
    fields.onchange=()=>config.set('nfDate',/^(file|formula)\./.test(fields.value)?fields.value:'note.'+fields.value);
    const period=choice(display,'显示范围',timeline?Object.keys(scales):['week','month'],zoom,value=>scales[value as ScheduleZoom]);
    period.onchange=()=>config.set('nfRange',period.value);
    if (waiting.length) {
      const unscheduled=action(display,'未安排 '+waiting.length);
      unscheduled.setAttribute('aria-pressed',String(this.waiting));
      unscheduled.onclick=()=>{this.navigation++;this.waiting=!this.waiting;refresh();};
    }
    if (this.waiting) {agenda(pane,waiting,true,focus,moves,open);return;}
    const visible=items.filter(item=>item.to>=first && item.from<=last);
    if (!visible.length && items.length) {
      const near=nearestEntry(items,focus,weekends);
      if (near!=null) {
        const button=action(pane,'本期没有安排，前往 '+dayTitle(near));
        button.addClass('nf-schedule-jump');
        button.onclick=()=>select(near);
      }
    }
    if (!weekends && items.some(item=>item.to-item.from<2 && !weekDay(item.from) && !weekDay(item.to))) {
      const reveal=action(pane,'有条目只在周末，显示周末');
      reveal.addClass('nf-schedule-jump');
      reveal.onclick=()=>config.set('nfWeekends','show');
    }
    if (timeline) {
      const center=renderTimeline(pane,{first,last,items:visible,settings,zoom,today,focus,moves,open,slice:this.slice,
        select:(period,key)=>select(Math.floor(period.start),key,!key,period.length===1 || this.slice?.start===period.start?undefined:period),
        showNames:layout.showTable!==false,collapsed:this.folded,limit:this.limit,more:()=>{this.limit+=60;refresh();},
        toggle:name=>{if (this.folded.has(name)) this.folded.delete(name);else this.folded.add(name);refresh();}});
      const id=JSON.stringify([identity,focus,zoom,layout.showTable,this.slice]);
      const el=pane.querySelector<HTMLElement>('.nf-timeline')!;
      this.ruler=el;
      const keep=this.previous?.id===id?this.previous:undefined;
      this.previous={id,scroll:0,top:0};
      const win=root.ownerDocument.defaultView!;
      const run=()=>{
        if (keep) {el.scrollLeft=keep.scroll;el.scrollTop=keep.top;}
        else center();
      };
      if (win.requestAnimationFrame) {
        const frame=win.requestAnimationFrame(run);
        this.frame=()=>win.cancelAnimationFrame(frame);
      } else run();
    } else renderMonth(pane,{items,today,focus,weekly:zoom==='week',weekends,sunday,moves,open,select,add});
    const filter=this.slice?{slice:this.slice,clear:()=>select(focus,false,true)}:undefined;
    agenda(pane,filter?itemsInSlice(visible,filter.slice):onDay(visible,focus),false,focus,moves,open,add,filter);
  }
}
