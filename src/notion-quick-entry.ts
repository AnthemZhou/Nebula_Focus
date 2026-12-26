import {Notice,type Plugin} from 'obsidian';
import {revision} from './record-revision';
import {entryTargets} from './notion-entry-target';
import {AddCard} from './notion-card-actions';
import type {RecordService} from './record-api';

export function registerQuickEntry(plugin:Plugin,records:()=>RecordService) {
  const {app}=plugin;
  let generation=0,stopped=false;
  let active:AddCard|undefined;
  let release:(()=>void)|undefined;
  plugin.register(()=>{stopped=true;generation++;release?.();active?.close();active=undefined;});
  const open=async(path:string)=>{
    release?.();
    const file=app.vault.getFileByPath(path);
    const id=++generation;
    if (stopped) return true;
    if (!file || file.extension!=='base') {new Notice('找不到数据库，请重新选择');return true;}
    let loading:Notice|undefined;
    const win=app.workspace.containerEl.ownerDocument.defaultView!;
    const timer=win.setTimeout(()=>{if (id===generation) loading=new Notice('正在读取数据库…',0);},450);
    release=()=>{win.clearTimeout(timer);loading?.hide();release=undefined;};
    try {
      const text=await app.vault.read(file);
      if (id!==generation) return true;
      const targets=entryTargets(text,path);
      const hash=targets.length?await revision(text):'';
      if (id!==generation) return true;
      if (file.path!==path || app.vault.getFileByPath(path)!==file) {
        new Notice('数据库已移动，请重新选择');return true;
      }
      if (!targets.length) {new Notice('无法确定条目保存位置，请在数据库中选择视图');return false;}
      const {settings,view}=targets[0];
      active?.close();
      active=new AddCard(app,records(),settings,view,undefined,undefined,undefined,
        {name:file.basename,targets,revision:hash},()=>{active=undefined;});
      active.open();
    } catch {
      if (id===generation) new Notice('无法读取数据库，请检查文件是否已下载、配置是否完整');
    } finally {
      if (id===generation) release?.();
    }
    return true;
  };
  plugin.addCommand({id:'quick-database-entry',name:'在当前数据库新建条目',checkCallback:checking=>{
    const file=app.workspace.getActiveFile();
    if (file?.extension!=='base') return false;
    if (!checking) void open(file.path);
    return true;
  }});
  return open;
}
