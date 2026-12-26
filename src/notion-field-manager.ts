import {fitMobileSheet} from './mobile-sheet';
import {Modal, Notice, parseYaml, type App, type Plugin, type TFile} from 'obsidian';
import {inputFieldForm,inputFieldPlan} from './notion-base-fields';
import {planColumns} from './assistant-columns';
import {object, writableKey} from './record-rules';
import {computed, type RuleProperty, type RuleSources} from './notion-rule-model';
import {findRules, loadRuleWorkspace, readRuleDocument, ruleFiles, sourceFolder} from './notion-rule-workspace';
import {FormulaEditor, RollupEditor, validateDependencies, withRollup, type NewCalculation} from './notion-formula-editor';
import type {RecordService} from './record-api';

type Table = {file:TFile; text:string; index:number; view:Record<string,unknown>};
type Target = {source:string; label:string; table?:Table};
type Queue = () => RecordService;

function viewSource(view:Record<string,unknown>) {
  const options=view.nebulaRecords;
  if (!object(options) || !object(options.defaults)) return;
  const source=options.defaults.nf_source_collection;
  return typeof source==='string'?source:undefined;
}

export function calculationTargets(file:TFile,text:string,sources:RuleSources) {
  const data:unknown=parseYaml(text);
  if (!object(data)||!Array.isArray(data.views)) throw Error('无法读取数据库视图');
  const list:Target[]=[];
  data.views.forEach((view:unknown,index:number)=>{
    if (!object(view)) return;
    const source=viewSource(view);
    if (!source || !Object.hasOwn(sources,source)) return;
    const label=typeof view.name==='string' ? view.name : sources[source].name ?? file.basename;
    const table=view.type==='table' && Array.isArray(view.order) && view.order.length ? {file,text,index,view} : undefined;
    list.push({source,label,table});
  });
  return list;
}

function checkName(sources:RuleSources,source:string,name:string) {
  if (!writableKey(name) || name.trim()!==name || name.length>100 ||
    /^(?:note\.|aliases$|cssclasses$|tags$|nf_|file\.|formula\.)|[\r\n\t\u202a-\u202e\u2066-\u2069]/iu.test(name))
    throw Error('请使用普通笔记属性名，避免保留字段');
  const schema=sources[source]?.properties;
  if (!schema || Object.keys(schema).some(k=>k.toLowerCase()===name.toLowerCase())) throw Error('属性已存在或数据库已变化');
}

// Add the column first, then publish the rule. No result can be materialized
// until both changes have passed their independent concurrency checks.
export async function addCalculation(app:App,rules:TFile,target:Target,name:string,spec:RuleProperty) {
  const {source,table}=target;
  if (table && viewSource(table.view)!==source) throw Error('视图与规则来源不一致');
  if (!computed(spec.type)) throw Error('请选择公式或汇总');
  return addLocalProperty(app,rules,source,name,spec,table && {...table,
    next:()=>planColumns(table.text,table.index,table.view,null,{action:'addColumn',column:name}).result});
}

