import {Modal,Notice,type App} from 'obsidian';
import {revision} from './record-revision';
import {object,writableKey} from './record-rules';
import type {RecordService} from './record-api';
import {asText,strings,type CardField} from './notion-view-model';
import {computed} from './notion-rule-model';
import {resolveRuleLink,type loadRuleWorkspace} from './notion-rule-workspace';

type Workspace=Awaited<ReturnType<typeof loadRuleWorkspace>>;
export type CardActions={service:()=>RecordService;view:string};
type Item={id:string;name:string;description?:string};
type Input={get:()=>unknown;focus:()=>void};

// Only offer edits the active database schema can represent without dropping
// any part of a range, incomplete import, or unresolved relation.
export function canEditCardValue(key:string,field:CardField|undefined,values:Record<string,unknown>,workspace:Workspace|null,path:string) {
  const row=workspace?.rows.get(path),spec=row && workspace?.sources[row.source]?.properties[key];
  if (!field || field.readOnly || !writableKey(key) || spec && (computed(spec.type) || spec.type==='title') ||
    strings(values.nf_unavailable_fields).includes(key)) return false;
  const raw=values[key];
  switch(field.type) {
    case 'relation': return !!row && !!field.targetCollection && !!field.targetFolder &&
      field.targetCollection===spec?.relation?.data_source_id && !!workspace?.sources[field.targetCollection];
    case 'number': return raw==null || typeof raw==='number';
    case 'text': return raw==null || typeof raw==='string';
    case 'checkbox': return raw==null || typeof raw==='boolean';
    case 'date':case 'datetime':
      if (object(values.nf_date_ranges) && Object.hasOwn(values.nf_date_ranges,key)) return false;
      return raw==null || typeof raw==='string' && /^\d{4}-\d\d-\d\d$/.test(raw);
    case 'select':return !!field.options?.length && (raw==null || typeof raw==='string' && field.options.includes(raw));
    case 'multi-select':return !!field.options?.length && (raw==null || Array.isArray(raw) && raw.every(v=>typeof v==='string' && field.options!.includes(v)));
    default:return false;
  }
}

function choices(host:HTMLElement,items:Item[],active:string[],label:string,searchable:boolean) {
  const selected=new Set(active);
  const search=searchable ? host.createEl('input',{type:'search',placeholder:'搜索关联记录',attr:{'aria-label':'搜索关联记录'}}):undefined;
  const count=host.createDiv({cls:'nf-choice-summary',attr:{'aria-live':'polite'}});
  const list=host.createDiv({cls:'nf-choice-list',attr:{role:'group','aria-label':label}});
  const update=()=>count.setText('已选 '+String(selected.size)+' 项');
  const draw=()=>{
    list.empty();
    const query=search?.value.trim().toLocaleLowerCase();
    const visible=query ? items.filter(item=>(item.name+' '+(item.description ?? '')).toLocaleLowerCase().includes(query)):items;
    const ordered=[...visible.filter(v=>selected.has(v.id)),...visible.filter(v=>!selected.has(v.id))];
    if (!ordered.length) list.setText(query?'没有匹配记录':'目标数据库中暂无记录');
    let start=0;
    const append=()=>{
      for (const item of ordered.slice(start,start+60)) {
        const row=list.createEl('label',{cls:'nf-choice-row'});
        const box=row.createEl('input',{type:'checkbox'});
        box.checked=selected.has(item.id);
        box.onchange=()=>{if (box.checked) selected.add(item.id);else selected.delete(item.id);update();};
        const title=row.createSpan({text:item.name});
        if (item.description) title.createEl('small',{text:item.description});
      }
      start+=60;
      if (start<ordered.length) {
        const more=list.createEl('button',{text:'显示更多'});
        more.onclick=()=>{more.remove();append();};
      }
    };
    append();
    list.scrollTop=0;
  };
  if (search) search.oninput=draw;
  update();draw();
  return {get:()=>[...selected],focus:()=>search?.focus()};
}

