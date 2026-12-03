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

export function ruleScope(app: App, rules: TFile) {
  const prefix = rules.path.slice(0,-RULES_FILE.length);
  return (file: TFile) => file.path.startsWith(prefix) &&
    !file.path.slice(prefix.length).split('/').some(p => p.startsWith('_') || p.startsWith('.')) &&
    findRules(app,file.path)?.path === rules.path;
}
export function resolveRuleLink(app: App, ref: string, row: RuleRow) {
  const link = /^\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]$/.exec(ref);
  return link ? app.metadataCache.getFirstLinkpathDest(link[1],row.key)?.path : undefined;
}

export async function loadRuleWorkspace(app: App, rules: TFile) {
  const sources = readSources(await app.vault.cachedRead(rules));
  const rows = new Map<string, RuleRow>();
  const inScope = ruleScope(app, rules);
  for (const file of app.vault.getMarkdownFiles()) {
    if (!inScope(file)) continue;
    const properties = app.metadataCache.getFileCache(file)?.frontmatter;
    if (properties && typeof properties.nf_source_collection === 'string' && Object.hasOwn(sources, properties.nf_source_collection)) {
      rows.set(file.path, {key: file.path, source: properties.nf_source_collection, properties});
    }
  }
  const model = new NotionRuleModel(sources, [...rows.values()], (ref, row) => resolveRuleLink(app, ref, row), true);
  return {rows, model, sources};
}