export async function addLocalProperty(app:App,rules:TFile,source:string,name:string,spec:RuleProperty,
  table?:{file:TFile;text:string;next:()=>string;targetFolder?:string}) {
  const config=readRuleDocument(await app.vault.read(rules));
  checkName(config.sources,source,name);
  const folder=sourceFolder(rules,config.sources,source);
  if (!folder) throw Error('数据库目录无效');
  const verify=()=>{
    for (const note of ruleFiles(app,rules)) {
      if (!note.path.startsWith(folder+'/')) continue;
      const cache=app.metadataCache.getFileCache(note);
      if (!cache) throw Error('请等待笔记索引完成');
      const props=cache.frontmatter;
      if (props?.nf_source_collection===source && Object.keys(props).some(key=>key.toLowerCase()===name.toLowerCase()))
        throw Error('记录里已有同名属性，请更换名称');
    }
  };
  verify();
  const plan=(sources:RuleSources)=>{
    checkName(sources,source,name);
    const db=sources[source];
    const next={...sources,[source]:{...db,properties:{...db.properties,[name]:spec}}};
    if (table && ['select','multi_select','rich_text','number','checkbox','date','files'].includes(spec.type)) return next;
    if (table && spec.type==='relation' && spec.relation && table.targetFolder) {
      if (sourceFolder(rules,sources,spec.relation.data_source_id)!==table.targetFolder)
        throw Error('关联目标已改变，请重新打开数据库');
      return next;
    }
    if (spec.type==='rollup' && spec.rollup) return withRollup(next,source,name,spec.rollup);
    if (spec.type!=='formula'||!spec.formula?.expression) throw Error('请选择公式或汇总');
    validateDependencies(next,source,name);
    return next;
  };
  plan(config.sources);
  let updated:string|undefined;
  if (table) {
    if (findRules(app,table.file.path)!==rules) throw Error('视图与规则来源不一致');
    const next=table.next();
    await app.vault.process(table.file,text=>{
      if (text!==table.text || findRules(app,table.file.path)!==rules) throw Error('视图已变化，请重新打开');
      return next;
    });
    updated=next;
  }
  try {
    await app.vault.process(rules,text=>{
      const live=readRuleDocument(text);
      if (sourceFolder(rules,live.sources,source)!==folder || JSON.stringify(live.sources[source])!==JSON.stringify(config.sources[source]))
        throw Error('规则已变化，请重新打开');
      verify();
      live.sources=plan(live.sources);
      return JSON.stringify(live,null,2)+'\n';
    });
  } catch (error) {
    if (table && updated!==undefined) {
      try {
        await app.vault.process(table.file,text=>{
          if (text!==updated) throw Error('changed');
          return table.text;
        });
      } catch {throw Error('规则未保存。视图有并发修改，请核对刚添加的显示列。');}
    }
    throw error;
  }
}

