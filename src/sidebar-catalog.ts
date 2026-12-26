import {sourceId, type PageNode} from './page-tree';

/** Resolve merged folder notes by either their tree id or their file path. */
export function indexSidebarNodes(nodes: Iterable<PageNode>) {
  const index = new Map<string, PageNode>();
  for (const node of nodes) {
    index.set(node.id, node);
    if (node.filePath && node.filePath !== node.id) index.set(node.filePath, node);
  }
  return index;
}

// Display paths are derived from the tree. In particular, a database's file
// can be stored outside the folder that contains its records.
export function pageParents(node: PageNode, index: ReadonlyMap<string, PageNode>): PageNode[] {
  const result: PageNode[] = [];
  for (let parent = index.get(node.parent); parent; parent = index.get(parent.parent)) {
    if (parent === node || result.includes(parent)) break;
    result.push(parent);
  }
  return result.reverse();
}

const importIdSuffix = /[ -](?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
export function readableName(text: string, fallback = '未命名页面') {
  const name = text.trim().replace(importIdSuffix, '').trim();
  return !name || sourceId.test(name) ? fallback : name;
}

export function pageLocation(parents: readonly PageNode[], compact = true) {
  const labels = parents.map(parent => readableName(parent.title, parent.kind === 'database' ? '未命名数据库' : '未命名文件夹'));
  if (compact && labels.length > 4) labels.splice(1, labels.length - 3, '…');
  return labels.join(' › ');
}

/** Put the nearest real location last. The UI can drop the optional prefix
 * without losing the actual database or folder when the drawer narrows. */
export function displayParents(parents: readonly PageNode[]) {
  const levels = parents.filter(parent => parent.kind !== 'folder' ||
    !['Database','Pages','Records','Bases'].includes(parent.title));
  return levels.length ? levels : parents;
}
export function activityLocation(parents: readonly PageNode[]) {
  const trail = displayParents(parents);
  const last = trail.at(-1);
  const previous = trail.at(-2);
  return {
    parent: last ? pageLocation([last]) : '',
    ancestor: previous ? pageLocation([previous]) : '',
  };
}

export type SearchScope = {kind: 'databases'} | {kind: 'branch'; id: string; title: string};
type Entry = {title: string; aliases: string[]; labels:string[]; path: string};
type SearchPreferences = {scope?: SearchScope; recent?: readonly string[]; includeFolder?:(node:PageNode)=>boolean};
const normalized = (value: string) => value.normalize('NFKC').toLocaleLowerCase().trim().replace(/\s+/g, ' ');
const tokens = (query: string) => query.split(/[/\s]+/).filter(Boolean);

/** Score whole names first. A path can narrow a result but matching only a
 * parent must not flood the list with all of its descendants. */
function score(entry: Entry, query: string, parts: string[]): number {
  const {title, aliases} = entry;
  if (title === query) return 0;
  if (aliases.includes(query)) return 1;
  if (title.startsWith(query)) return 2;
  if (title.includes(query)) return 3;
  if (aliases.some(name => name.includes(query))) return 4;
  if (!parts.length) return -1;
  if (parts.length > 1) {
    if (parts.every(part => title.includes(part))) return 5;
    const inName = (part: string) => title.includes(part) || aliases.some(name => name.includes(part));
    if (parts.some(inName) && parts.every(part => inName(part) || entry.path.includes(part))) return 6;
  }
  return -1;
}

/** A per-picker index. Never reads Markdown bodies and is discarded as soon
 * as the modal closes or file metadata changes. */
export class SidebarCatalog {
  readonly index: Map<string, PageNode>;
  readonly pages: PageNode[];
  readonly databases: PageNode[];
  private readonly files: PageNode[];
  private readonly folders: PageNode[];
  private entries = new Map<PageNode, Entry>();
  private locations = new Map<string, string>();
  private branches = new Map<string, PageNode[]>();

  constructor(nodes: PageNode[], private aliases: (node: PageNode) => unknown = () => undefined) {
    this.index = indexSidebarNodes(nodes);
    this.files = nodes.filter(node => !!node.filePath && (node.kind === 'page' || node.kind === 'database'));
    this.folders = nodes.filter(node => node.kind==='folder' && !node.filePath && node.folderPath);
    this.pages = this.files.filter(node => node.kind === 'page');
    this.databases = this.files.filter(node => node.kind === 'database');
  }

  private entry(node: PageNode) {
    let item = this.entries.get(node);
    if (!item) {
      const names = node.kind === 'page' ? this.aliases(node) : undefined;
      const title = normalized(node.title);
      const labels = (Array.isArray(names) ? names : [names])
        .filter((value): value is string => typeof value === 'string')
        .map(value=>readableName(value,'')).filter(name => !!name && normalized(name)!==title);
      const aliases=labels.map(normalized);
      let path = this.locations.get(node.parent);
      if (path === undefined) {
        path = normalized(pageLocation(pageParents(node, this.index), false));
        this.locations.set(node.parent, path);
      }
      item = {title, aliases, labels, path};
      this.entries.set(node, item);
    }
    return item;
  }

  /** Show the alias that explains a match, without exposing raw import ids. */
  matchingAlias(node:PageNode,value:string) {
    const query=normalized(value);
    if (!query || node.kind!=='page') return;
    const entry=this.entry(node);
    if (!entry.aliases.length || entry.title.includes(query)) return;
    const literal=entry.aliases.findIndex(name=>name.includes(query));
    if (literal>=0) return entry.labels[literal];
    const missing=tokens(query).filter(part=>!entry.title.includes(part) && !entry.path.includes(part));
    return entry.labels[entry.aliases.findIndex(name=>missing.some(part=>name.includes(part)))];
  }

  private scoped(scope?: SearchScope) {
    if (!scope) return this.files;
    if (scope.kind === 'databases') return this.databases;
    const root = this.index.get(scope.id);
    if (!root) return [];
    // Follow parent ids instead of testing prefixes. Imported bases can have
    // their file in Bases/ and their children in Records/.
    let files = this.branches.get(root.id);
    if (!files) {
      files = this.files.filter(node => node !== root && pageParents(node, this.index).includes(root));
      this.branches.set(root.id, files);
    }
    return files;
  }

  /** Return separate lists so an unavailable or slow file never blocks title
   * matches. Stable sorting keeps manual order between equally relevant hits. */
  find(value: string, {scope, recent = [],includeFolder}: SearchPreferences = {}) {
    const query = normalized(value);
    const parts = tokens(query);
    const files = this.scoped(scope);
    if (!query) {
      const recentFiles = new Set<PageNode>();
      if (!scope) {
        for (const path of recent) {
          const node = this.index.get(path);
          if (node && node.filePath === path && (node.kind === 'database' || node.kind === 'page')) recentFiles.add(node);
        }
      }
      return {recent: [...recentFiles], matches: (scope ? files : this.pages).filter(node => !recentFiles.has(node)), remaining: [] as PageNode[]};
    }
    const ranked: {node: PageNode; rank: number}[] = [];
    const remaining: PageNode[] = [];
    for (const node of files) {
      const rank = score(this.entry(node), query, parts);
      if (rank >= 0) ranked.push({node, rank});
      else if (node.kind === 'page') remaining.push(node);
    }
    if (includeFolder && scope?.kind!=='databases') {
      const parent=scope && this.index.get(scope.id);
      for (const node of this.folders) {
        const rank=score(this.entry(node),query,parts);
        if (rank<0 || (scope && (!parent || !pageParents(node,this.index).includes(parent)))) continue;
        if (includeFolder(node)) ranked.push({node,rank});
      }
    }
    ranked.sort((a, b) => a.rank - b.rank);
    return {recent: [] as PageNode[], matches: ranked.map(hit => hit.node), remaining};
  }
}
