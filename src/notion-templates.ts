import {fitMobileSheet} from './mobile-sheet';
import {Modal,Notice,TFolder,TFile,parseYaml,stringifyYaml,type App,type Plugin} from 'obsidian';
import {noteHeader} from './note-source';
import {validPageName} from './page-tree';
import {object,writableKey} from './record-rules';
import {findRules,readSources,sourceFolder} from './notion-rule-workspace';
import {computed} from './notion-rule-model';
import {strings,asText,aliasNames,type CardSettings} from './notion-view-model';
import type {RecordService} from './record-api';

const folderName='模板';
type Template={file:TFile;name:string};
type UseTemplate=(settings:CardSettings,view:string,preferred?:TFile)=>void;
type Queue=()=>RecordService;

export function localTemplates(app:App,settings:CardSettings):Template[] {
  if (!settings.folder || !settings.collection) return [];
  const directory=settings.folder+'/'+folderName;
  const folder=app.vault.getAbstractFileByPath(directory);
  if (!(folder instanceof TFolder)) return [];
  const results:Template[]=[];
  for (const file of folder.children) {
    if (!(file instanceof TFile) || file.extension!=='md') continue;
    const meta=app.metadataCache.getFileCache(file)?.frontmatter;
    if (!meta || meta.nf_template_for!==settings.collection || meta.nf_source_collection) continue;
    results.push({file,name:aliasNames(meta.aliases)[0] || file.basename});
  }
  return results.sort((a,b)=>a.name.localeCompare(b.name));
}

// Copy explicit scalar defaults only. Never carry an imported ID, attachment,
// relation, last computed result, or a write receipt into the new record.
export function templateData(text:string,settings:CardSettings,exclude=new Set<string>(),fromRecord=false) {
  const {properties:values,contentStart}=noteHeader(text);
  if (!settings.collection || (fromRecord ?
    values.nf_source_collection!==settings.collection || values.nf_template_for :
    values.nf_template_for!==settings.collection || values.nf_source_collection))
    throw Error('该模板或记录不属于当前数据库');
  const skip=new Set([settings.titleProperty,'aliases','cssclasses',...strings(values.nf_snapshot_fields),
    ...strings(values.nf_unavailable_fields),...exclude]);
  const entries:[string,unknown][]=[],skipped:string[]=[];
  for (const [key,v] of Object.entries(values)) {
    if (!writableKey(key) || skip.has(key) || v==null || v==='' || Array.isArray(v) && !v.length) continue;
    const field=settings.fields[key],kind=field?.type;
    const simple=kind==='text' && typeof v==='string' || kind==='number' && typeof v==='number' && Number.isFinite(v) ||
      kind==='checkbox' && typeof v==='boolean' || (kind==='date' || kind==='datetime') &&
      typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !(object(values.nf_date_ranges) && values.nf_date_ranges[key]) ||
      kind==='select' && typeof v==='string' && !!field.options?.includes(v) ||
      kind==='multi-select' && Array.isArray(v) && v.every(o=>typeof o==='string' && field.options?.includes(o));
    if (!field?.readOnly && simple) entries.push([key,v]);
    else skipped.push(key);
  }
  return {properties:Object.fromEntries(entries) as Record<string,unknown>,body:text.slice(contentStart),skipped};
}

function detail(host:HTMLElement,data:ReturnType<typeof templateData>) {
  const keys=Object.keys(data.properties);
  host.empty();
  host.createDiv({text:(keys.length?'填入 '+keys.join('、'):'无默认属性')+(data.body.trim()?'，复制正文':'，无正文')});
  if (data.skipped.length) host.createDiv({text:'跳过 '+data.skipped.join('、')});
}

