import {availableDay,eventPeriod,placeWeek,weekDay,type Scheduled} from './notion-schedule-model';
import {advance,dayISO,dayTitle,weekdayText,weeksOf,yearMonth} from './notion-schedule-time';
import type {ScheduleMoves} from './notion-schedule-move';

export type MonthGrid={
  items:Scheduled[];today:number;focus:number;weekly:boolean;weekends:boolean;sunday:boolean;
  moves:ScheduleMoves;open:(event:MouseEvent,record:Scheduled)=>void;
  select:(day:number,keyboard?:boolean,agenda?:boolean)=>void;
  add?:(day:number)=>void;
};
const name=(day:number)=>dayTitle(day)+' 星期'+weekdayText(day);
function travel(event:KeyboardEvent,day:number,days:number[],options:MonthGrid) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  let target:number;
  switch (event.key) {
    case 'Home': target=days.find(availableDay)??day;break;
    case 'End': target=[...days].reverse().find(availableDay)??day;break;
    case 'ArrowDown':target=day+7;break;
    case 'ArrowUp':target=day-7;break;
    case 'ArrowLeft':
    case 'ArrowRight': {
      const step=event.key==='ArrowLeft'?-1:1;
      target=day+step;
      while (!options.weekends && !weekDay(target)) target+=step;
      break;
    }
    case 'PageDown':
    case 'PageUp':target=advance(day,options.weekly?'week':'month',event.key==='PageUp'?-1:1);break;
    default:return;
  }
  event.preventDefault();event.stopPropagation();
  if (availableDay(target)) options.select(target,true);
}

export function renderMonth(host:HTMLElement,options:MonthGrid) {
  const {focus,weekly,weekends,sunday,today,items,moves}=options;
  const weeks=weeksOf(focus,weekly,sunday,weekends);
  const grid=host.createDiv({cls:'nf-month',attr:{role:'group','aria-label':weekly?'周历':'月历'}});
  grid.toggleClass('is-week',weekly);
  grid.style.setProperty('--nf-week-size',String(weeks[0].length));
  const head=grid.createDiv({cls:'nf-week-labels',attr:{'aria-hidden':'true'}});
  for (const day of weeks[0]) head.createSpan({text:weekdayText(day)}).toggleClass('is-weekend',!weekDay(day));
  const month=yearMonth(focus);
  for (const days of weeks) {
    const week=grid.createDiv({cls:'nf-week'});
    const {counts,segments,overflow}=placeWeek(days,items,weekly?6:3);
    const lastLane=segments.reduce((n,it)=>Math.max(n,it.lane+1),weekly?1:2);
    week.style.setProperty('--nf-lanes',String(lastLane));
    days.forEach((day,pos)=>{
      const cell=week.createDiv({cls:'nf-day'});
      cell.style.setProperty('--nf-day-index',String(pos+1));
      if (!availableDay(day)) return;
      cell.toggleClass('is-weekend',!weekDay(day));
      cell.toggleClass('is-muted',!weekly && yearMonth(day)!==month);
      cell.toggleClass('is-selected',day===focus);
      cell.toggleClass('is-today',day===today);
      const label=name(day)+' · '+counts[pos]+' 条';
      const button=cell.createEl('button',{cls:'nf-day-number',attr:{'aria-label':label,
        'aria-pressed':String(day===focus),title:label,'data-iso':dayISO(day)}});
      if (day===today) button.setAttribute('aria-current','date');
      button.tabIndex=day===focus?0:-1;
      button.createSpan({text:String(Number(dayISO(day).slice(-2)))});
      if (counts[pos]) {
        const dots=button.createSpan({cls:'nf-day-dots',attr:{'aria-hidden':'true'}});
        for (let i=0;i<Math.min(3,counts[pos]);i++) dots.createSpan();
      }
      button.onkeydown=e=>travel(e,day,days,options);
      button.onclick=()=>options.select(day,false,true);
      cell.onclick=e=>{if (e.target===cell) options.select(day,false,true);};
      if (options.add) {
        const plus=cell.createEl('button',{cls:'nf-day-add',text:'+',attr:{'aria-label':dayTitle(day)+' 新建条目'}});
        // The selected date has an equivalent, visible action in the agenda.
        // Do not tab through up to 42 invisible buttons before reaching it.
        plus.tabIndex=-1;
        plus.onclick=()=>options.add!(day);
      }
      if (overflow[pos]) {
        const more=cell.createEl('button',{cls:'nf-day-extra',text:'+'+overflow[pos]+' 条',attr:{
          'aria-label':'查看 '+dayTitle(day)+' 的全部 '+counts[pos]+' 条'}});
        more.onclick=()=>options.select(day,false,true);
      }
      moves.dropZone(cell,day);
    });
    for (const {item,lane,left,right,before,after} of segments) {
      const full=item.row.title+' · '+eventPeriod(item);
      const chip=week.createEl('button',{cls:'nf-month-entry',attr:{title:full,'aria-label':full}});
      chip.style.setProperty('--nf-start',String(left+1));
      chip.style.setProperty('--nf-end',String(right+2));
      chip.style.setProperty('--nf-lane',String(lane+2));
      chip.toggleClass('is-before',before);
      chip.toggleClass('is-after',after);
      chip.toggleClass('is-span',item.from!==item.to);
      if (item.time && !before) chip.createEl('time',{text:item.time});
      chip.createSpan({text:item.row.title});
      chip.onclick=e=>options.open(e,item);
      moves.draggable(chip,item,days[left]);
    }
  }
}
