import {type App, Menu, Modal, Notice, Platform, setIcon} from 'obsidian';
import {fitMobileSheet} from './mobile-sheet';
import {guardTouchScrollClicks} from './mobile-popover';

type Options = {disabled?:boolean; checked?:boolean; compact?:string; quick?:string};
type Action = Options & {label:string; icon:string; run:()=>unknown};
type Group = {title?:string; pair?:boolean; items:Action[]};
export type SidebarActionContext = {title:string; detail?:string; icon?:string; valid:()=>boolean; closed:()=>void};

/** Share actions, their checks, and the target across the desktop context
 * menu and the shorter, thumb-accessible list on a phone. */
export class SidebarMenu {
  private groups:Group[]=[{items:[]}];
  group(title?:string,pair=false) {this.groups.push({title,pair,items:[]});}
  add(label:string,icon:string,run:()=>unknown,options:Options={}) {
    this.groups[this.groups.length-1].items.push({label,icon,run,...options});
  }

  show(app:App,at:Pick<MouseEvent,'clientX'|'clientY'>,context:SidebarActionContext) {
    const groups=this.groups.filter(group=>group.items.length);
    if (Platform.isPhone) {
      const sheet=new SidebarActionSheet(app,context,groups);
      sheet.open();
      return sheet;
    }
    const menu=new Menu().setUseNativeMenu(false);
    groups.forEach(({items},index)=>{
      if (index) menu.addSeparator();
      for (const action of items) menu.addItem(item=>{
        item.setTitle(action.label).setIcon(action.icon);
        if (action.checked!==undefined) item.setChecked(action.checked);
        if (action.disabled) item.setDisabled(true);
        item.onClick(()=>invoke(action,context));
      });
    });
    menu.showAtPosition({x:at.clientX,y:at.clientY});
  }
}

async function invoke(action:Action,context:SidebarActionContext) {
  if (action.disabled) return;
  if (!context.valid()) {new Notice('目标已变化，请重新选择');return;}
  try {await action.run();}
  catch {new Notice('操作未完成，请检查目标是否仍然可用');}
}

export class SidebarActionSheet extends Modal {
  private release?:()=>void;
  private closed=false;
  constructor(app:App,private context:SidebarActionContext,private groups:Group[]) {super(app);}

  onOpen() {
    const host=this.contentEl;
    this.setTitle(this.context.title);
    this.modalEl.classList.add('bui-sidebar-action-sheet');
    const fit=fitMobileSheet(host),guard=guardTouchScrollClicks(host);
    this.release=()=>{fit();guard();};
    if (this.context.detail) {
      const detail=host.createDiv({cls:'bui-action-detail'});
      if (this.context.icon) setIcon(detail.createSpan({attr:{'aria-hidden':'true'}}),this.context.icon);
      detail.createSpan({text:this.context.detail});
    }
    const quick=this.groups.flatMap(group=>group.items.filter(action=>action.quick));
    if (quick.length) this.buttons(quick,'常用操作','is-quick');
    for (const group of this.groups) {
      const items=group.items.filter(action=>!action.quick);
      if (items.length) this.buttons(items,group.title,group.pair?'is-pair':'');
    }
  }

  private buttons(items:Action[],title?:string,mode='') {
    const region=this.contentEl.createDiv({cls:'bui-action-group'+(mode?' '+mode:'')});
    if (title) {
      region.setAttribute('role','group');
      region.setAttribute('aria-label',title);
    }
    for (const action of items) {
      const button=region.createEl('button',{attr:{type:'button','aria-label':action.label}});
      button.disabled=!!action.disabled;
      setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),action.icon);
      button.createSpan({text:action.quick || action.compact || action.label});
      if (action.checked!==undefined) button.setAttribute('aria-pressed',String(action.checked));
      if (action.checked) setIcon(button.createSpan({cls:'bui-action-check',attr:{'aria-hidden':'true'}}),'check');
      button.onclick=event=>{
        event.stopPropagation();
        if (this.closed || action.disabled) return;
        this.close();
        void invoke(action,this.context);
      };
    }
  }

  onClose() {
    this.closed=true;
    this.release?.();
    this.contentEl.replaceChildren();
    this.context.closed();
  }
}