// Previews never render embedded code or include template instructions in a
// request. A changed template must be reselected before it can be applied.
export function templatePicker(app:App,host:HTMLElement,settings:CardSettings,preferred?:TFile) {
  const templates=localTemplates(app,settings);
  if (!templates.length && !preferred) return;
  const select=host.createEl('select',{cls:'nf-template-select',attr:{'aria-label':'选择模板'}});
  select.createEl('option',{text:'空白记录',value:''});
  for (const {name,file} of templates) select.createEl('option',{text:name,value:file.path});
  const info=host.createDiv({cls:'nf-template-info setting-item-description',attr:{'aria-live':'polite'}});
  let sequence=0,chosen:{path:string;text:string}|undefined;
  const preview=async()=>{
    const index=++sequence,path=select.value;
    chosen=undefined;
    info.empty();
    if (!path) return;
    try {
      const file=app.vault.getFileByPath(path);
      if (!file) throw Error('找不到该模板');
      info.setText('正在读取模板…');
      const text=await app.vault.cachedRead(file);
      if (sequence!==index || path!==file.path) return;
      detail(info,templateData(text,settings));
      chosen={path,text};
    } catch (error) {
      if (sequence===index) info.setText(error instanceof Error?error.message:'无法读取模板');
    }
  };
  select.onchange=()=>void preview();
  if (preferred) {
    if (!templates.some(t=>t.file===preferred)) throw Error('模板已移动，请重新打开数据库');
    select.value=preferred.path;
    void preview();
  }
  return {select,read:async()=>{
    if (!select.value) return;
    const option=chosen,file=app.vault.getFileByPath(select.value);
    if (!file || !option || option.path!==select.value) throw Error('请等待读取完成或重新选择模板');
    if (await app.vault.read(file)!==option.text || file.path!==option.path || option!==chosen)
      throw Error('模板已经更改，请重新选择');
    return templateData(option.text,settings);
  }};
}

function sourceBase(app:App,file:TFile) {
  if (file.extension==='base') return file;
  if (file.extension!=='md' || !file.parent) return;
  const meta=app.metadataCache.getFileCache(file)?.frontmatter;
  const folder=meta?.nf_template_for && file.parent.name===folderName ? file.parent.parent :
    meta?.nf_source_collection ? file.parent : null;
  return folder && app.vault.getFileByPath(folder.path+'.base');
}

export function templateTarget(text:string,database:string) {
  const doc:unknown=parseYaml(text);
  if (!object(doc) || !Array.isArray(doc.views)) throw Error('无法读取数据库配置');
  const folder=database.slice(0,-5);
  const options=doc.views.filter(object).filter(v=>v.type==='table' && object(v.nebulaRecords) &&
    v.nebulaRecords.folder===folder && v.nebulaAllowCreate!==false);
  const view=options.find(v=>v.name==='全部记录') ?? (options.length===1 ? options[0] : undefined);
  const meta=view?.nebulaRecords,table=view?.nebulaTable;
  if (!view || !object(meta) || !object(meta.fields) || !object(meta.defaults) || !object(table) ||
    !asText(view.name) || typeof table.titleProperty!=='string' || typeof meta.defaults.nf_source_collection!=='string')
    throw Error('请在带有标题和来源设置的主数据库使用模板');
  const settings:CardSettings={layout:{kind:'list',database,sourceView:''},folder,collection:meta.defaults.nf_source_collection,
    fields:meta.fields as CardSettings['fields'],columns:[],titleProperty:table.titleProperty};
  return {settings,view:String(view.name)};
}

