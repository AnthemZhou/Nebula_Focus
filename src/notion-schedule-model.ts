import {cardValue,naked,strings,type CardRow,type CardSettings} from './notion-view-model';
import {intervalInput} from './record-date';
import {writableKey} from './record-rules';
import {civilTime,dayTitle,maxDay,minDay,monthDay,schedulePair,weekday} from './notion-schedule-time';

export type Scheduled={
  row:CardRow;from:number;to:number;minutes:number;endMinutes:number;
  time:string;until:string;
};
export type Unscheduled={row:CardRow;reason?:string};
export type Schedule={items:Scheduled[];waiting:Unscheduled[]};
export const weekDay=(index:number)=>![0,6].includes(weekday(index));

export function scheduleProperties(settings:CardSettings,rows:CardRow[]) {
  const keys=new Set<string>();
  const {defaultDate,endDate}=settings.layout;
  if (defaultDate) keys.add(defaultDate);
  if (endDate) keys.add(endDate);
  for (const [key,field] of Object.entries(settings.fields))
    if (field.type==='date' || field.type==='datetime') keys.add(key);
  for (const col of settings.columns) {
    const key=naked(col);
    if (keys.has(key) || key.startsWith('nf_') || key.startsWith('file.') || col===settings.titleColumn) continue;
    // Native Bases without an imported schema can still have date columns.
    for (const row of rows.slice(0,48)) {
      const value=cardValue(row,col);
      if (value==null || value==='') continue;
      if (civilTime(value) || typeof value==='string' && value.includes(' → ') && civilTime(value.split(' → ')[0])) keys.add(key);
      break;
    }
  }
  keys.add('file.ctime');keys.add('file.mtime');
  return [...keys];
}

export function dateWritable(settings:CardSettings,key:string) {
  const field=settings.fields[key];
  return !!settings.layout.database && !!settings.collection && !!settings.folder && writableKey(key) &&
    (field?.type==='date' || field?.type==='datetime') && !field.readOnly;
}

function dateValue(row:CardRow,key:string) {
  if (key==='file.ctime' || key==='file.mtime') {
    const stamp=key==='file.ctime'?row.entry.file.stat?.ctime:row.entry.file.stat?.mtime;
    return typeof stamp==='number'?new Date(stamp):null;
  }
  return cardValue(row,key);
}

/** Resolve the two supported storage forms. A standalone end column takes
 * precedence over a range. An obsolete end never moves to an edited start. */
function dates(row:CardRow,key:string,endKey?:string) {
  let start=dateValue(row,key),end=endKey?dateValue(row,endKey):undefined;
  if (intervalInput(start)) {if (!endKey) end=start.end;start=start.start;}
  if (typeof start==='string' && start.includes(' → ')) {
    const parts=start.split(' → ');
    if (parts.length===2) {if (!endKey) end=parts[1];start=parts[0];}
  }
  if (typeof end==='string' && end.includes(' → ')) end=end.split(' → ').pop();
  const ranges=row.values.nf_date_ranges;
  if (!endKey && ranges && typeof ranges==='object' && Object.hasOwn(ranges,key)) {
    const range=(ranges as Record<string,{start?:unknown;end?:unknown}>)[key];
    if (start!==range?.start || !range?.end) return;
    end=range.end;
  }
  return {start,end};
}

export function scheduleRows(rows:CardRow[],key:string,endKey?:string,missing?:Set<CardRow>):Schedule {
  const items:Scheduled[]=[],waiting:Unscheduled[]=[];
  const fields=[key,...(endKey?[endKey]:[])];
  for (const row of rows) {
    const unavailable=strings(row.values.nf_unavailable_fields);
    if (fields.some(k=>{
      const result=row.results?.get(k);
      return unavailable.includes(k) || result && 'error' in result || missing?.has(row) && !k.startsWith('file.');
    })) {waiting.push({row,reason:'日期暂不可用'});continue;}
    const pair=dates(row,key,endKey);
    if (!pair) {waiting.push({row,reason:'日期区间需核对'});continue;}
    const {start,end}=pair;
    const hasEnd=end!=null && end!=='';
    if (start==null || start==='') {waiting.push({row,reason:hasEnd?'缺少开始日期':undefined});continue;}
    const begin=civilTime(start),finish=hasEnd?civilTime(end):begin;
    if (!begin || !finish) {waiting.push({row,reason:'日期格式需核对'});continue;}
    if (begin.index>finish.index || hasEnd && typeof start==='string' && typeof end==='string' &&
      (start.length===10)===(end.length===10) && !schedulePair(start,end)) {
      waiting.push({row,reason:'结束早于开始'}); continue;
    }
    items.push({row,from:begin.index,to:finish.index,time:begin.time,minutes:begin.minutes,
      until:hasEnd?finish.time:'',endMinutes:hasEnd && finish.time?finish.minutes:begin.time && !hasEnd?
        Math.min(1440,begin.minutes+30):1440});
  }
  // Stable sorting preserves the database order for tied dates.
  items.sort((a,b)=>a.from-b.from || Number(!!a.time)-Number(!!b.time) || a.minutes-b.minutes || b.to-a.to);
  return {items,waiting};
}

export function eventPeriod(item:Scheduled) {
  const {from,to,time,until}=item;
  const start=dayTitle(from)+(time?' '+time:'');
  if (from===to) return start+(until?' – '+until:'');
  const end=dayTitle(from).slice(0,4)===dayTitle(to).slice(0,4)?monthDay(to):dayTitle(to);
  return start+' – '+end+(until?' '+until:'');
}

export const onDay=(items:Scheduled[],day:number)=>items.filter(item=>item.from<=day && item.to>=day);
export function nearestEntry(items:Scheduled[],focus:number,weekends:boolean) {
  let found:number|undefined,distance=Infinity;
  for (const item of items) {
    const day=Math.min(item.to,Math.max(item.from,focus));
    const choices=weekends || weekDay(day)?[day]:[day-1,day+1,day-2,day+2];
    for (const value of choices) {
      if (value<item.from || value>item.to || !weekends && !weekDay(value)) continue;
      const n=Math.abs(value-focus);
      if (n<distance || n===distance && value>focus) {found=value;distance=n;}
    }
  }
  return found;
}

type Segment={item:Scheduled;lane:number;left:number;right:number;before:boolean;after:boolean};
/** Reserve a lane for an entire visible span. Work is bounded by the number
 * of records and visible days, even for an interval spanning several years. */
export function placeWeek(days:number[],items:Scheduled[],limit:number) {
  const first=days[0],last=days[days.length-1],end:number[]=[],segments:Segment[]=[];
  const counts=days.map(()=>0),overflow=days.map(()=>0);
  for (const item of items) {
    if (item.from>last) break;
    if (item.to<first) continue;
    const left=Math.max(0,item.from-first),right=Math.min(days.length-1,item.to-first);
    let lane=end.findIndex(value=>value<left);
    if (lane<0) lane=end.length;
    for (let col=left;col<=right;col++) {
      counts[col]++;
      if (lane>=limit) overflow[col]++;
    }
    if (lane>=limit) continue;
    end[lane]=right;
    segments.push({item,lane,left,right,before:item.from<first,after:item.to>last});
  }
  return {counts,overflow,segments};
}

export function availableDay(day:number) {return day>=minDay && day<=maxDay;}
