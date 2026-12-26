import type {TFile} from 'obsidian';
import {isMap, isSeq, parseDocument} from 'yaml';
import type {RuleProperty,RuleSources} from './notion-rule-model';
import {sourceFolder} from './notion-rule-workspace';
import {writableKey} from './record-rules';

const kinds={number:'数字',rich_text:'文本',date:'日期',checkbox:'复选框',select:'单选',multi_select:'多选',relation:'关联',files:'附件'};
const formats={number:'数字',number_with_commas:'千位分隔',percent:'百分比',yuan:'人民币',dollar:'美元',euro:'欧元',yen:'日元'};
export type InputField = {name:string;spec:RuleProperty;options?:string[];targetFolder?:string};
export function inputField(rules:TFile,sources:RuleSources,name:string,type:string,setting:string):InputField {
  if (!Object.hasOwn(kinds,type) || !writableKey(name)) throw Error('请选择有效的字段类型及名称');
  const spec:RuleProperty={type};
  if (type==='number') {
    if (!Object.hasOwn(formats,setting)) throw Error('请选择数字格式');
    spec.numberFormat=setting;
  }
  if (type==='relation') {
    const targetFolder=sourceFolder(rules,sources,setting);
    if (!targetFolder) throw Error('请指定同一规则文件中的目标数据库');
    spec.relation={data_source_id:setting};
    return {name,spec,targetFolder};
  }
  if (type==='select' || type==='multi_select') {
    const options=setting.split(/[，,\n]/u).map(v=>v.trim()).filter(Boolean);
    if (!options.length || options.length>100 || options.some(o=>o.length>100 || /[\r\n]/.test(o)) ||
      new Set(options).size!==options.length) throw Error('请填写 1 至 100 个不同的选项');
    return {name,spec,options};
  }
  return {name,spec};
}

// A schema is shared by the tabs for this source only. Keep card and other
// table layouts intact and append the display column to the chosen table.
export function inputFieldPlan(text:string,index:number,source:string,folder:string,field:InputField) {
  const {spec,name,options,targetFolder}=field;
  const doc=parseDocument(text);
  const views=doc.get('views',true);
  if (doc.errors.length || !isSeq(views)) throw Error('数据库视图格式无效');
  const type=spec.type==='multi_select'?'multi-select':spec.type==='rich_text'?'text':spec.type==='files'?'attachment':spec.type;
  const tones=['blue','green','yellow','gray','orange','purple','pink','brown','red'];
  const definition={type,...(options?{options,optionColors:Object.fromEntries(options.map((o,i)=>[o,tones[i%tones.length]]))}:{}),
    ...(spec.relation?{targetCollection:spec.relation.data_source_id,targetFolder}:{})};
  let added=false;
  for (const [i,view] of views.items.entries()) {
    if (!isMap(view) || view.getIn(['nebulaRecords','defaults','nf_source_collection'])!==source ||
        view.getIn(['nebulaRecords','folder'])!==folder) continue;
    const route=['nebulaRecords','fields',name];
    if (view.hasIn(route)) throw Error('当前数据库中已有同名属性');
    view.setIn(route,doc.createNode(definition));
    if (options && view.has('nebulaTable')) view.setIn(['nebulaTable','tags',name],type==='select'?'single':'multi');
    const append=(path:string[])=>{
      if (!view.hasIn(path)) view.setIn(path,doc.createNode([]));
      const items=view.getIn(path,true);
      if (!isSeq(items) || items.anchor) throw Error('视图列设置无法安全修改');
      if (!items.items.some((item,j)=>items.get(j)===name || items.get(j)==='note.'+name)) items.add(name);
    };
    if (type==='number') append(['numberProperties']);
    if (type==='date') append(['dateProperties']);
    if (type==='attachment' && view.has('nebulaTable')) append(['nebulaTable','attachments']);
    if (i!==index || view.get('type')!=='table') continue;
    const order=view.get('order',true);
    if (!isSeq(order) || order.anchor || order.items.some((item,j)=>order.get(j)===name || order.get(j)==='note.'+name))
      throw Error('视图列已存在或无法安全修改');
    order.add('note.'+name);added=true;
  }
  if (!added) throw Error('请打开所属数据库的表格视图');
  const next=doc.toString({lineWidth:0});
  const parsed=parseDocument(next);
  if (parsed.errors.length || JSON.stringify(parsed.toJS())!==JSON.stringify(doc.toJS())) throw Error('视图列校验失败');
  return next;
}

export function inputFieldForm(el:HTMLElement,rules:TFile,sources:RuleSources,source:string,save:(field:InputField)=>Promise<void>) {
  const form=el.createEl('details',{cls:'nf-field-add'});
  form.createEl('summary',{text:'添加普通属性或关联'});
  const box=form.createDiv({cls:'nf-field-inputs'});
  const input=box.createEl('input',{type:'text',placeholder:'属性名称',attr:{'aria-label':'属性名称',maxlength:'100'}});
  const kind=box.createEl('select',{attr:{'aria-label':'属性类型'}});
  for (const [value,text] of Object.entries(kinds)) kind.createEl('option',{text,value});
  const options=box.createDiv();
  const create=box.createEl('button',{text:'添加属性'});
  const error=form.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
  let setting:HTMLInputElement|HTMLSelectElement|undefined;
  const update=()=>{
    const type=kind.value;
    options.empty();error.empty();setting=undefined;
    if (type==='relation') {
      const select=setting=options.createEl('select',{attr:{'aria-label':'关联数据库'}});
      select.createEl('option',{value:'',text:'选择关联数据库'});
      const labels=Object.values(sources).map(s=>s.name);
      for (const [value,db] of Object.entries(sources)) {
        const title=db.name && labels.filter(name=>name===db.name).length===1?db.name:db.folder ?? db.name;
        select.createEl('option',{text:(title || '未命名数据库')+(source===value?'（本表）':''),value});
      }
      options.createEl('p',{cls:'setting-item-description',text:'添加单向关联后，填入目标记录的笔记链接，再通过「添加汇总」选择要统计的属性。'});
    } else if (type==='number') {
      const select=setting=options.createEl('select',{attr:{'aria-label':'数字格式'}});
      for (const [value,text] of Object.entries(formats)) select.createEl('option',{text,value});
    } else if (type==='select' || type==='multi_select') {
      setting=options.createEl('input',{type:'text',placeholder:'多个选项用逗号分隔',attr:{'aria-label':'选项'}});
    }
    options.hidden=!setting;
  };
  update();kind.onchange=update;
  create.onclick=async()=>{
    if (create.disabled) return;
    create.disabled=true;
    try {await save(inputField(rules,sources,input.value.trim(),kind.value,setting?.value ?? ''));}
    catch (e) {error.setText(e instanceof Error?e.message:'未能添加属性');create.disabled=false;}
  };
}
