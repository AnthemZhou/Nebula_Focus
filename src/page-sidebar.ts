import type {RecordingAssistant} from './assistant';
import {Component, FileView, ItemView, MarkdownView, Menu, Notice, Platform, Plugin, TFile, TFolder, View, WorkspaceLeaf, setIcon, type ViewState} from 'obsidian';
import {NebulaFocusSettings} from './settings';
import type {FontPreferences} from './font-appearance';
import type {PageArchiveActions} from './archive-controller';
import type {RightWorkspaceController} from './right-workspace';
import type {RibbonController} from './ribbon-controller';
import type {RemindersController} from './reminders';
import {SidebarSearchModal, type PageJump} from './sidebar-search';
import {activityLocation, indexSidebarNodes, pageParents, pageLocation, type SearchScope} from './sidebar-catalog';
import {SidebarCreateModal, type SidebarCreation} from './sidebar-create';
import {hiddenForNode, hiddenNotice, HiddenItemsModal, sidebarUndoNotice} from './sidebar-hidden';
import {mergeSidebarOrder, reorderPins, SidebarOrderPicker, undoSidebarOrder} from './sidebar-order';
import {type DirectoryStep, SidebarDirectory} from './sidebar-directory';
import {SidebarDrag} from './sidebar-drag';
import {fitSidebar} from './sidebar-layout';
import {SidebarMenu, type SidebarActionSheet} from './sidebar-menu';
import {SidebarBaseViews,preferredSidebarView,remapSidebarViews} from './sidebar-base-views';
import {copyText} from './copy-text';
import {guardTouchScrollClicks} from './mobile-popover';
import {SidebarViewport} from './sidebar-viewport';
import {SidebarPositions, type ReadingPlaces} from './sidebar-positions';
import {pageStep, SidebarTypeahead} from './sidebar-keys';
import {ActivityCalendar, activityGroups, ActivityIndex, activityPeriod, activityStamp, fileTime, sameActivity,
  type ActivityChange, type ActivityGroup, type ActivityPeriod} from './sidebar-activity';
import {PageNode, PageSort, PageTreeSettings, type PageSection, sectionLabels, buildPageTree, flattenPages, readPageTreeSettings,
  importedPageLabel, pageOrderGroup, pageSortLabels, remapPageSettings, reorderPages, sourceId} from './page-tree';

export const PAGE_SIDEBAR_TYPE = 'nebula-pages';
let nextViewId = 0;
type PageNavigationState = {query: string; scroll: number; expanded: string[]; mobileQuery?: string; directory?:DirectoryStep[];
  places?:ReadingPlaces};
type SuspendedPage = {state: ViewState; navigation?: PageNavigationState};
type SortSelection = Pick<PageTreeSettings, 'sort' | 'sortBeforeRecent'>;
type Disclosure = {reset: boolean; folders: Map<string,boolean>; sections: Map<PageSection,boolean>};

function sectionFor(node: PageNode): PageSection {
  return node.kind === 'database' ? 'databases' : node.folderPath ? 'projects' : 'pages';
}

function isOutlineGroup(key: PageSection | ActivityPeriod): key is PageSection {
  return Object.hasOwn(sectionLabels,key);
}

export class PageSidebar extends Component {
  settings: PageTreeSettings;
  archives?: PageArchiveActions;
  rightWorkspace?: RightWorkspaceController;
  ribbon?: RibbonController;
  assistant?: RecordingAssistant;
  openReminders?: () => Promise<void>;
  createCalculatedBase?: import('./notion-new-base').NewBase;
  addDatabaseView?: (path:string)=>Promise<void>;
  createEntry?: (path:string)=>Promise<boolean>;
  reminderName?: () => string;
  renameReminders?: () => void;
  onCatalogChange?: () => void;
  reminders?: RemindersController;
  readonly views = new Set<PageSidebarView>();
  private writes: Promise<unknown> = Promise.resolve();
  private pendingSort?: SortSelection;
  private pendingActivity?: {byDate: boolean};
  private pendingDisclosure?: Disclosure;
  private timer = 0;
  private startupTimer = 0;
  private stopped = false;
  private enabled: boolean;
  private navigation: Promise<void> = Promise.resolve();
  private modeRequest = 0;
  private suspended = new Map<WorkspaceLeaf, SuspendedPage>();
  private nativeStates = new Map<WorkspaceLeaf, ViewState>();
  private ribbonIcon?: HTMLElement;
  private activePageQueued = false;
  private creatingPage?: Promise<void>;

  constructor(readonly plugin: Plugin, initial: unknown, private save: (settings: PageTreeSettings) => Promise<void>, initialEnabled = true, private font?: FontPreferences) {
    super();
    this.settings = readPageTreeSettings(initial);
    this.enabled = initialEnabled;
  }

  get app() {return this.plugin.app;}
  get isEnabled() {return this.enabled && !this.stopped;}
  get sort() {return this.pendingSort?.sort ?? this.settings.sort;}
  get byDate() {
    return this.sort === 'modified' && (this.pendingActivity?.byDate ?? !!this.settings.activityByDate);
  }
  private treeCache?: PageNode[];
  private activityIndex?: ActivityIndex;
  private calendar = new ActivityCalendar(window,() => {
    for (const view of this.views) view.updateCalendar();
  });
  watchCalendar() {this.calendar.setActive(this.isEnabled && this.sort === 'modified' && this.views.size > 0);}
  private activityEdits = new Map<string,number>();
  private rebuild = false;
  private importedLabels = new Map<string,{title?:string; aliases?:string[]}>();
  private catalogs = new Map<string, Map<string,string>>();

  private sourceNames(root: string) {
    const known = this.catalogs.get(root);
    if (known) return known;
    const names = new Map<string,string>();
    this.catalogs.set(root, names);
    const file = this.app.vault.getFileByPath(root + '/schema.json');
    if (file) void this.app.vault.cachedRead(file).then(text => {
      if (this.stopped || this.catalogs.get(root) !== names) return;
      const schema = JSON.parse(text) as {sources?: Record<string,{name?: unknown}>};
      for (const [id, source] of Object.entries(schema.sources ?? {}))
        if (typeof source?.name === 'string' && source.name.trim() && !sourceId.test(source.name.trim())) names.set(id, source.name.trim());
      if (names.size) {this.schedule(); this.onCatalogChange?.();}
    }).catch(() => {if (this.catalogs.get(root) === names) this.catalogs.delete(root);});
    return names;
  }

  databaseTitle(file: TFile) {
    const baseFolder = file.parent, project = baseFolder?.parent;
    if (file.extension !== 'base' || !sourceId.test(file.basename) || baseFolder?.name !== 'Bases' || !project ||
        !this.app.vault.getFileByPath(project.path + '/manifest.json') || !this.app.vault.getFileByPath(project.path + '/schema.json')) return;
    return this.sourceNames(project.path).get(file.basename) || '未命名数据库';
  }

  isDatabaseIndex(file: TFile) {
    const cache = this.app.metadataCache.getFileCache(file);
    const sections = cache?.sections;
    if (!sections?.length) return false;
    const first = sections[0].type === 'yaml' ? 1 : 0;
    const heading = cache?.headings?.[0], opening = sections[first + 1];
    if (sections[first]?.type !== 'heading' || heading?.level !== 1 || heading.heading !== file.basename ||
        !opening || opening.type !== 'paragraph') return false;
    const indexHeading = cache?.headings?.[1];
    const recordIndex = indexHeading?.level === 2 && indexHeading.heading === '记录页面';
    const embed = cache?.embeds?.[0];
    const target = embed?.link.split('#')[0];
    const standalone = embed && embed.position.start.offset === opening.position.start.offset &&
      embed.position.end.offset === opening.position.end.offset;
    const base = standalone && target?.toLowerCase().endsWith('.base') ?
      this.app.metadataCache.getFirstLinkpathDest(target,file.path) : null;
    if (base?.extension === 'base' && base.basename === file.basename && recordIndex &&
        sections[first + 2]?.position.start.offset === indexHeading.position.start.offset) return true;
    // The exported CSV identifies older indexes with a differently named view,
    // or a Markdown table followed by the record index.
    if (base?.extension !== 'base' && !(recordIndex && sections[first + 2]?.type === 'table')) return false;
    const csvName = file.basename + '_all.csv';
    return !!cache?.links?.some(link => {
      const path = link.link.split('#')[0];
      return path.split('/').pop() === csvName &&
        this.app.metadataCache.getFirstLinkpathDest(path,file.path)?.parent?.path === file.parent?.path;
    });
  }

  private importedLabel(file: TFile) {
    const cache = this.app.metadataCache.getFileCache(file);
    const title = importedPageLabel(file.basename, cache?.frontmatter, cache?.headings?.find(h => h.level === 1)?.heading);
    const aliases:unknown = cache?.frontmatter?.aliases;
    // Only retain display strings. Don't keep the note or its full cache alive.
    return {title, aliases:typeof aliases === 'string' ? [aliases] :
      Array.isArray(aliases) ? aliases.filter((alias): alias is string => typeof alias === 'string') : undefined};
  }

  searchAliases(path: string): unknown {
    const label = this.treeCache && this.importedLabels.get(path);
    if (label) return label.aliases;
    const file = this.app.vault.getFileByPath(path);
    return file ? this.app.metadataCache.getFileCache(file)?.frontmatter?.aliases : undefined;
  }

  tree(includeHidden = false) {
    if (!this.settings.hiddenPaths.length) includeHidden = false;
    if (!includeHidden && this.treeCache) return this.treeCache;
    const settings = {...this.settings, sort: this.sort};
    if (includeHidden) settings.hiddenPaths = [];
    else this.importedLabels.clear();
    const nodes = buildPageTree(this.app.vault.getRoot(), settings, {
      sources: root => this.sourceNames(root),
      page: path => {
        if (includeHidden && this.treeCache && this.importedLabels.has(path)) return this.importedLabels.get(path)?.title;
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return;
        const label = this.importedLabel(file);
        if (!includeHidden) this.importedLabels.set(path, label);
        return label.title;
      },
    });
    if (!includeHidden) {this.treeCache = nodes; this.activityIndex = undefined;}
    return nodes;
  }

