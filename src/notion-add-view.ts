import {Modal,Notice,setIcon,type App,type Plugin,type TFile} from 'obsidian';
import {fitMobileSheet} from './mobile-sheet';
import {availableName,planView,viewKinds,viewSources,type NewLayout,type NewView,type ViewSource} from './notion-view-plan';
import type {RecordService} from './record-api';

type Queue=()=>RecordService;
const pretty=(key:string)=>key==='file.mtime'?'修改时间':key==='file.ctime'?'创建时间':key==='file.name'?'文件名':
  key.startsWith('formula.')?key.slice(8)+' · 公式':key;
const title=(error:unknown)=>error instanceof Error?error.message:'添加视图失败';

/** Keep the native Bases file as the single source of truth. A concurrent
 * layout update requires reselecting the original, even for an undo. */
export async function saveNewView(app:App,file:TFile,path:string,expected:string,after:string,queue:Queue,active:()=>boolean) {
  const apply=(before:string,text:string,allowed:()=>boolean)=>queue().queueWrite(async()=>{
    const guard=()=>{
      if (!allowed() || file.path!==path || app.vault.getFileByPath(path)!==file)
        throw Error('数据库已切换或移动，操作已停止');
    };
    guard();
    await app.vault.process(file,raw=>{
      guard();
      if (raw!==before) throw Error('数据库视图已变化，请重新打开后再试');
      return text;
    });
  });
  await apply(expected,after,active);
  return ()=>apply(after,expected,()=>true);
}

function field(parent:HTMLElement,label:string,selected:string,values:[string,string][],change:(value:string)=>void) {
  const line=parent.createEl('label');
  line.createSpan({text:label});
  const input=line.createEl('select',{attr:{'aria-label':label}});
  for (const [value,text] of values) input.createEl('option',{value,text});
  input.value=selected;
  input.onchange=()=>change(input.value);
  return input;
}

