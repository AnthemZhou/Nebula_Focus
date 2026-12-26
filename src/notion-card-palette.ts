import {parseYaml,type App,type Plugin,type TFile} from 'obsidian';
import {cleanTagColors,ideaTagOrderKey} from './idea-tag-order';
import {object} from './record-rules';
import type {CardField,CardSettings} from './notion-view-model';
import type {RuleSources} from './notion-rule-model';
import {findRules,sourceFolder} from './notion-rule-workspace';
import {sourceEdit,type SourceEdit} from './notion-source-binding';
import type {CardActions} from './notion-card-edit';

type ReadOption=(key:string)=>unknown;
type Listener=(key?:string)=>void;
const stores=new WeakMap<App,{read:ReadOption;listeners:Set<Listener>;records:CardActions['service']}>();

// Share the native tag editor's per-vault preferences without depending on
// plugin settings having loaded before Obsidian restores its first view.
export function registerCardContext(plugin:Plugin,records:CardActions['service'],read:ReadOption=()=>undefined) {
  const store={read,records,listeners:new Set<Listener>()};
  stores.set(plugin.app,store);
  plugin.register(()=>{
    store.listeners.clear();
    if (stores.get(plugin.app)===store) stores.delete(plugin.app);
  });
  return (key?:string)=>{for (const notify of store.listeners) notify(key);};
}
export function watchPalette(app:App,refresh:Listener) {
  const store=stores.get(app);
  store?.listeners.add(refresh);
  return ()=>{store?.listeners.delete(refresh);};
}

function preference(app:App,key:string|null) {
  const value=key && stores.get(app)?.read(key);
  return object(value)?cleanTagColors(value.colors):{};
}
function marked(field:CardField|undefined) {
  return field?.type==='select' || field?.type==='multi-select' || field?.type==='status';
}

// A view config may be shared with the native table. Never mutate it.
export function applyCardPalette(app:App,settings:CardSettings,view:unknown) {
  const watched=new Set<string>();
  const fields={...settings.fields};
  for (const [name,field] of Object.entries(fields)) {
    if (!marked(field)) continue;
    const database=settings.layout.database;
    const key=ideaTagOrderKey(view,name) ?? (database ? JSON.stringify([database,name]) : null);
    if (key) watched.add(key);
    fields[name]={...field,optionColors:{...cleanTagColors(field.optionColors),...preference(app,key)}};
  }
  settings.fields=fields;
  return watched;
}

// A nested preview has no BasesView. Read its own sibling once for both
// palette and edit capabilities. The note renders even if the Base is offline.
export async function relatedContext(app:App,file:TFile,sources:RuleSources,source:string,properties:Record<string,unknown>) {
  const rules=findRules(app,file.path);
  const folder=rules && sourceFolder(rules,sources,source);
  if (!folder || !file.path.startsWith(folder+'/')) return;
  const path=file.path;
  let database=folder+'.base';
  if (!app.vault.getFileByPath(database) && /(^|\/)Records\//.test(folder))
    database=folder.replace(/(^|\/)Records\//,'$1Bases/')+'.base';
  const base=app.vault.getFileByPath(database);
  const colors=new Map<string,Record<string,string>>();
  let edit:SourceEdit|undefined;
  if (base) {
    const text=await app.vault.cachedRead(base),doc:unknown=parseYaml(text);
    if (base!==app.vault.getFileByPath(database) || base.path!==database || !object(doc) || !Array.isArray(doc.views) ||
        file.path!==path || app.vault.getFileByPath(path)!==file || findRules(app,path)!==rules) return;
    for (const view of doc.views) {
      if (!object(view) || !object(view.nebulaRecords)) continue;
      const {folder:path,defaults,fields}=view.nebulaRecords;
      if (path!==folder || !object(defaults) || defaults.nf_source_collection!==source || !object(fields)) continue;
      for (const [name,field] of Object.entries(fields)) if (object(field) && !colors.has(name) && object(field.optionColors))
        colors.set(name,cleanTagColors(field.optionColors));
    }
    const service=stores.get(app)?.records;
    if (service) {
      try {edit=sourceEdit(base,doc,text,folder,source,{path,properties},service);}
      catch { /* An unrecognized view is still safe to read. */ }
    }
  }
  return {edit,palette:(name:string)=>({...colors.get(name),...preference(app,JSON.stringify([database,name]))})};
}
