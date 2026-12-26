import {isImeKey} from './ime-key';
import {fitMobileSheet} from './mobile-sheet';
import {Menu, Modal, Notice, Platform, type App,type TFile} from 'obsidian';
import {GroupPicker} from './notion-group-picker';
import {templatePicker} from './notion-templates';
import type {EntryScope} from './notion-entry-target';
import {object} from './record-rules';
import {configId} from './config-id';
import {noteHeader} from './note-source';
import {patchCalculated} from './notion-rule-refresh';
import type {RecordService} from './record-api';
import {moveProperty,movedValue,strings,type CardSettings,type CardRow,type CardGroup} from './notion-view-model';

export class AddCard extends Modal {
  private releaseSheet?: () => void;
  constructor(app:App,private service:RecordService, private settings:CardSettings,private viewName:string,private column?:string,private preferred?:TFile,
    private day?:{key:string;date:string},private entry?:EntryScope,private dismissed?:()=>void) {super(app);}
  onOpen() {
    this.modalEl.classList.add('nf-entry-modal');
    this.releaseSheet = fitMobileSheet(this.contentEl);
    const group = moveProperty(this.settings), target = this.column;
    const destination=this.entry?.name ?? this.day?.date ?? target;
    this.setTitle(destination?'新建条目 · '+destination:'新建条目');
    const targets=this.entry?.targets;
    const selector=targets && targets.length>1 ? this.contentEl.createEl('select',{cls:'nf-entry-scope',attr:{'aria-label':'录入视图'}}):null;
    if (selector && targets) for (const option of targets)
      selector.createEl('option',{value:option.view,text:option.view});
    const hint=targets?this.contentEl.createDiv({cls:'nf-entry-hint setting-item-description',attr:{'aria-live':'polite'}}):null;
    const input = this.contentEl.createEl('input',{cls:'nf-layout-title-input',type:'text',placeholder:'输入标题',
      attr:{'aria-label':'标题',enterkeyhint:'done'}});
    const templates=this.contentEl.createDiv({cls:'nf-entry-templates'});
    let picker=templatePicker(this.app,templates,this.settings,this.preferred);
    const error = this.contentEl.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
    const describe=()=>{
      const option=targets?.find(row=>row.view===this.viewName);
      if (option && hint) hint.setText([!selector?option.view:'',option.hint].filter(Boolean).join(' · '));
    };
    describe();
    if (selector && targets) selector.onchange=()=>{
      const option=targets[selector.selectedIndex];
      if (!option || selector.disabled) return;
      this.settings=option.settings;this.viewName=option.view;
      error.empty();templates.empty();
      picker=templatePicker(this.app,templates,this.settings);
      describe();
    };
    const actions = this.contentEl.createDiv({cls:'modal-button-container'});
    actions.createEl('button',{text:'取消'}).onclick = () => this.close();
    const add = actions.createEl('button',{text:'新建',cls:'mod-cta'});
    const requestId = configId();
    add.disabled = true;
    input.oninput = () => {add.disabled = !input.value.trim();};
    const finish = async () => {
      if (add.disabled || !input.value.trim()) return;
      add.disabled = input.disabled = true;
      if (selector) selector.disabled=true;
      if (picker) picker.select.disabled=true;
      const grouped = group && target ? {[group]:this.settings.fields[group].type === 'multi-select' ? [target] : target} : {};
      try {
        const template=await picker?.read();
        if (!this.contentEl.contains(input)) return;
        const properties={...template?.properties,...grouped};
        if (this.day) properties[this.day.key]=this.day.date;
        if (group && target==='') delete properties[group];
        const result = await this.service.handle({action:'create',requestId,database:this.settings.layout.database,
          ...(this.entry?{expectedSchemaRevision:this.entry.revision}:{}),
          view:this.viewName,title:input.value.trim(),properties,...(template?{body:template.body}:{})});
        if (!result.ok) throw Error(result.error.code === 'filter_mismatch' ?
          '当前视图还有其他筛选条件，请在「全部记录」中补齐后再返回。' : result.error.message);
        this.close();
        if (this.entry && object(result.result) && typeof result.result.path==='string') {
          this.created(result.result.path,input.value.trim());
        } else new Notice('已新建条目');
      } catch (e) {
        error.setText(e instanceof Error ? e.message : '新建失败');
        if (picker) picker.select.disabled=false;
        if (selector) selector.disabled=false;
        add.disabled = input.disabled = false;
      }
    };
    input.onkeydown = event => {
      if (event.key !== 'Enter' || isImeKey(event) || event.repeat) return;
      event.preventDefault();
      void finish();
    };
    add.onclick = () => void finish();
    input.focus();
  }
  private created(path:string,title:string) {
    const {app}=this,file=app.vault.getFileByPath(path);
    if (!file) {new Notice('已新建条目');return;}
    const content=new this.contentEl.ownerDocument.defaultView!.DocumentFragment();
    const row=this.contentEl.createDiv({cls:'nf-board-moved nf-entry-created'});
    content.append(row);
    row.createSpan({text:'已新建 · '+title});
    const open=row.createEl('button',{text:'打开'});
    const notice=new Notice(content,7000);
    open.onclick=()=>{
      if (open.disabled) return;
      open.disabled=true;
      notice.hide();
      if (file.path!==path || app.vault.getFileByPath(path)!==file) {new Notice('条目已移动或删除');return;}
      void app.workspace.getLeaf(false).openFile(file).then(()=>{
        if (Platform.isMobileApp) app.workspace.leftSplit.collapse();
      }).catch(()=>new Notice('条目已创建，请从侧栏打开'));
    };
  }
  onClose() {
    this.releaseSheet?.();
    this.contentEl.empty();
    this.dismissed?.();
  }
}

