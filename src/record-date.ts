/** Display an explicit instant in the current browser timezone; never assume a timezone for plain dates/text. */
export function recordDate(value: unknown): {text: string; source: string} | null {
  let date: Date, source: string;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    date = value; source = value.toISOString();
  } else if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || Number(match[4]) > 23 || Number(match[5]) > 59 ||
      Number(match[6] ?? 0) > 59 || Number(match[10] ?? 0) > 23 || Number(match[11] ?? 0) > 59) return null;
    date = new Date(value); source = value;
    if (!Number.isFinite(date.getTime())) return null;
  } else return null;
  const pad = (number: number) => String(number).padStart(2, '0');
  const day = `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}${date.getSeconds() ? ':' + pad(date.getSeconds()) : ''}`;
  return {text: `${day} ${time}`, source};
}

export type RecordInterval = {start:string; end:string|null};

/** Use the calendar component of a date, and the instant of a timestamp.
 * In particular, do not let Date.parse roll February 30 into March. */
export function datePoint(value:unknown):value is string {
  return typeof value==='string' && !!recordDate(value.length===10 ? value+'T00:00Z' : value);
}

export function datePair(start:unknown,end:unknown) {
  if (!datePoint(start) || !datePoint(end) || (start.length===10)!==(end.length===10)) return false;
  if (start.length===10) return start<=end;
  const diff = Date.parse(end)-Date.parse(start);
  if (diff!==0) return diff>0;
  // The Notion import may have sub-millisecond precision.
  const fraction=(s:string)=>(/\.(\d+)/.exec(s)?.[1] ?? '').padEnd(9,'0');
  return fraction(start)<=fraction(end);
}

export function intervalInput(value:unknown):value is RecordInterval {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false;
  const {start,end}=value as Partial<RecordInterval>;
  return Object.hasOwn(value,'start') && Object.hasOwn(value,'end') && Object.keys(value).length===2 &&
    (end===null ? datePoint(start) : datePair(start,end));
}

/** Absent, editable, or unsafe to overwrite. Never attach an old end to a
 * different start or discard unsupported metadata from an imported range. */
export function editableInterval(start:unknown,ranges:unknown,key:string):RecordInterval|undefined|false {
  if (ranges==null) return;
  if (typeof ranges!=='object' || Array.isArray(ranges)) return false;
  if (!Object.hasOwn(ranges,key)) return;
  const saved=(ranges as Record<string,unknown>)[key];
  if (!saved || typeof saved!=='object' || Array.isArray(saved) ||
    Object.keys(saved).some(k=>k!=='start' && k!=='end' && k!=='time_zone')) return false;
  const {start:original,end,time_zone} = saved as Record<string,unknown>;
  if (time_zone!=null || start!==original || typeof start!=='string' || typeof end!=='string' || !datePair(start,end))
    return false;
  return {start,end};
}
