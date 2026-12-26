import {parseYaml} from 'obsidian';
import {object,recordFilter,recordSchema,safePath} from './record-rules';
import type {CardSettings} from './notion-view-model';

export type EntryTarget={view:string;settings:CardSettings;hint:string};
export type EntryScope={name:string;revision:string;targets:EntryTarget[]};

// Plan from one Base, without walking or downloading the rows. The service
// will check the actual title, template, filters and schema again on commit.
export function entryTargets(text:string,database:string):EntryTarget[] {
  const doc:unknown=parseYaml(text);
  if (!object(doc) || !Array.isArray(doc.views)) throw Error('无法读取数据库配置');
  const folderName=safePath(database,'.base').slice(0,-5);
  const views=doc.views.filter(object);
  const names=new Map<unknown,number>();
  for (const v of views) names.set(v.name,(names.get(v.name)??0)+1);
  const targets=new Map<string,EntryTarget>();
  const rank=(v:Record<string,unknown>)=>(v.filters?0:8)+(v.type==='table'?4:0)+(v.name==='全部记录'?2:0);
  for (const view of views.sort((a,b)=>rank(b)-rank(a))) {
    const meta=object(view.nebulaRecords)?view.nebulaRecords:doc.nebulaRecords;
    const name=view.name;
    if (!object(meta) || typeof name!=='string' || !name.trim() || names.get(name)!==1 ||
        typeof meta.folder!=='string' || !meta.folder || view.nebulaAllowCreate===false) continue;
    try {
      const filter=recordFilter([doc.filters,view.filters]);
      const folder=safePath(meta.folder);
      if (filter.unsupported.length || filter.scope.folder!==folder || filter.scope.exactPath) continue;
      const schema=recordSchema(doc,view,[],filter);
      if (!schema.canCreate || schema.folder!==folder) continue;
      const source=object(meta.defaults)?meta.defaults.nf_source_collection:undefined;
      const collection=typeof source==='string' && source.trim()?source:undefined;
      if (schema.defaults.nf_source_collection!==collection || !collection && folder!==folderName) continue;
      if (collection && !schema.titleProperty) continue;
      if (schema.titleProperty && !schema.fields.some(f=>f.key===schema.titleProperty && f.writable)) continue;
      // A title-only action cannot invent missing properties. Skip views
      // which require a specific row, attachment, or non-default condition.
      const example={...schema.defaults};
      if (schema.titleProperty) example[schema.titleProperty]='新条目';
      if (!filter.test({path:folder+'/新条目.md',properties:example})) continue;
      const defaults=Object.entries(schema.defaults).sort(([a],[b])=>a.localeCompare(b));
      const fingerprint=JSON.stringify([folder,schema.titleProperty,defaults]);
      if (targets.has(fingerprint)) continue;
      const hint=defaults.filter(([key,value])=>!key.startsWith('nf_') && ['number','string','boolean'].includes(typeof value))
        .map(([key,value])=>key+' · '+String(value)).join('，');
      const settings:CardSettings={layout:{kind:'list',database,sourceView:''},folder,collection,
        fields:Object.fromEntries(schema.fields.filter(f=>f.writable).map(f=>[f.key,f])),
        titleProperty:schema.titleProperty??'file.name',columns:[]};
      targets.set(fingerprint,{view:name,settings,hint});
    } catch { /* Other views in this Base may still be usable. */ }
  }
  return [...targets.values()];
}