  onload() {
    this.plugin.registerView(PAGE_SIDEBAR_TYPE, leaf => new PageSidebarView(leaf, this));
    this.plugin.addCommand({id: 'open-page-sidebar', name: '打开页面侧栏', callback: () => {void this.open();}});
    this.plugin.addCommand({id: 'open-native-files', name: '打开原生文件列表', callback: () => {void this.openNative();}});
    this.ribbonIcon = this.plugin.addRibbonIcon('panel-left', '页面侧栏', () => {void this.open();});
    if (this.ribbonIcon) this.ribbonIcon.hidden = !this.isEnabled;
    this.plugin.addSettingTab(new NebulaFocusSettings(this.plugin, this, this.font));
    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      // On plugin reload the layout is already ready, but the host is still
      // restoring registered views. Let that finish before looking for a leaf.
      this.startupTimer = window.setTimeout(() => {
        this.startupTimer = 0;
        if (this.stopped) return;
        if (!this.enabled) void this.setEnabled(false);
        else if (Platform.isMobileApp) {
          // Select the custom drawer without leaving it over the restored
          // page. The startup preference controls desktop visibility only.
          void this.navigate(async () => {
            const leaf = this.app.workspace.getLeavesOfType(PAGE_SIDEBAR_TYPE)[0] ?? this.app.workspace.getLeftLeaf(false);
            try {
              if (!leaf) return;
              await this.showPages(leaf);
              if (!this.isEnabled) return;
              // setViewState(active: false) loads the view, but does not select
              // a mobile drawer's tab. setActiveLeaf would steal main focus
              // and still does not select that tab. revealLeaf does select it.
              // Close synchronously, before waiting for any deferred loading,
              // and again after completion; never focus the sidebar editor.
              const selected = this.app.workspace.revealLeaf(leaf);
              this.closeMobileDrawer();
              await selected;
            } finally {this.closeMobileDrawer();}
          });
        } else if (this.settings.openOnStartup) void this.open();
      }, 0);
    });
    const changed = (path: string) => {
      if (path.endsWith('/schema.json')) this.catalogs.delete(path.slice(0, -'/schema.json'.length));
      this.schedule();
    };
    this.registerEvent(this.app.vault.on('create', file => changed(file.path)));
    this.registerEvent(this.app.vault.on('modify', file => {
      if (file.name === 'schema.json') changed(file.path);
      else if (this.treeCache && this.sort === 'modified' && file instanceof TFile &&
          (file.extension === 'md' || file.extension === 'base' || this.settings.showAttachments)) {
        this.activityEdits.set(file.path,file.stat?.mtime ?? 0);
        this.scheduleRefresh();
      }
    }));
    this.registerEvent(this.app.metadataCache.on('changed', file => {
      // A body edit or a rollup refresh typically leaves the title unchanged.
      const previous = this.treeCache && this.importedLabels.get(file.path);
      if (previous) {
        const label = this.importedLabel(file);
        if (previous.title !== label.title) this.schedule();
        else this.importedLabels.set(file.path, label);
      }
      for (const view of this.views) view.refreshIndexIcons(file);
    }));
    this.registerEvent(this.app.metadataCache.on('resolved', () => {
      for (const view of this.views) view.refreshIndexIcons();
    }));
    this.registerEvent(this.app.vault.on('delete', file => {
      if (file instanceof TFolder || file.path.endsWith('.base')) remapSidebarViews(this.app,file.path);
      changed(file.path);
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (file instanceof TFolder || oldPath.endsWith('.base')) remapSidebarViews(this.app,oldPath,file.path);
      void this.update(state => remapPageSettings(state, oldPath, file.path));
      changed(oldPath); changed(file.path);
    }));
    this.registerEvent(this.app.workspace.on('file-open', () => this.scheduleActivePage()));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.scheduleActivePage()));
  }

  open(): Promise<void> {
    return this.navigate(async () => {
      if (!this.enabled) {await this.showNative(); return;}
      this.pruneLeaves();
      const leaf = this.app.workspace.getLeavesOfType(PAGE_SIDEBAR_TYPE)[0] ?? [...this.suspended.keys()][0] ?? this.app.workspace.getLeftLeaf(false);
      if (!leaf) return;
      await this.showPages(leaf);
      if (this.enabled && !this.stopped) await this.app.workspace.revealLeaf(leaf);
    });
  }

  openNative(): Promise<void> {return this.navigate(() => this.showNative());}

  closeMobileDrawer() {
    if (this.isEnabled && Platform.isMobileApp) this.app.workspace.leftSplit?.collapse();
  }

  /** Swap real workspace views in place. Layout preferences and note files are
   * untouched; the requested flag changes immediately to guard startup/commands. */
  setEnabled(enabled: boolean): Promise<void> {
    const changed = this.enabled !== enabled;
    this.enabled = enabled;
    if (this.ribbonIcon) this.ribbonIcon.hidden = !this.isEnabled;
    const request = ++this.modeRequest;
    if (!enabled) {window.clearTimeout(this.startupTimer); this.startupTimer = 0;}
    return this.navigate(async () => {
      if (request !== this.modeRequest) return;
      this.pruneLeaves();
      if (!this.enabled) {
        const pages = this.app.workspace.getLeavesOfType(PAGE_SIDEBAR_TYPE);
        for (const leaf of pages) {
          if (this.enabled || this.stopped) return;
          await this.showNativeLeaf(leaf);
        }
        if (!this.enabled && !this.stopped && pages[0]) await this.app.workspace.revealLeaf(pages[0]);
      } else {
        let restored: WorkspaceLeaf | undefined;
        for (const leaf of [...this.suspended.keys()]) {
          if (!this.enabled || this.stopped) return;
          // A user's subsequent choice of another view wins over restoration.
          if (leaf.view.getViewType() !== 'file-explorer') {this.suspended.delete(leaf); continue;}
          await this.showPages(leaf); restored ??= leaf;
        }
        if (!restored && changed && !this.app.workspace.getLeavesOfType(PAGE_SIDEBAR_TYPE).length) {
          const leaf = this.app.workspace.getLeavesOfType('file-explorer')[0] ?? this.app.workspace.getLeftLeaf(false);
          if (leaf && this.enabled && !this.stopped) {await this.showPages(leaf); restored = leaf;}
        }
        if (restored && this.enabled && !this.stopped) await this.app.workspace.revealLeaf(restored);
      }
    });
  }

  private navigate(action: () => Promise<void>): Promise<void> {
    const result = this.navigation.then(async () => {if (!this.stopped) await action();})
      .catch(error => {if (!this.stopped) this.failure('侧栏切换未完成', error);});
    this.navigation = result; return result;
  }
  private pruneLeaves() {
    const live = new Set<WorkspaceLeaf>(); this.app.workspace.iterateAllLeaves(leaf => {live.add(leaf);});
    for (const leaf of this.suspended.keys()) if (!live.has(leaf)) this.suspended.delete(leaf);
    for (const leaf of this.nativeStates.keys()) if (!live.has(leaf)) this.nativeStates.delete(leaf);
  }
  private async showNative() {
    const leaf = this.app.workspace.getLeavesOfType('file-explorer')[0] ?? this.app.workspace.getLeavesOfType(PAGE_SIDEBAR_TYPE)[0] ?? this.app.workspace.getLeftLeaf(false);
    if (!leaf) return;
    await this.showNativeLeaf(leaf);
    if (!this.stopped) await this.app.workspace.revealLeaf(leaf);
  }
  private async showNativeLeaf(leaf: WorkspaceLeaf) {
    if (this.stopped || leaf.view.getViewType() === 'file-explorer') return;
    if (leaf.view.getViewType() === PAGE_SIDEBAR_TYPE && !this.suspended.has(leaf)) {
      this.suspended.set(leaf, {state: leaf.getViewState(),
        ...(leaf.view instanceof PageSidebarView ? {navigation: leaf.view.captureNavigation()} : {})});
    }
    await leaf.setViewState({...this.nativeStates.get(leaf), type: 'file-explorer', active: false});
  }
  private async showPages(leaf: WorkspaceLeaf) {
    if (!this.enabled || this.stopped) return;
    if (leaf.view.getViewType() === 'file-explorer') this.nativeStates.set(leaf, leaf.getViewState());
    const saved = this.suspended.get(leaf);
    if (!(leaf.view instanceof PageSidebarView) || leaf.view.sidebar !== this || !leaf.view.isReady) {
      if (leaf.view.getViewType() === PAGE_SIDEBAR_TYPE) await leaf.setViewState({type: 'empty', active: false});
      if (!this.enabled || this.stopped) return;
      await leaf.setViewState({...saved?.state, type: PAGE_SIDEBAR_TYPE, active: false});
    }
    if (!this.enabled || this.stopped) return;
    if (leaf.view instanceof PageSidebarView && saved?.navigation) leaf.view.restoreNavigation(saved.navigation);
    this.suspended.delete(leaf);
  }

  toggleActivity() {
    const current = this.pendingSort ?? this.settings;
    const previous = current.sortBeforeRecent === 'name' ? 'name' : 'manual';
    return this.setSort(current.sort === 'modified' ? previous : 'modified');
  }

  async groupActivity(byDate: boolean) {
    if (!this.isEnabled || this.sort !== 'modified' || byDate === this.byDate) return;
    const pending = this.pendingActivity = {byDate};
    this.refresh();
    const saved = await this.update(state => {
      if (pending !== this.pendingActivity || !!state.activityByDate === byDate) return null;
      return {...state, activityByDate:byDate ? true : undefined};
    },false);
    if (pending !== this.pendingActivity) return;
    this.pendingActivity = undefined;
    if (!saved && !this.stopped) this.refresh();
  }

  async setSort(sort: PageSort) {
    if (this.stopped) return false;
    if (sort === this.sort) return true;
    const selection: SortSelection = {sort};
    if (sort === 'modified') selection.sortBeforeRecent = this.sort === 'name' ? 'name' : 'manual';
    // A cloud-backed vault can keep the settings write waiting behind file reads.
    // Display the latest selection while the queue persists changes in order.
    this.pendingSort = selection;
    this.treeCache = undefined;
    this.refresh();
    const saved = await this.update(state => {
      // Skip superseded clicks and round trips to the already saved order.
      if (selection !== this.pendingSort ||
          (state.sort === sort && state.sortBeforeRecent === selection.sortBeforeRecent)) return null;
      return {...state, ...selection};
    }, false);
    if (this.pendingSort === selection) {
      this.pendingSort = undefined;
      if (!saved && !this.stopped) {
        this.treeCache = undefined;
        this.refresh();
      }
    }
    return saved;
  }

  isExpanded(id: string, temporary: boolean) {
    const pending = this.pendingDisclosure;
    return pending?.folders.get(id) ?? (!pending?.reset && (temporary || this.settings.expanded.includes(id)));
  }

  sectionOpen(section: PageSection) {
    return this.pendingDisclosure?.sections.get(section) ?? !this.settings.collapsedSections?.includes(section);
  }

  /** Disclosure is a view preference. Apply it before storage, without
   * invalidating the full metadata index. A newer tap supersedes a queued
   * one, and unrelated changes in the settings queue are merged at commit. */
  async disclose(action: {id:string; open:boolean} | {section:PageSection; open:boolean} | {reset:true}) {
    if (!this.isEnabled) return false;
    const previous = this.pendingDisclosure;
    const pending: Disclosure = {
      reset: 'reset' in action || !!previous?.reset,
      folders: new Map('reset' in action ? undefined : previous?.folders),
      sections: new Map(previous?.sections),
    };
    if ('id' in action) pending.folders.set(action.id,action.open);
    if ('section' in action) pending.sections.set(action.section,action.open);
    this.pendingDisclosure = pending;
    this.refresh();
    const saved = await this.update(state => {
      if (this.pendingDisclosure !== pending) return null;
      const expanded = new Set(pending.reset ? [] : state.expanded);
      const collapsed = new Set(state.collapsedSections);
      for (const [id,open] of pending.folders) {
        if (open) expanded.add(id);
        else expanded.delete(id);
      }
      for (const [key,open] of pending.sections) {
        if (open) collapsed.delete(key);
        else collapsed.add(key);
      }
      const sections = state.collapsedSections ?? [];
      if (expanded.size === state.expanded.length && state.expanded.every(id => expanded.has(id)) &&
          collapsed.size === sections.length && sections.every(key => collapsed.has(key))) return null;
      return {...state, expanded: [...expanded], collapsedSections: [...collapsed]};
    }, false);
    if (this.pendingDisclosure === pending) {
      this.pendingDisclosure = undefined;
      if (saved) for (const view of this.views) view.confirmDisclosure(pending);
      else if (!this.stopped) this.refresh();
    }
    return saved;
  }

  update(change: (settings: PageTreeSettings) => PageTreeSettings | null, refresh = true): Promise<boolean> {
    const write = this.writes.then(async () => {
      if (this.stopped) return false;
      const changed = change(this.settings);
      if (!changed) return true;
      const next = readPageTreeSettings(changed);
      await this.save(next);
      this.settings = next;
      if (refresh && !this.stopped) {
        this.treeCache = undefined;
        this.refresh();
      }
      return true;
    }).catch(error => {this.failure('侧栏设置未能保存', error); return false;});
    this.writes = write;
    return write;
  }

  refresh() {for (const view of this.views) view.render();}
  private scheduleActivePage() {
    if (this.activePageQueued || this.stopped) return;
    this.activePageQueued = true;
    void Promise.resolve().then(() => {
      this.activePageQueued = false;
      if (!this.stopped) for (const view of this.views) view.syncActivePage();
    });
  }
  private schedule() {
    this.treeCache = undefined;
    this.activityEdits.clear();
    this.rebuild = true;
    this.scheduleRefresh();
  }
  private scheduleRefresh() {
    if (this.timer || this.stopped) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      if (this.stopped) return;
      let change: ActivityChange | undefined;
      if (this.treeCache && this.sort === 'modified' && this.activityEdits.size) {
        this.activityIndex ??= new ActivityIndex(this.treeCache);
        change = this.activityIndex.apply(this.activityEdits);
      }
      this.activityEdits.clear();
      const rebuild = this.rebuild;
      this.rebuild = false;
      if (rebuild) this.refresh();
      else if (change?.files.size) for (const view of this.views) view.refreshActivity(change);
    }, 60);
  }
  failure(message: string, error: unknown) {
    console.error('[Nebula Focus] ' + message, error);
    new Notice(message + '：' + (error instanceof Error ? error.message : String(error)));
  }
  onunload() {
    this.stopped = true;
    this.watchCalendar();
    window.clearTimeout(this.timer); window.clearTimeout(this.startupTimer);
    this.views.clear(); this.suspended.clear(); this.nativeStates.clear();
    this.treeCache = this.activityIndex = undefined;
    this.activityEdits.clear(); this.importedLabels.clear();
  }

  createPage(parent?: PageNode): Promise<void> {
    if (!this.isEnabled) return Promise.resolve();
    if (this.creatingPage) return this.creatingPage;
    this.creatingPage = this.createBlankPage(parent)
      .catch(error => {this.failure('无法新建页面', error);})
      .finally(() => {this.creatingPage = undefined;});
    return this.creatingPage;
  }

  private childDirectory(parent?: PageNode) {
    return parent?.folderPath ?? (parent?.kind === 'page' ? parent.filePath?.replace(/\.md$/i, '') : undefined) ?? '';
  }

  private async childFolder(parent?: PageNode) {
    if (parent?.kind === 'database') throw new Error('请从数据库视图新建记录');
    // A standalone note can gain a sibling folder without moving its file.
    const folderPath = this.childDirectory(parent);
    const vault = this.app.vault;
    const existing = folderPath ? vault.getAbstractFileByPath(folderPath) : vault.getRoot();
    if (parent && (!folderPath || (parent.folderPath && !existing) ||
        (parent.filePath && !vault.getFileByPath(parent.filePath)))) throw new Error('上级页面已变更，请重新打开');
    if (existing && !(existing instanceof TFolder)) throw new Error('这个位置已存在同名文件');
    if (!existing) await vault.createFolder(folderPath);
    return folderPath;
  }

  promptCreate(kind: SidebarCreation, parent?: PageNode, calculated = false) {
    const available = () => !this.stopped && (this.isEnabled || calculated);
    if (!available()) return;
    const directory = this.childDirectory(parent);
    new SidebarCreateModal(this.app, {
      kind, parentTitle:parent?.title, directory, calculated, available,
      createCalculatedBase:this.createCalculatedBase,
      ensureParent: () => this.childFolder(parent),
      created: async (path, database, reveal) => {
        this.treeCache = undefined;
        if (this.stopped) return;
        if (!reveal) {this.refresh(); return;}
        this.revealCreated(directory);
        if (database) await this.openCreated(database, '数据库');
        else for (const view of this.views) view.showCreatedFolder(path);
      },
    }).open();
  }

  private revealCreated(folder: string) {
    // A branch already shows its immediate children. Opening it in the
    // independent full tree would silently change the user's saved layout.
    if (folder && this.isEnabled && ![...this.views].some(view => view.currentDirectory === folder))
      void this.disclose({id:folder, open:true});
    else this.refresh();
  }

  private async createBlankPage(parent?: PageNode) {
    const folderPath = await this.childFolder(parent);
    if (!this.isEnabled) return;
    let path: string, suffix = 0;
    do {
      const name = suffix ? `未命名 ${suffix}` : '未命名';
      path = folderPath ? `${folderPath}/${name}.md` : `${name}.md`;
      suffix++;
    } while (this.app.vault.getAbstractFileByPath(path));
    // The native inline title is the filename. No duplicated heading or UI
    // metadata is written into the Markdown body.
    const file = await this.app.vault.create(path, '');
    this.treeCache = undefined;
    if (!this.isEnabled) return;
    this.revealCreated(folderPath);
    await this.openCreated(file, '页面');
  }

  private async openCreated(file: TFile, kind: '页面' | '数据库') {
    // Creation is complete even if opening fails; retain the file for recovery.
    try {
      let opened: WorkspaceLeaf | undefined;
      if (this.rightWorkspace) opened = await this.rightWorkspace.openFileInMain(file);
      else {opened = this.app.workspace.getLeaf(false); await opened.openFile(file);}
      if (!opened) throw new Error('未能切换到新' + kind);
      if (!this.isEnabled) return;
      this.closeMobileDrawer();
      if (kind === '数据库') return;
      // Focus is optional; the native view may already be changing again.
      try {this.focusNewPageTitle(opened);}
      catch (error) {console.error('[Nebula Focus] 新页面已打开，未能聚焦标题', error);}
    } catch (error) {this.failure(kind + '已创建，但未能打开', error);}
  }

  private focusNewPageTitle(leaf: WorkspaceLeaf) {
    if (Platform.isMobileApp || !(leaf.view instanceof MarkdownView)) return;
    const view = leaf.view;
    const title = view.contentEl.querySelector<HTMLElement>('.inline-title[contenteditable="true"]');
    if (title && title.getClientRects().length) {
      title.focus({preventScroll: true});
      const selection = title.ownerDocument.getSelection(), range = title.ownerDocument.createRange();
      range.selectNodeContents(title); selection?.removeAllRanges(); selection?.addRange(range);
    } else if (view.getMode() === 'source') {
      view.editor.setCursor(0, 0); view.editor.focus();
    }
  }

}

