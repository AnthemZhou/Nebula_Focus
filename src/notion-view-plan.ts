import {isMap,isSeq,parseDocument,stringify} from 'yaml';
import {configId} from './config-id';
import {object,safePath} from './record-rules';
import type {LayoutKind,NotionLayout} from './notion-import-layout';
import {asText,naked,strings} from './notion-view-model';

export const registeredLayouts:Record<LayoutKind,[string,string]>={
  gallery:['画廊','gallery-horizontal-end'],board:['看板','columns-3'],list:['列表','list'],
  calendar:['日历','calendar-days'],timeline:['时间线','chart-no-axes-gantt'],feed:['动态','newspaper'],line:['折线图','chart-line'],
};
export const viewKinds={table:['表格','table-2'],...registeredLayouts};
export type NewLayout=keyof typeof viewKinds;
export type NewView={index:number;name:string;kind:NewLayout;key?:string;second?:string;cover?:NotionLayout['cover']};
type Dict=Record<string,unknown>;
const record=(value:unknown):Dict=>object(value)?value:{};
const shared=['order','sort','filters','limit','titleProperty','dateProperties','numberProperties','tagProperties','attachmentProperties','nebulaTable','nebulaRecords',
  'nebulaAllowCreate','nebulaScopeNote','nebulaRowMode','nebulaSource'];
const column=(key:string)=>/^(?:file|formula)\./.test(key)?key:'note.'+key;
const foldName=(s:string)=>s.normalize('NFKC').toLocaleLowerCase().trim();
function baseDocument(text:string) {
  const doc=parseDocument(text,{uniqueKeys:true});
  const seq=doc.get('views',true);
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents) || !isSeq(seq) ||
      !seq.items.length || !seq.items.every(isMap) || !seq.range)
    throw Error('需要一个至少已有一个视图的有效数据库');
  const data=doc.toJS({maxAliasCount:30}) as {views:Dict[]};
  return {seq,data};
}

export function viewSources(text:string) {
  const {data}=baseDocument(text);
  return data.views.map((view,index)=>{
    const table=record(view.nebulaTable),records=record(view.nebulaRecords??record(data).nebulaRecords),fields=record(records.fields);
    const title=naked(asText(table.titleProperty)??asText(view.titleProperty)??'file.name');
    const types=new Map<string,string>(),declared=new Map<string,string>();
    for (const [property,kind] of [['dateProperties','date'],['numberProperties','number'],['tagProperties','select'],['attachmentProperties','attachment']])
      for (const key of strings(view[property])) declared.set(naked(key),kind);
    const sourceLayout=record(view.nebulaLayout);
    const add=(key:string,type:string)=>{
      if (!key || key.startsWith('nf_') || key===table.titleColumn || key.startsWith('formula.Nebula标题_')) return;
      if (!types.has(key)) types.set(key,type);
    };
    for (const key of [title,...strings(view.order).map(naked),...Object.keys(fields),...declared.keys()]) {
      const field=record(fields[key]);
      add(key,asText(field.type)??declared.get(key)??'unknown');
    }
    for (const key of ['file.ctime','file.mtime']) add(key,'date');
    const group=naked(asText(view.nfGroup)??asText(record(view.groupBy).property)??asText(sourceLayout.group)??'');
    const date=naked(asText(view.nfDate)??asText(sourceLayout.defaultDate)??'');
    return {index,name:asText(view.name)??'视图 '+(index+1),group,date,types,
      managed:!!asText(records.folder) && !!asText(record(records.defaults).nf_source_collection),
      filtered:!!view.filters || !!record(data).filters,sorted:!!view.sort};
  });
}
export type ViewSource=ReturnType<typeof viewSources>[number];
export function availableName(sources:ViewSource[],type:NewLayout) {
  const taken=new Set(sources.map(view=>foldName(view.name))),root=viewKinds[type][0];
  for (let n=1;;n++) {
    const name=n===1?root:root+' '+n;
    if (!taken.has(foldName(name))) return name;
  }
}

