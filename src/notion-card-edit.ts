import {fitMobileSheet} from './mobile-sheet';
import {Modal,Notice,type App} from 'obsidian';
import {revision} from './record-revision';
import {datePoint,editableInterval} from './record-date';
import {calendarInput} from './notion-calendar';
import {object,writableKey} from './record-rules';
import type {RecordService} from './record-api';
import {asText,strings,type CardField} from './notion-view-model';
import {computed} from './notion-rule-model';
import {choices,relations} from './notion-card-choices';
import type {loadRuleWorkspace} from './notion-rule-workspace';

type Workspace=Awaited<ReturnType<typeof loadRuleWorkspace>>;
export type CardActions={service:()=>RecordService;view:string;schemaText?:string};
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
      return (raw==null || raw==='' || datePoint(raw)) && editableInterval(raw,values.nf_date_ranges,key)!==false;
    case 'select':return !!field.options?.length && (raw==null || raw==='' || typeof raw==='string' && field.options.includes(raw));
    case 'multi-select':return !!field.options?.length && (raw==null || Array.isArray(raw) && raw.every(v=>typeof v==='string' && field.options!.includes(v)));
    default:return false;
  }
}

function input(app:App,host:HTMLElement,key:string,field:CardField,raw:unknown,workspace:Workspace|null,path:string):Input {
  if (field.type==='date' || field.type==='datetime') return calendarInput(host,key,raw);
  if (field.type==='relation') return relations(app,host,workspace!,path,field,key,raw);
  if (field.type==='multi-select' || field.type==='select') {
    const single=field.type==='select';
    const active=single?strings([raw]):strings(raw);
    const picker=choices(host,[...new Set(field.options)].map(id=>({id,name:id})),active,key,field);
    return {get:()=>{
      const ids=picker.get();
      if (!ids.length && !active.length) return raw;
      return single?(ids[0] ?? null):ids;
    },focus:picker.focus};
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
  const box=host.createEl('input',{type:'number',attr:{'aria-label':key}});
  box.step='any';box.inputMode='decimal';
  box.value=typeof raw==='number'?String(raw):asText(raw) ?? '';
  return {get:()=>{
    if (!box.validity.valid) throw Error('请输入有效数字');
    return !box.value?null:box.valueAsNumber;
  },focus:()=>box.focus()};
}

export class CardEdit extends Modal {
  private releaseSheet?: () => void;
  private closed=false;
  constructor(app:App,private actions:CardActions,private database:string,private path:string,private text:string,
    private key:string,private field:CardField,private raw:unknown,private workspace:Workspace|null) {super(app);}
  onOpen() {
    this.releaseSheet = fitMobileSheet(this.contentEl);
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
        const expectedSchemaRevision=this.actions.schemaText===undefined?undefined:await revision(this.actions.schemaText);
        if (this.closed) return;
        const result=await this.actions.service().handle({action:'update',database:this.database,view:this.actions.view,
          path:this.path,expectedRevision,...expectedSchemaRevision?{expectedSchemaRevision}:{},properties:{[this.key]:next}});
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
  onClose() {
    this.releaseSheet?.();
    this.closed=true;this.contentEl.empty();
  }
}
