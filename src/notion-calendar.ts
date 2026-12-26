import {calendarParts,calendarValue} from './notion-datetime-cell';
import {localDate} from './notion-formula-date';
import {datePair,datePoint,intervalInput} from './record-date';

const normalizeClock=(time:string)=>time.length===5?time+':00':time;

/** A range is edited as a unit. Each endpoint uses the device's calendar
 * and clock, but untouched instants keep their original zone and precision. */
export function calendarInput(host:HTMLElement,key:string,raw:unknown) {
  const original=intervalInput(raw)?raw:null;
  const panel=host.createDiv({cls:'nf-calendar'});
  const shortcuts=panel.createDiv({cls:'nf-calendar-shortcuts'});
  // Keep these before the variable-height rows so showing a clock never
  // pushes the control under the sticky action bar.
  const toggles=panel.createDiv({cls:'nf-calendar-toggles'});
  const makePoint=(label:string,source:unknown)=>{
    const parts=calendarParts(source);
    if (!parts) throw Error('无法编辑这个日期格式，已保留原值');
    const row=panel.createDiv({cls:'nf-calendar-point'});
    row.createSpan({text:label});
    const day=row.createEl('input',{type:'date',attr:{'aria-label':key+' · '+label+'日期',max:'9999-12-31'}});
    const time=row.createEl('input',{type:'time',attr:{'aria-label':key+' · '+label+'时间',step:parts.time.length>5?'1':'60'}});
    day.value=parts.day;
    time.value=parts.time;
    if (day.value!==parts.day || normalizeClock(time.value)!==normalizeClock(parts.time))
      throw Error('当前设备无法完整显示这个日期，已保留原值');
    const get=(includeTime:boolean)=>{
      if (!day.validity.valid || !day.value) throw Error('请选择'+label+'日期');
      const clock=includeTime?time.value:'';
      if (includeTime && (!time.validity.valid || !clock)) throw Error('请选择'+label+'时间');
      if (day.value===parts.day && normalizeClock(clock)===normalizeClock(parts.time) && datePoint(source)) return source;
      const value=calendarValue(day.value,clock);
      if (!value || !datePoint(value)) throw Error('请检查'+label+'日期和时间');
      return value;
    };
    return {row,day,time,get};
  };
  const from=makePoint('开始',original?.start ?? raw);
  const until=makePoint('结束',original?.end);
  const option=(name:string,checked:boolean)=>{
    const label=toggles.createEl('label',{cls:'nf-choice-row'});
    const input=label.createEl('input',{type:'checkbox',attr:{'aria-label':name}});
    input.checked=checked;
    label.createSpan({text:name});
    return input;
  };
  const period=option('结束日期',!!original?.end);
  const timed=option('包含时间',!!from.time.value);
  const zone=panel.createDiv({cls:'nf-calendar-zone',text:'本机时区 · '+Intl.DateTimeFormat().resolvedOptions().timeZone});
  const refresh=()=>{
    until.row.hidden=!period.checked;
    from.time.hidden=until.time.hidden=zone.hidden=!timed.checked;
    if (period.checked && !until.day.value && !until.day.validity.badInput) until.day.value=from.day.value;
    if (timed.checked) {
      if (!from.time.value) from.time.value='09:00';
      if (period.checked && !until.time.value) until.time.value=from.time.value;
    }
  };
  period.onchange=timed.onchange=refresh;
  from.day.onchange=()=>{
    if (period.checked && !until.day.value && !until.day.validity.badInput) until.day.value=from.day.value;
  };
  // Quick moves keep a valid duration in calendar days, even across DST.
  const move=(offset:number)=>{
    const today=new Date();
    today.setDate(today.getDate()+offset);
    if (period.checked) {
      const last=until.day.valueAsNumber,first=from.day.valueAsNumber;
      until.day.value=localDate(today,false);
      if (Number.isFinite(first) && Number.isFinite(last) && first<last) until.day.valueAsNumber+=last-first;
    }
    from.day.value=localDate(today,false);
  };
  for(const [offset,name] of ['今天','明天'].entries())
    shortcuts.createEl('button',{text:name,attr:{type:'button',title:'将开始日期和整个区间移到'+name}}).onclick=()=>move(offset);
  shortcuts.createEl('button',{text:'清空',attr:{type:'button'}}).onclick=()=>{
    period.checked=timed.checked=false;
    from.day.value=from.time.value=until.day.value=until.time.value='';
    refresh();
  };
  refresh();
  return {focus:()=>from.day.focus(),get:()=>{
    if (!from.day.value && !from.day.validity.badInput && !period.checked && !timed.checked) return null;
    const start=from.get(timed.checked);
    if (!period.checked) return original?{start,end:null}:start;
    const end=until.get(timed.checked);
    if (!datePair(start,end)) throw Error('结束时间不能早于开始时间');
    return {start,end};
  }};
}