export class BoardMoves {
  private dragged?:{row:CardRow; from:string};
  private closed = false;
  private picker?:GroupPicker;
  constructor(private app:App,private service:()=>RecordService,private settings:CardSettings,private groups:CardGroup[],
    private offerUndo?:(to:string,undo:()=>Promise<void>)=>void) {}
  close() {this.closed=true;this.dragged=undefined;this.picker?.close();}
  jump(groups:CardGroup[],current:string,choose:(name:string)=>void) {
    if (this.closed) return;
    this.picker?.close();
    this.picker=new GroupPicker(this.app,{groups,current,choose,
      field:this.settings.group ? this.settings.fields[this.settings.group]:undefined,
      closed:()=>{this.picker=undefined;}});
    this.picker.open();
  }
  async move(row:CardRow,from:string,to:string) {
    if (this.closed || from === to) return;
    const key = moveProperty(this.settings), file = row.entry.file;
    if (!key) return;
    const expected = JSON.stringify(row.values[key]), path = file.path;
    try {
      const undo=await this.service().queueWrite(async () => {
        if (this.closed || this.app.vault.getFileByPath(path) !== file || !path.startsWith(this.settings.folder+'/'))
          throw Error('记录已移动或视图已变化，请刷新后重试');
        let before='',after='';
        await this.app.vault.process(file,text => {
          const properties = noteHeader(text).properties;
          if (this.closed || file.path !== path || properties.nf_source_collection !== this.settings.collection ||
            JSON.stringify(properties[key]) !== expected) throw Error('分组或记录已变化，请刷新后重试');
          before=text;
          after=patchCalculated(text,new Map([[key,movedValue(this.settings,properties[key],from,to)]]));
          return after;
        });
        // A move may trigger a formula refresh before the user taps undo.
        // In that case restore only the grouping field, never the whole note.
        const old=noteHeader(before).properties[key] as string|string[]|undefined;
        const destination=noteHeader(after).properties;
        return async () => this.service().queueWrite(async () => {
          if (this.app.vault.getFileByPath(path)!==file) throw Error('记录已移动，未撤销');
          await this.app.vault.process(file,text=>{
            if (file.path!==path) throw Error('记录已移动，未撤销');
            if (text===after) return before;
            const props=noteHeader(text).properties;
            if (props.nf_source_id!==destination.nf_source_id || props.nf_source_collection!==destination.nf_source_collection ||
              JSON.stringify(props[key])!==JSON.stringify(destination[key])) throw Error('分组已再次修改，未撤销');
            return patchCalculated(text,new Map([[key,old ?? null]]));
          });
        });
      });
      this.offerUndo?.(to,undo);
    } catch (error) {new Notice(error instanceof Error ? error.message : '未能移动卡片');}
  }
  private available(name:string) {
    const key = moveProperty(this.settings);
    return key && (!name || strings(this.settings.fields[key].options).includes(name));
  }
  dropZone(el:HTMLElement,to:string) {
    if (Platform?.isMobileApp || !this.available(to)) return;
    el.ondragover = e => {
      if (!this.dragged || this.dragged.from === to) return;
      e.preventDefault();
      el.addClass('is-drop-target');
      if (e.dataTransfer) e.dataTransfer.dropEffect='move';
    };
    el.ondragleave = e => {if (!el.contains(e.relatedTarget as Node|null)) el.removeClass('is-drop-target');};
    el.ondrop = e => {
      const drag = this.dragged;
      el.removeClass('is-drop-target');
      if (!drag) return;
      e.preventDefault();e.stopPropagation();
      this.dragged=undefined;
      void this.move(drag.row,drag.from,to);
    };
  }
  draggable(card:HTMLElement,row:CardRow,from:string) {
    if (Platform?.isMobileApp || !moveProperty(this.settings)) return;
    card.draggable=true;
    card.ondragstart = event => {
      this.dragged = {row,from};
      card.addClass('is-dragging');
      if (event.dataTransfer) {event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',row.title);}
    };
    card.ondragend = () => {
      this.dragged=undefined;
      card.removeClass('is-dragging');
      card.closest('.nf-layout')?.querySelectorAll('.is-drop-target').forEach(el => el.removeClass('is-drop-target'));
    };
  }
  menu(event:MouseEvent,row:CardRow,from:string,peek?:()=>void) {
    if (this.closed) return;
    const key=moveProperty(this.settings);
    const groups=key ? this.groups.filter(g=>g.name===from || this.available(g.name)) : [];
    const mobile=Platform?.isMobileApp;
    const open=(tab:boolean)=>void this.app.workspace.getLeaf(tab?'tab':false).openFile(row.entry.file);
    const clearsAll=!!key && this.settings.fields[key].type==='multi-select' && strings(row.values[key]).length>1;
    const pick=()=>{
      if (!key || this.closed) return;
      this.picker?.close();
      this.picker=new GroupPicker(this.app,{groups,current:from,field:this.settings.fields[key],
        card:{title:row.title,clearsAll,...(mobile?{peek,open}:{})},
        choose:to=>void this.move(row,from,to),closed:()=>{this.picker=undefined;}});
      this.picker.open();
    };
    if (mobile && groups.length>1) {pick();return;}
    const menu = new Menu();
    if (peek) menu.addItem(item=>item.setTitle('居中预览').setIcon('panel-top-open').onClick(peek));
    menu.addItem(item => item.setTitle('打开笔记').setIcon('file-text').onClick(() => this.app.workspace.getLeaf().openFile(row.entry.file)));
    menu.addItem(item => item.setTitle('在新标签页中打开').setIcon('external-link').onClick(() => this.app.workspace.getLeaf('tab').openFile(row.entry.file)));
    if (groups.length>1) {
      menu.addSeparator();
      if (groups.length>7) menu.addItem(item=>item.setTitle('移至分组…').setIcon('arrow-right').onClick(pick));
      else for (const {name} of groups) {
        if (from===name) continue;
        menu.addItem(item => item.setTitle(!name && clearsAll ? '未分组（清除全部分组）':'移至 · '+(name || '未分组'))
          .setIcon('arrow-right').onClick(() => this.move(row,from,name)));
      }
    }
    menu.showAtMouseEvent(event);
  }
}
