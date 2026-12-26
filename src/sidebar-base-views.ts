import {isImeKey} from './ime-key';
import {Modal,Notice,Platform,parseYaml,setIcon,type App,type TFile} from 'obsidian';
import {fitMobileSheet} from './mobile-sheet';
import {guardTouchScrollClicks} from './mobile-popover';

// Per vault and device. Pinning a layout must not reorder the shared Base or
// silently change other users' views and embeds.
const storageKey='nebula-focus:sidebar-layouts';
const layouts:Record<string,[string,string]>={
  table:['表格','table-2'],cards:['卡片','panels-top-left'],list:['列表','list'],map:['地图','map'],
  'nebula-gallery':['画廊','gallery-horizontal-end'],'nebula-board':['看板','columns-3'],
  'nebula-list':['列表','list'],'nebula-line':['折线图','chart-line'],'nebula-feed':['动态','newspaper'],
  'nebula-timeline':['时间线','chart-no-axes-gantt'],'nebula-calendar':['日历','calendar-days'],
};
type Option={name:string;label:string;icon:string;unique:boolean};
function preferences(app:App) {
  const items=new Map<string,string>();
  try {
    const stored:unknown=app.loadLocalStorage?.(storageKey);
    if (Array.isArray(stored)) for (const entry of stored)
      if (Array.isArray(entry) && typeof entry[0]==='string' && typeof entry[1]==='string' && entry[1])
        items.set(entry[0],entry[1]);
  } catch { /* Storage may be unavailable in a restricted WebView. */ }
  return items;
}
function save(app:App,items:Map<string,string>) {
  try {app.saveLocalStorage(storageKey,items.size?[...items]:null);return true;}
  catch {new Notice('无法保存本机侧栏偏好，仍可直接选择视图');return false;}
}
export function remapSidebarViews(app:App,oldPath:string,newPath?:string) {
  const items=preferences(app);
  let changed=false;
  for (const [path,view] of [...items]) {
    if (path!==oldPath && !path.startsWith(oldPath+'/')) continue;
    changed=true;
    items.delete(path);
    const next=newPath && newPath+path.slice(oldPath.length);
    if (next?.endsWith('.base')) items.set(next,view);
  }
  if (changed) save(app,items);
}

function options(text:string):Option[] {
  const raw:unknown=parseYaml(text);
  if (!raw || typeof raw!=='object' || !('views' in raw) || !Array.isArray(raw.views)) return [];
  const counts=new Map<string,number>(), result:Option[]=[];
  for (const row of raw.views as unknown[]) {
    if (!row || typeof row!=='object' || !('name' in row) || typeof row.name!=='string' || !row.name.trim()) continue;
    const [label,icon]='type' in row && typeof row.type==='string' && Object.hasOwn(layouts,row.type)?layouts[row.type]:['其他视图','panels-top-left'];
    counts.set(row.name,(counts.get(row.name)??0)+1);
    result.push({name:row.name,label,icon,unique:false});
  }
  for (const row of result) row.unique=counts.get(row.name)===1;
  return result;
}
export function preferredSidebarView(app:App,file:TFile) {
  const path=file.path,name=preferences(app).get(path);
  // The ordinary open path performs no extra I/O.
  if (!name) return;
  return app.vault.cachedRead(file).then(raw=>{
    if (options(raw).some(row=>row.unique && row.name===name)) return name;
    if (file.path===path && app.vault.getFileByPath(path)===file && preferences(app).get(path)===name)
      remapSidebarViews(app,path);
    return undefined;
  }).catch(()=>undefined);
}
const fold=(s:string)=>s.trim().normalize('NFKC').toLocaleLowerCase();

