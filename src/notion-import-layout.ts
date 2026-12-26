import {strFromU8, unzipSync} from 'fflate';
import {isMap, isSeq, parseDocument} from 'yaml';
import {rollupNames} from './notion-aggregate';
import {parseFormula} from './notion-formula';
import type {RuleProperty, RuleSources} from './notion-rule-model';
import {readRuleDocument} from './notion-rule-workspace';

export type LayoutKind = 'gallery' | 'board' | 'list' | 'feed' | 'line' | 'calendar' | 'timeline';
export const zoomLevels=['hours','day','week','bi_week','month','quarter','year','5_years'] as const;
export type ScheduleZoom=typeof zoomLevels[number];
export type NotionLayout = {
  sourceView:string; kind:LayoutKind; database?:string;
  cover?:'none' | 'page_cover' | 'page_content_first' | 'property';
  coverProperty?:string;
  size?:'small' | 'medium' | 'large';
  fit?:'contain' | 'cover';
  compact?:boolean;
  group?:string; hideEmpty?:boolean; groupSort?:'ascending'|'descending'|'manual';
  originalGroupMissing?:boolean;
  x?:string; y?:string; series?:string; aggregate?:string;
  period?:'day'|'week'|'month'|'quarter'|'year';
  xOrder?:'descending'|'ascending';
  min?:number; max?:number; caption?:string; labels?:boolean; fill?:boolean;
  defaultDate?:string; endDate?:string; zoom?:ScheduleZoom; weekends?:boolean;
  weekStart?:'monday'|'sunday'; showTable?:boolean; centerTimestamp?:number;
};
type QuickFilter = {key:string; op:'=='|'!='; values:string[]};
type RestoreView = {name:string; sid:string; layout?:NotionLayout; quick?:QuickFilter[]; duplicateFrom?:string; index:number};
export type RestorePlan = {sources:RuleSources; files:Map<string,RestoreView[]>; formulas:number; rollups:number;
  restored:Record<LayoutKind,number>; warnings:string[]};
type Dict = Record<string,unknown>;
function object(val:unknown):val is Dict {return !!val && typeof val === 'object' && !Array.isArray(val);}
function record(val:unknown) {
  if (!object(val)) throw Error('备份缺少必要的数据结构');
  return val;
}
function string(val:unknown) {
  if (typeof val !== 'string' || !val) throw Error('备份缺少必要的标识或名称');
  return val;
}
function id(val:unknown) {
  if (typeof val !== 'string' || !/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(val))
    throw Error('备份中的来源编号无效');
  return val;
}
export function localBasePath(val:unknown) {
  const path = string(val);
  if (!path.endsWith('.base') || path.split('/').some(part => !part || /^[._]/.test(part) || /[:\\\r\n]/.test(part)))
    throw Error('数据库路径必须位于当前库内');
  return path;
}

function ruleProperty(value:unknown):RuleProperty {
  const input = record(value), type = string(input.type);
  if (type==='number' && object(input.number) && typeof input.number.format==='string')
    return {type,numberFormat:input.number.format};
  if (type === 'formula') {
    const expression = string(record(input.formula).expression);
    parseFormula(expression,true);
    return {type,formula:{expression}};
  }
  if (type === 'rollup') {
    const r = record(input.rollup), method = string(r.function);
    if (!Object.hasOwn(rollupNames,method)) throw Error('暂不支持汇总方式 ' + method);
    return {type,rollup:{function:method, relation_property_name:string(r.relation_property_name),rollup_property_name:string(r.rollup_property_name)}};
  }
  if (type === 'relation' && object(input.relation) && input.relation.data_source_id) {
    const rel = input.relation, inverse = object(rel.dual_property) && rel.dual_property.synced_property_name;
    return {type,relation:{data_source_id:id(rel.data_source_id),...(inverse ? {dual_property:{synced_property_name:string(inverse)}} : {})}};
  }
  return {type};
}
function decoded(input:unknown) {
  if (typeof input !== 'string') return '';
  try {return decodeURIComponent(input);} catch {return input;}
}
function resolveField(properties:Dict,ref:unknown) {
  if (!object(ref)) return;
  const key = decoded(ref.property_id);
  if (key) {
    const name = Object.keys(properties).find(name => decoded(record(properties[name]).id) === key);
    if (name) return name;
  }
  if (typeof ref.property_name === 'string' && Object.hasOwn(properties,ref.property_name)) return ref.property_name;
}

