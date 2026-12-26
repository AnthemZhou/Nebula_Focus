/** A presentation-only tree: merging and reordering never move vault files. */
export interface TreeEntry {
  path: string;
  name: string;
  children?: TreeEntry[];
  extension?: string;
  stat?: {mtime: number};
}

export interface PageNode {
  id: string;
  parent: string;
  title: string;
  filePath?: string;
  folderPath?: string;
  kind: 'page' | 'database' | 'canvas' | 'folder' | 'attachment';
  children: PageNode[];
  modifiedTime?: number;
  /** Direct file timestamp for a folder note or a database with children. */
  fileModifiedTime?: number;
}

export const pageSortLabels = {manual: '手动排序', name: '按名称排序', modified: '按最近更新排序'} as const;
export type PageSort = keyof typeof pageSortLabels;
export const sectionLabels = {favorites:'置顶', projects:'项目', databases:'数据库', pages:'页面'} as const;
export type PageSection = keyof typeof sectionLabels;
export function isPageSort(value: unknown): value is PageSort {
  return typeof value === 'string' && Object.hasOwn(pageSortLabels, value);
}

export interface PageTreeSettings {
  expanded: string[];
  collapsedSections?: PageSection[];
  favorites: string[];
  order: Record<string, string[]>;
  sort: PageSort;
  sortBeforeRecent?: 'manual' | 'name';
  activityByDate?: true;
  showAttachments: boolean;
  openOnStartup: boolean;
  hiddenPaths: string[];
}

const strings = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : [];

/** Preferences use vault-relative paths, never filesystem locations or globs. */
export function readHiddenPagePaths(value: unknown): string[] {
  return [...new Set(strings(value).flatMap(value => {
    const path = value.trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
    const parts = path.split('/');
    if (!path || parts.some(part => part === '..' || part === '.') || /^[a-z][a-z\d+.-]*:/i.test(path)) return [];
    return [path];
  }))];
}

function hiddenPagePath(path: string, settings: PageTreeSettings): boolean {
  // Generated view configurations remain usable by embeds, links and Home.
  // Only this presentation tree excludes their implementation directory.
  return ['Nebula Views', ...settings.hiddenPaths].some(hidden => path === hidden || path.startsWith(hidden + '/'));
}

export function readPageTreeSettings(value: unknown): PageTreeSettings {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Partial<PageTreeSettings> : {};
  const {sortBeforeRecent, collapsedSections, activityByDate, ...other} = raw;
  const collapsed = strings(collapsedSections).filter((id): id is PageSection => Object.hasOwn(sectionLabels,id));
  return {
    ...other,
    ...(activityByDate === true ? {activityByDate} : {}),
    ...(collapsed.length ? {collapsedSections: collapsed} : {}),
    ...(raw.sort === 'modified' && (sortBeforeRecent === 'name' || sortBeforeRecent === 'manual') ? {sortBeforeRecent} : {}),
    expanded: strings(raw.expanded), favorites: strings(raw.favorites),
    order: Object.fromEntries(Object.entries(raw.order && typeof raw.order === 'object' ? raw.order : {})
      .filter(([, values]) => Array.isArray(values)).map(([key, values]) => [key, strings(values)])),
    sort: isPageSort(raw.sort) ? raw.sort : 'manual', showAttachments: raw.showAttachments === true,
    openOnStartup: raw.openOnStartup === true,
    hiddenPaths: readHiddenPagePaths(raw.hiddenPaths),
  };
}

function extension(entry: TreeEntry) {return (entry.extension ?? entry.name.split('.').pop() ?? '').toLowerCase();}
function stem(entry: TreeEntry) {return entry.name.slice(0, -(extension(entry).length + 1));}
const compare = new Intl.Collator('zh-CN', {numeric: true, sensitivity: 'base'});

