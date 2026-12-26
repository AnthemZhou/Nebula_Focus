import type {BasesEntry, BasesPropertyId} from 'obsidian';
import type {NotionLayout, LayoutKind} from './notion-import-layout';
import type {RuleProperty,RuleResult} from './notion-rule-model';
import {object,writableKey} from './record-rules';
import {summarize} from './notion-aggregate';
import {recordDate} from './record-date';

export type CardField = {type?:string; options?:string[]; optionColors?:Record<string,string>; readOnly?:boolean;targetCollection?:string;targetFolder?:string;inverseProperty?:string};
export type CardRow = {
  entry:BasesEntry; values:Record<string,unknown>; title:string;
  schema?:Record<string,RuleProperty>; results?:Map<string,RuleResult>;
};
export type CardSettings = {
  layout:NotionLayout; titleProperty:string; titleColumn?:string; columns:BasesPropertyId[];
  fields:Record<string,CardField>; collection?:string; folder?:string; group?:string; labels?:boolean;
  relatedPreview?:boolean;
};
export type CardGroup = {name:string;rows:CardRow[]};
export const strings = (value:unknown) => Array.isArray(value) ? value.filter((v):v is string => typeof v === 'string' && !!v) : [];
export const asText = (v:unknown) => typeof v === 'string' && v ? v : undefined;
export const aliasNames = (value:unknown) => typeof value === 'string' && value.trim() ? [value] : strings(value);
export const naked = (value:string) => value.replace(/^note\./,'');
export const cleanLink = (value:string) => value.replace(/!?\[\[([^|\]#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g,
  (_match:string,path:string,alias?:string) => alias || path.split('/').pop()?.replace(/\.md$/,'') || path);

export function viewSettings(config:{get:(key:string)=>unknown}, kind:LayoutKind, columns:BasesPropertyId[]):CardSettings {
  const get = (key:string) => config.get(key);
  const dict = (key:string):Record<string,unknown> => {const item = get(key); return object(item) ? item : {};};
  const records = dict('nebulaRecords'), table = dict('nebulaTable');
  const incoming = dict('nebulaLayout');
  const layout:NotionLayout = {...incoming,sourceView:asText(incoming.sourceView) ?? '',kind};
  const override = (key:string) => asText(get(key));
  const field = (key:string,original?:string) => naked(override(key) ?? original ?? '') || undefined;
  const cover = override('nfPreview');
  if (cover === 'none' || cover === 'page_cover' || cover === 'property' || cover === 'page_content_first') layout.cover = cover;
  layout.cover ??= kind === 'gallery' ? 'page_content_first' : 'none';
  layout.coverProperty = field('nfCoverProperty',layout.coverProperty);
  const size = override('nfCardSize');
  const style=override('nfCardDetails'),order=override('nfGroupSort');
  if (style==='list' || style==='compact') layout.compact=style==='compact';
  if (order==='manual' || order==='ascending' || order==='descending') layout.groupSort=order;
  if (size === 'small' || size === 'medium' || size === 'large') layout.size = size;
  const fit = override('nfImageFit');
  if (fit === 'cover' || fit === 'contain') layout.fit = fit;
  if (override('nfEmptyColumns') === 'show') layout.hideEmpty = false;
  if (override('nfEmptyColumns') === 'hide') layout.hideEmpty = true;
  layout.x = field('nfXAxis',layout.x);
  layout.y = field('nfYAxis',layout.y);
  layout.series = field('nfSeries',layout.series);
  const period=override('nfPeriod');
  if (period==='day' || period==='week' || period==='month' || period==='quarter' || period==='year') layout.period=period;
  const xOrder=override('nfXOrder');
  if (xOrder==='ascending' || xOrder==='descending') layout.xOrder=xOrder;
  if (override('nfAggregation') && override('nfAggregation') !== 'source') layout.aggregate = override('nfAggregation');
  layout.defaultDate = field('nfDate',layout.defaultDate);
  if (kind==='calendar' || kind==='timeline') {
    const zoom=override('nfRange'),weekStart=override('nfWeekStart');
    if (zoom==='week' || zoom==='month' || kind==='timeline' &&
        (zoom==='hours' || zoom==='day' || zoom==='bi_week' || zoom==='quarter' || zoom==='year' || zoom==='5_years'))
      layout.zoom=zoom;
    if (weekStart==='sunday' || weekStart==='monday') layout.weekStart=weekStart;
    const weekends=override('nfWeekends'),table=override('nfShowTable');
    if (weekends==='hide' || weekends==='show') layout.weekends=weekends==='show';
    if (table==='hide' || table==='show') layout.showTable=table==='show';
    layout.endDate=kind==='timeline'?field('nfEndDate',layout.endDate):undefined;
    if (layout.endDate==='file.none' || layout.endDate===layout.defaultDate) layout.endDate=undefined;
  }
  const group = field('nfGroup',asText(dict('groupBy').property) ?? layout.group);
  const title = asText(table.titleProperty) ?? asText(get('titleProperty')) ?? 'file.name';
  return {layout,columns,labels:override('nfPropertyLabels')==='show' || (kind==='feed' && override('nfPropertyLabels')!=='hide'),titleProperty:naked(title),titleColumn:asText(table.titleColumn),
    fields:object(records.fields) ? records.fields as Record<string,CardField> : {},
    folder:asText(records.folder),collection:object(records.defaults) ? asText(records.defaults.nf_source_collection) : undefined,
    group:group && group !== 'file.none' ? group : undefined};
}

export function cardValue(row:CardRow,key:string) {
  if (key.startsWith('file.') || key.startsWith('formula.')) {
    const value = row.entry.getValue(key as BasesPropertyId);
    return value?.toString() ?? '';
  }
  return row.values[naked(key)];
}
function groupNames(row:CardRow,key:string) {
  const prop = cardValue(row,key), list = Array.isArray(prop) ? prop : [prop];
  const result = [...new Set(list.filter(x => x !== null && x !== undefined && x !== '').map(String))];
  return result.length ? result : [''];
}
export function groupCards(rows:CardRow[],settings:CardSettings) {
  const {group,fields,layout} = settings;
  if (!group) return [{name:'',rows}];
  const values = new Map<string,CardRow[]>();
  for (const name of strings(fields[group]?.options)) values.set(name,[]);
  for (const row of rows) {
    for (const name of groupNames(row,group)) {
      const members = values.get(name) ?? [];
      members.push(row);
      values.set(name,members);
    }
  }
  if (layout.kind === 'board' && !values.has('')) values.set('',[]);
  const result = [...values].map(([name,rows]) => ({name,rows}));
  const sort = layout.groupSort;
  if (sort === 'descending' || sort === 'ascending')
    result.sort((a,b) => !a.name ? 1 : !b.name ? -1 : (sort === 'descending' ? -1 : 1) * a.name.localeCompare(b.name,undefined,{numeric:true}));
  return result;
}

export function moveProperty(settings:CardSettings) {
  const key = settings.group, spec = key && settings.fields[key];
  if (!key || !spec || !writableKey(key) || spec.readOnly || !['select','multi-select','status'].includes(spec.type ?? '') ||
    !strings(spec.options).length || !settings.collection || !settings.folder) return;
  return key;
}
export function movedValue(settings:CardSettings, current:unknown, from:string, to:string) {
  const key = moveProperty(settings);
  if (!key || (to && !strings(settings.fields[key].options).includes(to))) throw Error('请选择可写入的分组');
  const multi = settings.fields[key].type === 'multi-select';
  if (current != null && !(multi ? Array.isArray(current) && current.every(x => typeof x === 'string') : typeof current === 'string'))
    throw Error('分组字段类型已改变');
  const before = multi ? strings(current) : typeof current === 'string' && current ? [current] : [];
  if (from ? !before.includes(from) : before.length) throw Error('记录分组已变化，请刷新后重试');
  if (!to) return multi ? [] : null;
  return multi ? [...new Set([...before.filter(v => v !== from),to])] : to;
}

export function feedDate(row:CardRow,field?:string) {
  const date = field ? cardValue(row,field) : undefined;
  if (typeof date === 'string' && /^\d{4}-\d\d-\d\d/.test(date) && Number.isFinite(Date.parse(date))) return date.slice(0,10);
  const stat=row.entry.file.stat;
  const d = new Date(field==='file.ctime'?stat.ctime:stat.mtime);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}

export function firstPreview(body:string) {
  const markdown = body.replace(/^(\uFEFF?---[ \t]*\r?\n)[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,'')
    .replace(/<!--[\s\S]*?-->/g,'').replace(/^\s*# [^\n]+\n/,'').trim();
  const image = /!\[\[([^|\]#]+)(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\((?:<([^>]+)>|([^)\s]+))\)/i.exec(markdown);
  const path = image && (image[1] || image[2] || image[3]);
  const text = cleanLink(markdown.replace(/!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)/g,'')
    .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/^\s*[#>|*+-]+\s*/gm,'').replace(/[*_~\x60]+/g,''))
    .replace(/\s+/g,' ').trim().slice(0,320);
  return {text,path};
}

function chartLabel(raw:unknown,period:NotionLayout['period']) {
  if (typeof raw==='number' && Number.isFinite(raw)) return String(raw);
  if (raw instanceof Date) raw=recordDate(raw)?.text.split(' ')[0];
  if (typeof raw!=='string' || !raw.trim()) return '';
  const value=raw.trim(), match=/^(\d{4}-\d\d-\d\d)(?:T|$)/.exec(value);
  if (!match) return value;
  // Group by the recorded civil day. Computing weekdays in UTC avoids
  // crossing a daylight-saving boundary when taking the preceding Monday.
  const day=match[1],midnight=day+'T00:00Z';
  if (!recordDate(midnight)) return '';
  switch (period) {
    case 'year':return day.slice(0,4);
    case 'quarter':return day.slice(0,4)+' Q'+Math.ceil(Number(day.slice(5,7))/3);
    case 'month':return day.slice(0,7);
    case 'week': {
      const date=new Date(midnight);
      date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
      return date.toISOString().slice(0,10);
    }
    default:return day;
  }
}

export function lineSeries(rows:CardRow[],layout:NotionLayout) {
  type Series = {name:string;points:Map<string,number>;records:Map<string,CardRow[]>};
  type Bucket = {values:number[];records:CardRow[]};
  const {x,y,series,aggregate='sum'} = layout;
  if (!x || (!y && aggregate!=='count')) throw Error('在视图设置中选择横轴和纵轴');
  const buckets = new Map<string,Map<string,Bucket>>(), labels = new Set<string>();
  let excluded = 0;
  for (const row of rows) {
    const raw = cardValue(row,x), v = y && aggregate!=='count' ? cardValue(row,y) : undefined;
    const label = chartLabel(raw,layout.period);
    const value = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
    if (!label || (aggregate !== 'count' && !Number.isFinite(value))) {excluded++;continue;}
    const name = series ? groupNames(row,series)[0] || '未分组' : aggregate==='count'?'记录数':y!;
    const points = buckets.get(name) ?? new Map<string,Bucket>();
    const bucket:Bucket = points.get(label) ?? {values:[],records:[]};
    bucket.values.push(aggregate === 'count' ? 1 : value);
    bucket.records.push(row);
    points.set(label,bucket);
    buckets.set(name,points);
    labels.add(label);
  }
  const lines:Series[] = [];
  let low = Infinity, high = -Infinity;
  for (const [name,values] of buckets) {
    const points = new Map<string,number>();
    const records = new Map<string,CardRow[]>();
    for (const [key,bucket] of values) {
      const value = summarize(aggregate,bucket.values);
      if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('纵轴需要数值汇总');
      points.set(key,value);
      records.set(key,bucket.records);
      low = Math.min(low,value);
      high = Math.max(high,value);
    }
    lines.push({name,points,records});
  }
  const min = typeof layout.min === 'number' ? layout.min : aggregate==='count'?0:low;
  const max = typeof layout.max === 'number' ? layout.max : high;
  const pad = max === min ? Math.max(1,Math.abs(min)*0.05) : 0;
  const sorter=new Intl.Collator(undefined,{numeric:true});
  const order=[...labels].sort(sorter.compare);
  if (layout.xOrder==='descending') order.reverse();
  return {lines,labels:order,min:min-pad,max:max+pad,excluded};
}
