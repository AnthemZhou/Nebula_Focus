import {editableInterval,intervalInput,type RecordInterval} from './record-date';
import {object,RecordError,type RecordField} from './record-rules';

/** The sortable Bases field stays a scalar. Store ranges alongside it only
 * after the public property passes the same schema and revision checks. */
export function applyIntervals(patch: Record<string,unknown>, original: Record<string,unknown>, fields: RecordField[]) {
  const source=original.nf_date_ranges;
  let ranges: Record<string,unknown>|undefined;
  for (const {key,type} of fields) {
    if ((type!=='date' && type!=='datetime') || !Object.hasOwn(patch,key)) continue;
    const value=patch[key];
    if (value===original[key] && value!=null) continue;
    const current=editableInterval(original[key],source,key);
    if (current===false)
      throw new RecordError('date_range_conflict',`字段 ${key} 的原始日期区间需要核对，已保留原值`);
    if (current && value!==null && !intervalInput(value))
      throw new RecordError('date_range_conflict',`字段 ${key} 已有结束日期，请同时提供 start 和 end。移除结束日期请传 end: null`);
    if (!current && !intervalInput(value)) continue;
    ranges ??= object(source) ? {...source} : {};
    if (intervalInput(value)) {
      patch[key]=value.start;
      if (value.end!==null) {
        ranges[key]={start:value.start,end:value.end,time_zone:null};
        continue;
      }
    }
    delete ranges[key];
  }
  if (ranges) patch.nf_date_ranges=Object.keys(ranges).length ? ranges : null;
}

export function intervalSummary(properties: Record<string,unknown>, fields: RecordField[]) {
  if (!object(properties.nf_date_ranges)) return;
  const all:Record<string,RecordInterval>=Object.create(null) as Record<string,RecordInterval>;
  for (const {key,type} of fields) {
    if (type!=='date' && type!=='datetime') continue;
    const saved=editableInterval(properties[key],properties.nf_date_ranges,key);
    if (saved) all[key]=saved;
  }
  if (Object.keys(all).length) return all;
}