function relations(app:App,host:HTMLElement,workspace:Workspace,path:string,field:CardField,key:string,raw:unknown):Input {
  const target=field.targetCollection!,schema=workspace.sources[target].properties;
  const nameKey=Object.keys(schema).find(k=>schema[k].type==='title');
  const items=new Map<string,Item>(),links=new Map<string,string>();
  for (const row of workspace.rows.values()) {
    if (row.source!==target || !row.key.startsWith(field.targetFolder!+'/') || /[[\]|#\r\n]/.test(row.key)) continue;
    const name=(nameKey && asText(row.properties[nameKey])) || strings(row.properties.aliases)[0] ||
      asText(row.properties.title) || row.key.split('/').pop()!.replace(/\.md$/i,'');
    items.set(row.key,{id:row.key,name});
  }
  const counts=new Map<string,number>();
  for (const item of items.values()) counts.set(item.name,(counts.get(item.name) ?? 0)+1);
  for (const item of items.values()) if (counts.get(item.name)!>1) item.description=item.id;
  const row=workspace.rows.get(path)!;
  for (const ref of raw==null || raw===''?[]:Array.isArray(raw)?raw:[raw]) {
    const id=typeof ref==='string' && resolveRuleLink(app,ref,row);
    if (!id || !items.has(id) || links.has(id)) throw Error('原关联有缺失或重复，已保留原值。请打开笔记核对后再修改。');
    links.set(id,ref);
  }
  const picker=choices(host,[...items.values()].sort((a,b)=>a.name.localeCompare(b.name)),[...links.keys()],key,true);
  return {focus:picker.focus,get:()=>picker.get().map(id=>{
    const name=items.get(id)!.name.replace(/[[\]|\r\n]/g,' ').trim();
    return links.get(id) ?? '[['+id.slice(0,-3)+(name?'|'+name:'')+']]';
  })};
}

function input(app:App,host:HTMLElement,key:string,field:CardField,raw:unknown,workspace:Workspace|null,path:string):Input {
  if (field.type==='relation') return relations(app,host,workspace!,path,field,key,raw);
  if (field.type==='multi-select') return choices(host,field.options!.map(id=>({id,name:id})),strings(raw),key,false);
  if (field.type==='select') {
    const select=host.createEl('select',{attr:{'aria-label':key}});
    select.createEl('option',{value:'',text:'未选择'});
    for (const name of field.options!) select.createEl('option',{value:name,text:name});
    select.value=asText(raw) ?? '';
    return {get:()=>select.value || null,focus:()=>select.focus()};
  }
  if (field.type==='checkbox') {
    const row=host.createEl('label',{cls:'nf-choice-row'});
    const check=row.createEl('input',{type:'checkbox'});
    check.checked=raw===true;row.createSpan({text:key});
    return {get:()=>check.checked,focus:()=>check.focus()};
  }
  if (field.type==='text') {
    const area=host.createEl('textarea',{attr:{'aria-label':key,rows:'4'}});
    area.value=asText(raw) ?? '';
    return {get:()=>area.value || null,focus:()=>area.focus()};
  }
  const numeric=field.type==='number';
  const box=host.createEl('input',{type:numeric?'number':'date',attr:{'aria-label':key}});
  if (numeric) {box.step='any';box.inputMode='decimal';}
  box.value=typeof raw==='number'?String(raw):asText(raw) ?? '';
  return {get:()=>{
    if (!box.validity.valid) throw Error(numeric?'请输入有效数字':'请输入有效日期');
    return !box.value?null:numeric?box.valueAsNumber:box.value;
  },focus:()=>box.focus()};
}

export class CardEdit extends Modal {
  private closed=false;
  constructor(app:App,private actions:CardActions,private database:string,private path:string,private text:string,
    private key:string,private field:CardField,private raw:unknown,private workspace:Workspace|null) {super(app);}
  onOpen() {
    const host=this.contentEl.createDiv({cls:'nf-card-edit'});
    this.setTitle('编辑属性 · '+this.key);
    let value:Input;
    try {value=input(this.app,host,this.key,this.field,this.raw,this.workspace,this.path);}
    catch (e) {host.setText(e instanceof Error?e.message:'无法读取属性');return;}
    const error=host.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
    const buttons=host.createDiv({cls:'modal-button-container'});
    const cancel=buttons.createEl('button',{text:'取消'});
    cancel.onclick=()=>this.close();
    const save=buttons.createEl('button',{text:'保存',cls:'mod-cta'});
    const finish=async()=>{
      if (save.disabled || this.closed) return;
      save.disabled=cancel.disabled=true;
      try {
        const next=value.get();
        if (JSON.stringify(next)===JSON.stringify(this.raw) || next===null && this.raw==null) {this.close();return;}
        const expectedRevision=await revision(this.text);
        if (this.closed) return;
        const result=await this.actions.service().handle({action:'update',database:this.database,view:this.actions.view,
          path:this.path,expectedRevision,properties:{[this.key]:next}});
        if (!result.ok) throw Error(result.error.message);
        if (!this.closed) this.close();
        if (object(result.result) && result.result.matchesView===false) new Notice('修改已保存，记录已移出当前筛选范围');
      } catch (e) {
        error.setText(e instanceof Error?e.message:'保存失败');
        save.disabled=cancel.disabled=false;
      }
    };
    save.onclick=()=>void finish();
    value.focus();
  }
  onClose() {this.closed=true;this.contentEl.empty();}
}