class SaveTemplate extends Modal {
  private releaseSheet?: () => void;
  constructor(app:App,private queue:Queue,private file:TFile,private text:string,private settings:CardSettings,
    private data:ReturnType<typeof templateData>) {super(app);}
  onOpen() {
    this.releaseSheet = fitMobileSheet(this.contentEl);
    this.setTitle('保存为数据库模板');
    const input=this.contentEl.createEl('input',{cls:'nf-layout-title-input',type:'text',placeholder:'模板名称',attr:{'aria-label':'模板名称'}});
    const info=this.contentEl.createDiv({cls:'nf-template-info setting-item-description'});
    detail(info,this.data);
    info.createDiv({text:'请确认正文可重复使用。不会复制来源标识、标题、附件字段、关联或计算结果。'});
    const error=this.contentEl.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
    const buttons=this.contentEl.createDiv({cls:'modal-button-container'});
    buttons.createEl('button',{text:'取消'}).onclick=()=>this.close();
    const save=buttons.createEl('button',{cls:'mod-cta',text:'保存模板'});
    save.disabled=true;
    input.oninput=()=>{save.disabled=!validPageName(input.value);};
    save.onclick=()=>{
      const name=validPageName(input.value);
      if (!name || save.disabled) return;
      save.disabled=true;
      void this.queue().queueWrite(async()=>{
        const {vault}=this.app,dir=this.settings.folder!+'/'+folderName,path=dir+'/'+name+'.md';
        if (vault.getAbstractFileByPath(path)) throw Error('已有同名模板');
        if (!this.file.path.startsWith(this.settings.folder!+'/') || vault.getFileByPath(this.file.path)!==this.file ||
          await vault.read(this.file)!==this.text) throw Error('源记录已经变化，请重新打开');
        if (!vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
        const yaml=stringifyYaml({nf_template_for:this.settings.collection,...this.data.properties});
        await vault.create(path,'---\n'+yaml.trimEnd()+'\n---\n'+this.data.body);
      }).then(()=>{this.close();new Notice('已保存模板 · '+name);},(e:unknown)=>{
        error.setText(e instanceof Error?e.message:'未能保存模板');save.disabled=false;
      });
    };
    input.focus();
  }
  onClose() {
    this.releaseSheet?.();
    this.contentEl.empty();
  }
}

export function registerTemplates(plugin:Plugin,queue:Queue,use:UseTemplate) {
  const {app}=plugin;
  const start=async(base:TFile,file:TFile,save:boolean)=>{
    try {
      const {settings,view}=templateTarget(await app.vault.read(base),base.path);
      if (!save) {
        const options=localTemplates(app,settings);
        if (!options.length) throw Error('这个数据库暂无模板，可在一条记录中运行「将当前记录保存为数据库模板」');
        use(settings,view,options.find(t=>t.file===file)?.file ?? options[0].file);
        return;
      }
      const rules=findRules(app,file.path);
      if (!rules) throw Error('当前记录未绑定本地数据库');
      const sources=readSources(await app.vault.read(rules)),sid=settings.collection!;
      if (sourceFolder(rules,sources,sid)!==settings.folder) throw Error('记录与本地数据库范围不匹配');
      const excluded=new Set(Object.keys(sources[sid].properties).filter(k=>computed(sources[sid].properties[k].type)));
      const text=await app.vault.read(file);
      new SaveTemplate(app,queue,file,text,settings,templateData(text,settings,excluded,true)).open();
    } catch (e) {new Notice(e instanceof Error?e.message:'无法打开模板');}
  };
  for (const save of [false,true]) plugin.addCommand({
    id:save?'save-local-record-template':'use-local-record-template',
    name:save?'将当前记录保存为数据库模板':'用数据库模板新建记录',
    checkCallback:checking=>{
      const file=app.workspace.getActiveFile(),base=file && sourceBase(app,file);
      if (!file || !base || save && (file.extension!=='md' || !app.metadataCache.getFileCache(file)?.frontmatter?.nf_source_collection)) return false;
      if (!checking) void start(base,file,save);
      return true;
    },
  });
  plugin.registerEvent(app.workspace.on('file-menu',(menu,file)=>{
    if (!('extension' in file) || file.extension!=='base') return;
    const base=app.vault.getFileByPath(file.path);
    if (base && app.vault.getAbstractFileByPath(base.path.slice(0,-5)+'/'+folderName)) {
      menu.addItem(item=>item.setTitle('用数据库模板新建记录').setIcon('copy-plus').onClick(()=>start(base,base,false)));
    }
  }));
}
