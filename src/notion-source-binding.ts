import type {TFile} from 'obsidian';
import {object,recordFilter,recordSchema,type RecordData} from './record-rules';
import type {CardField} from './notion-view-model';
import type {CardActions} from './notion-card-edit';

export type SourceEdit={
  database:string;
  actions:CardActions;
  fields:Map<string,CardField>;
};

// A link identifies a record, never an editing scope. Use only a managed view
// that actually contains this record and explicitly declares its fields.
export function sourceEdit(file:TFile,base:Record<string,unknown>,schemaText:string,folder:string,source:string,
  record:RecordData,service:CardActions['service']):SourceEdit|undefined {
  if (!Array.isArray(base.views) || record.properties.nf_source_collection!==source ||
      !record.path.startsWith(folder+'/')) return;
  const views=base.views.filter(object);
  const sorted=views.slice().sort((a,b)=>Number(b.type==='table')-Number(a.type==='table'));
  for (const view of sorted) {
    const name=view.name;
    if (typeof name!=='string' || !name.trim() || views.filter(item=>item.name===name).length!==1 ||
        !object(view.nebulaRecords)) continue;
    const {folder:declared,defaults,fields}=view.nebulaRecords;
    if (declared!==folder || !object(defaults) || defaults.nf_source_collection!==source || !object(fields)) continue;
    const filter=recordFilter([base.filters,view.filters]);
    if (filter.unsupported.length || filter.scope.folder!==folder || !filter.test(record)) continue;
    const schema=recordSchema(base,view,[record],filter);
    const allowed=new Map<string,CardField>();
    for (const field of schema.fields) {
      const spec=fields[field.key];
      if (!field.writable || field.key===schema.titleProperty || !object(spec) || spec.type!==field.type) continue;
      allowed.set(field.key,field);
    }
    return {database:file.path,actions:{view:name,service,schemaText},fields:allowed};
  }
}
