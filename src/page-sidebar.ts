import type {RecordingAssistant} from './assistant';
import {Component, FileView, ItemView, MarkdownView, Menu, Modal, Notice, Platform, Plugin, TFile, TFolder, View, WorkspaceLeaf, setIcon, type ViewState} from 'obsidian';
import {NebulaFocusSettings} from './settings';
import type {FontPreferences} from './font-appearance';
import type {PageArchiveActions} from './archive-controller';
import type {RightWorkspaceController} from './right-workspace';
import type {RibbonController} from './ribbon-controller';
import type {RemindersController} from './reminders';
import {SidebarSearchModal} from './sidebar-search';
import {PageNode, PageSort, PageTreeSettings, buildPageTree, filterPages, flattenPages, readPageTreeSettings,
  importedPageLabel, pageOrderGroup, pageSortLabels, remapPageSettings, reorderPages, sourceId, validPageName} from './page-tree';

export const PAGE_SIDEBAR_TYPE = 'nebula-pages';
let nextViewId = 0;
type PageNavigationState = {query: string; scroll: number; expanded: string[]; mobileQuery?: string};
type SuspendedPage = {state: ViewState; navigation?: PageNavigationState};
type SortSelection = Pick<PageTreeSettings, 'sort' | 'sortBeforeRecent'>;

function activityStamp(time: Date, today: Date) {
  if (time.toDateString() === today.toDateString()) return time.toTimeString().slice(0, 5);
  const day = `${time.getMonth() + 1}/${time.getDate()}`;
  return time.getFullYear() === today.getFullYear() ? day : `${time.getFullYear()}/${day}`;
}

export class PageSidebar extends Component {
  settings: PageTreeSettings;
  archives?: PageArchiveActions;
  rightWorkspace?: RightWorkspaceController;
  ribbon?: RibbonController;
  assistant?: RecordingAssistant;
  openReminders?: () => Promise<void>;
  reminderName?: () => string;
  renameReminders?: () => void;
  onCatalogChange?: () => void;
  reminders?: RemindersController;
  readonly views = new Set<PageSidebarView>();
  private writes: Promise<unknown> = Promise.resolve();
  private pendingSort?: SortSelection;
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
  private treeCache?: PageNode[];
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