export class PageSidebarView extends ItemView {
  private activityButton!: HTMLButtonElement;
  private activityLayout!: HTMLElement;
  private activityDates!: HTMLButtonElement;
  private activityTree!: HTMLButtonElement;
  private collapsedDates = new Set<ActivityPeriod>();
  private groups: ActivityGroup[] = [];
  private shownLists = new Set<PageNode[]>();
  private positions!: SidebarPositions;
  private actionSheet?: SidebarActionSheet;
  private viewPicker?: SidebarBaseViews;
  private orderPicker?: SidebarOrderPicker;
  private openSerial=0;
  private databaseButton!: HTMLButtonElement;
  private databaseCount!: HTMLSpanElement;
  private locateButton!: HTMLButtonElement;
  private collapseButton!: HTMLButtonElement;
  private navigator!: HTMLElement;
  private treeEl!: HTMLElement;
  private favoritesEl!: HTMLElement;
  private scrollEl!: HTMLElement;
  private liveEl!: HTMLElement;
  private directory = new SidebarDirectory();
  private directoryLabel!: HTMLElement;
  private directoryButton!: HTMLButtonElement;
  private createLabel!: HTMLElement;
  private createIcon!: HTMLElement;
  private nodes: PageNode[] = [];
  private nodeIndex = new Map<string, PageNode>();
  private rows: PageNode[] = [];
  private rowElements = new Map<string, HTMLElement>();
  private moving?: {rows: Map<string,HTMLElement>; times:Set<PageNode>};
  private viewport!: SidebarViewport;
  private tabStop?: string;
  private typeahead = new SidebarTypeahead();
  private pageIcons = new Map<string, HTMLElement[]>();
  private drag!: SidebarDrag;
  private titleMotions = new Map<HTMLElement, {win: Window; timer: number; animation?: Animation}>();
  private transientExpanded = new Set<string>();
  private closed = false;
  private viewId = ++nextViewId;
  private nextTitleId = 0;
  private mobileSearchQuery = '';
  private searchModal?: SidebarSearchModal;
  private remindersLabel?: HTMLElement;
  private lastOpenedEntry?: {id: string; path: string; favorite: boolean};
  private activeEntry?: {id: string; favorite: boolean};
  private activeParents = new Set<string>();
  private releaseTouch?:()=>void;
  private stopFitting?:()=>void;
  private mobileSettings?: {element: HTMLElement; marker: Comment};
  private mobileSettingsObserver?: MutationObserver;
  private highlightedPath?: string;
  private contentLeaf?: WorkspaceLeaf;

  constructor(leaf: WorkspaceLeaf, readonly sidebar: PageSidebar) {super(leaf);}
  getViewType() {return PAGE_SIDEBAR_TYPE;}
  getDisplayText() {return '页面';}
  getIcon() {return 'panels-top-left';}
  get isReady() {return !this.closed && !!this.treeEl;}
  get currentDirectory() {return this.directory.node?.folderPath;}