/** Append one view at a YAML sequence boundary. Re-parse the whole file,
 * asserting both old and new data. Original text, comments and directives
 * outside the insertion point stay byte-for-byte intact. */
function append(text:string,value:Dict) {
  const {seq,data}=baseDocument(text);
  const [start,end]=seq.range!;
  let output:string;
  if (seq.flow) {
    const last=text.lastIndexOf(']',end-1);
    if (last<=start || text[last]!==']') throw Error('无法定位视图列表');
    const before=text.slice(0,last);
    const separator=before.trimEnd().endsWith(',')?'':',';
    output=before+separator+JSON.stringify(value)+text.slice(last);
  } else {
    const indent=text.slice(text.lastIndexOf('\n',start-1)+1,start);
    if (indent.trim() || text[start]!=='-') throw Error('无法识别原视图缩进');
    const newline=text.includes('\r\n')?'\r\n':'\n';
    const lines=stringify([value],{aliasDuplicateObjects:false,lineWidth:0}).trimEnd()
      .split('\n').map(line=>indent+line).join(newline);
    const before=text.slice(0,end);
    output=before+(before.endsWith('\n')?'':newline)+lines+newline+text.slice(end);
  }
  data.views.push(value);
  if (JSON.stringify(data)!==JSON.stringify(baseDocument(output).data))
    throw Error('无法完整保留原视图设置，未写入');
  return output;
}

export function planView(text:string,path:string,sources:ViewSource[],request:NewView) {
  safePath(path);
  const {index,kind,key,second}=request,name=request.name.trim();
  const source=sources[index];
  if (!source || !Number.isInteger(index) || !Object.hasOwn(viewKinds,kind) || !path.endsWith('.base')) throw Error('请选择原视图和布局');
  if (!name || name.length>100 || /[\r\n#^[\]|]/.test(name)) throw Error('请输入 1 到 100 字的视图名称，不含链接符号');
  if (sources.some(view=>foldName(view.name)===foldName(name))) throw Error('该数据库已有同名视图');
  if (key && !source.types.has(key) || second && !source.types.has(second)) throw Error('请选择原视图中的属性');
  const {data}=baseDocument(text),original=data.views[index];
  if (!original || (asText(original.name)??'视图 '+(index+1))!==source.name) throw Error('原视图已变化');
  const view:Dict={type:kind==='table'?'table':'nebula-'+kind,name};
  for (const key of shared) if (Object.hasOwn(original,key)) view[key]=original[key];
  if (!view.nebulaRecords && object(record(data).nebulaRecords)) view.nebulaRecords=record(data).nebulaRecords;
  if (kind==='table') {
    if (original.columnSize) view.columnSize=original.columnSize;
    if (original.groupBy) view.groupBy=original.groupBy;
  } else {
    const layout:NotionLayout={kind,sourceView:configId()};
    if (source.managed) layout.database=path;
    if (kind==='board' || kind==='list' || kind==='gallery') {
      if (key) {
        layout.group=key;
        layout.groupSort='manual';
        view.groupBy={property:column(key),direction:'ASC'};
      }
      if (kind==='board') layout.cover='none';
      if (kind==='gallery') {
        layout.cover=request.cover??'page_content_first';
        if (layout.cover==='property') {
          if (!second) throw Error('请选择封面字段');
          layout.coverProperty=second;
        }
      }
    } else if (kind==='line') {
      if (!key) throw Error('请选择横轴');
      layout.x=key;
      layout.aggregate=second?'sum':'count';
      if (second) layout.y=second;
    } else {
      if (!key) throw Error('请选择日期字段');
      layout.defaultDate=key;
      if (kind==='timeline' && second) {
        if (second===key) throw Error('同一个日期区间只需选择开始字段');
        layout.endDate=second;
      }
      if (kind!=='feed') layout.zoom='month';
    }
    view.nebulaLayout=layout;
  }
  return append(text,view);
}
