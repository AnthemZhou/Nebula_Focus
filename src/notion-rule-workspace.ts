import type {App, TFile} from 'obsidian';
import {NotionRuleModel, type RuleSources, type RuleRow} from './notion-rule-model';

export const RULES_FILE = 'nebula-notion-rules.json';
export function findRules(app: App, path: string): TFile | null {
  const parts = path.split('/'); parts.pop();
  while (true) {
    const file = app.vault.getFileByPath([...parts, RULES_FILE].join('/'));
    if (file) return file;
    if (!parts.pop()) return null;
  }
}
export function readRuleDocument(text: string) {
  const config: unknown = JSON.parse(text);
  if (!config || typeof config !== 'object' || !('version' in config) || config.version !== 1 ||
    !('sources' in config) || !config.sources || typeof config.sources !== 'object') throw Error('无法读取 Notion 核算规则文件');
  const sources = config.sources as RuleSources;
  for (const source of Object.values(sources)) {
    if (!source?.properties || typeof source.properties !== 'object' ||
      !Object.values(source.properties).every(p => p && typeof p.type === 'string')) throw Error('规则文件缺少字段类型');
  }
  return config as {version: 1; autoRefresh?: boolean; sources: RuleSources};
}
export function readSources(text: string): RuleSources {return readRuleDocument(text).sources;}

export function ruleScope(app: App, rules: TFile, folders?: Map<string, boolean>) {
  const prefix = rules.path.slice(0,-RULES_FILE.length);
  return ({path}: TFile) => {
    if (!path.startsWith(prefix) || /(?:^|\/)[_.]/.test(path.slice(prefix.length))) return false;
    if (!folders) return findRules(app,path)?.path === rules.path;
    const folder = path.slice(0, path.lastIndexOf('/') + 1);
    let included = folders.get(folder);
    if (included === undefined) {
      included = findRules(app,path)?.path === rules.path;
      folders.set(folder, included);
    }
    return included;
  };
}

// Cache folder ownership only during this synchronous pass. A nested rules
// file may appear or disappear while a batch is waiting for a vault write.
export function ruleFiles(app: App, rules: TFile) {
  return app.vault.getMarkdownFiles().filter(ruleScope(app, rules, new Map()));
}
export function resolveRuleLink(app: App, ref: string, row: RuleRow) {
  const link = /^\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]$/.exec(ref);
  if (!link) return;
  const file = link[1].endsWith('.md') ? link[1] : link[1] + '.md';
  return app.vault.getFileByPath(file)?.path ?? app.metadataCache.getFirstLinkpathDest(link[1],row.key)?.path;
}

async function collectWorkspace(app:App,rules:TFile) {
  const sources = readSources(await app.vault.cachedRead(rules));
  const rows = new Map<string, RuleRow>();
  for (const file of ruleFiles(app, rules)) {
    const properties = app.metadataCache.getFileCache(file)?.frontmatter;
    if (properties && belongsToSource(rules, sources, properties.nf_source_collection, file.path)) {
      rows.set(file.path, {key: file.path, source: properties.nf_source_collection, properties});
    }
  }
  const model = new NotionRuleModel(sources, [...rows.values()], (ref, row) => resolveRuleLink(app, ref, row), true);
  return {rows, model, sources};
}

// Multiple embeds often receive the same synchronous Bases update. Join
// those reads for this turn only. A later metadata change must always get a
// fresh graph, even if the previous rules file is still downloading.
type WorkspaceRead=ReturnType<typeof collectWorkspace>;
const reading=new WeakMap<TFile,{app:App;path:string;read:WorkspaceRead}>();
export async function loadRuleWorkspace(app:App,rules:TFile) {
  const active=reading.get(rules);
  if (active && active.app===app && active.path===rules.path) return {...await active.read};
  const request={app,path:rules.path,read:collectWorkspace(app,rules)};
  reading.set(rules,request);
  queueMicrotask(()=>{if (reading.get(rules)===request) reading.delete(rules);});
  // Editors replace their top-level sources with a private draft.
  return {...await request.read};
}

// Paths stored in a rules file are relative to its owner, even when that
// whole backup has been moved into a subfolder of another vault.
export function sourceFolder(rules: TFile, sources: RuleSources, source: string) {
  if (!Object.hasOwn(sources, source)) return;
  const folder = sources[source].folder ?? 'Records/' + source;
  if (typeof folder !== 'string' || !folder || folder.split('/').some(part =>
    !part || /^[._]/.test(part) || /[\\\r\n]/.test(part))) return;
  return rules.path.slice(0,-RULES_FILE.length) + folder;
}

// Some older hand-authored workspaces have no record folder. Retain their
// scope, but never treat a copied note outside a declared folder as a member.
export function belongsToSource(rules:TFile, sources:RuleSources, source:unknown, path:string): source is string {
  if (typeof source !== 'string' || !Object.hasOwn(sources,source)) return false;
  if (sources[source].folder === undefined) return true;
  const folder=sourceFolder(rules,sources,source);
  return !!folder && path.startsWith(folder + '/');
}