export class SidebarBaseViews extends Modal {
  private release?:()=>void;
  private closed=false;
  private path:string;
  constructor(app:App,private file:TFile,private title:string,private valid:()=>boolean,
    private select:(name:string)=>Promise<boolean>,private current?:string) {
    super(app);
    this.path=file.path;
  }
  onOpen() {
    this.setTitle('选择视图 · '+this.title);
    this.modalEl.classList.add('bui-view-picker');
    const fit=fitMobileSheet(this.contentEl);
    const touch=Platform.isMobileApp?guardTouchScrollClicks(this.contentEl):undefined;
    this.release=()=>{fit();touch?.();};
    this.contentEl.createDiv({cls:'bui-view-help',text:'正在读取视图…',attr:{role:'status'}});
    void this.render();
  }
  private available() {
    if (this.closed) return false;
    if (this.valid() && this.file.path===this.path && this.app.vault.getFileByPath(this.path)===this.file) return true;
    this.close();new Notice('数据库已变化，请重新选择');return false;
  }
  private async render() {
    const el=this.contentEl;
    let choices:Option[],raw:string;
    try {raw=await this.app.vault.cachedRead(this.file); choices=options(raw);}
    catch {if (this.available()) el.textContent='无法读取视图，请检查数据库配置或本地同步状态。';return;}
    if (!this.available()) return;
    el.replaceChildren();
    if (!choices.length) {el.textContent='此数据库还没有可按名称打开的视图。';return;}
    const input=choices.length>6 ? el.createEl('input',{type:'search',placeholder:'搜索名称或布局',attr:{'aria-label':'搜索视图'}}):undefined;
    const hint=el.createDiv({cls:'bui-view-help',attr:{'aria-live':'polite'}});
    const list=el.createDiv({cls:'bui-view-choices'});
    const buttons=new Map<string,HTMLButtonElement>();
    let preferred=preferences(this.app).get(this.path);
    const refresh=()=>{
      for (const [name,button] of buttons) {
        const selected=preferred===name;
        button.setAttribute('aria-pressed',String(selected));
        button.setAttribute('aria-label',(selected?'取消侧栏默认视图 · ':'设为侧栏默认视图 · ')+name);
        setIcon(button,'star');
      }
      hint.textContent=preferred && buttons.has(preferred)?'本机默认「'+preferred+'」，再点星标取消':'点星标设为本机侧栏默认视图';
    };
    let busy=false;
    const choose=async(name:string,pin:boolean)=>{
      if (busy || !this.available()) return;
      busy=true;
      try {
        const latest=await this.app.vault.cachedRead(this.file);
        if (!this.available()) return;
        if (latest!==raw) {this.close();new Notice('数据库配置已更新，请重新选择视图');return;}
        if (!pin) {this.close();await this.select(name);return;}
        const items=preferences(this.app);
        if (items.get(this.path)!==preferred) {preferred=items.get(this.path);refresh();new Notice('默认视图已在另一窗口更新');return;}
        if (name===preferred) items.delete(this.path);else items.set(this.path,name);
        if (save(this.app,items)) {preferred=items.get(this.path);refresh();}
      } catch {new Notice('无法读取该视图，请检查本地数据库');}
      finally {busy=false;}
    };
    const rows=choices.map(({name,icon,label,unique})=>{
      const row=list.createDiv({cls:'bui-view-option'});
      const open=row.createEl('button',{attr:{type:'button','aria-label':'打开视图 · '+name}});
      setIcon(open.createSpan(),icon);
      const text=open.createSpan();
      text.createSpan({text:name});
      if (!unique || label!==name) text.createEl('small',{text:unique?label:'名称重复，请在数据库内区分'});
      if (!unique) open.disabled=true;
      else {
        if (name===this.current) {open.setAttribute('aria-current','true');setIcon(open.createSpan(),'check');}
        open.onclick=()=>void choose(name,false);
        const pin=row.createEl('button',{cls:'bui-view-star',attr:{type:'button'}});
        buttons.set(name,pin);
        pin.onclick=()=>void choose(name,true);
      }
      return {row,open,match:fold(name+' '+label)};
    });
    refresh();
    if (!input) return;
    const empty=el.createDiv({cls:'bui-view-help',text:'没有匹配的视图',attr:{role:'status'}});
    empty.hidden=true;
    input.oninput=()=>{
      const terms=fold(input.value).split(/\s+/);
      for (const item of rows) item.row.hidden=!terms.every(term=>item.match.includes(term));
      empty.hidden=rows.some(item=>!item.row.hidden);
    };
    input.onkeydown=event=>{
      if (event.key!=='Enter' || isImeKey(event) || event.repeat) return;
      const hits=rows.filter(item=>!item.row.hidden && !item.open.disabled);
      if (hits.length===1) {event.preventDefault();hits[0].open.click();}
    };
    if (!Platform.isMobileApp) input.focus();
  }
  onClose() {this.closed=true;this.release?.();this.contentEl.replaceChildren();}
}
