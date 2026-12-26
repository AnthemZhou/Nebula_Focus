import {setIcon} from 'obsidian';
import type {ScheduleZoom} from './notion-import-layout';
import {dayISO,dayTitle,monthDay,rangeOf,weekdayText,yearMonth} from './notion-schedule-time';
import {eventPeriod,weekDay,type Scheduled} from './notion-schedule-model';
import {cleanLink,groupCards,type CardSettings} from './notion-view-model';
import {tag} from './notion-card-property';
import type {ScheduleMoves} from './notion-schedule-move';

type Span={first:number;last:number};
export type TimeSlice={start:number;length:number};
type Tick=TimeSlice & {label:string;caption:string};
const hour=(time:number)=>String(time).padStart(2,'0')+':00';
export function sliceLabel({start,length}:TimeSlice) {
  const date=Math.floor(start);
  if (length<1) {
    const h=Math.round((start-date)*24);
    return dayTitle(date)+' '+hour(h)+' – '+hour(h+Math.round(length*24));
  }
  return length===1?dayTitle(date):dayTitle(date)+' – '+monthDay(date+length-1);
}

// Civil dates use whole days. Compare integer minutes to avoid floating point
// gaps at exact hour boundaries. A task ending at 10:00 is not in 10:00–11:00.
export function itemsInSlice(items:Scheduled[],slice:TimeSlice) {
  const begin=Math.round(slice.start*1440),end=begin+Math.round(slice.length*1440);
  return items.filter(item=>{
    const start=item.from*1440+item.minutes;
    const finish=Math.max(start+1,item.to*1440+item.endMinutes);
    return start<end && finish>begin;
  });
}
export function timelineScale({first,last}:Span,zoom:ScheduleZoom) {
  const ticks:Tick[]=[];
  if (zoom==='day' || zoom==='hours') {
    const step=zoom==='hours'?1:3;
    for (let t=0;t<24;t+=step) ticks.push({start:first+t/24,length:step/24,label:hour(t),caption:''});
  } else if (zoom==='5_years' || zoom==='year' || zoom==='quarter') {
    for (let i=first;i<=last;) {
      const type=zoom==='5_years'?'quarter':'month';
      const end=rangeOf(i,type).last;
      const month=Number(dayISO(i).slice(5,7));
      const label=type==='month'?month+'月':'Q'+Math.ceil(month/3);
      const caption=type==='month'?yearMonth(i).slice(0,4):dayISO(i).slice(0,4)+'年';
      ticks.push({start:i,length:end+1-i,label,caption});
      i=end+1;
    }
  } else {
    for (let i=first;i<=last;i++) ticks.push({start:i,length:1,label:String(Number(dayISO(i).slice(-2))),caption:weekdayText(i)});
  }
  const unit=zoom==='month'?37:zoom==='week'||zoom==='bi_week'?68:zoom==='hours'?62:92;
  return {ticks,width:ticks.length*unit};
}
export function barPosition(item:Scheduled,{first,last}:Span) {
  const begin=item.from+item.minutes/1440,finish=item.to+item.endMinutes/1440;
  const size=last+1-first;
  const x=(Math.max(begin,first)-first)/size;
  const right=(last+1-Math.min(finish,last+1))/size;
  return {x,right,before:begin<first,after:finish>last+1};
}

type Timeline=Span & {
  items:Scheduled[];settings:CardSettings;zoom:ScheduleZoom;today:number;focus:number;limit:number;
  collapsed:Set<string>;more:()=>void;toggle:(name:string)=>void;
  slice?:TimeSlice;select:(slice:TimeSlice,key:boolean)=>void;
  showNames:boolean;moves:ScheduleMoves;open:(event:MouseEvent,record:Scheduled)=>void;
};
const percent=(n:number)=>Math.max(0,Math.min(1,n))*100+'%';
const left=(el:HTMLElement,position:number)=>el.style.setProperty('--nf-time-left',percent(position));