export const sourceId = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const trailingId = /[ -](?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
export function importedPageLabel(name: string, front?: Record<string,unknown>, heading?: string) {
  const imported = typeof front?.nf_source_id === 'string';
  if (!sourceId.test(name) && !(imported && trailingId.test(name))) return;
  const aliases: unknown = front?.aliases;
  const candidates: unknown[] = [front?.title, ...(Array.isArray(aliases) ? aliases as unknown[] : [aliases]), heading];
  for (const text of candidates) if (typeof text === 'string' && text.trim() && !sourceId.test(text.trim())) {
    return text.trim().replace(trailingId, '');
  }
  if (imported) return sourceId.test(name) ? '未命名页面' : name.replace(trailingId, '');
}
export interface TreeLabels {
  page(path: string): string | undefined;
  sources(root: string): ReadonlyMap<string, string> | undefined;
}
export function pageOrderGroup(node: PageNode): number {
  if (node.kind === 'database' || (node.folderPath && node.title === 'Database')) return 0;
  return node.folderPath && node.title === 'Pages' ? 1 : 2;
}
function latestUpdate(file: TreeEntry | undefined, children: PageNode[]): number {
  return children.reduce((latest, child) => Math.max(latest, child.modifiedTime ?? 0), file?.stat?.mtime ?? 0);
}

export function compareRecent(a: PageNode,b: PageNode) {
  return (b.modifiedTime ?? 0) - (a.modifiedTime ?? 0) || compare.compare(a.title, b.title) || a.id.localeCompare(b.id);
}

export function buildPageTree(root: TreeEntry, settings: PageTreeSettings, labels?: TreeLabels): PageNode[] {
  function visit(folder: TreeEntry, excluded?: TreeEntry, project?: TreeEntry): PageNode[] {
    if (folder.children?.some(x => x.name === 'schema.json') && folder.children.some(x => x.name === 'manifest.json') && folder.children.some(x => x.name === 'index.json')) project = folder;
    const records = project?.children?.find(x => x.name === 'Records' && x.children);
    const inRecords = folder === records;
    const bases = inRecords ? project?.children?.find(x => x.name === 'Bases')?.children : undefined;
    const databaseName = (id: string) => project && labels?.sources(project.path)?.get(id) || '未命名数据库';
    const pageName = (entry: TreeEntry) => {
      const name = stem(entry);
      if (!sourceId.test(name) && !(project && trailingId.test(name))) return name;
      return labels?.page(entry.path) || (sourceId.test(name) ? '未命名页面' : name.replace(trailingId, ''));
    };
    const children = (folder.children ?? []).filter(entry => entry !== excluded && !entry.name.startsWith('.') && !hiddenPagePath(entry.path, settings));
    const notes = new Map(children.filter(entry => !entry.children && extension(entry) === 'md')
      .map(entry => [stem(entry), entry]));
    const databases = new Map(children.filter(entry => !entry.children && extension(entry) === 'base').map(entry => [stem(entry), entry]));
    const consumed = new Set<TreeEntry>();
    const nodes: PageNode[] = [];
    for (const entry of children) {
      if (!entry.children) continue;
      const sibling = notes.get(entry.name);
      const inside = entry.children.find(child => !child.children && !hiddenPagePath(child.path, settings) && extension(child) === 'md' && stem(child) === entry.name);
      const page = sibling ?? inside;
      if (sibling) consumed.add(sibling);
      const importedDb = inRecords && sourceId.test(entry.name);
      const base = importedDb ? bases?.find(x => x.name === entry.name + '.base' && !hiddenPagePath(x.path, settings)) :
        !page ? databases.get(entry.name) : undefined;
      if (base) consumed.add(base);
      const descendants = visit(entry, page === inside ? inside : undefined, project);
      if (importedDb || base) {
        const title = importedDb ? databaseName(entry.name) : entry.name;
        nodes.push({id:entry.path, parent:folder.path, title, folderPath:entry.path, filePath:base?.path, kind:'database',
          fileModifiedTime:base?.stat?.mtime ?? 0, children:descendants, modifiedTime:latestUpdate(base, descendants)});
        continue;
      }
      // No empty configuration-only branches. Actual empty folders remain
      // available for creating a page; optional attachments can reveal media.
      if (!page && !descendants.length && entry.children.length) continue;
      const dbSection = project === folder && (entry === records || (!records && entry.name === 'Bases'));
      nodes.push({id: entry.path, parent: folder.path, title: dbSection ? 'Database' : page ? pageName(page) : entry.name, folderPath: entry.path,
        filePath: page?.path, kind: page ? 'page' : 'folder', fileModifiedTime:page?.stat?.mtime ?? 0,
        children: descendants, modifiedTime: latestUpdate(page, descendants)});
    }
    // An empty imported database has a .base but no records directory yet.
    for (const base of bases ?? []) {
      if (base.children || extension(base) !== 'base' || !sourceId.test(stem(base)) ||
          hiddenPagePath(base.path, settings) || folder.children?.some(x => x.children && x.name === stem(base))) continue;
      nodes.push({id:base.path, parent:folder.path, title:databaseName(stem(base)), filePath:base.path, kind:'database', children:[], modifiedTime:base.stat?.mtime ?? 0});
    }
    for (const entry of children) {
      if (entry.children || consumed.has(entry)) continue;
      const ext = extension(entry);
      // The import stores alternate views separately and each canonical base is
      // already linked from its collection in Records.
      const importedBase = ext === 'base' && project && folder.path === project.path + '/Bases' && sourceId.test(stem(entry));
      if (ext === 'base' && project && folder.path === project.path + '/Views' || importedBase && records) continue;
      const kind = ext === 'md' ? 'page' : ext === 'base' ? 'database' : 'attachment';
      if (kind === 'attachment' && !settings.showAttachments) continue;
      nodes.push({id: entry.path, parent: folder.path, title: importedBase ? databaseName(stem(entry)) : kind === 'attachment' ? entry.name : kind === 'database' ? stem(entry) : pageName(entry),
        filePath: entry.path, kind, children: [], modifiedTime: entry.stat?.mtime ?? 0});
    }
    if (settings.sort === 'modified') {
      return nodes.sort(compareRecent);
    }
    const saved = settings.sort === 'manual' ? settings.order[folder.path] ?? [] : [];
    const ranks = new Map(saved.map((id, index) => [id, index]));
    const rank = (node: PageNode) => ranks.get(node.id) ?? (node.filePath ? ranks.get(node.filePath) : undefined) ?? Infinity;
    return nodes.sort((a, b) => (pageOrderGroup(a) - pageOrderGroup(b) || rank(a) - rank(b) || compare.compare(a.title, b.title) || a.id.localeCompare(b.id)));
  }
  return visit(root);
}

export function flattenPages(nodes: PageNode[]): PageNode[] {
  const result: PageNode[] = [];
  function visit(children: PageNode[]) {
    for (const node of children) {
      result.push(node);
      if (node.children.length) visit(node.children);
    }
  }
  visit(nodes);
  return result;
}

export function filterPages(nodes: PageNode[], query: string): PageNode[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return nodes;
  function visit(items: PageNode[]): PageNode[] {
    const matches: PageNode[] = [];
    for (const node of items) {
      if (node.title.toLocaleLowerCase().includes(needle)) matches.push(node);
      else if (node.children.length) {
        const children = visit(node.children);
        if (children.length) matches.push({...node, children});
      }
    }
    return matches;
  }
  return visit(nodes);
}

/** Return a complete sibling order; cross-folder drops must never move files. */
export function reorderPages(nodes: PageNode[], source: string, target: string, after: boolean): string[] | null {
  if (source === target || !nodes.some(node => node.id === source) || !nodes.some(node => node.id === target)) return null;
  if (new Set(nodes.map(node => node.parent)).size !== 1) return null;
  const ids = nodes.map(node => node.id).filter(id => id !== source);
  ids.splice(ids.indexOf(target) + (after ? 1 : 0), 0, source);
  return ids;
}

/** Preserve preferences for renamed files/folders, with a path-boundary check. */
export function remapPageSettings(settings: PageTreeSettings, oldPath: string, newPath: string): PageTreeSettings {
  const remap = (path: string) => path === oldPath ? newPath : path.startsWith(oldPath + '/') ? newPath + path.slice(oldPath.length) : path;
  return {...settings, expanded: settings.expanded.map(remap), favorites: settings.favorites.map(remap), hiddenPaths: settings.hiddenPaths.map(remap),
    order: Object.fromEntries(Object.entries(settings.order).map(([key, ids]) => [remap(key), ids.map(remap)]))};
}

export function validPageName(value: string): string | null {
  const name = value.trim().replace(/\.md$/i, '');
  const hasControlCharacter = [...name].some(character => character.charCodeAt(0) < 32);
  return !name || name.startsWith('.') || /[\\/:*?"<>|]/.test(name) || hasControlCharacter ? null : name;
}