  private contentMenu = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('.bui-page-row, .bui-page-favorite, .bui-pages-toolbar, .bui-pages-reminders')) return;
    event.preventDefault(); this.options(event);
  };

  async onOpen() {
    if (!this.sidebar.isEnabled) {this.closed = true; void this.sidebar.setEnabled(false); return;}
    this.restoreMobileSettings();
    this.stopFitting?.();
    this.closed = false;
    this.contentEl.replaceChildren();
    this.contentEl.classList.add('bui-page-sidebar');
    const toolbar = this.contentEl.createDiv({cls: 'bui-pages-toolbar'});
    if (Platform.isMobileApp) {
      toolbar.classList.add('bui-pages-mobile-header');
      toolbar.createSpan({cls: 'bui-pages-vault-name', text: this.app.vault.getName()});
    } else toolbar.classList.add('bui-pages-desktop-header');
    const actions = toolbar.createDiv({cls: 'bui-pages-header-actions'});
    this.activityButton = this.iconButton(actions, 'history', '活动视图，按最近更新排序', () => {
      void this.sidebar.toggleActivity();
      this.liveEl.textContent = pageSortLabels[this.sidebar.sort];
    });
    this.activityButton.classList.add('bui-pages-activity-button');
    this.iconButton(actions, 'search', '搜索页面', () => this.openSearch()).classList.add('bui-pages-search-button');
    toolbar.addEventListener('contextmenu', event => {event.preventDefault(); this.options(event);});
    this.contentEl.addEventListener('contextmenu', this.contentMenu);
    const shortcuts = this.contentEl.createDiv({cls: 'bui-pages-shortcuts'});
    if (!Platform.isMobileApp) this.createButton(shortcuts);
    if (this.sidebar.assistant && Platform.isMobileApp) {
      const assistant = shortcuts.createEl('button', {cls: 'bui-pages-reminders bui-pages-ai'});
      setIcon(assistant.createSpan(), 'message-circle'); assistant.createSpan({text: 'AI 记录'});
      assistant.addEventListener('click', () => {this.sidebar.closeMobileDrawer(); this.sidebar.assistant?.open();});
    }
    if (this.sidebar.openReminders) {
      const reminders = shortcuts.createEl('button', {cls: 'bui-pages-reminders'});
      setIcon(reminders.createSpan(), 'list-todo');
      this.remindersLabel = reminders.createSpan({text: this.sidebar.reminderName?.() || '提醒事项'});
      reminders.addEventListener('click', () => {void this.sidebar.openReminders?.().then(() => this.sidebar.closeMobileDrawer())
        .catch(error => this.sidebar.failure('提醒事项未能打开', error));});
      reminders.addEventListener('contextmenu', event => {
        event.preventDefault(); event.stopPropagation();
        if (!this.sidebar.renameReminders) return;
        const menu = new Menu().setUseNativeMenu(false);
        menu.addItem(item => item.setTitle('重命名').setIcon('pencil').onClick(() => this.sidebar.renameReminders?.()));
        menu.showAtPosition({x: event.clientX, y: event.clientY});
      });
    }
    this.renderNavigator();
    this.createActivityOptions();
    this.scrollEl = this.contentEl.createDiv({cls: 'bui-pages-scroll'});
    if (Platform.isMobileApp) this.releaseTouch=guardTouchScrollClicks(this.scrollEl);
    this.positions = new SidebarPositions(this.scrollEl,()=>this.viewport.revealed);
    this.drag = new SidebarDrag(this.scrollEl, {
      siblings:(source,pinned) => pinned ? this.favoriteNodes() : this.siblings(source),
      move:(source,target,after,pinned) => this.move(source,target,after,pinned),
      release:() => this.viewport.trim(),
    });
    this.viewport = new SidebarViewport(this.scrollEl, node => node.id === this.tabStop ||
      node.id === this.activeEntry?.id || node.id === this.drag.sourceId);
    this.scrollEl.addEventListener('focusout', () => this.viewport.trim());
    this.favoritesEl = this.scrollEl.createDiv({cls: 'bui-pages-favorites'});
    this.treeEl = this.scrollEl.createDiv({cls: 'bui-pages-tree', attr: {role: 'tree'}});
    let footer:HTMLElement|undefined;
    if (Platform.isMobileApp) {
      footer = this.contentEl.createDiv({cls: 'bui-pages-mobile-footer'});
      const settings = footer.createDiv({cls: 'bui-pages-mobile-settings-slot'});
      this.createButton(footer);
      this.prepareMobileSettings(settings);
    }
    this.stopFitting=fitSidebar({root:this.contentEl,tools:toolbar,shortcuts,path:this.navigator,
      groups:this.activityLayout,list:this.scrollEl,footer});
    this.liveEl = this.contentEl.createDiv({cls: 'bui-pages-live', attr: {'aria-live': 'polite'}});
    this.sidebar.views.add(this);
    this.revealActive(this.currentPagePath());
  }

  async onClose() {
    this.stopFitting?.(); this.stopFitting=undefined;
    this.contentEl.removeEventListener('contextmenu', this.contentMenu);
    this.drag?.dispose(); this.stopTitleMotions();
    this.releaseTouch?.(); this.releaseTouch=undefined;
    this.activeParents.clear();
    this.pageIcons.clear();
    this.viewport?.clear(true); this.rowElements.clear(); this.rows = [];
    this.positions?.restore();
    this.actionSheet?.close();
    this.viewPicker?.close();
    this.orderPicker?.close();
    this.openSerial++;
    this.nodes = []; this.nodeIndex.clear(); this.tabStop = undefined;
    this.groups = []; this.shownLists.clear();
    this.typeahead.reset();
    this.restoreMobileSettings();
    this.searchModal?.close(); this.searchModal = undefined;
    this.closed = true; this.sidebar.views.delete(this); this.sidebar.watchCalendar(); this.contentEl.replaceChildren();
  }

  private createButton(host: HTMLElement) {
    const create = host.createEl('button', {cls: 'bui-pages-create'});
    this.createIcon = create.createSpan({attr:{'aria-hidden':'true'}});
    this.createLabel = create.createSpan({text:'新建页面'});
    create.addEventListener('click', event => {
      if (event.detail >= 2) return;
      const parent = this.directory.node;
      if (parent?.kind !== 'database') void this.sidebar.createPage(parent);
      else if (parent.filePath) void this.newEntry(parent);
      else this.openSearch({kind:'branch', id:parent.id, title:parent.title});
    });
  }

  private canAddEntry(node:PageNode) {
    return node.kind==='database' && node.filePath?.endsWith('.base') && !!this.sidebar.createEntry;
  }
  private async newEntry(node:PageNode) {
    const path=node.filePath;
    if (!path || this.closed || !this.app.vault.getFileByPath(path)) return;
    if (this.canAddEntry(node) && await this.sidebar.createEntry?.(path)) return;
    if (!this.closed && this.nodeIndex.get(path)?.filePath===path) await this.openNode(node);
  }

  private renderNavigator() {
    const bar = this.navigator = this.contentEl.createDiv({cls:'bui-pages-navigator',attr:{role:'group'}});
    this.nameWithoutTooltip(bar,'页面导航');
    const databases = this.databaseButton = bar.createEl('button',{cls:'bui-pages-databases',attr:{type:'button'}});
    setIcon(databases.createSpan(),'table-2');
    const caption=databases.createSpan();
    caption.createSpan({text:'查找',cls:'bui-pages-find-prefix'});
    caption.append('数据库');
    this.databaseCount = databases.createSpan({cls:'bui-pages-count'});
    setIcon(databases.createSpan(),'chevron-right');
    databases.addEventListener('click', () => this.openSearch({kind:'databases'}));
    bar.createSpan({cls:'bui-pages-nav-caption',text:'目录'});
    const trail = bar.createDiv({cls:'bui-pages-trail'});
    this.iconButton(trail,'chevron-left','返回上一层',() => this.leaveDirectory()).classList.add('bui-pages-back');
    const title = this.directoryButton = trail.createEl('button',{cls:'bui-pages-branch',attr:{type:'button','aria-haspopup':Platform.isPhone?'dialog':'menu'}});
    this.directoryLabel = title.createSpan();
    setIcon(title.createSpan({attr:{'aria-hidden':'true'}}),'chevron-down');
    title.onclick = event => this.directoryMenu(this.position(event));
    this.locateButton = this.iconButton(bar,'locate-fixed','定位当前页面', () => {
      const path = this.currentPagePath();
      const node = path && this.nodeIndex.get(path);
      if (node) this.locate(node);
    });
    this.locateButton.classList.add('bui-pages-locate');
    this.collapseButton = this.iconButton(bar,'list-collapse','全部收起', () => {
      if (this.sidebar.byDate) {
        this.collapsedDates = new Set(this.groups.map(group=>group.period));
        this.render();
      } else if (this.directory.node) {this.directory.resetExpanded(); this.render();}
      else void this.sidebar.disclose({reset:true});
      this.scrollEl.scrollTop = 0;
    });
    this.collapseButton.classList.add('bui-pages-collapse');
    const options = this.iconButton(bar,'ellipsis','侧栏选项', event => this.options(this.position(event)));
    options.classList.add('bui-pages-options');
    options.setAttribute('aria-haspopup',Platform.isPhone?'dialog':'menu');
  }

  private createActivityOptions() {
    const options = this.activityLayout = this.contentEl.createDiv({cls:'bui-activity-layout',
      attr:{role:'group','aria-label':'最近更新分组'}});
    const add = (byDate:boolean) => {
      const button = options.createEl('button',{attr:{type:'button'}});
      setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),byDate ? 'calendar-days' : 'folders');
      button.createSpan({text:byDate ? '按日期' : '按目录'});
      button.onclick = () => {
        if (this.sidebar.byDate === byDate) return;
        void this.sidebar.groupActivity(byDate);
        this.liveEl.textContent = byDate ? '按文件更新时间分组' : '按目录显示最近更新';
      };
      return button;
    };
    this.activityTree = add(false);
    this.activityDates = add(true);
  }

  private position(event: MouseEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return {clientX: box.left, clientY: box.bottom};
  }

  private enterDirectory(node: PageNode) {
    if (this.closed || !this.directory.enter(node)) return;
    this.resetActivity();
    this.render();
    this.directoryButton.focus({preventScroll:true});
    this.liveEl.textContent = '当前目录为' + this.directory.title + '，' + node.children.length + ' 项';
  }

  private leaveDirectory(all = false) {
    const previous = this.directory.back(this.nodeIndex,all);
    if (!previous) return;
    this.resetActivity();
    this.render();
    const row = this.mounted(previous.id);
    const frame=this.scrollEl.getBoundingClientRect(), rect=row?.getBoundingClientRect();
    if (row && rect && (!frame.height || (rect.bottom>frame.top && rect.top<frame.bottom))) row.focus({preventScroll:true});
    else (this.directory.node ? this.directoryButton : this.locateButton).focus({preventScroll:true});
    this.liveEl.textContent = '已返回' + (this.directory.title || '全部目录');
  }

  private directoryMenu(at: Pick<MouseEvent,'clientX'|'clientY'>) {
    const branch = this.directory.node;
    if (!branch) return;
    const menu=new SidebarMenu();
    if (branch.filePath) menu.add(branch.kind==='database'?'打开数据库':'打开当前页面',
      branch.kind==='database'?'table-2':'file-text',()=>this.openNode(branch));
    if (this.canAddEntry(branch)) menu.add('新建条目','plus',()=>this.newEntry(branch),{quick:'新建条目'});
    menu.add('返回全部目录','folders',()=>this.leaveDirectory(true));
    for (const parent of pageParents(branch,this.nodeIndex).reverse()) {
      menu.add(parent.title,'arrow-up-left',()=>this.enterDirectory(parent));
    }
    if (branch.kind !== 'database') this.creationMenu(menu,branch);
    this.showActions(menu,at,branch);
  }

  showCreatedFolder(path: string) {
    const node = this.nodeIndex.get(path);
    if (node && !this.closed) this.locate(node);
  }

  private resetActivity() {
    this.collapsedDates.clear();
  }

  private locate(node: PageNode, expand = false) {
    if (!this.directory.contains(node,this.nodeIndex)) {
      this.directory.back(this.nodeIndex,true);
      this.resetActivity();
    }
    if (this.sidebar.byDate) {
      void this.sidebar.groupActivity(false);
    }
    const parents = pageParents(node,this.nodeIndex);
    const section = sectionFor(parents[0] ?? node);
    for (const parent of parents) this.expandForNavigation(parent);
    if (expand && node.children.length) this.expandForNavigation(node);
    if (node.filePath === this.currentPagePath() && node.filePath) {
      this.lastOpenedEntry = {path:node.filePath,id:node.id,favorite:false};
    }
    if (!this.directory.node && !this.sidebar.sectionOpen(section)) void this.sidebar.disclose({section,open:true});
    else this.render();
    const row = this.mounted(node.id);
    if (!row) return;
    this.showRow(row);
    row.focus({preventScroll:true});
    row.classList.add('is-located');
    row.addEventListener('blur',()=>row.classList.remove('is-located'),{once:true});
    this.liveEl.textContent = '已定位到 ' + pageLocation([...parents,node],false);
  }

  private groupHeading(host: HTMLElement, key: PageSection | ActivityPeriod, count: number) {
    const outline = isOutlineGroup(key);
    const open = outline ? this.sidebar.sectionOpen(key) : !this.collapsedDates.has(key);
    const heading = host.createDiv({cls:'bui-pages-section',attr:{role:'presentation'}});
    const button = heading.createEl('button',{cls:'bui-pages-section-toggle',
      attr:{type:'button', 'aria-expanded':String(open),'data-group':key}});
    setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),'chevron-right');
    const label = button.createSpan({text:outline ? sectionLabels[key] : key});
    label.id = `bui-pages-group-${this.viewId}-${key}`;
    host.setAttribute('aria-labelledby',label.id);
    button.createSpan({cls:'bui-pages-count',text:String(count)});
    const list = host.createDiv({cls:'bui-pages-section-list',attr:{role:'presentation'}});
    list.id = label.id + '-list';
    button.setAttribute('aria-controls', list.id);
    list.hidden = !open;
    button.addEventListener('click',() => {
      const focused = button.ownerDocument.activeElement === button;
      if (outline) void this.sidebar.disclose({section:key,open:!open});
      else {
        if (open) this.collapsedDates.add(key);
        else this.collapsedDates.delete(key);
        this.render();
      }
      const header=this.scrollEl.querySelector<HTMLElement>(`[data-group="${key}"]`);
      if (!header) return;
      if (focused) header.focus({preventScroll:true});
      if (!open) {
        const children=header.parentElement?.nextElementSibling?.querySelectorAll<HTMLElement>('.bui-page-row, .bui-page-favorite');
        this.viewport.disclose(header,children?.[0],children?.[1]);
      }
    });
    return open ? list : undefined;
  }

  private prepareMobileSettings(slot: HTMLElement) {
    const doc = slot.ownerDocument;
    const move = () => {
      if (this.closed || this.mobileSettings) return;
      const element = doc.querySelector<HTMLElement>('.workspace-drawer.mod-left .workspace-drawer-header .workspace-drawer-header-icon.mod-settings');
      if (!element?.parentNode) return;
      const marker = doc.createComment('nebula-focus-mobile-settings');
      element.parentNode.insertBefore(marker, element);
      slot.append(element); this.mobileSettings = {element, marker};
      this.mobileSettingsObserver?.disconnect(); this.mobileSettingsObserver = undefined;
    };
    move();
    if (!this.mobileSettings) {
      this.mobileSettingsObserver = new window.MutationObserver(move);
      this.mobileSettingsObserver.observe(doc.body, {childList: true, subtree: true});
    }
  }

  private restoreMobileSettings() {
    this.mobileSettingsObserver?.disconnect(); this.mobileSettingsObserver = undefined;
    const moved = this.mobileSettings; this.mobileSettings = undefined;
    if (moved?.marker.parentNode) moved.marker.replaceWith(moved.element);
  }

  captureNavigation(): PageNavigationState {
    return {query: '', scroll: this.scrollEl?.scrollTop ?? 0, expanded: [...this.transientExpanded],
      places:this.positions?.snapshot(),
      ...(this.directory.node ? {directory:this.directory.snapshot()} : {}),
      ...(this.mobileSearchQuery ? {mobileQuery: this.mobileSearchQuery} : {})};
  }
  restoreNavigation(state: PageNavigationState) {
    if (this.closed || !this.treeEl) return;
    // The old inline filter no longer has a visible field. Keep its query in
    // the unified finder, never as an invisible filter on the restored tree.
    this.transientExpanded = new Set(state.expanded);
    this.directory.restore(state.directory ?? [], this.nodeIndex);
    this.mobileSearchQuery = state.mobileQuery ?? state.query;
    this.positions.restore(state.places);
    this.render();
    if (!state.places) this.scrollEl.scrollTop = state.scroll;
  }

  private currentContentLeaf(): WorkspaceLeaf | undefined {
    const workspace = this.app.workspace;
    const container = Platform.isMobileApp ? workspace.rootSplit : this.leaf.getContainer();
    const belongsToContent = (leaf: WorkspaceLeaf) => leaf.getContainer() === container
      && leaf.getRoot() !== workspace.leftSplit && leaf.getRoot() !== workspace.rightSplit && leaf.getRoot() !== leaf;
    // getMostRecentLeaf() chooses visible leaves, not necessarily the active
    // one: during a mobile drawer transition it can return an old tab. Prefer
    // the public active view and retain its leaf when focus moves to a sidebar.
    const active = workspace.getActiveViewOfType(View)?.leaf;
    if (active && belongsToContent(active)) this.contentLeaf = active;
    else if (!this.contentLeaf || !belongsToContent(this.contentLeaf))
      this.contentLeaf = workspace.getMostRecentLeaf(container) ?? undefined;
    return this.contentLeaf;
  }

  private currentPagePath(): string | undefined {
    const current = this.currentContentLeaf();
    // A non-file view such as Reminders must clear the old file selection.
    return current?.view instanceof FileView ? current.view.file?.path : undefined;
  }

  syncActivePage() {
    const path = this.currentPagePath();
    if (path !== this.highlightedPath) this.revealActive(path);
  }

  // A merged folder note is addressed by its folder in the tree and by its
  // file in workspace events. Index both once per tree, including collapsed rows.
  private syncTree() {
    const nodes = this.sidebar.tree();
    if (nodes === this.nodes) return false;
    this.nodes = nodes;
    const all = flattenPages(nodes);
    this.nodeIndex = indexSidebarNodes(all);
    this.directory.resolve(this.nodeIndex);
    const databases = all.filter(node => node.kind === 'database' && node.filePath).length;
    this.databaseButton.hidden = !databases;
    this.databaseCount.textContent = String(databases);
    this.navigator.classList.toggle('has-databases',!!databases);
    for (const id of this.transientExpanded) if (!this.nodeIndex.has(id)) this.transientExpanded.delete(id);
    return true;
  }

  revealActive(path?: string) {
    if (this.closed || !this.treeEl || !this.sidebar.isEnabled) return;
    this.highlightedPath = path;
    let render = this.syncTree();
    const node = path ? this.nodeIndex.get(path) : undefined;
    this.locateButton.disabled = !node;
    if (node && this.sidebar.byDate) {
      if (this.directory.contains(node,this.nodeIndex) && this.collapsedDates.delete(activityPeriod(fileTime(node),new Date()))) render = true;
    } else if (node && this.directory.contains(node,this.nodeIndex)) for (const parent of pageParents(node,this.nodeIndex)) {
      if (this.directory.node && !this.directory.contains(parent,this.nodeIndex)) continue;
      if (!this.expanded(parent)) render = true;
      this.expandForNavigation(parent);
    }
    if (render) this.render();
    this.selectVisible(path);
    this.revealSelection();
  }

  private mounted(id?: string) {
    if (!id) return;
    this.viewport.ensure(id);
    return this.rowElements.get(id);
  }

  private setTabStop(row: HTMLElement) {
    if (this.tabStop && this.tabStop !== row.dataset.id) {
      const old = this.rowElements.get(this.tabStop);
      if (old) old.tabIndex = -1;
    }
    row.tabIndex = 0;
    this.tabStop = row.dataset.id;
    this.viewport.trim();
  }

  private revealSelection() {
    const selected = this.activeEntry;
    if (!selected) return;
    const target = selected.favorite ? this.favoritesEl.querySelector<HTMLElement>('.bui-page-favorite.is-active') :
      this.mounted(selected.id);
    if (target) this.showRow(target);
  }

  private showRow(target: HTMLElement) {
    const footer = this.contentEl.querySelector('.bui-pages-mobile-footer')?.getBoundingClientRect();
    this.viewport.show(target,footer?.height ? footer.top : undefined);
  }

  private selectVisible(path?: string) {
    const current = this.lastOpenedEntry?.path === path ? this.lastOpenedEntry : undefined;
    const pinned = [...this.favoritesEl.querySelectorAll<HTMLElement>('.bui-page-favorite')];
    const node = path ? this.nodeIndex.get(path) : undefined;
    this.markParents(node);
    const visible = node && this.mounted(node.id);
    const inFavorites = !!node && (current?.favorite ?? true) && pinned.some(r => r.dataset.id === node.id);
    const id = inFavorites ? node.id : visible?.dataset.id;
    const previous = this.activeEntry;
    this.activeEntry = id ? {id, favorite:inFavorites} : undefined;
    if (previous && !previous.favorite && (inFavorites || previous.id !== id)) {
      const old = this.rowElements.get(previous.id);
      old?.classList.remove('is-active');
      old?.setAttribute('aria-selected', 'false');
    }
    if (visible && !inFavorites) {
      visible.classList.add('is-active');
      visible.setAttribute('aria-selected', 'true');
    }
    if (visible && !this.treeEl.contains(this.contentEl.ownerDocument.activeElement)) {
      this.setTabStop(visible);
    }
    for (const row of pinned) {
      const selected = inFavorites && row.dataset.id === id;
      row.classList.toggle('is-active', selected);
      row.querySelector('button')?.setAttribute('aria-current', selected ? 'page' : 'false');
    }
    this.viewport.trim();
  }

  private markParents(node?:PageNode) {
    const next=new Set(node && !this.sidebar.byDate ? pageParents(node,this.nodeIndex).map(parent=>parent.id) : []);
    for (const id of this.activeParents) {
      if (!next.has(id)) this.rowElements.get(id)?.classList.remove('has-active-child');
    }
    for (const id of next) {
      if (!this.activeParents.has(id)) this.rowElements.get(id)?.classList.add('has-active-child');
    }
    this.activeParents=next;
  }

  refreshActivity(change: ActivityChange) {
    if (this.closed || !this.sidebar.isEnabled) return;
    const today = new Date();
    const byDate = this.sidebar.byDate;
    if (byDate) {
      if (this.directory.node && ![...change.files].some(node=>this.directory.contains(node,this.nodeIndex))) return;
      const next = activityGroups(this.directory.node?.children ?? this.nodes,today);
      if (!sameActivity(this.groups,next)) {this.reorderActivity(change.files,next); return;}
    } else if ([...change.moved].some(list=>this.shownLists.has(list))) {
      this.reorderActivity(change.times);
      return;
    }
    // When the edited row is still in its original position, preserve focus,
    // scroll, pointer capture and the title animation. Never mount a spacer.
    for (const node of byDate ? change.files : change.times) {
      const row = this.rowElements.get(node.id);
      if (row) this.renderTime(row,node,today,byDate);
    }
  }

  updateCalendar() {
    if (!this.isReady || !this.sidebar.isEnabled || this.sidebar.sort !== 'modified') return;
    this.collapsedDates.clear();
    this.render();
  }

  private reorderActivity(times: Set<PageNode>, groups?: ActivityGroup[]) {
    // This path is used only when the existing PageNode objects have new
    // timestamps. Keep their controls, handlers and focus, never a deleted
    // or renamed row from a previous structural snapshot.
    const anchor = this.viewport.anchor(this.rowElements,times);
    this.moving = {rows:this.rowElements,times};
    this.rowElements = new Map();
    try {
      this.render(groups);
      if (anchor) {
        const row = this.mounted(anchor.id);
        if (row) this.scrollEl.scrollTop += row.getBoundingClientRect().top - anchor.top;
      }
    } finally {this.moving = undefined;}
  }

  render(updates?: ActivityGroup[]) {
    this.pageIcons.clear();
    if (this.closed || !this.treeEl || !this.sidebar.isEnabled) return;
    this.sidebar.watchCalendar();
    this.drag.cancel(); this.stopTitleMotions();
    this.activityButton.setAttribute('aria-pressed', String(this.sidebar.sort === 'modified'));
    const byDate = this.sidebar.byDate;
    this.syncTree();
    const place = this.positions.switchTo(this.directory.node?.id,this.sidebar.sort,byDate);
    this.activityLayout.hidden = this.sidebar.sort !== 'modified';
    this.activityTree.setAttribute('aria-pressed',String(!byDate));
    this.activityDates.setAttribute('aria-pressed',String(byDate));
    this.treeEl.classList.toggle('is-by-date',byDate);
    if (this.remindersLabel) this.remindersLabel.textContent = this.sidebar.reminderName?.() || '提醒事项';
    const activeElement = this.contentEl.ownerDocument.activeElement as HTMLElement | null;
    const focused = activeElement?.closest<HTMLElement>('.bui-page-row');
    const focusId = focused && this.treeEl.contains(focused) ? focused.dataset.id : undefined;
    const scroll = this.scrollEl.scrollTop;
    const branch = this.directory.node;
    this.navigator.classList.toggle('is-scoped',!!branch);
    this.directoryLabel.textContent = this.directory.title || '';
    this.directoryButton.setAttribute('aria-label',(this.directory.title || '目录') + '，打开目录菜单');
    const database = branch?.kind === 'database';
    const addEntry=database && this.canAddEntry(branch);
    const action = addEntry?'新建条目':database ? (branch.filePath ? '打开数据库' : '搜索记录') : branch ? '新建子页面' : '新建页面';
    if (this.createIcon.dataset.action !== action) {
      this.createIcon.dataset.action = action;
      setIcon(this.createIcon, addEntry?'plus':database ? (branch.filePath ? 'table-2' : 'search') : 'square-pen');
      this.createLabel.textContent = action;
    }
    const visible = branch?.children ?? this.nodes;
    const favorites = branch || byDate ? [] : this.favoriteNodes();
    const activePath = this.currentPagePath();
    const current = activePath && this.lastOpenedEntry?.path === activePath ? this.lastOpenedEntry : undefined;
    const pinnedActive = activePath && this.sidebar.sectionOpen('favorites') ? favorites.find(node => node.filePath === activePath) : undefined;
    const treeActive = activePath ? this.nodeIndex.get(activePath) : undefined;
    this.markParents(treeActive);
    this.locateButton.disabled = !treeActive;
    const currentExists = current && (current.favorite ? pinnedActive : treeActive)?.id === current.id;
    // A pinned shortcut and its original row refer to one page. Only the
    // successful navigation source is selected, never both copies at once.
    this.activeEntry = currentExists ? {id: current.id, favorite: current.favorite}
      : pinnedActive ? {id: pinnedActive.id, favorite: true} : treeActive ? {id: treeActive.id, favorite: false} : undefined;
    this.favoritesEl.replaceChildren();
    if (favorites.length) {
      const list = this.groupHeading(this.favoritesEl, 'favorites', favorites.length);
      if (list) for (const node of favorites) this.renderFavorite(list,node);
    } else this.favoritesEl.removeAttribute('aria-labelledby');
    this.viewport.clear();
    this.rowElements.clear(); this.tabStop = focusId;
    this.treeEl.replaceChildren(); this.nameWithoutTooltip(this.treeEl, byDate ? '最近更新' : '页面'); this.rows = [];
    this.shownLists.clear();
    if (!byDate) {this.groups = []; this.shownLists.add(visible);}
    if (byDate) {
      const today = new Date();
      const groups = this.groups = updates ?? activityGroups(visible,today);
      for (const {period,items} of groups) {
        const section = this.treeEl.createDiv({cls:'bui-pages-group',attr:{role:'group'}});
        const list = this.groupHeading(section,period,items.length);
        if (list) this.renderNodes(items,list,0,today);
      }
      if (!groups.length && visible.length) {
        const empty = this.treeEl.createDiv({cls:'bui-pages-empty',text:'这里还没有可查看的文件'});
        empty.createEl('button',{text:'返回目录',attr:{type:'button'}}).onclick = () => this.activityTree.click();
      }
    } else if (branch) this.renderNodes(visible, this.treeEl, 0);
    else for (const key of ['projects','databases','pages'] as const) {
      const nodes = visible.filter(node => sectionFor(node) === key);
      if (!nodes.length) continue;
      const section = this.treeEl.createDiv({cls: 'bui-pages-group', attr: {role: 'group'}});
      const list = this.groupHeading(section,key,nodes.length);
      if (list) this.renderNodes(nodes, list, 0);
    }
    this.collapseButton.disabled = byDate ? !this.rows.length : !this.rows.some(node => node.children.length && this.expanded(node));
    if (!visible.length && branch) {
      const empty = this.treeEl.createDiv({cls:'bui-pages-empty',text:branch.kind === 'database' ? '这里还没有可见的记录' : '这个目录下还没有可见项目'});
      if (branch.kind !== 'database')
        empty.createEl('button',{text:'新建文件夹',attr:{type:'button'}}).onclick = () => this.sidebar.promptCreate('folder',branch);
    } else if (!visible.length) {
      const hidden = this.sidebar.settings.hiddenPaths.length;
      const empty = this.treeEl.createDiv({cls: 'bui-pages-empty', text: hidden ? '当前没有可见项目' : '从一个新页面开始'});
      if (hidden) empty.createEl('button',{text:'管理已隐藏的项目',attr:{type:'button'}}).onclick = () => this.manageHidden();
    }
    const tabbable = this.mounted(focusId) ?? this.mounted(treeActive?.id) ?? this.mounted(this.rows[0]?.id);
    if (tabbable) this.setTabStop(tabbable);
    if (focusId) tabbable?.focus({preventScroll: true});
    if (place) {
      const anchor=this.positions.apply(place,id=>this.mounted(id));
      if (anchor) this.viewport.reveal(anchor);
    } else this.scrollEl.scrollTop = scroll;
  }

  private expandForNavigation(node: PageNode) {
    if (this.directory.node) {
      if (this.directory.contains(node,this.nodeIndex)) this.directory.setExpanded(node.id,true);
    } else this.transientExpanded.add(node.id);
  }

  private expanded(node: PageNode) {
    return this.directory.node ? this.directory.isExpanded(node.id) : this.sidebar.isExpanded(node.id,this.transientExpanded.has(node.id));
  }

  confirmDisclosure(pending: Disclosure) {
    if (pending.reset) this.transientExpanded.clear();
    else for (const id of pending.folders.keys()) this.transientExpanded.delete(id);
  }

  private renderNodes(nodes: PageNode[], host: HTMLElement, depth: number, today = new Date()) {
    const byDate = this.sidebar.byDate;
    if (!byDate && depth) this.shownLists.add(nodes);
    const limit = byDate ? 24 : 80;
    const batch = nodes.length > limit ? (byDate ? 20 : 32) : Math.max(1,nodes.length);
    for (let start = 0; start < nodes.length; start += batch) {
      const block = nodes.slice(start,start + batch);
      // Keep expanded subtrees in logical order. Consecutive leaves and
      // collapsed folders can be rendered in independent, measured blocks.
      if (nodes.length <= limit || (!byDate && block.some(node => node.children.length && this.expanded(node)))) {
        block.forEach((node,i) => {
          this.rows.push(node);
          this.renderRow(node,host,depth,start+i,nodes.length,today);
        });
      } else {
        this.rows.push(...block);
        this.viewport.add(host,block,start,container => {
          block.forEach((node,i) => this.renderRow(node,container,depth,start+i,nodes.length,today));
        },() => {for (const node of block) this.releaseRow(node);},byDate && this.rows.length - block.length >= 20);
      }
    }
  }

  private releaseRow(node: PageNode) {
    const el = this.rowElements.get(node.id);
    if (!el) return;
    this.rowElements.delete(node.id);
    const title = el.querySelector<HTMLElement>('.bui-page-title');
    if (title) this.stopTitleMotion(title);
    if (!node.filePath) return;
    const icons = this.pageIcons.get(node.filePath)?.filter(icon => !el.contains(icon));
    if (icons?.length) this.pageIcons.set(node.filePath, icons);
    else this.pageIcons.delete(node.filePath);
  }

  private renderRow(node: PageNode, host: HTMLElement, depth: number, index: number, total: number, today: Date) {
    const item = host.createDiv({cls: 'bui-page-item', attr: {role: 'none'}});
    const reused = this.moving?.rows.get(node.id);
    const row = reused ?? this.createRow(node,item,depth,today);
    if (reused) {
      item.append(row);
      const icon = node.kind === 'page' && node.filePath && row.querySelector<HTMLElement>('.bui-page-icon');
      if (icon && node.filePath) this.pageIcons.set(node.filePath,[...(this.pageIcons.get(node.filePath) ?? []),icon]);
      if (this.moving?.times.has(node)) this.renderTime(row,node,today,this.sidebar.byDate);
    }
    row.setAttribute('aria-posinset',String(index + 1));
    row.setAttribute('aria-setsize',String(total));
    this.rowElements.set(node.id,row);
    row.tabIndex = this.tabStop === node.id ? 0 : -1;
    const isActive = this.activeEntry?.id === node.id && !this.activeEntry.favorite;
    row.classList.toggle('has-active-child',this.activeParents.has(node.id));
    row.classList.toggle('is-active', isActive); row.setAttribute('aria-selected', String(isActive));
    if (row.getAttribute('aria-expanded') === 'true') {
      const group = item.createDiv({cls: 'bui-page-children', attr: {role: 'group'}});
      if (depth<3) {
        group.classList.add('has-guide');
        group.style.setProperty('--bui-guide-depth',String(depth));
      }
      // aria-owns associates the sibling group without nesting buttons in a treeitem's label.
      group.id = `bui-pages-${this.viewId}-${this.rows.length}`;
      row.setAttribute('aria-owns', group.id);
      this.renderNodes(node.children, group, depth + 1, today);
    }
  }

  private createRow(node: PageNode, item: HTMLElement, depth: number, today: Date) {
    const row = item.createDiv({cls: 'bui-page-row', attr: {role: 'treeitem', 'aria-level': String(depth + 1)}});
    row.dataset.id = node.id;
    row.style.setProperty('--page-depth', String(depth));
    if (!this.sidebar.byDate) row.setAttribute('aria-description',this.description(node));
    const byDate = this.sidebar.byDate;
    const hasChildren = !byDate && node.children.length > 0;
    const expanded = this.expanded(node);
    if (hasChildren) row.setAttribute('aria-expanded', String(expanded));
    if (hasChildren) {
      const disclosure = row.createEl('button', {cls: 'bui-page-disclosure', attr: {tabindex: '-1'}});
      setIcon(disclosure, 'chevron-right'); disclosure.classList.toggle('is-expanded', expanded);
      this.nameWithoutTooltip(disclosure, expanded ? '收起 ' + node.title : '展开 ' + node.title);
      disclosure.addEventListener('click', event => {event.stopPropagation(); this.toggle(node);});
    }
    this.renderNodeIcon(row, node);
    const label = byDate ? row.createSpan({cls:'bui-activity-entry'}) : row;
    const title = this.renderTitle(label, node.title);
    row.setAttribute('aria-labelledby', title.id);
    if (byDate) {
      const parents = pageParents(node,this.nodeIndex);
      const details = label.createSpan({cls:'bui-activity-summary'});
      const {parent,ancestor} = activityLocation(parents);
      const path = parent || (node.kind === 'database' ? '数据库' : '库的根目录');
      const location = details.createSpan({cls:'bui-activity-location'});
      if (ancestor) location.createSpan({cls:'bui-activity-ancestor',text:ancestor + ' › '});
      location.createSpan({text:path});
      details.dataset.location = pageLocation(parents,false) || path;
    }
    if (this.sidebar.sort === 'modified') this.renderTime(row,node,today,byDate);
    const actions = row.createSpan({cls: 'bui-page-actions'});
    if (!Platform.isMobileApp) this.pinButton(actions, node, -1);
    if (!Platform.isMobileApp && !byDate && (node.kind === 'page' || node.kind === 'folder')) this.iconButton(actions, 'plus', '在 ' + node.title + ' 下新建页面', event => {
      event.stopPropagation(); if (event.detail < 2) void this.sidebar.createPage(node);
    }, -1).classList.add('bui-page-add-child');
    if (!Platform.isMobileApp && !byDate && this.canAddEntry(node)) this.iconButton(actions,'plus','在 '+node.title+' 中新建条目',event=>{
      event.stopPropagation();if (event.detail<2) void this.newEntry(node);
    },-1).classList.add('bui-page-add-child');
    this.moreActions(actions,node,false);
    row.addEventListener('click', event => {
      if (this.drag.suppressClick) {event.preventDefault(); return;}
      void this.openNode(node);
    });
    row.addEventListener('auxclick', event => {if (event.button === 1) {event.preventDefault(); void this.openNode(node, true);}});
    row.addEventListener('contextmenu', event => {event.preventDefault(); this.nodeMenu(node, event);});
    row.addEventListener('keydown', event => this.keydown(event, node));
    row.addEventListener('focus', () => this.setTabStop(row));
    if (this.sidebar.sort === 'manual') this.drag.bind(row, node);
    return row;
  }

  private renderTime(row: HTMLElement, node: PageNode, today: Date, byDate: boolean) {
    const host = byDate ? row.querySelector<HTMLElement>('.bui-activity-summary') : row;
    if (!host) return;
    const stamp = byDate ? fileTime(node) : node.modifiedTime;
    const time = stamp ? new Date(stamp) : null;
    const existing = host.querySelector('time');
    if (!time || !Number.isFinite(time.getTime())) {
      existing?.remove();
      if (byDate) row.setAttribute('aria-description',host.dataset.location ?? '');
      return;
    }
    const display = existing ?? host.createEl('time');
    if (!existing) {
      if (byDate) host.prepend(display);
      else {
        display.classList.add('bui-page-updated');
        const actions = row.querySelector('.bui-page-actions');
        if (actions) row.insertBefore(display,actions);
      }
    }
    display.dateTime = time.toISOString();
    display.textContent = activityStamp(time,today);
    if (byDate) row.setAttribute('aria-description',activityStamp(time,today,true) + '，' + (host.dataset.location ?? ''));
  }

  private description(node: PageNode) {
    const kind = {page:'页面',folder:'文件夹',database:'数据库',attachment:'附件',canvas:'白板'}[node.kind];
    const location = pageLocation(pageParents(node,this.nodeIndex),false);
    return location ? kind + '，' + location : kind;
  }

  private renderFavorite(host: HTMLElement, node: PageNode) {
    const row = host.createDiv({cls: 'bui-page-favorite', attr: {'data-id': node.id}});
    const open = row.createEl('button', {cls: 'bui-page-favorite-open'});
    const active = this.activeEntry?.id === node.id && this.activeEntry.favorite;
    row.classList.toggle('is-active', active); open.setAttribute('aria-current', active ? 'page' : 'false');
    this.renderNodeIcon(open, node);
    this.renderTitle(open, node.title);
    open.setAttribute('aria-description',this.description(node));
    // Pointer capture belongs to the draggable row, so its click may target
    // the row rather than the inner button. Handle both without opening when
    // a separate pin action is pressed; keyboard button clicks bubble here.
    row.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest('button');
      if ((button && button !== open) || this.drag.suppressClick) return;
      void this.openNode(node, false, undefined, true);
    });
    open.addEventListener('contextmenu', event => {event.preventDefault(); this.nodeMenu(node, event, true);});
    open.addEventListener('keydown', event => {
      if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const nodes = this.favoriteNodes(), index = nodes.findIndex(item => item.id === node.id);
        const target = nodes[index + (event.key === 'ArrowUp' ? -1 : 1)];
        if (target) this.move(node, target, event.key === 'ArrowDown',true);
      }
    });
    if (!Platform.isMobileApp) this.pinButton(row, node);
    else this.moreActions(row,node,true);
    row.addEventListener('contextmenu', event => {
      if ((event.target as HTMLElement).closest('.bui-page-favorite-open')) return;
      event.preventDefault(); this.nodeMenu(node, event, true);
    });
    this.drag.bind(row, node, true);
  }

  private renderTitle(host: HTMLElement, title: string) {
    const label = host.createSpan({cls: 'bui-page-title'});
    label.id = `bui-page-title-${this.viewId}-${++this.nextTitleId}`;
    const text = label.createSpan({cls: 'bui-page-title-text', text: title});
    label.addEventListener('pointerenter', event => {
      const win = label.ownerDocument.defaultView;
      if (!win || Platform.isMobileApp || event.pointerType === 'touch' ||
          !win.matchMedia?.('(hover: hover) and (pointer: fine)').matches || win.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      this.stopTitleMotion(label);
      const motion: {win: Window; timer: number; animation?: Animation} = {win, timer: 0};
      motion.timer = win.setTimeout(() => {
        motion.timer = 0;
        if (!label.isConnected || this.closed || win.matchMedia('(prefers-reduced-motion: reduce)').matches) {this.stopTitleMotion(label); return;}
        const overflow = Math.max(0, text.scrollWidth - label.clientWidth);
        if (!overflow || !text.animate) {this.stopTitleMotion(label); return;}
        label.classList.add('is-scrolling');
        motion.animation = text.animate([{transform: 'translateX(0)'}, {transform: `translateX(-${overflow}px)`}],
          {duration: Math.max(1400, overflow / 28 * 1000), easing: 'linear', fill: 'forwards'});
      }, 300);
      this.titleMotions.set(label, motion);
    });
    label.addEventListener('pointerleave', () => this.stopTitleMotion(label));
    return label;
  }

  private stopTitleMotion(label: HTMLElement) {
    const motion = this.titleMotions.get(label);
    if (motion) {motion.win.clearTimeout(motion.timer); motion.animation?.cancel(); this.titleMotions.delete(label);}
    label.classList.remove('is-scrolling');
  }
  private stopTitleMotions() {for (const label of this.titleMotions.keys()) this.stopTitleMotion(label);}

  private favoriteNodes() {
    const seen = new Set<string>();
    return this.sidebar.settings.favorites.map(id => this.nodeIndex.get(id))
      .filter((node): node is PageNode => {
        if (!node || seen.has(node.id)) return false;
        seen.add(node.id); return true;
      });
  }

  private renderNodeIcon(host: HTMLElement, node: PageNode) {
    const icon = {page: 'file-text', database: 'table-2', folder: 'folder', canvas: 'layout-dashboard', attachment: 'paperclip'}[node.kind];
    const glyph = host.createSpan({cls: 'bui-page-icon', attr: {'aria-hidden': 'true'}});
    if (node.kind === 'page' && node.filePath) {
      const icons = this.pageIcons.get(node.filePath) ?? [];
      this.pageIcons.set(node.filePath,icons);
      const known = icons[0]?.dataset.glyph;
      const file = !known && this.app.vault.getFileByPath(node.filePath);
      glyph.dataset.glyph = known ?? (file && this.sidebar.isDatabaseIndex(file) ? 'table-2' : icon);
      icons.push(glyph);
    }
    setIcon(glyph, glyph.dataset.glyph ?? icon);
  }

  refreshIndexIcons(changed?: TFile) {
    const refresh = (file: TFile, icons: HTMLElement[]) => {
      const icon = this.sidebar.isDatabaseIndex(file) ? 'table-2' : 'file-text';
      for (const glyph of icons) if (glyph.dataset.glyph !== icon) {
        glyph.dataset.glyph = icon;
        setIcon(glyph,icon);
      }
    };
    if (changed) {
      const icons = this.pageIcons.get(changed.path);
      if (icons) refresh(changed,icons);
    } else for (const [path,icons] of this.pageIcons) {
      const file = this.app.vault.getFileByPath(path);
      if (file) refresh(file,icons);
    }
  }

  private pinButton(host: HTMLElement, node: PageNode, tabIndex = 0) {
    const pinned = this.sidebar.settings.favorites.some(id => id === node.id || id === node.filePath);
    const button = this.iconButton(host, pinned ? 'pin-off' : 'pin', pinned ? '取消置顶' : '置顶', event => {
      event.stopPropagation(); this.favorite(node);
    }, tabIndex);
    button.classList.add('bui-page-pin');
    button.classList.toggle('is-pinned', pinned);
    button.setAttribute('aria-pressed', String(pinned));
    return button;
  }

  private moreActions(host: HTMLElement,node: PageNode,pinned: boolean) {
    const button = this.iconButton(host,'ellipsis',node.title + ' 的更多操作',event => {
      event.stopPropagation();
      this.nodeMenu(node,this.position(event),pinned);
    },pinned ? 0 : -1);
    button.setAttribute('aria-haspopup',Platform.isPhone?'dialog':'menu');
    button.classList.add('bui-page-more');
  }

  private iconButton(host: HTMLElement, icon: string, title: string, action: (event: MouseEvent) => void, tabIndex = 0) {
    const button = host.createEl('button', {cls: 'bui-pages-icon-button'});
    button.tabIndex = tabIndex; setIcon(button, icon); this.nameWithoutTooltip(button, title);
    button.addEventListener('click', action);
    return button;
  }

  /** Obsidian treats aria-label like a hover tooltip. An associated label
   * preserves accessible names without its global bubble or native title. */
  private nameWithoutTooltip(element: HTMLElement, title: string) {
    const label = element.createSpan({cls: 'bui-pages-accessible-label', text: title});
    label.id = `bui-pages-label-${this.viewId}-${++this.nextTitleId}`;
    element.setAttribute('aria-labelledby', label.id);
  }

  private toggle(node: PageNode) {
    const open=!this.expanded(node);
    if (this.directory.node) {
      this.directory.setExpanded(node.id,open);
      this.render();
    } else void this.sidebar.disclose({id:node.id,open});
    if (open) {
      const parent=this.mounted(node.id);
      if (parent) this.viewport.disclose(parent,this.mounted(node.children[0]?.id),this.mounted(node.children[1]?.id));
    }
  }

  private chooseLayout(node:PageNode) {
    const file=node.filePath && this.app.vault.getFileByPath(node.filePath);
    if (!file || file.extension!=='base') return;
    const state=this.currentContentLeaf()?.getViewState?.().state;
    const current=state?.file===file.path && typeof state.viewName==='string'?state.viewName:undefined;
    this.viewPicker?.close();
    this.viewPicker=new SidebarBaseViews(this.app,file,node.title,
      ()=>!this.closed && this.sidebar.isEnabled && this.nodeIndex.get(node.id)?.filePath===file.path,
      name=>this.openNode(node,false,undefined,false,name),current);
    this.viewPicker.open();
  }

  private async openNode(node: PageNode, newTab = false, target?: PageJump, favorite = false, layout?:string): Promise<boolean> {
    if (!this.sidebar.isEnabled || this.closed) return false;
    const serial=++this.openSerial;
    if (!node.filePath) {
      if (favorite) this.locate(node,true);
      else if (node.children.length) this.toggle(node);
      else this.enterDirectory(node);
      return false;
    }
    const file = this.app.vault.getAbstractFileByPath(node.filePath);
    if (!(file instanceof TFile)) {this.sidebar.refresh(); return false;}
    try {
      const preferred=!layout && file.extension==='base' ? preferredSidebarView(this.app,file) : undefined;
      if (preferred) {
        layout=await preferred;
        if (serial!==this.openSerial || !this.sidebar.isEnabled || this.closed ||
          this.app.vault.getFileByPath(node.filePath)!==file) return false;
      }
      const controller = this.sidebar.rightWorkspace;
      let destination:WorkspaceLeaf;
      if (controller && ['md', 'base'].includes(file.extension.toLowerCase())) {
        const opened = await controller.openFileInMain(file, this.currentContentLeaf(), newTab,layout);
        if (!opened) return false;
        destination=this.contentLeaf=opened;
        if (target) opened.setEphemeralState(target);
      } else {
        destination=this.app.workspace.getLeaf(newTab ? 'tab' : false);
        await destination.openFile(file,layout ? {state:{viewName:layout}} : target ? {eState: target} : undefined);
      }
      if (serial!==this.openSerial || !this.sidebar.isEnabled || this.closed) return false;
      if (layout && destination.getViewState && destination.getViewState().state?.viewName!==layout)
        new Notice('已打开数据库，请在视图菜单中选择「'+layout+'」');
      this.lastOpenedEntry = {id: node.id, path: file.path, favorite};
      // Navigation succeeded. Closing the drawer must not depend on the
      // host's visibility-based recent-leaf query catching up with the open.
      this.sidebar.closeMobileDrawer();
      this.currentContentLeaf();
      this.revealActive(file.path);
      return true;
    }
    catch (error) {this.sidebar.failure('无法打开页面', error); return false;}
  }

  private async openRight(node: PageNode) {
    const file = node.filePath && this.app.vault.getAbstractFileByPath(node.filePath);
    if (!this.sidebar.isEnabled || this.closed || !(file instanceof TFile)) return;
    try {
      if (this.sidebar.rightWorkspace && ['md', 'base'].includes(file.extension.toLowerCase()))
        await this.sidebar.rightWorkspace.openFile(file, this.currentContentLeaf());
      else await this.openNode(node, true);
    } catch (error) {this.sidebar.failure('无法打开页面', error);}
  }

  private openSearch(scope?: SearchScope) {
    if (this.searchModal || !this.sidebar.isEnabled || this.closed) return;
    const branch = this.directory.node;
    if (!scope && branch) scope = {kind:'branch',id:branch.id,title:branch.title};
    this.searchModal = new SidebarSearchModal(this.app, {
      // Hidden paths are a sidebar presentation preference, not a search
      // restriction. Keep the tree's system/generated-folder exclusions.
      query: scope ? '' : this.mobileSearchQuery, scope,
      pages: scoped => flattenPages(this.sidebar.tree(!scoped)),
      aliases: path => this.sidebar.searchAliases(path),
      recent: () => (this.app.workspace.getLastOpenFiles?.() ?? []).filter(path => this.nodeIndex.has(path)),
      changed: value => {if (!scope) this.mobileSearchQuery = value;},
      openPage: (node, target, newTab) => this.openNode(node, newTab, target),
      locateAction: (node,enter) => {
        if (this.closed) return;
        if (node.kind==='folder') {
          const folder=this.nodeIndex.get(node.id);
          if (folder?.kind!=='folder' || !folder.folderPath || !(this.app.vault.getAbstractFileByPath(folder.folderPath) instanceof TFolder)) return;
          return ()=>enter?this.enterDirectory(folder):this.locate(folder);
        }
        if (!node.filePath) return;
        const target=this.nodeIndex.get(node.filePath);
        if (!target || target.filePath!==node.filePath || !this.app.vault.getFileByPath(node.filePath)) return;
        return ()=>this.locate(target);
      },
      closed: () => {this.searchModal = undefined;},
    });
    this.searchModal.open();
  }

  private favorite(node: PageNode) {
    void this.sidebar.update(state => {
      const aliases = [node.id, node.filePath];
      const exists = state.favorites.some(id => aliases.includes(id));
      return {...state, favorites: exists ? state.favorites.filter(id => !aliases.includes(id)) : [...state.favorites, node.id]};
    });
  }

  private siblings(node: PageNode) {
    const group = node.parent === this.app.vault.getRoot().path
      ? this.nodes.filter(item => node.kind === 'database' ? item.kind === 'database' : item.kind !== 'database' && !!item.folderPath === !!node.folderPath)
      : this.nodeIndex.get(node.parent)?.children ?? [];
    return group.filter(item => pageOrderGroup(item) === pageOrderGroup(node));
  }

  private focusOrder(node:PageNode,pinned:boolean) {
    if (!pinned) {this.focusRow(node);return;}
    [...this.favoritesEl.querySelectorAll<HTMLElement>('.bui-page-favorite')]
      .find(row=>row.dataset.id===node.id)?.querySelector<HTMLButtonElement>('.bui-page-favorite-open')?.focus();
  }

  private pickOrder(node:PageNode,pinned:boolean) {
    const items=pinned?this.favoriteNodes():this.siblings(node);
    const index=items.findIndex(item=>item.id===node.id);
    if (index<0 || items.length<2 || this.sidebar.byDate) return;
    this.orderPicker?.close();
    this.orderPicker=new SidebarOrderPicker(this.app,items,index,pinned,this.sidebar.sort==='manual',
      (target,after)=>this.move(node,target,after,pinned,items));
    this.orderPicker.open();
  }

  private move(node:PageNode,target:PageNode,after:boolean,pinned=false,expected?:PageNode[]) {
    let undo:ReturnType<typeof undoSidebarOrder>|undefined;
    void this.sidebar.update(state=>{
      if (this.closed || !this.sidebar.isEnabled || this.sidebar.byDate) return null;
      const items=pinned?this.favoriteNodes():this.siblings(node);
      if (expected && (items.length!==expected.length || items.some((item,i)=>
        item.id!==expected[i].id || item.filePath!==expected[i].filePath || item.title!==expected[i].title))) {
        new Notice('列表已变化，请重新选择位置');return null;
      }
      let next:PageTreeSettings;
      if (pinned) {
        const favorites=reorderPins(state.favorites,node,target,after);
        if (!favorites) return null;
        next={...state,favorites};
      } else {
        const order=reorderPages(items,node.id,target.id,after);
        if (!order) return null;
        const all=node.parent===this.app.vault.getRoot().path ? this.nodes : this.nodeIndex.get(node.parent)?.children ?? [];
        const previous=Object.hasOwn(state.order,node.parent)?state.order[node.parent]:[];
        const complete=mergeSidebarOrder(all,previous,order);
        next={...state,sort:'manual',order:{...state.order,[node.parent]:complete}};
      }
      undo=undoSidebarOrder(state,next,node.parent,pinned);
      return next;
    }).then(saved=>{
      if (!saved || !undo || this.closed) return;
      this.focusOrder(node,pinned);
      const message='已调整「'+node.title+'」的'+(pinned?'置顶顺序':'顺序');
      this.liveEl.textContent=message;
      if (!expected) return;
      const restore=undo;
      sidebarUndoNotice(this.contentEl.ownerDocument,message,async()=>{
        let restored=false;
        const ok=await this.sidebar.update(state=>{
          const next=restore(state);
          restored=!!next;
          if (!next) new Notice('顺序已再次改变，已保留最新顺序');
          return next;
        });
        if (ok && restored && !this.closed) {
          this.focusOrder(node,pinned);
          this.liveEl.textContent='已恢复「'+node.title+'」的'+(pinned?'置顶顺序':'顺序');
        }
        return ok;
      });
    });
  }

  private keydown(event: KeyboardEvent, node: PageNode) {
    if (event.target !== event.currentTarget || event.defaultPrevented || event.isComposing || event.key === 'Process') return;
    if (event.key === 'Escape' && this.drag.sourceId) {event.preventDefault(); this.drag.cancel(); return;}
    const index = this.rows.indexOf(node);
    if (index < 0) return;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (plain && event.key === '/') {
      event.preventDefault();
      this.typeahead.reset();
      this.openSearch();
      return;
    }
    if (plain && event.key !== ' ' && Array.from(event.key).length === 1) {
      const next = this.typeahead.next(this.rows,index,event.key,event.timeStamp);
      if (next) {event.preventDefault(); this.focusRow(next);}
      return;
    }
    if (!['Shift','Control','Meta','Alt'].includes(event.key)) this.typeahead.reset();
    if (event.altKey && event.key === 'ArrowRight' && (node.children.length || node.folderPath)) {
      event.preventDefault(); this.enterDirectory(node); return;
    }
    if (this.directory.node && ((event.altKey && event.key === 'ArrowLeft') || event.key === 'Escape')) {
      event.preventDefault(); this.leaveDirectory(); return;
    }
    if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      if (this.sidebar.byDate) return;
      const siblings = this.siblings(node), position = siblings.findIndex(item => item.id === node.id);
      const next = siblings[position + (event.key === 'ArrowUp' ? -1 : 1)];
      if (next) this.move(node, next, event.key === 'ArrowDown');
    } else if (plain && (event.key === 'PageUp' || event.key === 'PageDown')) {
      event.preventDefault();
      const step = pageStep(this.scrollEl.clientHeight,(event.currentTarget as HTMLElement).offsetHeight);
      this.focusRow(this.rows[Math.min(this.rows.length-1, Math.max(0,index + (event.key === 'PageUp' ? -step : step)))]);
    } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const destination = event.key === 'Home' ? 0 : event.key === 'End' ? this.rows.length - 1 : index + (event.key === 'ArrowUp' ? -1 : 1);
      this.focusRow(this.rows[destination]);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (this.sidebar.byDate) this.locate(node);
      else if (node.children.length && !this.expanded(node)) this.toggle(node);
      else if (node.children.length) this.focusRow(this.rows[index + 1]);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (this.sidebar.byDate) {
        if (this.directory.node) this.leaveDirectory();
        else this.activityDates.focus({preventScroll:true});
      } else if (node.children.length && this.expanded(node)) this.toggle(node);
      else if (this.directory.node?.id === node.parent) this.leaveDirectory();
      else this.focusRow(this.nodeIndex.get(node.parent));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); void this.openNode(node);
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
      this.nodeMenu(node, {clientX: box.left + 30, clientY: box.bottom});
    }
  }

  private focusRow(node?: PageNode) {
    const row = this.mounted(node?.id);
    if (!row) return;
    row.focus({preventScroll:true});
    this.showRow(row);
  }

  private restoreHidden(paths: readonly string[]) {
    return this.sidebar.update(state => {
      const hiddenPaths = state.hiddenPaths.filter(path => !paths.includes(path));
      return hiddenPaths.length === state.hiddenPaths.length ? null : {...state,hiddenPaths};
    });
  }

  private async hideNode(node: PageNode) {
    if (this.closed || !this.sidebar.isEnabled) return;
    const paths = hiddenForNode(node);
    let added: string[] = [];
    const saved = await this.sidebar.update(state => {
      added = paths.filter(path => !state.hiddenPaths.includes(path));
      return added.length ? {...state, hiddenPaths:[...state.hiddenPaths,...added]} : null;
    });
    if (saved && added.length && !this.closed)
      hiddenNotice(this.contentEl.ownerDocument, node.title, added, paths => this.restoreHidden(paths));
  }

  private manageHidden() {
    new HiddenItemsModal(this.app, () => ({
      paths:this.sidebar.settings.hiddenPaths, nodes:this.sidebar.tree(true),
    }), paths => this.restoreHidden(paths)).open();
  }

  private showActions(menu:SidebarMenu, at:Pick<MouseEvent,'clientX'|'clientY'>,node?:PageNode,options=false) {
    if (this.closed) return;
    this.actionSheet?.close();
    const trail=node ? pageLocation(pageParents(node,this.nodeIndex)) : '';
    const kind=node?.kind==='database'?'数据库':node?.kind==='folder'?'文件夹':node?.kind==='attachment'?'附件':
      node?.kind==='canvas'?'白板':'页面';
    this.actionSheet=menu.show(this.app,at,{
      title:options?'侧栏选项':node?.title || '更多操作',
      icon:options?'folders':kind==='数据库'?'table-2':kind==='文件夹'?'folder':kind==='附件'?'paperclip':
        kind==='白板'?'layout-dashboard':'file-text',
      detail:options ? node?.kind==='database' ? node.title : '新建到 · '+(node?.title || '库的根目录') : [kind,trail].filter(Boolean).join(' · '),
      valid:()=>{
        if (this.closed || !this.sidebar.isEnabled) return false;
        if (!node) return true;
        const latest=this.nodeIndex.get(node.id);
        return latest?.kind===node.kind && latest.filePath===node.filePath &&
          (!node.filePath || !!this.app.vault.getFileByPath(node.filePath)) &&
          (!node.folderPath || !!this.app.vault.getAbstractFileByPath(node.folderPath));
      },
      closed:()=>{this.actionSheet=undefined;},
    });
  }

  private async copyLink(node:PageNode) {
    const file=node.filePath && this.app.vault.getFileByPath(node.filePath);
    if (!file) return;
    // Let Obsidian choose its configured link syntax and disambiguate names.
    const label=node.title===file.basename ? undefined : node.title;
    const link=this.app.fileManager.generateMarkdownLink(file,'',undefined,label);
    new Notice(await copyText(this.contentEl.ownerDocument,link) ? '已复制内部链接' : '未能复制，请检查剪贴板权限');
  }

  private nodeMenu(node: PageNode, event: Pick<MouseEvent,'clientX'|'clientY'>, pinned = false) {
    const menu=new SidebarMenu();
    const entry=this.canAddEntry(node);
    const database=node.kind==='database' && node.filePath?.endsWith('.base');
    const parent=pageParents(node,this.nodeIndex).at(-1);
    const owner=parent?.kind==='database' && parent.filePath?.endsWith('.base') ? parent : undefined;
    if (entry) menu.add('新建条目','plus',()=>this.newEntry(node),{quick:'新建条目'});
    if (database) menu.add('选择数据库视图','panels-top-left',()=>this.chooseLayout(node),{quick:'选择视图'});
    if (owner) menu.add('打开所属数据库','table-2',async()=>{
      const current=this.nodeIndex.get(node.id);
      const actual=current && pageParents(current,this.nodeIndex).at(-1);
      if (actual?.kind!=='database' || actual.filePath!==owner.filePath) {new Notice('所属数据库已变化，请重新选择');return;}
      await this.openNode(actual);
    },{quick:'进数据库'});
    const favorite=this.sidebar.settings.favorites.some(id=>id===node.id || id===node.filePath);
    const pin=favorite?'取消置顶':'置顶';
    menu.add(pin,favorite?'pin-off':'pin',()=>this.favorite(node),{quick:pin});
    if (node.filePath) menu.add('复制内部链接','link',()=>this.copyLink(node),{quick:database?'':'复制链接'});
    if (node.folderPath || node.children.length)
      menu.add('只看此目录','folder-open',()=>this.enterDirectory(node),{quick:entry||owner?'':'只看此处'});
    if (node.children.length) menu.add('在此处搜索','search',()=>this.openSearch({kind:'branch',id:node.id,title:node.title}));
    if (node.filePath) menu.add('在新标签页打开','external-link',()=>this.openNode(node,true));
    if (node.filePath && this.sidebar.rightWorkspace && !Platform.isMobileApp)
      menu.add('在右侧新标签页打开','panel-right-open',()=>this.openRight(node));
    if (pinned || this.sidebar.byDate) menu.add('在目录中定位','locate-fixed',()=>this.locate(node));
    if (parent) menu.add('返回上级目录','arrow-up-left',()=>{
      if (this.directory.node===parent) this.leaveDirectory();
      else this.locate(parent);
    });
    if (node.kind==='page' || node.kind==='folder') this.creationMenu(menu,node);
    if (node.kind==='database' && node.filePath?.endsWith('.base') && this.sidebar.addDatabaseView)
      menu.add('添加数据库视图','panels-top-left',()=>this.sidebar.addDatabaseView?.(node.filePath!));
    if (!this.sidebar.byDate) {
      const siblings=pinned?this.favoriteNodes():this.siblings(node);
      const index=siblings.findIndex(item=>item.id===node.id);
      const move=(after:boolean)=>{
        // A collaborator or an import may have reordered the list while the
        // menu was open. Resolve the adjacent row again at the time of use.
        const items=pinned?this.favoriteNodes():this.siblings(node);
        const i=items.findIndex(item=>item.id===node.id);
        const target=items[i+(after?1:-1)];
        if (i<0 || !target) return;
        this.move(items[i],target,after,pinned);
      };
      if (index>=0 && siblings.length>1) {
        menu.group('调整顺序',true);
        menu.add('上移','arrow-up',()=>move(false),{disabled:index===0});
        menu.add('下移','arrow-down',()=>move(true),{disabled:index===siblings.length-1});
        if (siblings.length>2) {
          menu.group();
          menu.add('指定位置…','list-ordered',()=>this.pickOrder(node,pinned));
        }
      }
    }
    menu.group();
    if (hiddenForNode(node).length) menu.add('在侧栏中隐藏','eye-off',()=>this.hideNode(node));
    if (this.sidebar.archives) menu.add('归档到外部…','archive',()=>this.sidebar.archives?.open(node));
    this.showActions(menu,event,node);
  }

  private creationMenu(menu: SidebarMenu, parent?: PageNode, quick=false) {
    menu.group('新建');
    menu.add(parent?'新建子页面':'新建页面','plus',()=>this.sidebar.createPage(parent),{quick:quick?'页面':undefined});
    menu.add('新建数据库','table-2',()=>this.sidebar.promptCreate('database',parent),{quick:quick?'数据库':undefined});
    menu.add('新建文件夹','folder-plus',()=>this.sidebar.promptCreate('folder',parent),{quick:quick?'文件夹':undefined});
  }

  private options(event: Pick<MouseEvent,'clientX'|'clientY'>) {
    const menu=new SidebarMenu();
    const branch=this.directory.node;
    if(this.contentEl.classList.contains('is-tiny-sidebar')) {
      if(branch) {
        menu.add('返回上一层','chevron-left',()=>this.leaveDirectory());
        if (branch.filePath) menu.add(branch.kind==='database'?'打开数据库':'打开当前页面',
          branch.kind==='database'?'table-2':'file-text',()=>this.openNode(branch));
      } else if(!this.databaseButton.hidden) menu.add('查找数据库','table-2',()=>this.databaseButton.click());
      menu.add('定位当前页面','locate-fixed',()=>this.locateButton.click(),{disabled:this.locateButton.disabled});
      menu.add('全部收起','list-collapse',()=>this.collapseButton.click(),{disabled:this.collapseButton.disabled});
      menu.group();
    }
    if (branch) menu.add('返回全部目录','folders',()=>this.leaveDirectory(true));
    if (branch?.kind!=='database') this.creationMenu(menu,branch,true);
    else if (this.canAddEntry(branch)) menu.add('新建条目','plus',()=>this.newEntry(branch),{quick:'新建条目'});
    if (this.sidebar.sort==='modified' && this.scrollEl.contains(this.activityLayout)) {
      menu.group('最近更新分组',true);
      menu.add('按目录','folders',()=>this.sidebar.groupActivity(false),{checked:!this.sidebar.byDate});
      menu.add('按日期','calendar-days',()=>this.sidebar.groupActivity(true),{checked:this.sidebar.byDate});
    }
    menu.group('排序方式');
    menu.add('手动排序（拖动或快捷键）','grip-vertical',()=>this.sidebar.setSort('manual'),
      {checked:this.sidebar.sort==='manual',compact:'手动排序'});
    menu.add(pageSortLabels.name,'arrow-down-a-z',()=>this.sidebar.setSort('name'),{checked:this.sidebar.sort==='name'});
    menu.add(pageSortLabels.modified,'history',()=>this.sidebar.setSort('modified'),{checked:this.sidebar.sort==='modified'});
    menu.group();
    menu.add('显示附件','paperclip',()=>this.sidebar.update(state=>({...state,showAttachments:!state.showAttachments})),
      {checked:this.sidebar.settings.showAttachments});
    if (this.sidebar.settings.hiddenPaths.length)
      menu.add('已隐藏的项目','eye-off',()=>this.manageHidden());
    menu.add('打开原生文件列表','folder-open',()=>this.sidebar.openNative());
    if (this.sidebar.archives) menu.add('外部归档…','archive-restore',()=>this.sidebar.archives?.browse());
    this.showActions(menu,event,branch,true);
  }
}