class FieldManager extends Modal {
  private releaseSheet?: () => void;
  private closed=false;
  constructor(app:App,private file:TFile,private rules:TFile,private queue:Queue) {super(app);}
  onClose() {
    this.releaseSheet?.();
    this.closed=true;this.contentEl.empty();
  }
  async onOpen() {
    this.releaseSheet = fitMobileSheet(this.contentEl);
    this.setTitle('管理公式与汇总');
    const host=this.contentEl;
    host.addClass('nf-field-manager');
    try {
      const workspace=await loadRuleWorkspace(this.app,this.rules);
      const {sources,rows}=workspace;
      const current=rows.get(this.file.path);
      const targets:Target[]=this.file.extension==='base' ?
        calculationTargets(this.file,await this.app.vault.read(this.file),sources) :
        current ? [{source:current.source,label:sources[current.source].name ?? this.file.basename}] : [];
      const config=readRuleDocument(await this.app.vault.read(this.rules));
      if (this.closed) return;
      if (!targets.length) throw Error('请打开含本地规则的数据库或记录');
      const choice=host.createEl('select',{attr:{'aria-label':'选择数据库视图'}});
      targets.forEach((v,i)=>choice.createEl('option',{text:v.label,value:String(i)}));
      const panel=host.createDiv();
      const render=()=>{
        panel.empty();
        const target=targets[choice.selectedIndex], source=target.source;
        const schema=sources[source].properties;
        const items=[...rows.values()].filter(r=>r.source===source);
        const row=current ?? items[0];
        panel.createEl('p',{cls:'setting-item-description',text:'共 '+items.length+' 条记录。新规则应用于整个数据库。'+
          (target.table?'新列将显示在所选表格的末尾。':'可通过视图的「属性」显示新列。')});
        const list=panel.createDiv({cls:'nf-field-list'});
        const open=(name:string,type:string,adding?:NewCalculation)=>{
          this.close();
          new (type==='formula'?FormulaEditor:RollupEditor)(this.app,this.rules,row?.key ?? '',name,adding,source).open();
        };
        for (const [key,p] of Object.entries(schema)) {
          if (!computed(p.type)) continue;
          const btn=list.createEl('button',{attr:{'aria-label':'编辑'+(p.type==='formula'?'公式':'汇总')+' · '+key}});
          btn.createSpan({text:key});
          btn.createSpan({cls:'setting-item-description',text:p.type==='formula'?'公式':'汇总'});
          btn.onclick=()=>open(key,p.type);
        }
        const table=target.table;
        const folder=sourceFolder(this.rules,sources,source);
        if (table && folder) inputFieldForm(panel,this.rules,sources,source,async field=>{
          checkName(sources,source,field.name);
          await this.queue().queueWrite(()=>addLocalProperty(this.app,this.rules,source,field.name,field.spec,{
            ...table,targetFolder:field.targetFolder,next:()=>inputFieldPlan(table.text,table.index,source,folder,field),
          }));
          this.close();
          new Notice('已添加「'+field.name+'」');
        });
        const bar=panel.createDiv({cls:'nf-add-calculation'});
        const input=bar.createEl('input',{type:'text',placeholder:'新属性名称',attr:{'aria-label':'新属性名称',maxlength:'100'}});
        const error=panel.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
        for (const type of ['formula','rollup']) {
          const button=bar.createEl('button',{text:type==='formula'?'添加公式':'添加汇总'});
          button.onclick=()=>{
            const name=input.value.trim();
            try {
              checkName(sources,source,name);
              if (type==='rollup' && !Object.values(schema).some(p=>p.relation && sources[p.relation.data_source_id]))
                throw Error('请先选择有跨表关联的数据库');
              open(name,type,{source,save:async spec=>{
                await this.queue().queueWrite(()=>addCalculation(this.app,this.rules,target,name,spec));
                new Notice('已添加「'+name+'」');
              }});
            } catch (e) {error.setText(e instanceof Error?e.message:'无法添加属性');input.focus();}
          };
        }
      };
      choice.onchange=render;
      render();
      const option=host.createEl('label',{cls:'nf-auto-option'});
      const auto=option.createEl('input',{type:'checkbox'});
      auto.checked=config.autoRefresh===true;
      option.createSpan({text:'自动将本规则文件的计算结果写入笔记属性'});
      auto.onchange=async()=>{
        const next=auto.checked;
        auto.disabled=true;
        try {
          await this.queue().queueWrite(()=>this.app.vault.process(this.rules,text=>{
            const live=readRuleDocument(text);
            if (live.autoRefresh!==config.autoRefresh) throw Error('设置已在别处修改，请重新打开');
            return JSON.stringify({...live,autoRefresh:next},null,2)+'\n';
          }));
          config.autoRefresh=next;
        } catch (e) {auto.checked=!next;new Notice(e instanceof Error ? e.message : '设置未保存');}
        finally {auto.disabled=false;}
      };
    } catch (error) {if (!this.closed) host.setText(error instanceof Error?error.message:'无法读取本地规则');}
  }
}

export function registerFieldManager(plugin:Plugin,queue:Queue) {
  const {app}=plugin;
  const rulesFor=(file:TFile)=> (file.extension==='base' || file.extension==='md' &&
    app.metadataCache.getFileCache(file)?.frontmatter?.nf_source_collection) ? findRules(app,file.path) : null;
  plugin.addCommand({id:'manage-local-calculations',name:'管理数据库公式与汇总',checkCallback:checking=>{
    const file=app.workspace.getActiveFile(),rules=file && rulesFor(file);
    if (!file || !rules) return false;
    if (!checking) new FieldManager(app,file,rules,queue).open();
    return true;
  }});
  plugin.registerEvent(app.workspace.on('file-menu',(menu,file)=>{
    if (!('extension' in file) || file.extension!=='base') return;
    const base=app.vault.getFileByPath(file.path);
    const rules=base && rulesFor(base);
    if (base && rules) menu.addItem(item=>item.setTitle('管理公式与汇总').setIcon('sigma').onClick(()=>new FieldManager(app,base,rules,queue).open()));
  }));
}