// Notion sends a list of alternative choices even for single-select/status
// quick filters. An equality against that array would never match a scalar.
// Repair only the exact generated expression when the archive confirms it.
function quickFilters(raw:Dict,properties:Dict) {
  const result:QuickFilter[] = [];
  if (!object(raw.quick_filters)) return result;
  for (const [property_id,spec] of Object.entries(raw.quick_filters)) {
    const key = resolveField(properties,{property_id});
    if (!key || !object(spec)) continue;
    const kind = record(properties[key]).type;
    if (kind !== 'status' && kind !== 'select') continue;
    const condition = spec[kind];
    if (!object(condition)) continue;
    for (const operator of ['equals','does_not_equal']) {
      const values = condition[operator];
      if (Array.isArray(values) && values.length && values.every((x):x is string=>typeof x === 'string'))
        result.push({key,op:operator === 'equals'?'==':'!=',values});
    }
  }
  return result;
}
function fixQuickFilter(filter:unknown,quick:QuickFilter[]):unknown {
  if (object(filter)) return Object.fromEntries(Object.entries(filter).map(([key,v])=>[key,fixQuickFilter(v,quick)]));
  if (Array.isArray(filter)) return filter.map(v=>fixQuickFilter(v,quick));
  if (typeof filter !== 'string') return filter;
  const match = /^note\[("(?:[^"\\]|\\.)*")\]\s*(==|!=)\s*(\[.*\])$/.exec(filter);
  if (!match) return filter;
  const choice = quick.find(q=>q.key===JSON.parse(match[1]) && q.op===match[2] && JSON.stringify(q.values)===JSON.stringify(JSON.parse(match[3])));
  if (!choice) return filter;
  return {[choice.op==='=='?'or':'and']:choice.values.map(v=>'note['+JSON.stringify(choice.key)+'] '+choice.op+' '+JSON.stringify(v))};
}

function layoutFor(raw:Dict,properties:Dict,viewId:string):NotionLayout|undefined {
  if (raw.type === 'table') return;
  const c = record(raw.configuration);
  if (raw.type === 'chart') {
    if (c.chart_type === 'column') return; // The native column chart already has a live data binding.
    if (c.chart_type !== 'line') return;
    const x = resolveField(properties,c.x_axis), y = resolveField(properties,c.y_axis);
    const aggregate=string(record(c.y_axis).aggregator);
    if (!x || (!y && aggregate!=='count')) throw Error('折线图缺少可用的横轴或纵轴');
    const grouping=record(c.x_axis).group_by;
    const unit=object(grouping)?grouping.date_by ?? grouping.group_by:grouping;
    const period=unit==='year'||unit==='quarter'||unit==='month'||unit==='week'||unit==='day'?unit:undefined;
    return {sourceView:viewId,kind:'line',x,y,series:resolveField(properties,c.stack_by),
      period,xOrder:c.sort==='x_descending'?'descending':undefined,
      aggregate, caption:typeof c.caption === 'string' ? c.caption : undefined,
      labels:c.show_data_labels === true, fill:c.hide_line_fill_area !== true,
      min:typeof c.y_axis_min === 'number' ? c.y_axis_min : undefined, max:typeof c.y_axis_max === 'number' ? c.y_axis_max : undefined};
  }
  const kind = raw.type;
  if (kind==='calendar' || kind==='timeline') {
    const defaultDate=resolveField(properties,{property_id:c.date_property_id,property_name:c.date_property_name});
    const endDate=kind==='timeline'?resolveField(properties,{property_id:c.end_date_property_id,property_name:c.end_date_property_name}):undefined;
    if (!defaultDate || (!endDate && kind==='timeline' && (c.end_date_property_id || c.end_date_property_name)))
      throw Error('日历或时间线的日期字段不可用');
    if (kind==='calendar') return {sourceView:viewId,kind,defaultDate,
      zoom:c.view_range==='week'?'week':'month',weekends:c.show_weekends!==false};
    const {zoom_level,center_timestamp}=object(c.preference)?c.preference:{};
    return {sourceView:viewId,kind,defaultDate,endDate,showTable:c.show_table!==false,
      zoom:zoomLevels.find(x=>x===zoom_level)??'month',
      centerTimestamp:typeof center_timestamp==='number' && Number.isSafeInteger(center_timestamp)?center_timestamp:undefined};
  }
  if (kind !== 'gallery' && kind !== 'board' && kind !== 'list') return;
  const cover = object(c.cover) ? c.cover : {}, grouping = object(c.group_by) ? c.group_by : undefined;
  const group = resolveField(properties,grouping);
  const sort = object(grouping?.sort) ? grouping.sort.type : undefined;
  return {sourceView:viewId,kind,
    cover:cover.type === 'property' || cover.type === 'page_content_first' || cover.type === 'page_cover' ||
      cover.type === 'none' ? cover.type : kind === 'gallery' ? 'page_content_first' : 'none',
    coverProperty:resolveField(properties,cover), fit:c.cover_aspect === 'contain' ? 'contain' : 'cover',
    size:c.cover_size === 'small' || c.cover_size === 'large' ? c.cover_size : 'medium',
    compact:c.card_layout === 'compact',group,groupSort:sort === 'ascending' || sort === 'descending' ? sort : 'manual',
    hideEmpty:grouping?.hide_empty_groups === true,originalGroupMissing:!!grouping && !group};
}

