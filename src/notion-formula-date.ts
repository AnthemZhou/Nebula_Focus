import {recordDate} from './record-date';

// Use calendar components from the source when grouping or adding months.
// In particular, a day without a time must never move to yesterday on a
// device west of UTC. Comparisons between instants still honor the offset.
const dayMs = 86400000;
const dateShape = /^\d{4}-\d{2}-\d{2}(?:T|$)/;
const pad = (n:number) => String(Math.abs(n)).padStart(2,'0');
export const looksLikeDate = (value:unknown):value is string => typeof value==='string' && dateShape.test(value);

/** Ranges are serializable across a formula result, a let binding and a
 * show-original rollup. Scalar calendar operations use the start by default. */
export function dateEdge(value:string,end=false) {
  const split=value.indexOf(' → ');
  if (split<0) return value;
  if (value.indexOf(' → ',split+3)>=0) throw Error('日期区间无效');
  const left=value.slice(0,split),right=value.slice(split+3);
  if (!left || !right) throw Error('日期区间不完整');
  return end?right:left;
}

export function localDate(clock:Date,includeTime:boolean) {
  if (!Number.isFinite(clock.getTime())) throw Error('日期超出范围');
  const day=String(clock.getFullYear()).padStart(4,'0')+'-'+pad(clock.getMonth()+1)+'-'+pad(clock.getDate());
  if (!includeTime) return day;
  const zone=-clock.getTimezoneOffset();
  return day+'T'+pad(clock.getHours())+':'+pad(clock.getMinutes())+
    (zone<0?'-':'+')+pad(Math.trunc(zone/60))+':'+pad(zone%60);
}
export function isoDate(text:string) {
  const dayOnly=text.length===10;
  const zone=dayOnly?'':/(Z|[+-]\d\d:\d\d)$/.exec(text)?.[0] ?? '';
  const wall=dayOnly ? text+'T00:00' : text.slice(0,text.length-zone.length);
  if (!looksLikeDate(text) || !recordDate(wall+(zone || 'Z'))) throw Error('日期格式无效');
  return {wall:new Date(wall+'Z'),instant:Date.parse(wall+zone),zone,dayOnly};
}

export function dateNumber(name:string, text:string) {
  const {wall:d,instant}=isoDate(text);
  switch (name) {
    case 'timestamp': return instant;
    case 'minute': return d.getUTCMinutes();
    case 'hour': return d.getUTCHours();
    case 'day': return d.getUTCDay() || 7;
    case 'date': return d.getUTCDate();
    case 'month': return d.getUTCMonth()+1;
    case 'year': return d.getUTCFullYear();
    case 'week': {
      d.setUTCHours(0,0,0,0);
      d.setUTCDate(d.getUTCDate()+4-(d.getUTCDay()||7));
      const first=new Date(d);
      first.setUTCMonth(0,1);
      return Math.ceil(((d.getTime()-first.getTime())/dayMs+1)/7);
    }
    default: throw Error('未知日期属性');
  }
}
function months(unit:string) {
  if (unit==='years') return 12;
  if (unit==='quarters') return 3;
  if (unit==='months') return 1;
  return 0;
}
function duration(unit:string) {
  switch (unit) {
    case 'weeks': return dayMs*7;
    case 'days': return dayMs;
    case 'hours': return 3600000;
    case 'minutes': return 60000;
    default: throw Error('日期单位应为 years、quarters、months、weeks、days、hours 或 minutes');
  }
}
function moveMonth(d:Date,count:number) {
  const before=d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth()+count+1,0);
  d.setUTCDate(Math.min(before,d.getUTCDate()));
}
export function offsetDate(text:string,count:number,unit:string) {
  const {wall,zone,dayOnly}=isoDate(text);
  if (!Number.isSafeInteger(count)) throw Error('日期增量须为整数');
  const period=months(unit);
  if (period) moveMonth(wall,period*count);
  else wall.setTime(wall.getTime()+duration(unit)*count);
  if (!Number.isFinite(wall.getTime()) || wall.getUTCFullYear()<0 || wall.getUTCFullYear()>9999) throw Error('日期超出范围');
  const iso=wall.toISOString();
  if (dayOnly && unit!=='hours' && unit!=='minutes') return iso.slice(0,10);
  return iso.slice(0,wall.getUTCMilliseconds()?23:wall.getUTCSeconds()?19:16)+zone;
}
export function betweenDates(left:string,right:string,unit:string) {
  const a=isoDate(left), b=isoDate(right), period=months(unit);
  if (period) {
    const [from,to,sign]=a.wall<b.wall ? [a.wall,b.wall,-1] as const : [b.wall,a.wall,1] as const;
    let delta=(to.getUTCFullYear()-from.getUTCFullYear())*12+to.getUTCMonth()-from.getUTCMonth();
    moveMonth(from,delta);
    if (from>to) delta--;
    return sign*Math.trunc(delta/period) || 0;
  }
  const calendar=(unit==='days' || unit==='weeks') && (a.dayOnly || b.dayOnly || a.zone===b.zone);
  const diff=calendar ? a.wall.getTime()-b.wall.getTime() : a.instant-b.instant;
  return Math.trunc(diff/duration(unit)) || 0;
}

export function formatCalendar(text:string,pattern:string) {
  if (!text) return '';
  const {wall:d}=isoDate(text);
  const year=text.slice(0,4), month=text.slice(5,7), day=text.slice(8,10);
  const h=d.getUTCHours(),hour=h%12 || 12;
  const tokens:Record<string,string>={YYYY:year,YY:year.slice(2),MM:month,M:String(+month),DD:day,D:String(+day),
    HH:pad(h),H:String(h),hh:pad(hour),h:String(hour),mm:pad(d.getUTCMinutes()),ss:pad(d.getUTCSeconds()),
    Q:String(Math.ceil(+month/3)),A:h<12?'AM':'PM',a:h<12?'am':'pm',W:String(dateNumber('week',text))};
  const mask=/\[[^\]]*\]|YYYY|YY|MM?|DD?|HH?|hh?|mm|ss|Q|A|a|W/g;
  if (/[A-Za-z]/.test(pattern.replace(mask,'')) || /MMM|DDD/.test(pattern.replace(/\[[^\]]*\]/g,'')))
    throw Error('未支持的日期格式');
  return pattern.replace(mask,token=>tokens[token] ?? token.slice(1,-1));
}
