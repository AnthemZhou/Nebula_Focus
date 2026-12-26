import type {App,TFile} from 'obsidian';
import {cleanTagColors} from './idea-tag-order';
import {importedPageLabel,sourceId} from './page-tree';
import type {NotionRuleModel,RuleRow,RuleSources} from './notion-rule-model';
import {aliasNames,asText,cleanLink,strings,type CardField} from './notion-view-model';

export function memberLabel(row:RuleRow,titleKey:string) {
  const stem=row.key.split('/').pop()!.replace(/\.md$/,'');
  for (const candidate of [asText(row.properties[titleKey]),asText(row.properties.title),...aliasNames(row.properties.aliases)]) {
    const name=candidate?.trim();
    if (!name || sourceId.test(name)) continue;
    return cleanLink(importedPageLabel(name,{nf_source_id:row.properties.nf_source_id}) ?? name);
  }
  return importedPageLabel(stem,row.properties) ?? (sourceId.test(stem)?'未命名记录':stem);
}
export function titleKey(sources:RuleSources,source:string) {
  const props=sources[source]?.properties ?? {};
  return Object.keys(props).find(key=>props[key].type==='title') ?? 'title';
}

export type RelatedItem={id:string;name:string;description?:string;aliases?:string[]};
export function distinguish(items:RelatedItem[]) {
  const counts=new Map<string,number>(),indexes=new Map<string,number>();
  for (const item of items) counts.set(item.name,(counts.get(item.name) ?? 0)+1);
  for (const item of items) if (counts.get(item.name)!>1) {
    const n=(indexes.get(item.name) ?? 0)+1;
    indexes.set(item.name,n);
    item.description='同名记录 '+n+' / '+counts.get(item.name);
  }
}

// Alias paths are for display only. Never write these synthesized labels or
// reverse-only links into the source note just because a card was opened.
export function relationDisplay(model:NotionRuleModel,row:RuleRow,key:string) {
  const members=model.members(row,key);
  if (!members.length) return [];
  const title=titleKey(model.sources,members[0].source);
  const raw=row.properties[key];
  const links=typeof raw==='string'?[raw]:strings(raw);
  const aliases=new Map<string,string>();
  for (const ref of links) {
    const match=/^\[\[([^\]|#]+)\|([^\]]+)\]\]$/.exec(ref);
    if (match && !sourceId.test(match[2])) aliases.set(match[1].replace(/\.md$/,''),match[2]);
  }
  return members.map(member=>{
    const id=member.key.replace(/\.md$/,'');
    const name=(aliases.get(id) || memberLabel(member,title)).replace(/[[\]|\r\n]/g,' ');
    return '[['+id+'|'+name+']]';
  });
}

// Use prevalidated member handles. Navigation never promotes an arbitrary
// path returned by a text formula to a record in another database.
export async function previewMembers(app:App,host:HTMLElement,files:Map<string,TFile|null>,paths:string[],index:number,
  sources:RuleSources,source:string,property?:string) {
  const file=files.get(paths[index]);
  const entries=paths.flatMap(path=>{
    const f=files.get(path);
    return f && f.path===path && app.vault.getFileByPath(path)===f &&
      app.metadataCache.getFileCache(f)?.frontmatter?.nf_source_collection===source ? [f] : [];
  });
  if (!file || !entries.includes(file)) throw Error('来源已移动或删除，请重新打开。');
  const {CardPeek}=await import('./notion-peek');
  if (!host.isConnected) return;
  const fields:Record<string,CardField>=Object.create(null) as Record<string,CardField>;
  for (const [name,field] of Object.entries(sources[source].properties))
    fields[name]={type:field.type.replace(/_/g,'-'),readOnly:true,optionColors:cleanTagColors(field.optionColors)};
  new CardPeek(app,entries.map(f=>({entry:{file:f}})),entries.indexOf(file),{
    layout:{kind:'list',sourceView:''},fields,titleProperty:titleKey(sources,source),columns:property?[`note.${property}`]:[],
    relatedPreview:true,
  },()=>{}).open();
}
