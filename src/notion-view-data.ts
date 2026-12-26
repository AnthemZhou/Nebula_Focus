import type {App, BasesEntry, TFile} from 'obsidian';
import {computed, type RuleResult} from './notion-rule-model';
import {findRules, loadRuleWorkspace} from './notion-rule-workspace';
import type {RuleWatch} from './notion-rule-watch';
import {relationDisplay} from './notion-related';
import {displayRuleValue, isStyled, type RuleValue} from './notion-text-style';
import {asText, naked, type CardRow, type CardSettings} from './notion-view-model';

// Bases owns query membership and order. Resolve the properties used by this
// layout before grouping, choosing a cover, or aggregating a chart. Nothing
// here writes through to the metadata cache or the original note.
function layoutKeys(settings:CardSettings) {
  const {layout,group,titleProperty,columns}=settings;
  const keys=layout.kind==='line' ? [layout.x,layout.aggregate==='count'?undefined:layout.y,layout.series] :
    [titleProperty,group,layout.defaultDate,layout.endDate,layout.coverProperty,...columns.map(naked)];
  return [...new Set(keys.filter((key):key is string=>!!key && !/^(?:file\.|formula\.|nf_)/.test(key)))];
}
function plain(value:RuleValue):unknown {
  if (Array.isArray(value)) return value.map(plain);
  return isStyled(value) ? displayRuleValue(value) : value;
}

type Workspace=Awaited<ReturnType<typeof loadRuleWorkspace>>;
function calculate(cards:CardRow[],keys:string[],workspace:Workspace,title:string) {
  const {model,sources,rows}=workspace;
  const selection=new Map<string,string[]>();
  for (const card of cards) {
    const row=rows.get(card.entry.file.path);
    if (!row) continue;
    const schema=card.schema=sources[row.source].properties;
    let fields=selection.get(row.source);
    if (!fields) {
      fields=keys.filter(k=>Object.hasOwn(schema,k) && (computed(schema[k].type) || !!schema[k].relation));
      selection.set(row.source,fields);
    }
    if (!fields.length) continue;
    const values=card.values={...row.properties};
    const results=card.results=new Map<string,RuleResult>();
    const calculations=fields.filter(key=>computed(schema[key].type));
    for (const key of fields) if (schema[key].relation) {
      try {
        const links=relationDisplay(model,row,key);
        Object.defineProperty(values,key,{value:links,enumerable:true,writable:true,configurable:true});
      } catch (error) {
        results.set(key,{name:key,error:error instanceof Error?error.message:'关联待核对'});
        Object.defineProperty(values,key,{value:[],enumerable:true,writable:true,configurable:true});
      }
    }
    for (const result of calculations.length ? model.fields(row,calculations) : []) {
      results.set(result.name,result);
      // Never put an old total on the chart if a linked note is unavailable.
      const value='value' in result ? plain(result.value) : null;
      Object.defineProperty(values,result.name,{value,enumerable:true,writable:true,configurable:true});
    }
    if (results.has(title)) card.title=asText(values[title]) ?? asText(values.title) ?? card.entry.file.basename;
  }
  return new Set([...selection].filter(([,fields])=>fields.length).map(([id])=>id));
}

export function prepareView(app:App,entries:BasesEntry[],settings:CardSettings) {
  const keys=layoutKeys(settings);
  const owners=new Map<string,TFile|null>();
  const batches=new Map<TFile,CardRow[]>();
  const cards=entries.map(entry=>{
    const {file}=entry;
    const values:Record<string,unknown>=app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const title=asText(values[settings.titleProperty]) ?? asText(values.title) ?? file.basename;
    const card:CardRow={entry,values,title};
    if (keys.length && typeof values.nf_source_collection==='string') {
      const folder=file.path.slice(0,file.path.lastIndexOf('/')+1);
      let owner=owners.get(folder);
      if (owner===undefined) {
        owner=findRules(app,file.path);
        owners.set(folder,owner);
      }
      if (owner) {
        let rows=batches.get(owner);
        if (!rows) batches.set(owner,rows=[]);
        rows.push(card);
      }
    }
    return card;
  });
  const rules=[...batches.keys()];
  const resolve=async(current:()=>boolean,watch:RuleWatch)=>{
    const missing=new Set<CardRow>();
    await Promise.all([...batches].map(async ([owner,batch])=>{
      const workspace=await loadRuleWorkspace(app,owner).catch(()=>null);
      if (!current()) return;
      if (!workspace) {for (const card of batch) missing.add(card);return;}
      const ids=calculate(batch,keys,workspace,settings.titleProperty);
      if (ids.size) watch.include(owner,workspace.sources,ids);
    }));
    return missing;
  };
  return {cards,rules,resolve};
}
