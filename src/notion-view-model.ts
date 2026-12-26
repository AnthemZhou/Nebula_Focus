import type {BasesEntry, BasesPropertyId, BasesViewConfig} from 'obsidian';
import type {NotionLayout, LayoutKind} from './notion-import-layout';
import {object,writableKey} from './record-rules';
import {summarize} from './notion-aggregate';

export type CardField = {type?:string; options?:string[]; optionColors?:Record<string,string>; readOnly?:boolean;targetCollection?:string;targetFolder?:string};
export type CardRow = {entry:BasesEntry; values:Record<string,unknown>; title:string};
export type CardSettings = {
  layout:NotionLayout; titleProperty:string; titleColumn?:string; columns:BasesPropertyId[];
  fields:Record<string,CardField>; collection?:string; folder?:string; group?:string; labels?:boolean;
};
export type CardGroup = {name:string;rows:CardRow[]};
export const strings = (value:unknown) => Array.isArray(value) ? value.filter((v):v is string => typeof v === 'string' && !!v) : [];
export const asText = (v:unknown) => typeof v === 'string' && v ? v : undefined;
export const naked = (value:string) => value.replace(/^note\./,'');
export const cleanLink = (value:string) => value.replace(/!?\[\[([^|\]#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g,
  (_match:string,path:string,alias?:string) => alias || path.split('/').pop()?.replace(/\.md$/,'') || path);

export function viewSettings(config:BasesViewConfig, kind:LayoutKind, columns:BasesPropertyId[]):CardSettings {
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
  if (override('nfAggregation') && override('nfAggregation') !== 'source') layout.aggregate = override('nfAggregation');
  layout.defaultDate = field('nfDate',layout.defaultDate);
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
  const d = new Date(row.entry.file.stat.mtime);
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

export function lineSeries(rows:CardRow[],layout:NotionLayout) {
  type Series = {name:string;points:Map<string,number>};
  const {x,y,series,aggregate='sum'} = layout;
  if (!x || !y) throw Error('在视图设置中选择横轴和纵轴');
  const buckets = new Map<string,Map<string,number[]>>(), labels = new Set<string>();
  let excluded = 0;
  for (const row of rows) {
    const raw = cardValue(row,x), v = cardValue(row,y);
    const label = typeof raw === 'string' ? raw.trim().replace(/^(\d{4}-\d\d-\d\d)T.*$/,'$1') : typeof raw === 'number' ? String(raw) : '';
    const value = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
    if (!label || (aggregate !== 'count' && !Number.isFinite(value))) {excluded++;continue;}
    const name = series ? groupNames(row,series)[0] || '未分组' : y;
    const points = buckets.get(name) ?? new Map<string,number[]>();
    const values = points.get(label) ?? [];
    values.push(aggregate === 'count' ? 1 : value);
    points.set(label,values);
    buckets.set(name,points);
    labels.add(label);
  }
  const lines:Series[] = [];
  let low = Infinity, high = -Infinity;
  for (const [name,values] of buckets) {
    const points = new Map<string,number>();
    for (const [key,bucket] of values) {
      const value = summarize(aggregate,bucket);
      if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('纵轴需要数值汇总');
      points.set(key,value);
      low = Math.min(low,value);
      high = Math.max(high,value);
    }
    lines.push({name,points});
  }
  const min = typeof layout.min === 'number' ? layout.min : low;
  const max = typeof layout.max === 'number' ? layout.max : high;
  const pad = max === min ? Math.max(1,Math.abs(min)*0.05) : 0;
  return {lines,labels:[...labels].sort((a,b) => a.localeCompare(b,undefined,{numeric:true})),
    min:min-pad,max:max+pad,excluded};
}