export function renderTimeline(host:HTMLElement,options:Timeline) {
  const {settings,items,first,last,zoom,today,focus,moves,showNames}=options;
  const span=last+1-first;
  const {ticks,width}=timelineScale(options,zoom);
  const timeline=host.createDiv({cls:'nf-timeline',attr:{tabindex:'0',role:'region','aria-label':'时间线，可左右滚动'}});
  timeline.toggleClass('has-names',showNames);
  timeline.style.setProperty('--nf-period-width',width+'px');
  const content=timeline.createDiv({cls:'nf-time-content'});
  const ruler=content.createDiv({cls:'nf-time-ruler'});
  if (showNames) ruler.createSpan({cls:'nf-time-key',text:'名称'});
  const axis=ruler.createDiv({cls:'nf-time-scale'});
  const guides=content.createDiv({cls:'nf-time-guides',attr:{'aria-hidden':'true'}});
  const currentTick=options.slice?.start ?? (span===1?first+(items.find(it=>it.time && it.from===focus)?.minutes ?? 540)/1440:focus);
  const buttons:HTMLButtonElement[]=[];
  for (const {start,length,label,caption} of ticks) {
    const tick=axis.createEl('button',{cls:'nf-time-tick'});
    const date=Math.floor(start),current=date===today;
    const guide=guides.createSpan();
    for (const el of [tick,guide]) {
      left(el,(start-first)/span);
      el.style.setProperty('--nf-time-width',percent(length/span));
      el.toggleClass('is-weekend',length===1 && !weekDay(date));
      el.toggleClass('is-today',length===1 && current);
    }
    if (caption) tick.createSpan({text:caption});
    tick.createEl('strong',{text:label});
    tick.title=sliceLabel({start,length});
    tick.setAttribute('aria-label',tick.title);
    const chosen=Math.round(currentTick*1440)>=Math.round(start*1440) &&
      Math.round(currentTick*1440)<Math.round((start+length)*1440);
    tick.setAttribute('aria-pressed',String(chosen && (!!options.slice || length===1)));
    tick.tabIndex=chosen?0:-1;
    const index=buttons.length;
    buttons.push(tick);
    tick.onkeydown=e=>{
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:
        e.key==='ArrowLeft'?index-1:e.key==='ArrowRight'?index+1:undefined;
      if (next===undefined) return;
      e.preventDefault();e.stopPropagation();
      if (buttons[next]) {
        tick.tabIndex=-1;buttons[next].tabIndex=0;
        buttons[next].focus({preventScroll:true});
        const el=buttons[next],offset=ruler.querySelector<HTMLElement>('.nf-time-key')?.offsetWidth ?? 0;
        const space=timeline.clientWidth-offset;
        if (el.offsetLeft<timeline.scrollLeft) timeline.scrollLeft=el.offsetLeft;
        else if (el.offsetLeft+el.offsetWidth>timeline.scrollLeft+space)
          timeline.scrollLeft=el.offsetLeft+el.offsetWidth-space;
      }
    };
    tick.onclick=e=>options.select({start,length},!e.detail);
    if (length===1) moves.dropZone(tick,date);
  }
  if (today>=first && today<=last) {
    const marker=guides.createSpan({cls:'nf-time-current'});
    const now=new Date();
    left(marker,(today-first+(now.getHours()*60+now.getMinutes())/1440)/span);
  }
  const map=new Map(items.map(item=>[item.row,item]));
  const groups=groupCards(items.map(item=>item.row),settings);
  let count=0;
  for (const {name,rows} of groups) {
    if (!rows.length) continue;
    if (count>=options.limit) {count++;break;}
    if (settings.group) {
      const collapsed=options.collapsed.has(name);
      const header=content.createDiv({cls:'nf-time-group'});
      const toggle=header.createEl('button',{attr:{'aria-expanded':String(!collapsed)}});
      setIcon(toggle.createSpan(),collapsed?'chevron-right':'chevron-down');
      if (name) tag(toggle,cleanLink(name),settings.fields[settings.group]);
      else toggle.createSpan({text:'未分组'});
      toggle.createEl('small',{text:String(rows.length)});
      toggle.onclick=()=>options.toggle(name);
      if (collapsed) continue;
    }
    for (const row of rows) {
      if (++count>options.limit) break;
      const item=map.get(row)!;
      const line=content.createDiv({cls:'nf-time-row'});
      const title=row.title+' · '+eventPeriod(item);
      if (showNames) {
        const cell=line.createDiv({cls:'nf-time-key'});
        cell.createEl('button',{cls:'nf-time-name',text:row.title,attr:{title}}).onclick=e=>options.open(e,item);
        if (moves.editable(item)) {
          const change=cell.createEl('button',{cls:'nf-agenda-edit',attr:{'aria-label':'改期 · '+row.title,title:'改期'}});
          setIcon(change,'calendar-clock');
          change.onclick=()=>moves.edit(item,item.from);
        }
      }
      const track=line.createDiv({cls:'nf-time-track'});
      const {x,right,before,after}=barPosition(item,options);
      const bar=track.createEl('button',{cls:'nf-time-bar',attr:{title,'aria-label':title}});
      if (settings.group && name) {
        const tone=settings.fields[settings.group]?.optionColors?.[name];
        if (tone && tone!=='default') bar.dataset.tone=tone;
      }
      left(bar,x);
      bar.style.setProperty('--nf-time-right',percent(right));
      bar.toggleClass('is-before',before);
      bar.toggleClass('is-after',after);
      bar.toggleClass('is-at-end',right<x);
      bar.createSpan({text:row.title});
      bar.onclick=e=>options.open(e,item);
      if (zoom==='week' || zoom==='bi_week' || zoom==='month') moves.draggable(bar,item,item.from);
    }
  }
  if (count>options.limit) host.createEl('button',{cls:'nf-agenda-more',text:'显示更多条目'}).onclick=options.more;
  return ()=>{
    const available=timeline.clientWidth-(ruler.querySelector<HTMLElement>('.nf-time-key')?.offsetWidth??0);
    if (available<=0) return;
    const center=options.slice?(options.slice.start-first+options.slice.length/2)/span:span===1?(currentTick-first):
      (focus-first+.5)/span;
    timeline.scrollLeft=Math.max(0,axis.offsetWidth*center-available/2);
  };
}
