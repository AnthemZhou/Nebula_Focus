import {fitMobileSheet} from './mobile-sheet';
import {Modal,Notice,type App} from 'obsidian';
import {isMap,isSeq,parseDocument} from 'yaml';
import {addLocalProperty} from './notion-field-manager';
import {findRules,readSources,sourceFolder} from './notion-rule-workspace';
import type {CardSettings} from './notion-view-model';
import type {RecordService} from './record-api';

export function boardFieldPlan(text:string,settings:CardSettings,title:string,key:string,options:string[]) {
  const doc=parseDocument(text),views=doc.get('views',true),id=settings.collection;
  if (doc.errors.length || !isSeq(views) || !id || !settings.folder) throw Error('看板缺少可写入的数据源');
  if (!options.length || options.length>100 || options.some(n=>!n.trim() || n.length>100 || /[\r\n]/.test(n)) ||
    new Set(options).size!==options.length) throw Error('请输入 1 至 100 个不同的分组名称');
  const tones=['gray','blue','green','yellow','orange','purple','pink','brown','red'];
  const optionColors=Object.fromEntries(options.map((label,i)=>[label,tones[i%tones.length]]));
  let found=0;
  for (const view of views.items) {
    if (!isMap(view) || view.getIn(['nebulaRecords','defaults','nf_source_collection'])!==id ||
        view.getIn(['nebulaRecords','folder'])!==settings.folder) continue;
    const path=['nebulaRecords','fields',key];
    if (view.hasIn(path)) throw Error('视图中已有这个属性');
    view.setIn(path,doc.createNode({type:'select',options,optionColors}));
    if (view.has('nebulaTable')) view.setIn(['nebulaTable','tags',key],'single');
    if (view.get('name')!==title) continue;
    if (view.get('type')!=='nebula-board' || view.has('groupBy') || view.has('nfGroup') ||
        view.getIn(['nebulaLayout','sourceView'])!==settings.layout.sourceView)
      throw Error('看板设置已改变，请重新打开');
    found++;
    view.set('groupBy',doc.createNode({property:'note.'+key,direction:'ASC'}));
    view.setIn(['nebulaLayout','group'],key);
    view.setIn(['nebulaLayout','hideEmpty'],false);
    view.setIn(['nebulaLayout','groupSort'],'manual');
    view.deleteIn(['nebulaLayout','originalGroupMissing']);
  }
  if (found!==1) throw Error('无法确定当前看板');
  const after=doc.toString({lineWidth:0});
  const check=parseDocument(after);
  if (check.errors.length || JSON.stringify(check.toJS())!==JSON.stringify(doc.toJS())) throw Error('视图校验失败');
  return after;
}

export class BoardSetup extends Modal {
  private releaseSheet?: () => void;
  constructor(app:App,private records:RecordService,private settings:CardSettings,private title:string) {super(app);}
  onOpen() {
    this.releaseSheet = fitMobileSheet(this.contentEl);
    this.setTitle('新建分组属性');
    const {contentEl:host,settings,app}=this;
    host.addClass('nf-board-config');
    host.createEl('p',{text:'为当前数据库添加单选属性。已有卡片保留在「未分组」，移动后才会写入对应笔记。',cls:'setting-item-description'});
    const input=(name:string,value:string)=>{
      const label=host.createEl('label',{text:name});
      const el=label.createEl('input',{type:'text',attr:{'aria-label':name}});
      el.value=value;
      return el;
    };
    const field=input('属性名称',settings.fields['状态']?'进度':'状态');
    const stages=input('分组名称，用逗号分隔','未开始，进行中，已完成');
    const error=host.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
    const actions=host.createDiv({cls:'modal-button-container'});
    actions.createEl('button',{text:'取消'}).onclick=()=>this.close();
    const create=actions.createEl('button',{text:'添加分组',cls:'mod-cta'});
    create.onclick=async()=>{
      if (create.disabled) return;
      create.disabled=field.disabled=stages.disabled=true;
      const key=field.value.trim(),names=stages.value.split(/[,，]/).map(v=>v.trim()).filter(Boolean);
      try {
        await this.records.queueWrite(async()=>{
          const path=settings.layout.database,source=settings.collection;
          const file=path && app.vault.getFileByPath(path),rules=file && findRules(app,file.path);
          if (!file || !rules || !source || file.extension!=='base' ||
            sourceFolder(rules,readSources(await app.vault.read(rules)),source)!==settings.folder)
            throw Error('当前看板和数据源目录不匹配');
          const text=await app.vault.read(file);
          await addLocalProperty(app,rules,source,key,{type:'select'},
            {file,text,next:()=>boardFieldPlan(text,settings,this.title,key,names)});
        });
        this.close();
        new Notice('已创建分组。可拖动卡片或点「…」移动。');
      } catch (e) {error.setText(e instanceof Error?e.message:'新建分组失败');create.disabled=field.disabled=stages.disabled=false;}
    };
  }
  onClose() {
    this.releaseSheet?.();
    this.contentEl.empty();
  }
}
