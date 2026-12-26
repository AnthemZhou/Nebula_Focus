import type {ScheduleZoom} from './notion-import-layout';
import {datePair,recordDate} from './record-date';

// Use UTC only as an ordinal for a civil day. An imported instant must be
// converted to the device calendar before this step. A local day can be 23
// or 25 hours long, but in the grid it always occupies exactly one column.
const ms=86400000;
const day=(iso:string)=>Date.parse(iso+'T00:00:00Z')/ms;
export const minDay=day('0001-01-01'),maxDay=day('9999-12-31');
export const clampDay=(value:number)=>Math.max(minDay,Math.min(maxDay,value));
export const dayOf=(date:string)=>civilTime(date)?.index??NaN;
export const dayISO=(index:number)=>new Date(clampDay(index)*ms).toISOString().slice(0,10);
export const weekday=(index:number)=>((index+4)%7+7)%7;
export const dayTitle=(index:number)=>dayISO(index).replace(/^(\d+)-0?(\d+)-0?(\d+)$/,'$1年$2月$3日');
export const monthDay=(index:number)=>dayISO(index).slice(5).replace(/^0?(\d+)-0?(\d+)$/,'$1月$2日');
export const yearMonth=(index:number)=>dayISO(index).slice(0,7).replace(/-0?(\d+)$/,'年$1月');
export const weekdayText=(index:number)=>'日一二三四五六'[weekday(index)];

// Native datetime properties can omit an offset. Treat them as wall clock
// readings here only. Never silently convert them to or from the device zone.
export function floatingTime(value:unknown) {
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?$/.test(value) ||
      !recordDate(value+'Z')) return;
  const index=day(value.slice(0,10)),time=value.slice(11,16);
  if (index<minDay || index>maxDay) return;
  const [h,m]=time.split(':').map(Number);
  return {index,time,minutes:h*60+m};
}

export function schedulePair(start:string,end:string) {
  return floatingTime(start) && floatingTime(end) ? datePair(start+'Z',end+'Z') : datePair(start,end);
}

export function civilTime(value:unknown) {
  if (typeof value==='string' && value.length===10 && recordDate(value+'T00:00Z')) {
    const index=day(value);
    if (index>=minDay && index<=maxDay) return {index,time:'',minutes:0};
  }
  const stamp=recordDate(value);
  if (!stamp) return floatingTime(value);
  const [date,time]=stamp.text.split(' '),index=day(date);
  if (!Number.isInteger(index) || index<minDay || index>maxDay) return;
  const [h,m]=time.split(':').map(Number);
  return {index,time:time.slice(0,5),minutes:h*60+m};
}

function firstOf(index:number,delta=0) {
  const date=new Date(index*ms);
  date.setUTCMonth(date.getUTCMonth()+delta,1);
  return date.getTime()/ms;
}
const weekOf=(index:number,sunday:boolean)=>index-((weekday(index)+(sunday?0:6))%7);
const months={month:1,quarter:3,year:12,'5_years':60};
const lengths={hours:1,day:1,week:7,bi_week:14};
export function advance(index:number,zoom:ScheduleZoom,by:number) {
  if (zoom==='week' || zoom==='bi_week' || zoom==='day' || zoom==='hours')
    return clampDay(index+by*lengths[zoom]);
  const delta=by*months[zoom];
  return clampDay(Math.min(firstOf(index,delta)+(index-firstOf(index)),firstOf(index,delta+1)-1));
}

export function rangeOf(index:number,zoom:ScheduleZoom,sunday=false) {
  if (zoom==='day' || zoom==='hours') return {first:index,last:index,label:dayTitle(index)};
  if (zoom==='week' || zoom==='bi_week') {
    const first=weekOf(index,sunday),last=first+lengths[zoom]-1;
    const label=dayTitle(first)+' – '+(dayISO(first).slice(0,4)===dayISO(last).slice(0,4)?monthDay(last):dayTitle(last));
    return {first,last,label};
  }
  const month=new Date(index*ms).getUTCMonth(),quarter=Math.floor(month/3);
  const first=firstOf(index,zoom==='month'?0:zoom==='quarter'?-(month%3):-month);
  const last=firstOf(first,months[zoom])-1,year=dayISO(index).slice(0,4);
  const label=zoom==='month'?yearMonth(index):zoom==='quarter'?year+' 年 Q'+(quarter+1):
    zoom==='year'?year+' 年':year+' – '+dayISO(last).slice(0,4);
  return {first,last:clampDay(last),label};
}

export function weeksOf(focus:number,weekly:boolean,sunday:boolean,weekends:boolean) {
  const {first,last}=rangeOf(focus,weekly?'week':'month',sunday);
  const weeks:number[][]=[];
  for (let i=weekOf(first,sunday);i<=last;i+=7) {
    const dates=Array.from({length:7},(_,j)=>i+j);
    weeks.push(weekends?dates:dates.filter(d=>weekday(d)!==0 && weekday(d)!==6));
  }
  return weeks;
}

export function nearestVisible(day:number,weekends:boolean) {
  if (weekends || (weekday(day)!==0 && weekday(day)!==6)) return day;
  const monday=day+(weekday(day)===0?1:2);
  return firstOf(monday)===firstOf(day)?monday:monday-3;
}