// The archive also contains pages, people and file metadata. Only the manifest,
// data source schemas and view descriptors are needed. Never extract zip paths.
export function readNotionBackup(bytes:Uint8Array):RestorePlan {
  if (bytes.byteLength > 128 * 1024 * 1024) throw Error('来源包太大，请使用只含元数据的备份包');
  let size = 0;
  const keys = new Set<string>();
  const files = unzipSync(bytes,{filter:item => {
    if (!/^(?:manifest|(?:view|datasource)\/[0-9a-f-]{32,36})\.json$/i.test(item.name)) return false;
    size += item.originalSize;
    if (keys.has(item.name) || item.originalSize > 16*1024*1024 || size > 64*1024*1024 || keys.size >= 10000)
      throw Error('备份中有重复文件或元数据过大');
    keys.add(item.name);
    return true;
  }});
  return compileBackup(path => {
    const data = files[path + '.json'];
    if (!data) throw Error('缺少备份文件 ' + path);
    return JSON.parse(strFromU8(data)) as unknown;
  });
}

export function compileBackup(read:(path:string)=>unknown):RestorePlan {
  const m = record(read('manifest')), dbSources = record(m.databaseSources), paths = record(m.pagesAndDatabases);
  const views = record(m.views), converted = record(m.converted), original = new Map<string,Dict>();
  const differences = object(m.layoutDifferences) ? m.layoutDifferences : {};
  const plan:RestorePlan = {sources:Object.create(null) as RuleSources,files:new Map(),formulas:0,rollups:0,
    restored:{gallery:0,board:0,list:0,line:0,feed:0,calendar:0,timeline:0},warnings:[]};
  for (const value of new Set(Object.values(dbSources))) {
    const sid = id(value), path = localBasePath(paths[sid]), folder = path.slice(0,-5);
    const source = record(read('datasource/'+sid)), properties = record(source.properties);
    if (source.id && source.id !== sid) throw Error('数据源与清单不一致');
    original.set(sid,properties);
    const fields:Record<string,RuleProperty> = Object.create(null) as Record<string,RuleProperty>;
    for (const [name,property] of Object.entries(properties)) {
      const spec = ruleProperty(property);
      fields[name] = spec;
      if (spec.type === 'formula') plan.formulas++;
      if (spec.type === 'rollup') plan.rollups++;
    }
    plan.sources[sid] = {folder,name:folder.split('/').pop(),properties:fields};
  }
  for (const [db,ids] of Object.entries(views)) {
    id(db);
    const parent = id(dbSources[db] ?? db), path = localBasePath(paths[parent]);
    if (!Array.isArray(ids)) throw Error('视图清单不完整');
    for (const [index,rawId] of ids.entries()) {
      const viewId = id(rawId), item = converted[viewId];
      let info:RestoreView;
      if (!item) {
        const missing = record(differences[viewId]);
        if (!Array.isArray(missing.reason) || !missing.reason.some(r => typeof r === 'string' && /feed/i.test(r))) {
          plan.warnings.push(path+' · 视图缺少原始配置'); continue;
        }
        const all = record(converted['all:'+parent]);
        const dates = Object.entries(plan.sources[parent].properties).filter(([,f]) => f.type === 'date');
        info = {name:string(missing.name),sid:parent,index,duplicateFrom:string(all.name),
          layout:{kind:'feed',sourceView:viewId,defaultDate:dates.length === 1 ? dates[0][0] : undefined}};
      } else {
        const itemInfo = record(item), sid = id(itemInfo.sid), props = original.get(sid);
        const raw = record(read('view/'+viewId));
        if (!props || itemInfo.db !== db || raw.data_source_id !== sid || raw.id !== viewId) throw Error('视图来源与清单不一致');
        const layout = layoutFor(raw,props,viewId);
        const quick = quickFilters(raw,props);
        if (!layout && !quick.length) continue;
        info = {sid,name:string(itemInfo.name),index,layout,quick};
        if (layout?.originalGroupMissing) plan.warnings.push(path+' · '+info.name+' 的原分组字段缺失');
      }
      if (info.layout) {
        info.layout.database = path;
        plan.restored[info.layout.kind]++;
      }
      const bucket = plan.files.get(path) ?? [];
      bucket.push(info);
      plan.files.set(path,bucket);
    }
  }
  return plan;
}

