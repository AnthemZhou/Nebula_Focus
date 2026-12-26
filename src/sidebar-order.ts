import {Modal,Platform,setIcon,type App} from 'obsidian';
import {fitMobileSheet} from './mobile-sheet';
import {guardTouchScrollClicks} from './mobile-popover';
import {isImeKey} from './ime-key';
import type {PageNode,PageTreeSettings} from './page-tree';
import {readableName} from './sidebar-catalog';

// Folder notes can be indexed both by their file and by their parent.
// Replace only the slots of the visible group. Hidden rows and other groups
// keep their ranks, including rows whose files have not synced to this device.
export function mergeSidebarOrder(all:PageNode[],saved:string[],visible:string[]) {
  const aliases=new Map<string,string>();
  for (const item of all) {
    aliases.set(item.id,item.id);
    if (item.filePath) aliases.set(item.filePath,item.id);
  }
  const order=new Set(saved.map(id=>aliases.get(id) ?? id));
  for (const item of all) order.add(item.id);
  const group=new Set(visible);
  let next=0;
  return [...order].map(id=>group.has(id)?visible[next++]:id);
}

export function reorderPins(saved:string[],node:PageNode,target:PageNode,after:boolean) {
  const source=saved.find(id=>id===node.id || id===node.filePath);
  if (!source || node.id===target.id) return;
  const items=saved.filter(id=>id!==node.id && id!==node.filePath);
  const index=items.findIndex(id=>id===target.id || id===target.filePath);
  if (index<0) return;
  items.splice(index+Number(after),0,source);
  return items;
}

const equal=(a:string[],b:string[])=>a.length===b.length && a.every((id,i)=>id===b[i]);

// Undo is conditional on the same ordered list. Never bring back a removed
// pin or overwrite a newer sort choice after a second action or sync.
export function undoSidebarOrder(before:PageTreeSettings,applied:PageTreeSettings,parent:string,pinned:boolean) {
  return (state:PageTreeSettings)=>{
    if (pinned) return equal(state.favorites,applied.favorites) ? {...state,favorites:before.favorites} : null;
    if (state.sort!==applied.sort || !equal(state.order[parent] ?? [],applied.order[parent] ?? [])) return null;
    const order={...state.order};
    if (Object.hasOwn(before.order,parent)) order[parent]=before.order[parent];
    else delete order[parent];
    return {...state,order,sort:before.sort,sortBeforeRecent:before.sortBeforeRecent};
  };
}

const normalized=(value:string)=>value.normalize('NFKC').trim().toLocaleLowerCase();
const batchSize=48;

/** Touch-friendly alternative to dragging across a virtualized directory.
 * Numbers describe the final slot, even if a search narrowed the list. */
export class SidebarOrderPicker extends Modal {
  private cleanup?:()=>void;
  private closed=false;
  constructor(app:App,private items:PageNode[],private from:number,private pinned:boolean,
    private manual:boolean,private select:(target:PageNode,after:boolean)=>void) {super(app);}

  onOpen() {
    const {items,from,pinned,contentEl:host}=this;
    this.setTitle('调整顺序 · '+readableName(items[from].title));
    this.modalEl.classList.add('bui-view-picker','bui-order-picker');
    const fit=fitMobileSheet(host);
    const guard=Platform.isMobileApp?guardTouchScrollClicks(host):undefined;
    this.cleanup=()=>{fit();guard?.();};
    const scope=pinned?'置顶':this.manual?'同级':'同级，将切换到手动排序';
    host.createDiv({cls:'bui-view-help',text:scope+' · 当前第 '+(from+1)+' 位，共 '+items.length+' 项'});
    const choose=(to:number)=>{
      if (this.closed || from===to || !items[to]) return;
      this.close();
      this.select(items[to],to>from);
    };
    const ends=host.createDiv({cls:'bui-order-ends'});
    for (const [label,icon,to] of [['移到最前','arrow-up-to-line',0],['移到最后','arrow-down-to-line',items.length-1]] as const) {
      const button=ends.createEl('button',{attr:{type:'button'}});
      setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),icon);
      button.createSpan({text:label});
      button.disabled=from===to;
      button.onclick=()=>choose(to);
    }
    const entries=items.map((item,i)=>{
      const name=readableName(item.title,'未命名');
      return {i,name,query:normalized(name)};
    });
    const input=items.length>6?host.createEl('input',{type:'search',placeholder:'输入名称或 #序号',attr:{'aria-label':'查找目标位置'}}):undefined;
    const list=host.createDiv({cls:'bui-order-positions',attr:{'aria-label':'选择调整后的位置',role:'group'}});
    let shown=entries;
    const page=(offset:number)=>{
      const batch=shown.slice(offset,offset+batchSize);
      let first:HTMLButtonElement|undefined;
      for (const {i,name} of batch) {
        const row=list.createDiv({cls:'bui-view-option'});
        const current=from===i;
        const label=(current?'当前第 ':'移到第 ')+(i+1)+' 位 · '+name;
        const button=row.createEl('button',{attr:{type:'button','aria-label':label}});
        if (!current) first ??= button;
        button.createSpan({cls:'bui-order-index',text:String(i+1)});
        button.createSpan({cls:'bui-order-title',text:name});
        if (current) {
          button.disabled=true;
          button.setAttribute('aria-current','true');
          setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),'check');
        }
        button.onclick=()=>choose(i);
      }
      if (offset+batch.length<shown.length) {
        const more=list.createEl('button',{text:'显示更多位置',attr:{type:'button'}});
        more.onclick=()=>{more.remove();page(offset+batch.length);};
      }
      if (offset) first?.focus();
      if (!shown.length) list.createDiv({cls:'bui-view-help',text:'没有匹配的位置',attr:{role:'status'}});
    };
    page(0);
    if (!input) return;
    input.oninput=()=>{
      const query=normalized(input.value);
      const rank=/^#\s*(\d+)$/.exec(query);
      shown=rank ? entries.filter(e=>e.i+1===Number(rank[1])) : entries.filter(e=>e.query.includes(query));
      list.replaceChildren();
      page(0);
    };
    input.onkeydown=e=>{
      if (isImeKey(e)) return;
      if (e.key==='Enter' && shown.length===1) {e.preventDefault();choose(shown[0].i);}
      if (e.key==='ArrowDown') {
        e.preventDefault();list.querySelector<HTMLButtonElement>('button:enabled')?.focus();
      }
    };
    if (!Platform.isMobileApp) input.focus();
  }
  onClose() {
    this.closed=true;
    this.cleanup?.();
    this.contentEl.replaceChildren();
  }
}