  tree(includeHidden = false) {
    if (!includeHidden && this.treeCache) return this.treeCache;
    const settings = {...this.settings, sort: this.sort};
    if (includeHidden) settings.hiddenPaths = [];
    const nodes = buildPageTree(this.app.vault.getRoot(), settings, {
      sources: root => this.sourceNames(root),
      page: path => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return;
        const cache = this.app.metadataCache.getFileCache(file), front = cache?.frontmatter;
        return importedPageLabel(file.basename, front, cache?.headings?.find(h => h.level === 1)?.heading);
      },
    });
    if (!includeHidden) this.treeCache = nodes;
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
      if (file.name === 'schema.json' || this.sort === 'modified' && file instanceof TFile &&
          (file.extension === 'md' || file.extension === 'base' || this.settings.showAttachments)) changed(file.path);
    }));
    this.registerEvent(this.app.metadataCache.on('changed', file => {
      if (/(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(file.basename)) this.schedule();
      for (const view of this.views) view.refreshIndexIcons(file);
    }));
    this.registerEvent(this.app.metadataCache.on('resolved', () => {
      for (const view of this.views) view.refreshIndexIcons();
    }));
    this.registerEvent(this.app.vault.on('delete', file => changed(file.path)));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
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
    if (!this.timer) this.timer = window.setTimeout(() => {this.timer = 0; if (!this.stopped) this.refresh();}, 60);
  }
  failure(message: string, error: unknown) {
    console.error('[Nebula Focus] ' + message, error);
    new Notice(message + '：' + (error instanceof Error ? error.message : String(error)));
  }
  onunload() {this.stopped = true; window.clearTimeout(this.timer); window.clearTimeout(this.startupTimer); this.views.clear(); this.suspended.clear(); this.nativeStates.clear();}

  createPage(parent?: PageNode): Promise<void> {
    if (!this.isEnabled) return Promise.resolve();
    if (this.creatingPage) return this.creatingPage;
    this.creatingPage = this.createBlankPage(parent)
      .catch(error => {this.failure('无法新建页面', error);})
      .finally(() => {this.creatingPage = undefined;});
    return this.creatingPage;
  }

  private async childFolder(parent?: PageNode) {
    // A sibling folder note can gain children without moving its existing file.
    const folderPath = parent?.folderPath ?? (parent?.kind === 'page' ? parent.filePath?.replace(/\.md$/i, '') : undefined) ?? '';
    const existing = folderPath ? this.app.vault.getAbstractFileByPath(folderPath) : this.app.vault.getRoot();
    if (existing && !(existing instanceof TFolder)) throw new Error('这个位置已存在同名文件');
    if (!existing) await this.app.vault.createFolder(folderPath);
    return folderPath;
  }

  promptCreate(kind: 'database' | 'folder', parent?: PageNode) {
    if (!this.isEnabled) return;
    const modal = new Modal(this.app);
    const label = kind === 'database' ? '数据库' : '文件夹';
    modal.setTitle('新建' + label);
    const input = modal.contentEl.createEl('input', {type:'text', attr:{'aria-label':label + '名称', placeholder:label + '名称'}});
    const status = modal.contentEl.createDiv({attr:{role:'status'}});
    const actions = modal.contentEl.createDiv({cls:'modal-button-container'});
    actions.createEl('button',{text:'取消'}).onclick = () => modal.close();
    const save = actions.createEl('button',{text:'创建', cls:'mod-cta'});
    const submit = async () => {
      if (save.disabled) return;
      const name = validPageName(input.value);
      if (!name) {status.setText('请输入有效名称'); input.focus(); return;}
      save.disabled = true;
      try {
        const folder = await this.childFolder(parent), path = folder ? folder + '/' + name : name;
        const vault = this.app.vault;
        if (vault.getAbstractFileByPath(path) || (kind === 'database' && vault.getAbstractFileByPath(path + '.base'))) throw Error('这个位置已存在同名项目');
        const created = await vault.createFolder(path);
        if (kind === 'database') {
          try {
            await vault.create(path + '.base', JSON.stringify({filters:{and:['file.ext == "md"', 'file.folder == ' + JSON.stringify(path)]},
              views:[{type:'table', name, order:['file.name'], nebulaRecords:{folder:path}}]}, null, 2) + '\n');
          } catch (error) {
            if (!created.children.length && vault.getAbstractFileByPath(path) === created) await this.app.fileManager.trashFile(created);
            throw error;
          }
        }
        this.treeCache = undefined;
        modal.close();
        if (folder) await this.update(state => ({...state,expanded:[...new Set([...state.expanded,folder])]}));
        this.refresh();
      } catch (error) {status.setText(error instanceof Error ? error.message : '创建失败'); save.disabled = false;}
    };
    save.onclick = () => {void submit();};
    input.onkeydown = e => {if (e.key === 'Enter' && !e.isComposing) {e.preventDefault(); void submit();}};
    modal.open(); input.focus();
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
    if (folderPath) await this.update(state => ({...state, expanded: [...new Set([...state.expanded, folderPath])]}));
    this.refresh();
    // Creation is complete even if opening fails; retain the file for recovery.
    try {
      let opened: WorkspaceLeaf | undefined;
      if (this.rightWorkspace) opened = await this.rightWorkspace.openFileInMain(file);
      else {opened = this.app.workspace.getLeaf(false); await opened.openFile(file);}
      if (!opened) throw new Error('未能切换到新页面');
      if (!this.isEnabled) return;
      this.closeMobileDrawer();
      // Focus is optional; the native view may already be changing again.
      try {this.focusNewPageTitle(opened);}
      catch (error) {console.error('[Nebula Focus] 新页面已打开，未能聚焦标题', error);}
    } catch (error) {this.failure('页面已创建，但未能打开', error);}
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
  private search!: HTMLInputElement;
  private activityButton!: HTMLButtonElement;
  private treeEl!: HTMLElement;
  private favoritesEl!: HTMLElement;
  private scrollEl!: HTMLElement;
  private liveEl!: HTMLElement;
  private nodes: PageNode[] = [];
  private nodeIndex = new Map<string, PageNode>();
  private rows: {node: PageNode; el: HTMLElement}[] = [];
  private pageIcons = new Map<string, HTMLElement[]>();
  private pointerDrag?: {pointerId: number; source: PageNode; row: HTMLElement; x: number; y: number; pinned: boolean;
    active: boolean; target?: PageNode; after: boolean};
  private titleMotions = new Map<HTMLElement, {win: Window; timer: number; animation?: Animation}>();
  private suppressClick = false;
  private transientExpanded = new Set<string>();
  private closed = false;
  private viewId = ++nextViewId;
  private nextTitleId = 0;
  private mobileSearchQuery = '';
  private searchModal?: SidebarSearchModal;
  private remindersLabel?: HTMLElement;
  private lastOpenedEntry?: {id: string; path: string; favorite: boolean};
  private activeEntry?: {id: string; favorite: boolean};
  private mobileSettings?: {element: HTMLElement; marker: Comment};
  private mobileSettingsObserver?: MutationObserver;
  private highlightedPath?: string;
  private contentLeaf?: WorkspaceLeaf;

  constructor(leaf: WorkspaceLeaf, readonly sidebar: PageSidebar) {super(leaf);}
  getViewType() {return PAGE_SIDEBAR_TYPE;}
  getDisplayText() {return '页面';}
  getIcon() {return 'panels-top-left';}
  get isReady() {return !this.closed && !!this.treeEl;}

  async onOpen() {
    if (!this.sidebar.isEnabled) {this.closed = true; void this.sidebar.setEnabled(false); return;}
    this.restoreMobileSettings();
    this.closed = false;
    this.contentEl.replaceChildren();
    this.contentEl.classList.add('bui-page-sidebar');
    const toolbar = this.contentEl.createDiv({cls: 'bui-pages-toolbar'});
    this.search = this.contentEl.createEl('input');
    this.search.remove();
    this.search.type = 'search'; this.search.placeholder = '搜索页面…';
    this.search.setAttribute('aria-label', '搜索页面');
    this.search.addEventListener('input', () => this.render());
    this.search.addEventListener('keydown', event => {
      if (event.key === 'Escape') {this.search.value = ''; this.render();}
      if (event.key === 'ArrowDown') {event.preventDefault(); this.rows[0]?.el.focus();}
    });
    if (Platform.isMobileApp) {
      toolbar.classList.add('bui-pages-mobile-header');
      toolbar.createSpan({cls: 'bui-pages-vault-name', text: this.app.vault.getName()});
    } else toolbar.classList.add('bui-pages-desktop-header');
    const actions = toolbar.createDiv({cls: 'bui-pages-header-actions'});
    this.activityButton = this.iconButton(actions, 'history', '活动视图，按最近更新排序', () => {
      void this.sidebar.toggleActivity();
      this.scrollEl.scrollTop = 0;
      this.liveEl.textContent = pageSortLabels[this.sidebar.sort];
    });
    this.activityButton.classList.add('bui-pages-activity-button');
    this.iconButton(actions, 'search', '搜索页面', () => this.openSearch()).classList.add('bui-pages-search-button');
    toolbar.addEventListener('contextmenu', event => {event.preventDefault(); this.options(event);});
    this.contentEl.addEventListener('contextmenu', event => {
      const target = event.target as HTMLElement;
      if (target.closest('.bui-page-row, .bui-page-favorite, .bui-pages-toolbar, .bui-pages-reminders')) return;
      event.preventDefault(); this.options(event);
    });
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
    this.scrollEl = this.contentEl.createDiv({cls: 'bui-pages-scroll'});
    this.favoritesEl = this.scrollEl.createDiv({cls: 'bui-pages-favorites'});
    this.treeEl = this.scrollEl.createDiv({cls: 'bui-pages-tree', attr: {role: 'tree'}});
    if (Platform.isMobileApp) {
      const footer = this.contentEl.createDiv({cls: 'bui-pages-mobile-footer'});
      const settings = footer.createDiv({cls: 'bui-pages-mobile-settings-slot'});
      this.createButton(footer);
      this.prepareMobileSettings(settings);
    }
    this.liveEl = this.contentEl.createDiv({cls: 'bui-pages-live', attr: {'aria-live': 'polite'}});
    this.sidebar.views.add(this);
    this.revealActive(this.currentPagePath());
  }

  async onClose() {
    this.pageIcons.clear();
    this.cancelDrag(); this.stopTitleMotions();
    this.restoreMobileSettings();
    this.searchModal?.close(); this.searchModal = undefined;
    this.closed = true; this.sidebar.views.delete(this); this.contentEl.replaceChildren();
  }

  private createButton(host: HTMLElement) {
    const create = host.createEl('button', {cls: 'bui-pages-create'});
    setIcon(create.createSpan(), 'square-pen'); create.createSpan({text: '新建页面'});
    create.addEventListener('click', event => {if (event.detail < 2) void this.sidebar.createPage();});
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
    return {query: this.search?.value ?? '', scroll: this.scrollEl?.scrollTop ?? 0, expanded: [...this.transientExpanded],
      ...(this.mobileSearchQuery ? {mobileQuery: this.mobileSearchQuery} : {})};
  }
  restoreNavigation(state: PageNavigationState) {
    if (this.closed || !this.treeEl) return;
    // The old inline filter no longer has a visible field. Keep its query in
    // the unified finder, never as an invisible filter on the restored tree.
    this.search.value = ''; this.transientExpanded = new Set(state.expanded);
    this.mobileSearchQuery = state.mobileQuery ?? state.query;
    this.render(); this.scrollEl.scrollTop = state.scroll;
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
    this.nodeIndex.clear();
    for (const node of flattenPages(nodes)) {
      this.nodeIndex.set(node.id, node);
      if (node.filePath && node.filePath !== node.id) this.nodeIndex.set(node.filePath, node);
    }
    return true;
  }

  revealActive(path?: string) {
    if (this.closed || !this.treeEl || !this.sidebar.isEnabled) return;
    this.highlightedPath = path;
    let render = this.syncTree();
    let node = path ? this.nodeIndex.get(path) : undefined;
    while (node) {
      const parent = this.nodeIndex.get(node.parent);
      if (!parent) break;
      if (!this.expanded(parent)) render = true;
      this.transientExpanded.add(parent.id); node = parent;
    }
    if (render) this.render();
    else this.selectVisible(path);
  }

  private selectVisible(path?: string) {
    const current = this.lastOpenedEntry?.path === path ? this.lastOpenedEntry : undefined;
    const pinned = [...this.favoritesEl.querySelectorAll<HTMLElement>('.bui-page-favorite')];
    const visible = path ? this.rows.find(r => r.node.filePath === path) : undefined;
    const node = path ? this.nodeIndex.get(path) : undefined;
    const inFavorites = !!node && (current?.favorite ?? true) && pinned.some(r => r.dataset.id === node.id);
    const id = inFavorites ? node.id : visible?.node.id;
    const previous = this.activeEntry;
    this.activeEntry = id ? {id, favorite:inFavorites} : undefined;
    if (previous && !previous.favorite && (inFavorites || previous.id !== id)) {
      const old = this.rows.find(r => r.node.id === previous.id)?.el;
      old?.classList.remove('is-active');
      old?.setAttribute('aria-selected', 'false');
    }
    if (visible && !inFavorites) {
      visible.el.classList.add('is-active');
      visible.el.setAttribute('aria-selected', 'true');
    }
    if (visible && !this.treeEl.contains(this.contentEl.ownerDocument.activeElement)) {
      const old = this.treeEl.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]');
      if (old !== visible.el) {if (old) old.tabIndex = -1; visible.el.tabIndex = 0;}
    }
    for (const row of pinned) {
      const selected = inFavorites && row.dataset.id === id;
      row.classList.toggle('is-active', selected);
      row.querySelector('button')?.setAttribute('aria-current', selected ? 'page' : 'false');
    }
  }

  render() {
    this.pageIcons.clear();
    if (this.closed || !this.treeEl || !this.sidebar.isEnabled) return;
    this.cancelDrag(); this.stopTitleMotions();
    this.activityButton.setAttribute('aria-pressed', String(this.sidebar.sort === 'modified'));
    if (this.remindersLabel) this.remindersLabel.textContent = this.sidebar.reminderName?.() || '提醒事项';
    const activeElement = this.contentEl.ownerDocument.activeElement as HTMLElement | null;
    const focused = activeElement?.closest<HTMLElement>('.bui-page-row');
    const focusId = focused && this.treeEl.contains(focused) ? focused.dataset.id : undefined;
    const scroll = this.scrollEl.scrollTop;
    this.syncTree();
    const query = this.search.value.trim();
    const visible = filterPages(this.nodes, query);
    const favorites = query ? [] : this.favoriteNodes();
    const activePath = this.currentPagePath();
    const current = activePath && this.lastOpenedEntry?.path === activePath ? this.lastOpenedEntry : undefined;
    const pinnedActive = activePath ? favorites.find(node => node.filePath === activePath) : undefined;
    let treeActive = activePath ? this.nodeIndex.get(activePath) : undefined;
    if (treeActive && query) treeActive = flattenPages(visible).find(node => node.filePath === activePath);
    const currentExists = current && (current.favorite ? pinnedActive : treeActive)?.id === current.id;
    // A pinned shortcut and its original row refer to one page. Only the
    // successful navigation source is selected, never both copies at once.
    this.activeEntry = currentExists ? {id: current.id, favorite: current.favorite}
      : pinnedActive ? {id: pinnedActive.id, favorite: true} : treeActive ? {id: treeActive.id, favorite: false} : undefined;
    this.favoritesEl.replaceChildren();
    if (!query) {
      if (favorites.length) {
        this.favoritesEl.createDiv({cls: 'bui-pages-section', text: '置顶'});
        for (const node of favorites) this.renderFavorite(node);
      }
    }
    this.treeEl.replaceChildren(); this.nameWithoutTooltip(this.treeEl, '页面'); this.rows = [];
    const projects = visible.filter(node => !!node.folderPath && node.kind !== 'database'), databases = visible.filter(node => node.kind === 'database'), pages = visible.filter(node => !node.folderPath && node.kind !== 'database');
    for (const [label, nodes] of [['项目', projects], ['Database', databases], ['页面', pages]] as const) {
      if (!nodes.length) continue;
      const section = this.treeEl.createDiv({cls: 'bui-pages-group', attr: {role: 'group'}});
      const heading = section.createDiv({cls: 'bui-pages-section', attr: {role: 'presentation'}});
      const headingLabel = heading.createSpan({text: label});
      headingLabel.id = `bui-pages-group-${this.viewId}-${label}`;
      section.setAttribute('aria-labelledby', headingLabel.id);
      heading.createSpan({cls: 'bui-pages-count', text: String(nodes.length)});
      if (label === '项目') this.iconButton(heading, 'list-collapse', '全部收起', () => {
        this.search.value = ''; this.transientExpanded.clear();
        void this.sidebar.update(state => ({...state, expanded: []}));
      });
      this.renderNodes(nodes, section, 0, !!query);
    }
    if (!visible.length) this.treeEl.createDiv({cls: 'bui-pages-empty', text: query ? '没有找到匹配的页面' : '从一个新页面开始'});
    const tabbable = this.rows.find(row => row.node.id === focusId) ?? (activePath ? this.rows.find(row => row.node.filePath === activePath) : undefined) ?? this.rows[0];
    for (const row of this.rows) row.el.tabIndex = row === tabbable ? 0 : -1;
    if (focusId) tabbable?.el.focus({preventScroll: true});
    this.scrollEl.scrollTop = scroll;
  }

  private expanded(node: PageNode) {return this.sidebar.settings.expanded.includes(node.id) || this.transientExpanded.has(node.id);}

  private renderNodes(nodes: PageNode[], host: HTMLElement, depth: number, searching: boolean, today = new Date()) {
    nodes.forEach((node, index) => {
      const item = host.createDiv({cls: 'bui-page-item', attr: {role: 'none'}});
      const row = item.createDiv({cls: 'bui-page-row', attr: {role: 'treeitem', 'aria-level': String(depth + 1),
        'aria-posinset': String(index + 1), 'aria-setsize': String(nodes.length)}});
      row.dataset.id = node.id;
      row.style.setProperty('--page-depth', String(depth));
      row.setAttribute('aria-description', node.filePath ?? node.folderPath ?? node.title);
      const isActive = this.activeEntry?.id === node.id && !this.activeEntry.favorite;
      row.classList.toggle('is-active', isActive); row.setAttribute('aria-selected', String(isActive));
      const hasChildren = node.children.length > 0;
      const expanded = searching || this.expanded(node);
      if (hasChildren) row.setAttribute('aria-expanded', String(expanded));
      if (hasChildren) {
        const disclosure = row.createEl('button', {cls: 'bui-page-disclosure', attr: {tabindex: '-1'}});
        setIcon(disclosure, 'chevron-right'); disclosure.classList.toggle('is-expanded', expanded);
        this.nameWithoutTooltip(disclosure, expanded ? '收起 ' + node.title : '展开 ' + node.title);
        disclosure.addEventListener('click', event => {event.stopPropagation(); if (!searching) this.toggle(node);});
        if (searching) disclosure.disabled = true;
      }
      this.renderNodeIcon(row, node);
      const title = this.renderTitle(row, node.title);
      row.setAttribute('aria-labelledby', title.id);
      if (this.sidebar.sort === 'modified' && node.modifiedTime) {
        const time = new Date(node.modifiedTime);
        row.createEl('time', {cls: 'bui-page-updated', text: activityStamp(time, today), attr: {datetime: time.toISOString()}});
      }
      const actions = row.createSpan({cls: 'bui-page-actions'});
      this.pinButton(actions, node, -1);
      if (node.kind === 'page' || node.kind === 'folder') this.iconButton(actions, 'plus', '在 ' + node.title + ' 下新建页面', event => {
        event.stopPropagation(); if (event.detail < 2) void this.sidebar.createPage(node);
      }, -1);
      row.addEventListener('click', event => {
        if (this.suppressClick) {event.preventDefault(); return;}
        void this.openNode(node);
      });
      row.addEventListener('auxclick', event => {if (event.button === 1) {event.preventDefault(); void this.openNode(node, true);}});
      row.addEventListener('contextmenu', event => {event.preventDefault(); this.nodeMenu(node, event);});
      row.addEventListener('keydown', event => this.keydown(event, node, searching));
      row.addEventListener('focus', () => {for (const other of this.rows) other.el.tabIndex = other.el === row ? 0 : -1;});
      this.rows.push({node, el: row});
      if (!searching && this.sidebar.sort === 'manual') this.dragEvents(row, node);
      if (hasChildren && expanded) {
        const group = item.createDiv({cls: 'bui-page-children', attr: {role: 'group'}});
        // aria-owns associates the sibling group without nesting buttons in a treeitem's label.
        group.id = `bui-pages-${this.viewId}-${this.rows.length}`;
        row.setAttribute('aria-owns', group.id);
        this.renderNodes(node.children, group, depth + 1, searching, today);
      }
    });
  }

  private renderFavorite(node: PageNode) {
    const row = this.favoritesEl.createDiv({cls: 'bui-page-favorite', attr: {'data-id': node.id}});
    const open = row.createEl('button', {cls: 'bui-page-favorite-open'});
    const active = this.activeEntry?.id === node.id && this.activeEntry.favorite;
    row.classList.toggle('is-active', active); open.setAttribute('aria-current', active ? 'page' : 'false');
    this.renderNodeIcon(open, node);
    this.renderTitle(open, node.title);
    open.setAttribute('aria-description', node.filePath ?? node.id);
    // Pointer capture belongs to the draggable row, so its click may target
    // the row rather than the inner button. Handle both without opening when
    // a separate pin action is pressed; keyboard button clicks bubble here.
    row.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest('button');
      if ((button && button !== open) || this.suppressClick) return;
      void this.openNode(node, false, undefined, true);
    });
    open.addEventListener('contextmenu', event => {event.preventDefault(); this.nodeMenu(node, event, true);});
    open.addEventListener('keydown', event => {
      if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const nodes = this.favoriteNodes(), index = nodes.findIndex(item => item.id === node.id);
        const target = nodes[index + (event.key === 'ArrowUp' ? -1 : 1)];
        if (target) this.moveFavorite(node, target, event.key === 'ArrowDown');
      }
    });
    this.pinButton(row, node);
    row.addEventListener('contextmenu', event => {
      if ((event.target as HTMLElement).closest('.bui-page-favorite-open')) return;
      event.preventDefault(); this.nodeMenu(node, event, true);
    });
    this.dragEvents(row, node, true);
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

  private moveFavorite(node: PageNode, target: PageNode, after: boolean) {
    if (node.id === target.id) return;
    void this.sidebar.update(state => {
      const source = state.favorites.find(id => id === node.id || id === node.filePath);
      if (!source) return state;
      const favorites = state.favorites.filter(id => id !== node.id && id !== node.filePath);
      const index = favorites.findIndex(id => id === target.id || id === target.filePath);
      if (index < 0) return state;
      favorites.splice(index + (after ? 1 : 0), 0, source);
      return {...state, favorites};
    }).then(saved => {
      if (saved && !this.closed) {
        this.liveEl.textContent = '已调整 ' + node.title + ' 的置顶顺序';
        [...this.favoritesEl.querySelectorAll<HTMLElement>('.bui-page-favorite')]
          .find(row => row.dataset.id === node.id)?.querySelector<HTMLButtonElement>('.bui-page-favorite-open')?.focus();
      }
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
    const wasExpanded = this.expanded(node);
    this.transientExpanded.delete(node.id);
    void this.sidebar.update(state => ({...state, expanded: wasExpanded ? state.expanded.filter(id => id !== node.id) : [...state.expanded, node.id]}));
  }

  private async openNode(node: PageNode, newTab = false, subpath?: string, favorite = false): Promise<boolean> {
    if (!this.sidebar.isEnabled || this.closed) return false;
    if (!node.filePath) {this.toggle(node); return false;}
    const file = this.app.vault.getAbstractFileByPath(node.filePath);
    if (!(file instanceof TFile)) {this.sidebar.refresh(); return false;}
    try {
      const controller = this.sidebar.rightWorkspace;
      if (controller && ['md', 'base'].includes(file.extension.toLowerCase())) {
        const opened = await controller.openFileInMain(file, this.currentContentLeaf(), newTab);
        if (!opened) return false;
        this.contentLeaf = opened;
        if (subpath) opened.setEphemeralState({subpath});
      } else await this.app.workspace.getLeaf(newTab ? 'tab' : false).openFile(file, subpath ? {eState: {subpath}} : undefined);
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

  private openSearch() {
    if (this.searchModal || !this.sidebar.isEnabled || this.closed) return;
    this.searchModal = new SidebarSearchModal(this.app, {
      // Hidden paths are a sidebar presentation preference, not a search
      // restriction. Keep the tree's system/generated-folder exclusions.
      query: this.mobileSearchQuery, pages: () => flattenPages(this.sidebar.tree(true)),
      changed: value => {this.mobileSearchQuery = value;}, openPage: (node, subpath) => this.openNode(node, false, subpath),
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

  private move(node: PageNode, target: PageNode, after: boolean) {
    const order = reorderPages(this.siblings(node), node.id, target.id, after);
    if (!order) return;
    void this.sidebar.update(state => {
      // Reorder only this visual group; retain hidden and other-group positions.
      const all = node.parent === this.app.vault.getRoot().path ? this.nodes : this.nodeIndex.get(node.parent)?.children ?? [];
      const previous = [...new Set([...(state.order[node.parent] ?? []).map(id =>
        all.find(item => item.id === id || item.filePath === id)?.id ?? id), ...all.map(item => item.id)])];
      let next = 0;
      const complete = previous.map(id => order.includes(id) ? order[next++] : id);
      return {...state, sort: 'manual', order: {...state.order, [node.parent]: complete}};
    }).then(saved => {
      if (saved && !this.closed) {this.liveEl.textContent = '已调整 ' + node.title + ' 的顺序'; this.rows.find(row => row.node.id === node.id)?.el.focus();}
    });
  }

  private keydown(event: KeyboardEvent, node: PageNode, searching: boolean) {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Escape' && this.pointerDrag) {event.preventDefault(); this.cancelDrag(); return;}
    const index = this.rows.findIndex(row => row.node.id === node.id);
    if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      if (searching) return;
      const siblings = this.siblings(node), position = siblings.findIndex(item => item.id === node.id);
      const next = siblings[position + (event.key === 'ArrowUp' ? -1 : 1)];
      if (next) this.move(node, next, event.key === 'ArrowDown');
    } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const destination = event.key === 'Home' ? 0 : event.key === 'End' ? this.rows.length - 1 : index + (event.key === 'ArrowUp' ? -1 : 1);
      this.rows[destination]?.el.focus();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (node.children.length && !searching && !this.expanded(node)) this.toggle(node);
      else if (node.children.length) this.rows[index + 1]?.el.focus();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (!searching && node.children.length && this.expanded(node)) this.toggle(node);
      else this.rows.find(row => row.node.id === node.parent)?.el.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); void this.openNode(node);
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
      this.nodeMenu(node, {clientX: box.left + 30, clientY: box.bottom} as MouseEvent);
    }
  }

  private dragEvents(row: HTMLElement, node: PageNode, pinned = false) {
    // Pointer capture avoids Electron's OS drag session swallowing local drops.
    // Touch keeps ordinary scrolling; its menu offers the same ordering actions.
    row.addEventListener('pointerdown', event => {
      this.suppressClick = false;
      const button = (event.target as HTMLElement).closest('button');
      if (event.button !== 0 || event.pointerType === 'touch' || (button && !(pinned && button.classList.contains('bui-page-favorite-open')))) return;
      this.cancelDrag(); row.focus({preventScroll: true});
      this.pointerDrag = {pointerId: event.pointerId, source: node, row, x: event.clientX, y: event.clientY, pinned, active: false, after: false};
      try {row.setPointerCapture?.(event.pointerId);} catch {this.pointerDrag = undefined;}
    });
    row.addEventListener('pointermove', event => this.pointerMove(event));
    row.addEventListener('pointerup', event => {
      const drag = this.pointerDrag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (drag.active) {event.preventDefault(); event.stopPropagation(); this.pointerMove(event);}
      this.cancelDrag();
      if (drag.active && drag.target) {
        if (drag.pinned) this.moveFavorite(drag.source, drag.target, drag.after);
        else this.move(drag.source, drag.target, drag.after);
      }
    });
    row.addEventListener('pointercancel', () => this.cancelDrag());
    row.addEventListener('lostpointercapture', () => this.cancelDrag());
  }

  private pointerMove(event: PointerEvent) {
    const drag = this.pointerDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
    drag.active = true; this.suppressClick = true; event.preventDefault();
    drag.row.classList.add('is-dragging'); this.clearDrop(); drag.target = undefined;
    const hit = this.contentEl.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(drag.pinned ? '.bui-page-favorite' : '.bui-page-row');
    if (!hit || !(drag.pinned ? this.favoritesEl : this.treeEl).contains(hit)) return;
    const target = (drag.pinned ? this.favoriteNodes() : this.siblings(drag.source)).find(node => node.id === hit.dataset.id && node.id !== drag.source.id);
    if (!target) return;
    const rect = hit.getBoundingClientRect();
    drag.target = target; drag.after = event.clientY > rect.top + rect.height / 2;
    hit.classList.add(drag.after ? 'drop-after' : 'drop-before');
    const bounds = this.scrollEl.getBoundingClientRect();
    if (event.clientY < bounds.top + 28) this.scrollEl.scrollTop -= 10;
    else if (event.clientY > bounds.bottom - 28) this.scrollEl.scrollTop += 10;
  }

  private cancelDrag() {
    const drag = this.pointerDrag; this.pointerDrag = undefined;
    drag?.row.classList.remove('is-dragging');
    if (drag?.active) window.setTimeout(() => {this.suppressClick = false;}, 0);
    if (drag?.row.hasPointerCapture?.(drag.pointerId)) drag.row.releasePointerCapture(drag.pointerId);
    if (this.treeEl) this.clearDrop();
  }

  private clearDrop() {this.contentEl.querySelectorAll('.drop-before,.drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));}

  private nodeMenu(node: PageNode, event: MouseEvent, pinned = false) {
    const menu = new Menu().setUseNativeMenu(false);
    if (node.filePath) menu.addItem(item => item.setTitle('在新标签页打开').setIcon('external-link').onClick(() => this.openNode(node, true)));
    if (node.filePath && this.sidebar.rightWorkspace && !Platform.isMobileApp)
      menu.addItem(item => item.setTitle('在右侧新标签页打开').setIcon('panel-right-open').onClick(() => this.openRight(node)));
    const favorite = this.sidebar.settings.favorites.some(id => id === node.id || id === node.filePath);
    menu.addItem(item => item.setTitle(favorite ? '取消置顶' : '置顶').setIcon('pin').onClick(() => this.favorite(node)));
    if (node.kind === 'page' || node.kind === 'folder') this.creationMenu(menu, node);
    if (node.kind === 'page' || node.kind === 'folder') menu.addItem(item => item.setTitle('新建子页面').setIcon('plus').onClick(() => this.sidebar.createPage(node)));
    if (!this.search.value.trim()) {
      menu.addSeparator();
      const siblings = pinned ? this.favoriteNodes() : this.siblings(node), index = siblings.findIndex(item => item.id === node.id);
      const move = (target: PageNode, after: boolean) => pinned ? this.moveFavorite(node, target, after) : this.move(node, target, after);
      menu.addItem(item => item.setTitle('上移').setIcon('arrow-up').setDisabled(index <= 0).onClick(() => move(siblings[index - 1], false)));
      menu.addItem(item => item.setTitle('下移').setIcon('arrow-down').setDisabled(index >= siblings.length - 1).onClick(() => move(siblings[index + 1], true)));
    }
    if (this.sidebar.archives) {
      menu.addSeparator();
      menu.addItem(item => item.setTitle('归档到外部…').setIcon('archive').onClick(() => this.sidebar.archives?.open(node)));
    }
    menu.showAtPosition({x: event.clientX, y: event.clientY});
  }

  private creationMenu(menu: Menu, parent?: PageNode) {
    menu.addItem(item => item.setTitle('新建数据库').setIcon('table-2').onClick(() => this.sidebar.promptCreate('database', parent)));
    menu.addItem(item => item.setTitle('新建文件夹').setIcon('folder-plus').onClick(() => this.sidebar.promptCreate('folder', parent)));
  }

  private options(event: MouseEvent) {
    const menu = new Menu().setUseNativeMenu(false);
    this.creationMenu(menu);
    menu.addItem(item => item.setTitle('新建页面').setIcon('plus').onClick(() => this.sidebar.createPage()));
    menu.addSeparator();
    menu.addItem(item => item.setTitle('手动排序（拖动或快捷键）').setIcon('grip-vertical').setChecked(this.sidebar.sort === 'manual')
      .onClick(() => {void this.sidebar.setSort('manual');}));
    menu.addItem(item => item.setTitle(pageSortLabels.name).setIcon('arrow-down-a-z').setChecked(this.sidebar.sort === 'name')
      .onClick(() => {void this.sidebar.setSort('name');}));
    menu.addItem(item => item.setTitle(pageSortLabels.modified).setIcon('history').setChecked(this.sidebar.sort === 'modified')
      .onClick(() => {void this.sidebar.setSort('modified');}));
    menu.addSeparator();
    menu.addItem(item => item.setTitle('显示附件').setChecked(this.sidebar.settings.showAttachments)
      .onClick(() => {void this.sidebar.update(state => ({...state, showAttachments: !state.showAttachments}));}));
    menu.addItem(item => item.setTitle('打开原生文件列表').setIcon('folder-open').onClick(() => this.sidebar.openNative()));
    if (this.sidebar.archives) {
      menu.addSeparator();
      menu.addItem(item => item.setTitle('外部归档…').setIcon('archive-restore').onClick(() => this.sidebar.archives?.browse()));
    }
    menu.showAtPosition({x: event.clientX, y: event.clientY});
  }
}