export function mergeLocalRules(existing:string|undefined, plan:RestorePlan) {
  if (existing === undefined) return JSON.stringify({version:1,autoRefresh:true,sources:plan.sources},null,2)+'\n';
  const config = readRuleDocument(existing);
  let changed = false;
  for (const [key,source] of Object.entries(plan.sources)) {
    if (!Object.hasOwn(config.sources,key)) {config.sources[key] = source; changed = true; continue;}
    const live = config.sources[key];
    if (live.folder !== undefined && live.folder !== source.folder) throw Error('同一数据源已绑定其他目录');
    if (!live.folder) {live.folder = source.folder; changed = true;}
    for (const [name,spec] of Object.entries(source.properties)) {
      if (!Object.hasOwn(live.properties,name)) {live.properties[name] = spec; changed = true;}
      else if (spec.type==='number' && spec.numberFormat && live.properties[name].type==='number' && !live.properties[name].numberFormat) {
        live.properties[name].numberFormat=spec.numberFormat;
        changed=true;
      }
    }
  }
  if (config.autoRefresh === undefined) {config.autoRefresh = true; changed = true;}
  return changed ? JSON.stringify(config,null,2)+'\n' : existing;
}

export function patchBaseLayout(input:string,items:RestoreView[]) {
  const doc = parseDocument(input);
  const seq = doc.get('views',true);
  if (doc.errors.length || !isSeq(seq)) throw Error('无法读取数据库视图');
  let changed = 0, filters = 0;
  for (const item of items) {
    const layout = item.layout;
    const exists = layout && seq.items.some(v => isMap(v) && v.getIn(['nebulaLayout','sourceView']) === layout.sourceView);
    if (exists && !item.quick?.length) continue;
    const matches = seq.items.filter(v => isMap(v) && v.get('name') === (item.duplicateFrom ?? item.name));
    const original = matches[0];
    if (matches.length !== 1 || !isMap(original) || original.getIn(['nebulaRecords','defaults','nf_source_collection']) !== item.sid)
      throw Error('本地视图已改名或数据源已变化 · '+ item.name);
    if (item.quick?.length && original.has('filters')) {
      const before = record(original.toJSON()).filters;
      const after = fixQuickFilter(before,item.quick);
      if (JSON.stringify(before)!==JSON.stringify(after)) {original.set('filters',doc.createNode(after));filters++;}
    }
    if (!layout || exists) continue;
    const view = item.duplicateFrom ? original.clone() : original;
    if (item.duplicateFrom) {
      if (seq.items.some(v => isMap(v) && v.get('name') === item.name)) throw Error('已存在同名动态视图');
      view.set('name',item.name);
      view.delete('groupBy');
      if (!view.has('sort')) view.set('sort',doc.createNode([{property:layout.defaultDate ? 'note.'+layout.defaultDate : 'file.mtime',direction:'DESC'}]));
      seq.items.splice(item.index,0,view);
    } else if (view.get('type') !== 'table' || view.has('nebulaLayout')) {
      // Never replace a local custom view with an old snapshot's layout.
      continue;
    }
    view.set('type','nebula-'+layout.kind);
    view.set('nebulaLayout',doc.createNode(layout));
    changed++;
  }
  return {text:changed || filters ? doc.toString({lineWidth:0}) : input,changed,filters};
}
