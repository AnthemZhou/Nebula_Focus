import {Notice,type App,type BasesPropertyId,type TFile} from 'obsidian';
import {isIdeaEntry,object,type IdeaView,type IdeaFile} from './idea-native';
import {viewSettings,strings} from './notion-view-model';
import {CardPeek} from './notion-peek';
import {CardEdit,canEditCardValue} from './notion-card-edit';
import type {RecordService} from './record-api';
import {noteHeader} from './note-source';
import {editableInterval,type RecordInterval} from './record-date';

// Prefer actual view membership over a vault-wide query. A large native
// table keeps only visible rows in the DOM, and one page can be in two groups.
export function tablePages(app:App,view:IdeaView,selected:TFile) {
  const data=view.data,files=new Set<TFile>();
  const include=(value:unknown)=>{
    if (!isIdeaEntry(value) || value.file.extension!=='md') return;
    const file=app.vault.getFileByPath(value.file.path);
    if (file && file===value.file) files.add(file);
  };
  if (Array.isArray(data?.groupedData)) for(const group of data.groupedData as unknown[]) {
    if (object(group) && Array.isArray(group.entries)) group.entries.forEach(include);
  }
  if (!files.size && Array.isArray(data?.data)) data.data.forEach(include);
  if (!files.size) view.rows?.forEach(row=>include(row.entry));
  // Never substitute a neighbouring record after a rerender.
  return files.has(selected)?Array.from(files):[selected];
}

function database(view:IdeaView) {
  const query=view.config.query,file=object(query) && query.file;
  const path=object(file)?file.path:file;
  if (typeof path==='string' && path.endsWith('.base')) return path;
}

function settingsFor(view:IdeaView) {
  const config=view.config;
  const props=view.data?.properties ?? config.getOrder?.();
  const columns=strings(props).filter((p):p is BasesPropertyId=>/^(?:note|file|formula)\./.test(p));
  const settings=viewSettings({get:k=>config.get?.(k)},'list',columns);
  // A link in a layout must not redirect an edit outside the open table.
  settings.layout.database=database(view);
  return settings;
}

export class TablePreview {
  private viewer?:CardPeek;
  constructor(private app:App,private service:()=>RecordService) {}
  open(view:IdeaView,target:IdeaFile) {
    const file=this.app.vault.getFileByPath(target.path);
    if (!file || file!==target || file.extension!=='md') return;
    const pages=tablePages(this.app,view,file);
    const settings=settingsFor(view);
    this.close();
    const modal=this.viewer=new CardPeek(this.app,pages.map(file=>({entry:{file}})),pages.indexOf(file),settings,()=>{
      if (this.viewer===modal) this.viewer=undefined;
    },{service:this.service,view:view.config.name});
    modal.open();
  }
  close() {this.viewer?.close();this.viewer=undefined;}

  canEditPeriod(view:IdeaView,key:string) {
    if (!database(view) || !view.config.get || !view.updateProperty || view._loaded===false ||
        view.isReadOnly || view.readOnly || view.queryController?.readOnly || view.queryController?.isReadOnly) return false;
    try {
      const records=view.config.get('nebulaRecords');
      const spec=object(records) && object(records.fields) && records.fields[key];
      return object(spec) && !spec.readOnly && (spec.type==='date' || spec.type==='datetime');
    } catch {return false;}
  }
  async period(view:IdeaView,target:IdeaFile,key:string,expected:RecordInterval,current:()=>boolean) {
    const path=target.path,file=this.app.vault.getFileByPath(path),name=view.config.name;
    if (!file || file!==target || file.extension!=='md' || !current()) return;
    const settings=settingsFor(view),db=settings.layout.database;
    if (!db || !settings.folder || !settings.collection || !path.startsWith(settings.folder+'/')) {
      new Notice('当前视图无法确认日期所属的数据库');return;
    }
    const text=await this.app.vault.read(file);
    if (!current() || !this.canEditPeriod(view,key) || db!==database(view) || view.config.name!==name ||
      file.path!==path || file!==this.app.vault.getFileByPath(path)) return;
    const values=noteHeader(text).properties;
    const original=editableInterval(values[key],values.nf_date_ranges,key);
    const spec=settings.fields[key];
    if (values.nf_source_collection!==settings.collection || !original || original.start!==expected.start ||
        original.end!==expected.end || !canEditCardValue(key,spec,values,null,path)) {
      new Notice('日期或记录已发生变化，请刷新后重试');return;
    }
    new CardEdit(this.app,{service:this.service,view:name},db,path,text,key,spec,original,null).open();
  }
}
