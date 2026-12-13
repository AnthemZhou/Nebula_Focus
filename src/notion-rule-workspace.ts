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
  return config as {version: 1; sources: RuleSources};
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
  return link ? app.metadataCache.getFirstLinkpathDest(link[1],row.key)?.path : undefined;
}

export async function loadRuleWorkspace(app: App, rules: TFile) {
  const sources = readSources(await app.vault.cachedRead(rules));
  const rows = new Map<string, RuleRow>();
  for (const file of ruleFiles(app, rules)) {
    const properties = app.metadataCache.getFileCache(file)?.frontmatter;
    if (properties && typeof properties.nf_source_collection === 'string' && Object.hasOwn(sources, properties.nf_source_collection)) {
      rows.set(file.path, {key: file.path, source: properties.nf_source_collection, properties});
    }
  }
  const model = new NotionRuleModel(sources, [...rows.values()], (ref, row) => resolveRuleLink(app, ref, row), true);
  return {rows, model, sources};
}