class AddView extends Modal {
  private release?:()=>void;
  private closed=false;
  private busy=false;
  private source:ViewSource;
  private kind:NewLayout='gallery';
  private path:string;
  private key?:string;
  private second?:string;
  private cover:NewView['cover']='page_content_first';
  constructor(app:App,private file:TFile,private text:string,private sources:ViewSource[],private queue:Queue) {
    super(app);
    this.path=file.path;
    this.source=sources[0];
  }
  onOpen() {
    const el=this.contentEl;
    this.setTitle('添加数据库视图');
    this.release=fitMobileSheet(el);
    const body=el.createDiv({cls:'nf-add-view'});
    const model=body.createDiv({cls:'nf-view-source'});
    const summary=model.createEl('small');
    const tabs=body.createDiv({cls:'nf-view-types',attr:{role:'group','aria-label':'选择布局'}});
    const label=body.createEl('label');
    label.createSpan({text:'视图名称'});
    const name=label.createEl('input',{type:'text',attr:{'aria-label':'视图名称',maxlength:'100'}});
    let custom=false;
    const details=body.createDiv({cls:'nf-view-options'});
    const error=body.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
    const actions=el.createDiv({cls:'modal-button-container'});
    actions.createEl('button',{text:'取消'}).onclick=()=>this.close();
    const save=actions.createEl('button',{text:'添加视图',cls:'mod-cta'});
    const update=()=>{
      save.disabled=this.busy || !name.value.trim();
      error.empty();
    };
    name.oninput=()=>{custom=!!name.value.trim();update();};
    const buttons=new Map<NewLayout,HTMLButtonElement>();
    const render=()=>{
      this.key=this.second=undefined;
      this.cover='page_content_first';
      summary.setText(this.file.basename+' · 使用同一批记录'+(this.source.filtered?'，保留筛选':'')+(this.source.sorted?'，保留排序':''));
      if (!custom) name.value=availableName(this.sources,this.kind);
      for (const [kind,button] of buttons) button.setAttribute('aria-pressed',String(this.kind===kind));
      this.renderOptions(details,update);
      update();
    };
    const select=field(model,'基于原视图',String(this.source.index),this.sources.map(s=>[String(s.index),s.name]),index=>{
      this.source=this.sources[Number(index)];
      render();
    });
    select.disabled=this.sources.length===1;
    model.append(summary);
    for (const kind of Object.keys(viewKinds) as NewLayout[]) {
      const [text,icon]=viewKinds[kind];
      const button=tabs.createEl('button',{attr:{'aria-label':text}});
      setIcon(button.createSpan(),icon);
      button.createSpan({text});
      buttons.set(kind,button);
      button.onclick=()=>{if (!this.busy && kind!==this.kind) {this.kind=kind;render();}};
    }
    render();
    save.onclick=()=>{
      if (this.busy || save.disabled) return;
      const request={index:this.source.index,kind:this.kind,name:name.value.trim(),key:this.key,second:this.second,cover:this.cover};
      let next:string;
      try {next=planView(this.text,this.path,this.sources,request);}
      catch (e) {error.setText(title(e));return;}
      this.busy=true;
      body.inert=true;update();
      void saveNewView(this.app,this.file,this.path,this.text,next,this.queue,()=>!this.closed).then(undo=>{
        const fragment=new el.ownerDocument.defaultView!.DocumentFragment();
        const content=el.createDiv({cls:'nf-board-moved'});fragment.append(content);
        content.createSpan({text:'已添加「'+request.name+'」，可在视图菜单中切换'});
        const back=content.createEl('button',{text:'撤销'});
        const notice=new Notice(fragment,9000);
        back.onclick=()=>{
          if (back.disabled) return;
          back.disabled=true;
          void undo().catch((e:unknown)=>{new Notice(title(e));}).finally(()=>notice.hide());
        };
        this.close();
      }).catch((e:unknown)=>{
        this.busy=false;body.inert=false;update();error.setText(title(e));
      });
    };
  }
  private renderOptions(el:HTMLElement,update:()=>void) {
    el.empty();
    const {types,date,group}=this.source;
    const keys=[...types.keys()];
    const fields=(candidates:string[],empty?:string):[string,string][]=>{
      const values:[string,string][]=candidates.map(k=>[k,pretty(k)]);
      if (empty) values.unshift(['',empty]);
      return values;
    };
    const change=(value:string)=>{this.key=value||undefined;update();};
    const changeSecond=(value:string)=>{this.second=value||undefined;update();};
    if (this.kind==='table') return;
    if (this.kind==='line') {
      const fileKeys=keys.filter(k=>!k.startsWith('file.'));
      const choices=fileKeys.length?fileKeys:keys;
      const dates=choices.filter(k=>['date','datetime'].includes(types.get(k)!));
      this.key=dates[0]??choices[0];
      field(el,'横轴',this.key,fields(choices),change);
      const values=keys.filter(k=>['number','unknown','formula','rollup'].includes(types.get(k)!));
      field(el,'纵轴','',fields(values,'记录数'),changeSecond);
      if (values.length) el.createEl('small',{text:'选择数值字段后按横轴分组求和，可在视图设置中更改计算方式。'});
      return;
    }
    if (this.kind==='timeline' || this.kind==='feed' || this.kind==='calendar') {
      const dates=keys.filter(k=>['date','datetime'].includes(types.get(k)!));
      const unknown=keys.filter(k=>!k.startsWith('file.') && ['unknown','formula','rollup'].includes(types.get(k)!));
      const choices=[...dates,...unknown];
      this.key=choices.includes(date)?date:dates.find(k=>!k.startsWith('file.'))??'file.mtime';
      field(el,this.kind==='timeline'?'开始日期':'日期字段',this.key,fields(choices),change);
      if (this.kind==='timeline') field(el,'结束日期','',fields(choices,'使用同一字段的日期范围'),changeSecond);
      if (dates.every(k=>k.startsWith('file.'))) el.createEl('small',{text:'文件时间只读。可在数据库中添加日期属性，再按日期安排。'});
      return;
    }
    const choices=keys.filter(k=>!k.startsWith('file.') && !['attachment','people','date','datetime'].includes(types.get(k)!));
    this.key=choices.includes(group)?group:this.kind==='board'?
      choices.find(k=>['select','multi-select','status'].includes(types.get(k)!)):undefined;
    field(el,'分组依据',this.key??'',fields(choices,'不分组'),change);
    if (this.kind==='gallery') {
      const attachments=keys.filter(k=>['attachment','unknown'].includes(types.get(k)!));
      const options:[string,string][]=[['page_content_first','首张图片或正文'],['page_cover','页面封面'],['none','不显示封面']];
      if (attachments.length) options.push(['property','附件字段']);
      field(el,'卡片预览','page_content_first',options,value=>{
        this.cover=value as NewView['cover'];
        this.second=value==='property'?attachments[0]:undefined;
        target.empty();
        if (this.second) field(target,'封面字段',this.second,fields(attachments),changeSecond);
        update();
      });
      const target=el.createDiv();
    }
  }
  onClose() {this.closed=true;this.release?.();this.contentEl.empty();}
}

export function registerAddView(plugin:Plugin,queue:Queue) {
  const {app}=plugin;
  const open=async(path:string)=>{
    try {
      const file=app.vault.getFileByPath(path);
      if (!file || file.extension!=='base') throw Error('找不到数据库');
      const raw=await app.vault.read(file);
      if (file.path!==path || app.vault.getFileByPath(path)!==file) throw Error('数据库已变化');
      new AddView(app,file,raw,viewSources(raw),queue).open();
    } catch (e) {new Notice(title(e));}
  };
  plugin.addCommand({id:'add-database-view',name:'添加数据库视图',checkCallback:checking=>{
    const file=app.workspace.getActiveFile();
    if (!file || file.extension!=='base') return false;
    if (!checking) void open(file.path);
    return true;
  }});
  plugin.registerEvent(app.workspace.on('file-menu',(menu,file)=>{
    if ('extension' in file && file.extension==='base')
      menu.addItem(item=>item.setTitle('添加数据库视图').setIcon('panels-top-left').onClick(()=>open(file.path)));
  }));
  return open;
}
