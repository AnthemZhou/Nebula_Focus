import {Menu, Modal, Notice, type App,type TFile} from 'obsidian';
import {templatePicker} from './notion-templates';
import {configId} from './config-id';
import {noteHeader} from './note-source';
import {patchCalculated} from './notion-rule-refresh';
import type {RecordService} from './record-api';
import {moveProperty,movedValue,strings,type CardSettings,type CardRow,type CardGroup} from './notion-view-model';

export class AddCard extends Modal {
  constructor(app:App,private service:RecordService, private settings:CardSettings,private viewName:string,private column?:string,private preferred?:TFile) {super(app);}
  onOpen() {
    const group = moveProperty(this.settings), target = this.column;
    this.setTitle(target ? '新建条目 · '+target : '新建条目');
    const input = this.contentEl.createEl('input',{cls:'nf-layout-title-input',type:'text',placeholder:'输入标题',attr:{'aria-label':'标题'}});
    const picker=templatePicker(this.app,this.contentEl,this.settings,this.preferred);
    const error = this.contentEl.createDiv({cls:'nf-layout-error',attr:{role:'alert'}});
    const actions = this.contentEl.createDiv({cls:'modal-button-container'});
    actions.createEl('button',{text:'取消'}).onclick = () => this.close();
    const add = actions.createEl('button',{text:'新建',cls:'mod-cta'});
    const requestId = configId();
    add.disabled = true;
    input.oninput = () => {add.disabled = !input.value.trim();};
    const finish = async () => {
      if (add.disabled || !input.value.trim()) return;
      add.disabled = input.disabled = true;
      if (picker) picker.select.disabled=true;
      const grouped = group && target ? {[group]:this.settings.fields[group].type === 'multi-select' ? [target] : target} : {};
      try {
        const template=await picker?.read();
        if (!this.contentEl.contains(input)) return;
        const properties={...template?.properties,...grouped};
        const result = await this.service.handle({action:'create',requestId,database:this.settings.layout.database,
          view:this.viewName,title:input.value.trim(),properties,...(template?{body:template.body}:{})});
        if (!result.ok) throw Error(result.error.code === 'filter_mismatch' ?
          '当前视图还有其他筛选条件，请在「全部记录」中补齐后再返回。' : result.error.message);
        this.close();
        new Notice('已新建条目');
      } catch (e) {
        error.setText(e instanceof Error ? e.message : '新建失败');
        if (picker) picker.select.disabled=false;
        add.disabled = input.disabled = false;
      }
    };
    input.onkeydown = event => {if (event.key === 'Enter' && !event.isComposing) void finish();};
    add.onclick = () => void finish();
    input.focus();
  }
  onClose() {this.contentEl.empty();}
}

export class BoardMoves {
  private dragged?:{row:CardRow; from:string};
  private closed = false;
  constructor(private app:App,private service:()=>RecordService,private settings:CardSettings,private groups:CardGroup[],
    private offerUndo?:(to:string,undo:()=>Promise<void>)=>void) {}
  close() {this.closed=true;this.dragged=undefined;}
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
    if (!this.available(to)) return;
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
    if (!moveProperty(this.settings)) return;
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
    const menu = new Menu();
    if (peek) menu.addItem(item=>item.setTitle('居中预览').setIcon('panel-top-open').onClick(peek));
    menu.addItem(item => item.setTitle('打开笔记').setIcon('file-text').onClick(() => this.app.workspace.getLeaf().openFile(row.entry.file)));
    menu.addItem(item => item.setTitle('在新标签页中打开').setIcon('external-link').onClick(() => this.app.workspace.getLeaf('tab').openFile(row.entry.file)));
    if (moveProperty(this.settings)) {
      menu.addSeparator();
      for (const {name} of this.groups) {
        if (from === name || !this.available(name)) continue;
        menu.addItem(item => item.setTitle('移至 · '+(name || '未分组')).setIcon('arrow-right').onClick(() => this.move(row,from,name)));
      }
    }
    menu.showAtMouseEvent(event);
  }
}
