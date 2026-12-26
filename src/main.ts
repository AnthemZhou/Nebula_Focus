import {registerTextColor} from './note-text-color';
import {RULES_FILE} from './notion-rule-workspace';
import {NativeFormulaCells} from './native-formula-cells';
import {TablePreview} from './table-preview';
import {RecordService} from './record-api';
import {LocalCalculations} from './notion-live';
import {createLocalBase} from './notion-new-base';
import {registerFieldManager} from './notion-field-manager';
import {registerAddView} from './notion-add-view';
import {registerQuickEntry} from './notion-quick-entry';
import {RecordRelationWatch} from './record-relation-watch';
import {registerNotionRestore} from './notion-restore';
import {registerBuildCheck} from './build-info';
import {registerNotionPages} from './notion-page';
import {registerNotionViews} from './notion-views';
import {registerRuleTable} from './notion-rule-table';
import {registerNotionRules} from './notion-rule-view';
import {registerNotionExport} from './notion-export';
import {RecordingAssistant} from './assistant';
import {watchMobileVersion} from './mobile-version';
import type {AssistantConfig} from './assistant-engine';
import {HoverHints} from './hover-hints';
import {OverflowFades} from './overflow-fades';
import {DesktopHeader} from './desktop-header';
import {LiquidGlass} from './liquid-glass';
import {NativeTitleSync} from './native-title-sync';
import {Plugin, type TAbstractFile, type View, TFile, Notice, MarkdownView, Component, Menu, Modal, Platform, FileSystemAdapter, setIcon} from 'obsidian';
import {compactLink, firstImage, isDueProperty, isEmpty, overdue, propertyName} from './model';
import {IdeaTables} from './idea-table';
import {IdeaColumnWidths} from './idea-widths';
import {IdeaHeaders} from './idea-header';
import {IdeaRowHeights} from './idea-row-heights';
import {IdeaTagEditors} from './idea-tag-editor';
import {PropertySuggestions} from './property-suggestions';
import {PropertyVisibility} from './property-visibility';
import {RECORD_LAYOUT_FILE} from './record-layout';
import {IdeaTitleEditors} from './idea-title-editor';
import {BaseCreationHistory} from './creation-history';
import {TableRowActions} from './table-row-actions';
import {TableRenderSync} from './table-render-sync';
import {MobileHistoryActions} from './mobile-actions';
import {MobileDrawerSurface} from './mobile-drawer-surface';
import {PageSidebar} from './page-sidebar';
import {RightWorkspaceController, type RightWorkspaceState} from './right-workspace';
import {RibbonController, type RibbonPreferences} from './ribbon-controller';
import {RemindersController} from './reminders';
import type {ReminderPreferences} from './reminder-model';
import {ArchiveController, type ArchivePreferences} from './archive-controller';
import {registerFinanceMigration} from './finance-native-migration';
import {AutoBaseSetup} from './auto-base-setup';
import {noteSource} from './note-source';
import {applyColumnWrap, tableProfile, tableTags, tableTitleProfiles} from './table-profile';
import {isTableRelationProperty, isTableTagProperty} from './semantic-property';
import {NativeTableDetails} from './native-table-details';
import {tableContentOptions} from './table-options';
import {NativeTableSummary} from './native-table-summary';
import {tableStatisticsOptions} from './table-statistics';
import {openRecordInspector} from './record-links';
import {APPEARANCE_HOTKEY, ShortcutGuide, shortcutHints} from './shortcut-guide';
import type {PageTreeSettings} from './page-tree';
import {FontAppearance, readFontChoice, type FontChoice} from './font-appearance';
import wenkaiFont from '../assets/fonts/LXGWWenKai-Regular.woff2';
import {record, callable, unknownArray, presentationView, renderedValue, groupsValid, nativeAppField, nativeText, nativeElement, nativeHTMLElement, displayProperties} from './native-presentation';
import type {Entry, Group, NativeCall, PresentationView, DisplayProperty} from './native-presentation';

// Obsidian has no public decorator hook for its built-in Bases views.
// Keep this small, guarded adapter separate from the public file/metadata APIs.
// An unrecognised version/shape falls back to the unchanged native renderer.

const TABLE_IMAGE = '.workspace-leaf-content :is(td, th, .bases-table-cell) img';

export default class NebulaFocus extends Plugin {
  adapters = new Map<PresentationView, Presentation>();
  private timer = 0;
  private provisionTimer = 0;
  private navigationQueued = false;
  private observer?: MutationObserver;
  private active = true;
  private disposed = false;
  private imageCache = new Map<string, {mtime: number; image: string | null}>();
  private linkLabels = new Set<HTMLElement>();
  private metaButtons = new Map<HTMLElement, HTMLButtonElement>();
  private edgeEmbeds = new Set<HTMLElement>();
  private edgeRoots = new Set<HTMLElement>();
  private edgeObserver?: ResizeObserver;
  private overflowFades = new OverflowFades();
  private desktopHeader = new DesktopHeader();
  private liquidGlass = new LiquidGlass();
  private factoryRestores: (() => void)[] = [];
  private tableImages = new Map<HTMLElement, Map<string, string | null>>();
  private imagePreview?: Modal;
  private ideaTables = new IdeaTables();
  private ideaWidths = new IdeaColumnWidths();
  private tablePreview = new TablePreview(this.app,()=>this.records());
  private nativeFormulas = new NativeFormulaCells(this.app, () => {this.ideaRows.invalidate(); this.schedule();},this.tablePreview);
  private ideaRows = new IdeaRowHeights(view => this.tableRender.refreshView(view), (row, view, file) => {
    this.nativeFormulas.measure(row, file.path);
    // Reserve the same menu width in the mobile height probe as in the live row.
    row.firstElementChild?.classList.toggle('bui-row-actions-cell', this.creationHistory?.canRemove(view, file) ?? false);
  });
  private ideaHeaders?: IdeaHeaders;
  private ideaTags = new IdeaTagEditors();
  private refreshCardColors?: (key?:string) => void;
  private ideaTitles = new IdeaTitleEditors();
  private creationHistory?: BaseCreationHistory;
  private rowActions = new TableRowActions({
    preview: (view,file)=>this.tablePreview.open(view,file),
    openTab: async target=>{
      const file=this.app.vault.getFileByPath(target.path);
      if (file && file===target) await this.app.workspace.getLeaf('tab').openFile(file);
    },
    canRemove: (view, file) => this.creationHistory?.canRemove(view, file) ?? false,
    remove: async (view, file) => {
      if (!this.creationHistory) throw Error('数据库历史尚未就绪');
      await this.creationHistory.remove(view, file);
    },
  });
  private mobileActions?: MobileHistoryActions;
  private mobileDrawer?: MobileDrawerSurface;
  private hoverHints?: HoverHints;
  private nativeTitleSync?: NativeTitleSync;
  private propertyVisibility = new PropertyVisibility(this.app, () => this.schedule());
  private propertySuggestions?: PropertySuggestions;
  private tableRender = new TableRenderSync((view, root) => this.paintTable(view, root), () => this.active && !this.disposed,
    view => this.prepareTable(view));
  private recordService?: RecordService;
  private recordingAssistant?: RecordingAssistant;
  private uiSettings: Record<string, unknown> = {};
  private settingsAvailable = true;
  private settingsWrite: Promise<void> = Promise.resolve();
  private attachmentThumbnails = new Map<HTMLElement, {image: HTMLImageElement; href: string; pill: HTMLElement}>();
  private shortcutGuides = new Map<Window, ShortcutGuide>();
  private tableDetails = new NativeTableDetails(path => {
    const file = this.app.vault.getFileByPath(path);
    return file ? this.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
  });
  private tableSummary = new NativeTableSummary(file => this.app.metadataCache.getCache(file.path)?.frontmatter);
  private autoBases?: AutoBaseSetup;
  private ribbon?: RibbonController;
  private reminders?: RemindersController;
  private rightWorkspace?: RightWorkspaceController;
  private pageSidebar?: PageSidebar;
  private presentationDocs = new Set<Document>();
  private trackedFontDocs = new WeakSet<Document>();
  private fontAppearance = new FontAppearance(() => {
    if (wenkaiFont.startsWith('data:')) return wenkaiFont;
    const directory = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    return this.app.vault.adapter.getResourcePath(`${directory}/${wenkaiFont}`);
  }, () => {
    if (this.disposed) return;
    this.ideaWidths.invalidate(); this.ideaRows.invalidate(); this.schedule();
    this.app.workspace.trigger('css-change');
  }, error => {console.warn('[Nebula Focus] 内置字体未加载，继续使用原字体', error);});

  async onload() {
    const coldStart = !this.app.workspace.layoutReady;
    // Register Bases types before the workspace restores open tabs. On a
    // cloud drive, fetching data.json alone can take several minutes.
    this.settingsAvailable = false;
    registerRuleTable(this);
    this.refreshCardColors = registerNotionViews(this, () => this.records(), key=>this.settingsRecord('tagOptions')[key]);
    registerNotionPages(this);
    registerNotionRestore(this, () => this.records());
    registerNotionRules(this);
    registerFieldManager(this, () => this.records());
    new RecordRelationWatch(this.app, () => this.records()).register(this);
    new LocalCalculations(this.app, () => this.records()).register(this);
    const ready = this.loadPresentation(coldStart);
    let timer:number|undefined;
    try {
      const started = await Promise.race([
        ready.then(()=>true),
        new Promise<boolean>(resolve=>{timer=window.setTimeout(()=>resolve(false),450);}),
      ]);
      if (!started) {
        // Never save default preferences over a file that is still arriving.
        // loadPresentation resumes once, unless the plugin was unloaded.
        void ready.catch(()=>{
          if (!this.disposed) new Notice('数据库视图已就绪，界面设置加载失败。请检查同步后重新启用插件。');
        });
      }
    } finally {window.clearTimeout(timer);}
  }

  private async loadPresentation(coldStart:boolean) {
    try {
      const saved: unknown = await this.loadData();
      if (this.disposed) return;
      if (record(saved) && !Array.isArray(saved)) this.uiSettings = saved;
      this.settingsAvailable = true;
    } catch {this.settingsAvailable = false;}
    if (this.disposed) return;
    this.refreshCardColors?.();
    this.factoryRestores.push(this.propertyVisibility.installMenu());
    this.active = this.uiSettings.appearanceMode !== 'native';
    this.mobileDrawer = this.addChild(new MobileDrawerSurface(this, this.active));
    this.hoverHints = this.addChild(new HoverHints(this, this.active));
    this.autoBases = new AutoBaseSetup(this.app, this.manifest.id, () => this.active && !this.disposed);
    registerFinanceMigration(this);
    this.installShortcutGuides();
    registerNotionExport(this);
    registerTextColor(this);
    registerBuildCheck(this);
    this.addCommand({id: 'open-note-database', name: '打开当前笔记的数据视图',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) void this.openNoteDatabase(file);
        return true;
      }});
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== 'md') return;
      if (this.active) this.rowActions.addToFileMenu(menu, file);
      menu.addItem(item => item.setTitle('打开数据视图').setIcon('table').onClick(() => this.openNoteDatabase(file)));
    }));
    this.addCommand({id: 'inspect-record-relations', name: '查看记录属性与关联',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) openRecordInspector(this.app, file);
        return true;
      }});
    this.rightWorkspace = this.addChild(new RightWorkspaceController(this, {
      enabled: this.active, state: this.uiSettings.rightWorkspace,
      saveState: state => this.saveRightWorkspace(state),
    }));
    this.reminders = this.addChild(new RemindersController(this, this.uiSettings.reminders,
      settings => this.saveReminderPreferences(settings), this.rightWorkspace, this.active, coldStart));
    // addSettingTab() indexes definitions immediately in Obsidian 1.15.
    // Attach optional controllers before loading the sidebar/settings tab.
    this.pageSidebar = new PageSidebar(this, this.uiSettings.pageSidebar, settings => this.savePageSidebar(settings), this.active,
      {get: () => readFontChoice(this.uiSettings.fontFamily), set: value => this.saveFontChoice(value), mount: doc => this.trackFontDocument(doc)});
    this.nativeTitleSync = this.addChild(new NativeTitleSync(this, this.active, file => this.pageSidebar?.databaseTitle(file)));
    this.recordingAssistant = this.addChild(new RecordingAssistant(this, this.records(), () => this.uiSettings.assistant, config => this.saveAssistantConfig(config)));
    this.pageSidebar.assistant = this.recordingAssistant;
    this.pageSidebar.createCalculatedBase = path=>this.records().queueWrite(()=>createLocalBase(this.app,path));
    this.pageSidebar.addDatabaseView=registerAddView(this,()=>this.records());
    this.pageSidebar.createEntry=registerQuickEntry(this,()=>this.records());
    this.addCommand({id:'new-calculated-base',name:'新建本地计算数据库',callback:()=>{
      this.pageSidebar?.promptCreate('database',undefined,true);
    }});
    this.pageSidebar.onCatalogChange = () => this.nativeTitleSync?.queueRefresh();
    this.pageSidebar.rightWorkspace = this.rightWorkspace;
    this.pageSidebar.openReminders = () => this.reminders!.open();
    this.pageSidebar.reminders = this.reminders;
    this.pageSidebar.reminderName = () => this.reminders!.displayName;
    this.pageSidebar.renameReminders = () => {void this.reminders!.rename();};
    this.reminders.onNameChange = () => this.pageSidebar?.refresh();
    this.ribbon = this.addChild(new RibbonController(this, this.uiSettings.ribbon, settings => this.saveRibbonPreferences(settings), this.active));
    this.pageSidebar.ribbon = this.ribbon;
    if (Platform.isDesktopApp && !Platform.isMobile && this.app.vault.adapter instanceof FileSystemAdapter) {
      this.pageSidebar.archives = this.addChild(new ArchiveController(this, this.uiSettings.externalArchive,
        settings => this.saveArchivePreferences(settings), () => this.pageSidebar?.refresh()));
    }
    this.addChild(this.pageSidebar);
    this.ideaTags = new IdeaTagEditors({
      read: key => {
        const value = this.settingsRecord('tagOptionOrder')[key];
        return unknownArray(value) && value.every((item): item is string => typeof item === 'string') ? value : undefined;
      },
      write: (key, values) => this.saveTagOrder(key, values),
      readOptions: key => {
        const value = this.settingsRecord('tagOptions')[key];
        return record(value) ? value : undefined;
      },
      writeOptions: (key, options) => this.saveTagOptions(key, options),
    });
    this.creationHistory = new BaseCreationHistory(this.app, view => {
      if (this.active && !this.disposed) this.mobileActions?.refresh(view);
    });
    this.ideaTitles = new IdeaTitleEditors({
      rename: async (view, file, basename) => {
        if (!this.creationHistory) throw new Error('数据库历史尚未就绪');
        await this.creationHistory.rename(view, file, basename);
      },
      open: (view, file, event, titleProperty) => {
        const target = this.app.vault.getFileByPath(file.path);
        const source = event.currentTarget;
        if (!target || !nativeHTMLElement(source)) return;
        this.nativeTitleSync?.remember(view, target, titleProperty);
        return this.rightWorkspace?.openFileFromElement(target, source, event);
      },
    });
    // Phone UI stays compact; hiding these controls does not discard history.
    if (!nativeAppField(this.app, 'isMobile')) this.mobileActions = new MobileHistoryActions(this.creationHistory);
    this.addCommand({id: 'undo-base-change', name: '撤销数据库操作（含新建与删除页面）',
      checkCallback: checking => this.creationHistory?.command(false, checking) ?? false});
    this.addCommand({id: 'redo-base-change', name: '重做数据库操作（含新建与删除页面）',
      checkCallback: checking => this.creationHistory?.command(true, checking) ?? false});
    this.registerDomEvent(document, 'keydown', event => this.creationHistory?.handleKey(event), true);
    this.propertySuggestions = new PropertySuggestions(this.app);
    this.syncAppearanceDocuments();
    this.registerEvent(this.app.workspace.on('window-open', (_workspace, win) => {
      this.presentationDocs.add(win.document); this.syncAppearanceDocuments();
    }));
    this.registerEvent(this.app.workspace.on('window-close', (_workspace, win) => {
      this.ideaTables.forget(win.document);
      this.fontAppearance.forget(win.document);
      this.liquidGlass.forget(win.document);
      this.desktopHeader.forget(win.document); this.overflowFades.forget(win.document);
      win.document.body?.classList.remove('bui-enabled', 'bui-touch'); this.presentationDocs.delete(win.document);
    }));
    this.edgeObserver = new ResizeObserver(() => this.schedule());
    this.addCommand({id: 'toggle-reading-ui', name: '切换增强 / 原生外观',
      hotkeys: [APPEARANCE_HOTKEY], callback: () => this.setAppearance(!this.active)});
    this.app.workspace.onLayoutReady(() => {
      if (this.disposed) return;
      if (Platform.isPhone) watchMobileVersion(this, document);
      this.installFactories(); this.schedule(); this.prepareNoteDatabase(this.app.workspace.getActiveFile());
    });
    this.registerEvent(this.app.workspace.on('layout-change', () => this.schedule()));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.scheduleNavigation()));
    this.registerEvent(this.app.workspace.on('file-open', file => {
      this.scheduleNavigation(); this.prepareNoteDatabase(file);
    }));
    this.registerEvent(this.app.metadataCache.on('changed', file => {
      this.propertyVisibility.changed(file.path);
      this.nativeFormulas.invalidate(file.path);
      this.imageCache.delete(file.path);
      for (const adapter of this.adapters.values()) adapter.invalidate(file);
      this.schedule();
      const activeFile = this.app.workspace.getActiveFile();
      if (activeFile) this.prepareNoteDatabase(activeFile);
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      this.propertyVisibility.changed(oldPath);this.propertyVisibility.changed(file.path);
      this.nativeFormulas.invalidate(oldPath); this.nativeFormulas.invalidate(file.path);
      this.imageCache.clear(); this.schedule();
    }));
    this.registerEvent(this.app.vault.on('delete', file => {
      this.imageCache.delete(file.path);
      this.propertyVisibility.changed(file.path); this.nativeFormulas.invalidate(file.path); this.schedule();
    }));
    const layoutChanged = (file: TAbstractFile) => {
      if (file.name === RECORD_LAYOUT_FILE || file.path.endsWith('.base')) this.propertyVisibility.changed(file.path);
    };
    this.registerEvent(this.app.vault.on('create', layoutChanged));
    this.registerEvent(this.app.vault.on('modify', file => {
      layoutChanged(file);
      if (file.name === RULES_FILE) {this.nativeFormulas.invalidate(file.path); this.schedule();}
    }));
    this.registerEvent(this.app.workspace.on('css-change', () => {this.ideaWidths.invalidate(); this.ideaRows.invalidate(); this.schedule();}));
    const fontsChanged = () => {this.ideaWidths.invalidate(); this.ideaRows.invalidate(); this.schedule();};
    document.fonts?.addEventListener('loadingdone', fontsChanged);
    this.register(() => document.fonts?.removeEventListener('loadingdone', fontsChanged));
    this.registerDomEvent(window, 'resize', () => this.schedule());
    // Chat, search and settings inputs do not affect note or table decorations.
    const onFieldChange = (event: Event) => {
      if (nativeElement(event.target) && event.target.closest('.bases-view, .metadata-container, .suggestion-container.mod-property-value')) this.schedule();
    };
    this.registerDomEvent(document, 'focusin', onFieldChange);
    this.registerDomEvent(document, 'input', onFieldChange);
    // Replace press-and-hold zoom only on table thumbnails. Modified clicks
    // and image links keep their native navigation behaviour.
    this.registerDomEvent(document, 'mousedown', event => {
      if (this.tableImageTarget(event)) { event.preventDefault(); event.stopPropagation(); }
    }, true);
    this.registerDomEvent(document, 'click', event => {
      const img = this.tableImageTarget(event);
      if (!img) return;
      event.preventDefault(); event.stopPropagation();
      this.openTableImage(img);
    }, true);
    this.registerDomEvent(document, 'keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const img = this.tableImageTarget(event);
      if (!img) return;
      event.preventDefault(); event.stopPropagation();
      this.openTableImage(img);
    }, true);
    this.registerInterval(window.setInterval(() => {
      // Refresh deadline styling without replacing focused cards or images.
      for (const adapter of this.adapters.values()) adapter.refreshDeadlines();
      this.schedule();
    }, 60_000));
    this.observer = new MutationObserver(records => {
      if (!this.active || this.disposed) return;
      let needsDiscovery = false;
      for (const r of records) {
        if (!nativeElement(r.target) || r.target.closest('.bui-presentation, .bui-page-sidebar, .bui-ai-dock-host, .bui-ai-focus')) continue;
        // Per-table render hooks already finish virtual row decoration before
        // paint. Scrolling must not schedule another workspace scan 70ms later.
        if (this.tableRender.owns(r.target)) continue;
        for (const node of r.addedNodes) {
          if (!nativeElement(node)) continue;
          const selector = '.bases-view, .bases-embed, .block-language-base';
          if (node.matches(selector) || node.querySelector(selector)) {
            // A newly mounted embed must be ready before the first visible frame.
            // This scan covers both the remaining records and any pending timer.
            window.clearTimeout(this.timer); this.timer = 0;
            this.scan();
            return;
          }
        }
        needsDiscovery ||= this.app.workspace.containerEl.contains(r.target) ||
          !!r.target.closest('.suggestion-container.mod-property-value') ||
          [...r.addedNodes, ...r.removedNodes].some(n => nativeElement(n) && n.matches('.suggestion-container.mod-property-value'));
      }
      if (needsDiscovery) this.schedule();
    });
    this.observer.observe(document.body, {childList: true, subtree: true});
  }

  private prepareNoteDatabase(file: TFile | null) {
    window.clearTimeout(this.provisionTimer);
    if (!file || !this.autoBases || !this.active || this.disposed) return;
    // Automatic provisioning can read notes and parse Bases. Let the selected
    // page paint, and discard superseded requests during rapid navigation.
    this.provisionTimer = window.setTimeout(() => {
      this.provisionTimer = 0;
      if (!this.active || this.disposed || !this.autoBases) return;
      void this.autoBases.ensure(file).catch((error: unknown) => {
        console.warn('[Nebula Focus] 数据视图自动配置未完成', error);
      });
    }, 100);
  }

  async openPageFromElement(file: TFile, source: HTMLElement, event: MouseEvent) {
    if (this.rightWorkspace?.isEnabled) return this.rightWorkspace.openFileFromElement(file, source, event);
    return this.app.workspace.openLinkText(file.path, '', event.metaKey || event.ctrlKey);
  }

  private async openNoteDatabase(file: TFile) {
    try {
      const bases = await this.autoBases?.ensure(file, true) ?? [];
      if (!bases.length) {
        const inline = file.extension === 'md' && noteSource(await this.app.vault.read(file)).inlineBase;
        new Notice(inline ? '当前笔记已包含内嵌数据视图，可直接在笔记中使用' : '数据视图尚未就绪，请等待笔记索引或同步完成后重试');
        return;
      }
      if (!this.disposed) await this.app.workspace.getLeaf('tab').openFile(bases[0]);
    } catch (error) {new Notice(error instanceof Error ? error.message : '数据视图未能打开');}
  }

  private installShortcutGuides() {
    if (Platform.isMobile) return;
    const attach = (win: Window) => {
      if (this.disposed || this.shortcutGuides.has(win)) return;
      this.shortcutGuides.set(win, new ShortcutGuide(win, Platform.isMacOS, {
        target: () => {
          const el = this.app.workspace.getMostRecentLeaf()?.view.containerEl;
          return el?.ownerDocument === win.document ? el : null;
        },
        hints: () => shortcutHints(this.app, Platform.isMacOS, this.manifest.id),
        status: () => this.active ? '当前：优化外观' : '当前：原生外观',
      }));
    };
    attach(window);
    this.app.workspace.onLayoutReady(() => {
      if (this.disposed) return;
      this.app.workspace.iterateAllLeaves(leaf => {
        const win = leaf.view.containerEl.ownerDocument.defaultView;
        if (win) attach(win);
      });
    });
    this.registerEvent(this.app.workspace.on('window-open', (_workspace, win) => attach(win)));
    this.registerEvent(this.app.workspace.on('window-close', (_workspace, win) => {
      this.shortcutGuides.get(win)?.dispose(); this.shortcutGuides.delete(win);
    }));
    const cancel = () => {for (const guide of this.shortcutGuides.values()) guide.cancel(true);};
    this.registerEvent(this.app.workspace.on('active-leaf-change', cancel));
    this.registerEvent(this.app.workspace.on('file-open', cancel));
    this.register(() => {for (const guide of this.shortcutGuides.values()) guide.dispose(); this.shortcutGuides.clear();});
  }

  private installFactories() {
    const internal = nativeAppField(this.app, 'internalPlugins');
    const plugins = record(internal) ? internal.plugins : undefined;
    const bases = record(plugins) ? plugins.bases : undefined;
    const instance = record(bases) ? bases.instance : undefined;
    const registrations = record(instance) ? instance.registrations : undefined;
    if (!registrations) return;
    for (const type of ['kanban', 'cards', 'table']) {
      const registration: unknown = registrations instanceof Map ? registrations.get(type)
        : record(registrations) ? registrations[type] : undefined;
      if (!record(registration) || !callable(registration.factory)) continue;
      const original = registration.factory;
      const attach = (view: unknown) => {
        this.attach(view);
        // The factory returns before Bases assigns configuration. The queued
        // discovery pass retries partial instances after native setup.
        this.schedule();
      };
      const wrapped = function(this: unknown, ...args: unknown[]) {
        const view = original.apply(this, args);
        attach(view);
        return view;
      };
      registration.factory = wrapped;
      this.factoryRestores.push(() => {if (registration.factory === wrapped) registration.factory = original;});
      if (type === 'table' && callable(registration.options)) {
        const originalOptions = registration.options;
        const enabled = () => this.active && !this.disposed;
        const wrappedOptions = function(this: unknown, ...args: unknown[]) {
          const options = originalOptions.apply(this, args);
          return enabled() ? tableStatisticsOptions(tableContentOptions(options, args[0]), args[0]) : options;
        };
        registration.options = wrappedOptions;
        this.factoryRestores.push(() => {if (registration.options === wrappedOptions) registration.options = originalOptions;});
      }
    }
  }

  private settingsRecord(key: string): Record<string, unknown> {
    const value = this.uiSettings[key];
    return record(value) ? value : {};
  }

  private appearanceDocuments(views?: View[]): Set<Document> {
    this.presentationDocs.add(document);
    this.app.workspace.iterateAllLeaves?.(leaf => {
      this.presentationDocs.add(leaf.view.containerEl.ownerDocument);
      views?.push(leaf.view);
    });
    return this.presentationDocs;
  }

  private syncAppearanceDocuments(docs = this.appearanceDocuments()) {
    for (const doc of docs) {
      doc.body?.classList.toggle('bui-enabled', this.active && !this.disposed);
      this.liquidGlass.sync(doc, this.active && !this.disposed, Platform);
      doc.body?.classList.toggle('bui-touch', this.active && !this.disposed &&
        (!!nativeAppField(this.app, 'isMobile') || !!doc.defaultView?.matchMedia?.('(any-pointer: coarse)').matches));
      const font = this.active && !this.disposed ? readFontChoice(this.uiSettings.fontFamily) : 'default';
      this.fontAppearance.sync(doc, font === 'codex-system' ? font : font === 'lxgw-wenkai');
    }
  }

  private trackFontDocument(doc: Document) {
    this.presentationDocs.add(doc);
    // Settings can live in a separate renderer without a workspace leaf.
    if (!this.trackedFontDocs.has(doc) && doc.defaultView) {
      this.trackedFontDocs.add(doc);
      this.registerDomEvent(doc.defaultView, 'pagehide', () => {
        this.fontAppearance.forget(doc); this.liquidGlass.forget(doc); this.presentationDocs.delete(doc);
      });
    }
    this.syncAppearanceDocuments();
  }

  private async saveFontChoice(fontFamily: FontChoice): Promise<boolean> {
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const next = {...this.uiSettings, fontFamily};
      await this.saveData(next); this.uiSettings = next;
      if (!this.disposed) this.syncAppearanceDocuments();
    });
    this.settingsWrite = write.catch(() => {});
    try {await write; return true;}
    catch {new Notice('字体选择未能保存，已保留原设置'); return false;}
  }

  private async setAppearance(enabled: boolean) {
    this.active = enabled;
    this.syncAppearanceDocuments();
    if (!enabled) this.clearPresentation();
    else this.prepareNoteDatabase(this.app.workspace.getActiveFile());
    const sidebar = this.pageSidebar?.setEnabled(enabled);
    const workspace = this.rightWorkspace?.setEnabled(enabled);
    this.ribbon?.setEnabled(enabled);
    this.reminders?.setEnabled(enabled);
    this.mobileDrawer?.setEnabled(enabled);
    this.hoverHints?.setEnabled(enabled);
    this.nativeTitleSync?.setEnabled(enabled);
    this.schedule();
    this.app.workspace.trigger('css-change');
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const next = {...this.uiSettings, appearanceMode: enabled ? 'enhanced' : 'native'};
      await this.saveData(next); this.uiSettings = next;
    });
    this.settingsWrite = write.catch(() => {});
    await sidebar;
    await workspace;
    try {await write;}
    catch {new Notice('外观已切换，但偏好未能保存；重新加载后可能恢复之前的模式');}
  }

  schedule() {
    if (this.disposed || !this.active || this.timer) return;
    this.timer = window.setTimeout(() => {this.timer = 0; this.scan();}, 70);
  }

  private scheduleNavigation() {
    if (this.navigationQueued || this.disposed) return;
    this.navigationQueued = true;
    // Only the destination note needs its title and property visibility before
    // first paint. Reuse the pending workspace scan for the remaining decoration.
    Promise.resolve().then(() => {
      this.navigationQueued = false;
      if (this.disposed || !this.active) return;
      const note = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (note) this.decorateNote(note);
      this.schedule();
    }).catch(error => {console.error('[Nebula Focus] 页面切换后的界面刷新失败', error);});
  }

  private saveTagOrder(key: string, values: string[]): Promise<void> {
    // Serialize explicit preference changes and preserve other plugin settings.
    // If loading failed, do not overwrite a settings file we could not read.
    const order = [...values];
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const next = {...this.uiSettings, tagOptionOrder: {...this.settingsRecord('tagOptionOrder'), [key]: order}};
      await this.saveData(next);
      this.uiSettings = next;
    });
    this.settingsWrite = write.catch(() => {});
    return write;
  }

  private records(): RecordService {
    return this.recordService ??= new RecordService(this.app, () => this.uiSettings, () => !this.disposed);
  }

  /** Stable, structured entry point for external AI via the desktop CLI. */
  recordRequest(input: unknown) {return this.records().handle(input);}

  private saveAssistantConfig(config: AssistantConfig): Promise<void> {
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw Error('插件配置未能读取，未覆盖已有设置');
      const next = {...this.uiSettings, assistant: config};
      await this.saveData(next); this.uiSettings = next;
    });
    this.settingsWrite = write.catch(() => {});
    return write;
  }

  private savePageSidebar(settings: PageTreeSettings): Promise<void> {
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const next = {...this.uiSettings, pageSidebar: settings};
      await this.saveData(next);
      this.uiSettings = next;
    });
    this.settingsWrite = write.catch(() => {});
    return write;
  }

  private saveRibbonPreferences(settings: RibbonPreferences): Promise<void> {
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const next = {...this.uiSettings, ribbon: {...this.settingsRecord('ribbon'), ...settings}};
      await this.saveData(next); this.uiSettings = next;
    });
    this.settingsWrite = write.catch(() => {}); return write;
  }

  private saveReminderPreferences(settings: ReminderPreferences): Promise<void> {
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const next = {...this.uiSettings, reminders: {...this.settingsRecord('reminders'), ...settings}};
      await this.saveData(next); this.uiSettings = next;
    });
    this.settingsWrite = write.catch(() => {}); return write;
  }

  private saveArchivePreferences(settings: ArchivePreferences): Promise<void> {
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const next = {...this.uiSettings, externalArchive: {...this.settingsRecord('externalArchive'), ...settings}};
      await this.saveData(next); this.uiSettings = next;
    });
    this.settingsWrite = write.catch(() => {}); return write;
  }

  private saveRightWorkspace(state: RightWorkspaceState): Promise<void> {
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const next = {...this.uiSettings, rightWorkspace: state};
      await this.saveData(next); this.uiSettings = next;
    });
    this.settingsWrite = write.catch(() => {}); return write;
  }

  private saveTagOptions(key: string, options: {order: string[]; added: string[]; hidden: string[]; colors?: Record<string, string>}): Promise<void> {
    const order = [...options.order], added = [...options.added], hidden = [...options.hidden];
    const write = this.settingsWrite.then(async () => {
      if (!this.settingsAvailable) throw new Error('Plugin settings unavailable');
      const previous = this.settingsRecord('tagOptions')[key];
      const next = {...this.uiSettings, tagOptionOrder: {...this.settingsRecord('tagOptionOrder'), [key]: order},
        tagOptions: {...this.settingsRecord('tagOptions'), [key]: {...(record(previous) ? previous : {}), added, hidden,
          ...(options.colors === undefined ? {} : {colors: {...options.colors}})}}};
      await this.saveData(next); this.uiSettings = next;
      this.refreshCardColors?.(key);
      this.schedule();
    });
    this.settingsWrite = write.catch(() => {}); return write;
  }

  private scan() {
    if (this.disposed || !this.active) return;
    const views: View[] = [];
    const docs = this.appearanceDocuments(views);
    this.syncAppearanceDocuments(docs);
    for (const doc of docs) {
      this.propertySuggestions?.refresh(doc); this.desktopHeader.refresh(doc); this.recordingAssistant?.refreshDock(doc, this.active);
    }
    // Native drag frames only need column positions; defer decoration and
    // content measurements until the resize adapter finishes the gesture.
    if (this.ideaRows.isResizing()) return;
    const seen = new Set<unknown>();
    const attached = new Set<unknown>();
    const attachOnce = (view: unknown) => {
      if (attached.has(view)) return;
      attached.add(view);
      this.attach(view);
    };
    const visit = (component: unknown, depth = 0) => {
      if (!record(component) || seen.has(component) || depth > 14) return;
      seen.add(component);
      if (record(component.controller) && component.controller.view) attachOnce(component.controller.view);
      if (component.queryController && component.config) attachOnce(component);
      if (unknownArray(component._children)) for (const child of component._children) visit(child, depth + 1);
    };
    this.propertyVisibility.prune();
    for (const [metadata, button] of this.metaButtons) if (!metadata.isConnected || !metadata.contains(button)) {
      button.remove(); this.metaButtons.delete(metadata);
    }
    for (const view of views) {
      const el = view.containerEl;
      if (el.checkVisibility?.() === false) continue;
      visit(view);
      el.classList.toggle('bui-has-bases', !!el.querySelector('.bases-embed, .block-language-base'));
      if (view instanceof MarkdownView) this.decorateNote(view);
    }
    for (const [view, adapter] of this.adapters) {
      if (!view._loaded) { adapter.destroy(); this.adapters.delete(view); }
      else if (adapter.host.isConnected && adapter.host.checkVisibility?.() !== false) adapter.render(true);
    }
    for (const doc of docs) this.ideaTables.refresh(doc);
    this.ideaTitles.prune();
    this.rowActions.prune();
    this.creationHistory?.prune();
    this.mobileActions?.prune();
    this.ideaWidths.prune();
    this.ideaRows.prune(); this.nativeFormulas.prune();
    this.tableRender.prune();
    this.ideaHeaders?.prune();
    this.ideaTags.prune();
    for (const doc of docs) {
      this.decorateTables(doc); this.decorateIdeaAttachments(doc); this.decorateTableImages(doc);
      this.overflowFades.refresh(doc);
    }
    for (const el of this.edgeRoots) if (!el.isConnected) {this.edgeObserver?.unobserve(el); this.edgeRoots.delete(el);}
    for (const el of this.edgeEmbeds) if (!el.isConnected) this.edgeEmbeds.delete(el);
  }

  attach(view: unknown) {
    this.creationHistory?.attach(view);
    if (this.active) this.mobileActions?.refresh(view);
    if (!record(view)) return;
    if (this.active && view.type === 'table') {
      // Install below the content-height adapter so teardown can restore both
      // layers, while its direct RAF updates call our afterRender callback.
      this.tableRender.attach(view);
      if (record(view.queryController) && view.queryController.view === view && callable(view.updateVirtualDisplay)) {
        if (this.ideaWidths.refresh(view)) view.updateVirtualDisplay();
        if (this.ideaRows.refresh(view)) view.updateVirtualDisplay();
      }
      (this.ideaHeaders ??= new IdeaHeaders(this.app, (table, property, anchor, keyboard) => this.ideaTags.manage(table, property, anchor, keyboard))).attach(view);
      this.ideaTags.attach(view);
      this.tableRender.refreshView(view);
      return;
    }
    if (!presentationView(view)) return;
    const existing = this.adapters.get(view);
    if (existing && existing.host !== view.queryController?.viewContainerEl) {
      existing.destroy(); this.adapters.delete(view);
    }
    if (!this.active || this.adapters.has(view) || !['kanban', 'cards'].includes(view?.type)) return;
    if (!(nativeHTMLElement(view.containerEl)) || !(nativeHTMLElement(view.queryController?.viewContainerEl)) ||
      typeof view.onDataUpdated !== 'function' || typeof view.config?.getOrder !== 'function') return;
    if (view.type === 'kanban' && (typeof view.moveCardToColumn !== 'function' || typeof view.canMoveCard !== 'function')) return;
    const adapter = new Presentation(this, view);
    this.adapters.set(view, adapter);
    view.register(() => {adapter.destroy(); this.adapters.delete(view);});
  }

  registerHistorySurface(view: unknown, root: HTMLElement) {
    return this.creationHistory?.registerSurface(view, root) ?? (() => {});
  }

  private paintTable(view: unknown, root: HTMLElement) {
    if (!this.active || this.disposed || this.ideaRows.isResizing()) return;
    // No width/font or row-height measurements here: this path runs for every
    // virtual viewport update and only touches the newly visible table's DOM.
    const profile = tableProfile(view);
    const titleColumns = new Set(tableTitleProfiles(view).map(title => title.titleColumn));
    const config = record(view) && record(view.config) ? view.config : undefined;
    let allowCreate = true;
    try {allowCreate = !config || !callable(config.get) || config.get('nebulaAllowCreate') !== false;}
    catch {/* A partially initialized native view will be retried after render. */}
    // Rewriting even an identical data attribute wakes native observers.
    const publish = (name: string, value?: string) => {
      if (root.dataset[name] === value) return;
      if (value === undefined) delete root.dataset[name];
      else root.dataset[name] = value;
    };
    publish('buiAllowCreate', String(allowCreate));
    const tags = tableTags(view, profile);
    publish('buiTagProperties', tags ? JSON.stringify(Object.keys(tags).map(key => `note.${key}`)) : undefined);
    publish('buiTagColors', tags ? JSON.stringify(this.ideaTags.colors(view)) : undefined);
    publish('buiEnhancedTable', profile ? 'true' : undefined);
    publish('buiWrap', profile ? String(profile.wrap) : undefined);
    for (const cell of root.querySelectorAll<HTMLElement>('.bases-td')) {
      const property = cell.dataset.property ?? '';
      applyColumnWrap(cell, profile, property);
      cell.classList.toggle('bui-title-column', titleColumns.has(property));
      const relation = isTableRelationProperty(profile, property, cell);
      cell.classList.toggle('bui-relation-column', relation);
      cell.classList.toggle('bui-tag-column', !relation && isTableTagProperty(profile, property));
      cell.classList.toggle('bui-attachment-column', !!profile?.attachments.includes(property.replace(/^note\./, '')));
    }
    this.ideaTables.refresh(root, true);
    this.ideaTitles.refresh(view);
    this.rowActions.refresh(view);
    this.ideaHeaders?.attach(view);
    this.ideaTags.attach(view);
    this.tableDetails.refresh(view, root);
    this.nativeFormulas.refresh(view, root);
    this.tableSummary.refresh(view, root);
    this.decorateTables(root);
    this.decorateIdeaAttachments(root);
    this.decorateTableImages(root);
  }

  private prepareTable(view: unknown): boolean {
    if (!record(view)) return false;
    let config: unknown;
    try {config = view.config;} catch {return false;}
    if (!record(config)) return false;
    if (!tableProfile(view)) return true;
    const controller = record(view.queryController) ? view.queryController : undefined;
    const host = controller?.viewContainerEl;
    // Factories can run before data/rows exist. Retry locally after a native
    // render instead of exposing native heights until a later workspace scan.
    if (controller?.view !== view || !(nativeHTMLElement(host)) || !host.isConnected || !view.data ||
        !((unknownArray(view.rows) && view.rows.length) || (unknownArray(view.unusedRows) && view.unusedRows.length)) ||
        !host.getBoundingClientRect().width || !callable(view.updateVirtualDisplay)) return false;
    const widths = this.ideaWidths.refresh(view);
    const rows = this.ideaRows.refresh(view);
    if (widths || rows) view.updateVirtualDisplay();
    return true;
  }

  image(file: TFile): string | null {
    const cached = this.imageCache.get(file.path);
    if (cached?.mtime === file.stat.mtime) return cached.image;
    const image = firstImage(this.app.metadataCache.getFileCache(file)?.embeds, link =>
      this.app.metadataCache.getFirstLinkpathDest(link, file.path)?.path ?? null);
    const result = image && !/^https?:\/\//i.test(image)
      ? this.app.vault.getResourcePath(this.app.vault.getFileByPath(image)!) : image;
    this.imageCache.set(file.path, {mtime: file.stat.mtime, image: result});
    return result;
  }

  cover(entry: Entry, _view: unknown): string | null {
    // Presentation derives its cover from content; no helper property is required.
    return this.image(entry.file);
  }

  private decorateNote(view: MarkdownView) {
    const root = view.containerEl;
    const frontmatter = view.file && this.app.metadataCache.getFileCache(view.file)?.frontmatter;
    root.classList.toggle('bui-imported-note', typeof frontmatter?.nf_source_id === 'string');
    this.extendBasesToEdge(root);
    const h1 = root.querySelector<HTMLElement>('.markdown-preview-section h1');
    const inlineTitle = root.querySelector<HTMLElement>('.inline-title');
    root.querySelectorAll('.bui-duplicate-heading').forEach(el => el.classList.remove('bui-duplicate-heading'));
    if (h1 && inlineTitle && inlineTitle.offsetHeight > 0 &&
        h1.textContent?.trim() === inlineTitle.textContent?.trim()) h1.classList.add('bui-duplicate-heading');
    for (const metadata of root.querySelectorAll<HTMLElement>('.metadata-container')) {
      if (view.file && !metadata.closest('.internal-embed, .markdown-embed')) this.propertyVisibility.decorate(metadata,view.file);
      const imported = !!metadata.querySelector('[data-property-key="nf_source_id"], [data-property-key="nf_source_collection"]');
      const reading = view.getMode() === 'preview';
      let count = 0;
      for (const row of metadata.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]')) {
        const key = row.dataset.propertyKey ?? '';
        const explicit=!!row.dataset.buiPropertyVisibility;
        row.classList.toggle('bui-cover-property', !explicit && reading && /^(封面|cover|banner)$/i.test(key));
        const auxiliary = !explicit && ((imported && (/^nf_/.test(key) || key === 'aliases')) || (reading && /^(notion_id|source_id)$/i.test(key)));
        row.classList.toggle('bui-low-priority', auxiliary);
        if (auxiliary) count++;
      }
      let button = this.metaButtons.get(metadata);
      if (count && !button) {
        button = metadata.createEl('button', {cls:'bui-aux-toggle'});
        button.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation();
          metadata.classList.toggle('bui-show-aux');
          this.schedule();
        });
        this.metaButtons.set(metadata, button);
      }
      if (button) {
        button.hidden = !count;
        const expanded = metadata.classList.contains('bui-show-aux');
        const text = imported ? (expanded ? '收起导入信息' : '查看导入信息') : (expanded ? '收起辅助属性' : `显示辅助属性（${count}）`);
        if (button.textContent !== text) button.textContent = text;
        button.setAttribute('aria-expanded', String(expanded));
      }
    }
  }

  private decorateTables(root: ParentNode = document) {
    for (const el of this.linkLabels) if (!el.isConnected) this.linkLabels.delete(el);
    for (const el of root.querySelectorAll<HTMLElement>('.bases-td[data-property]')) {
      const prop = el.dataset.property ?? '';
      const due = isDueProperty(prop);
      const date = due ? el.querySelector<HTMLInputElement>('input[type="date"], input[type="datetime-local"]') : null;
      el.classList.toggle('bui-overdue', due && overdue(date?.value ?? el.textContent?.trim()));
      if (!/^(视频链接|链接|url|website)$/i.test(propertyName(prop))) continue;
      const link = el.querySelector<HTMLElement>('.external-link, .metadata-link-inner');
      if (link && !el.contains(el.ownerDocument.activeElement)) {
        const text = link.textContent ?? '';
        const label = compactLink(text);
        if (label) {
          // Keep the native editable value intact. A CSS pseudo-element is
          // display-only; focus reveals the original URL for normal editing.
          this.linkLabels.add(link);
          if (link.getAttribute('data-bui-label') !== label) {
            link.removeAttribute('data-bui-label');
            const size = link.ownerDocument.defaultView?.getComputedStyle(link).fontSize;
            if (size) link.style.setProperty('--bui-link-font-size', size);
            link.setAttribute('data-bui-label', label);
          }
        } else {
          link.removeAttribute('data-bui-label');
          link.style.removeProperty('--bui-link-font-size');
          this.linkLabels.delete(link);
        }
      }
    }
    root.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]').forEach(el => {
      const key = el.dataset.propertyKey ?? '';
      el.classList.toggle('bui-overdue', isDueProperty(key) &&
        overdue(el.querySelector<HTMLInputElement>('input[type="date"], input[type="datetime-local"]')?.value));
    });
  }

  private tableImageTarget(event: MouseEvent | KeyboardEvent): HTMLImageElement | null {
    if (!this.active || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        ('button' in event && event.button !== 0)) return null;
    const target = event.target;
    if (!(nativeElement(target)) || !target.matches(TABLE_IMAGE) || target.closest('a[href]')) return null;
    return target as HTMLImageElement;
  }

  private decorateIdeaAttachments(root: ParentNode = document) {
    const seen = new Set<HTMLElement>();
    for (const link of root.querySelectorAll<HTMLElement>('.bui-ideas-base .bases-td:is([data-property="note.文件和媒体"], .bui-attachment-column) .multi-select-pill-content.internal-link[data-href]')) {
      const href = link.dataset.href ?? '';
      if (!/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(href)) continue;
      const pill = link.parentElement;
      const file = this.app.vault.getFileByPath(href) ?? this.app.metadataCache.getFirstLinkpathDest(href, '');
      if (!pill || !file) continue;
      seen.add(link);
      const previous = this.attachmentThumbnails.get(link);
      if (previous?.href === href && previous.image.parentElement === pill) continue;
      if (previous) {previous.image.remove(); previous.pill.classList.remove('bui-attachment-with-thumb');}
      const image = pill.ownerDocument.createElement('img');
      image.className = 'bui-attachment-thumb';
      image.src = this.app.vault.getResourcePath(file);
      image.alt = href.split('/').pop() ?? '图片';
      image.draggable = false;
      pill.prepend(image); pill.classList.add('bui-attachment-with-thumb');
      this.attachmentThumbnails.set(link, {image, href, pill});
    }
    for (const [link, {image, pill}] of this.attachmentThumbnails) if ((!link.isConnected || (root as Node).contains(link)) && !seen.has(link)) {
      image.remove(); pill.classList.remove('bui-attachment-with-thumb'); this.attachmentThumbnails.delete(link);
    }
  }

  private decorateTableImages(root: ParentNode = document) {
    for (const [img, attributes] of this.tableImages) if (!img.isConnected) {
      for (const [name, value] of attributes) value === null ? img.removeAttribute(name) : img.setAttribute(name, value);
      this.tableImages.delete(img);
    }
    for (const img of root.querySelectorAll<HTMLImageElement>(TABLE_IMAGE)) {
      if (this.tableImages.has(img) || img.closest('a[href]')) continue;
      this.tableImages.set(img, new Map(['tabindex', 'role', 'aria-label', 'title'].map(name => [name, img.getAttribute(name)])));
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-label', `放大图片：${img.alt || '图片'}`);
      img.title = '点击放大';
    }
  }

  private openTableImage(img: HTMLImageElement) {
    const src = img.currentSrc || img.src;
    if (!src) return;
    this.imagePreview?.close();
    img.focus({preventScroll: true});
    const modal = this.imagePreview = new Modal(this.app);
    modal.modalEl.classList.add('bui-image-preview');
    modal.modalEl.setAttribute('aria-label', `图片预览：${img.alt || '图片'}`);
    modal.contentEl.createEl('img', {attr: {src, alt: img.alt || '图片'}});
    modal.onClose = () => {
      modal.contentEl.replaceChildren();
      if (this.imagePreview === modal) this.imagePreview = undefined;
      if (img.isConnected) img.focus({preventScroll: true});
    };
    modal.open();
  }

  private extendBasesToEdge(root: HTMLElement) {
    if (!root.ownerDocument.body.classList.contains('is-mobile')) return;
    for (const embed of root.querySelectorAll<HTMLElement>('.bases-embed, .block-language-base')) {
      const scroller = embed.closest<HTMLElement>('.markdown-preview-view, .cm-scroller');
      if (!scroller || !embed.getBoundingClientRect().width) continue;
      if (!this.edgeRoots.has(scroller)) {
        this.edgeRoots.add(scroller);
        this.edgeObserver?.observe(scroller);
      }
      // Measure against the unexpanded right edge to avoid a feedback loop.
      const previous = parseFloat(embed.style.getPropertyValue('--bui-right-bleed')) || 0;
      const originalRight = embed.getBoundingClientRect().right - previous;
      const paneRight = scroller.getBoundingClientRect().left + scroller.clientLeft + scroller.clientWidth;
      const bleed = `${Math.max(0, paneRight - originalRight).toFixed(2)}px`;
      embed.classList.add('bui-edge-to-pane');
      if (embed.style.getPropertyValue('--bui-right-bleed') !== bleed)
        embed.style.setProperty('--bui-right-bleed', bleed);
      this.edgeEmbeds.add(embed);
    }
  }

  private clearPresentation() {
    this.propertyVisibility.clear();
    this.recordingAssistant?.clearDocks();
    this.desktopHeader.clear();
    this.overflowFades.clear();
    this.mobileActions?.clear();
    this.imagePreview?.close();
    this.propertySuggestions?.clear();
    this.ideaTags.clear();
    this.ideaTitles.clear();
    this.rowActions.clear();
    this.ideaTables.clear();
    this.ideaWidths.clear();
    this.ideaRows.clear();
    this.tableRender.clear();
    this.ideaHeaders?.clear();
    this.tablePreview.close(); this.tableDetails.clear(); this.nativeFormulas.clear();
    this.tableSummary.clear();
    for (const doc of this.appearanceDocuments()) {
      for (const root of doc.querySelectorAll<HTMLElement>('[data-bui-enhanced-table]')) {
        delete root.dataset.buiEnhancedTable;
        delete root.dataset.buiTagProperties;
        delete root.dataset.buiTagColors;
        delete root.dataset.buiWrap;
      }
      for (const root of doc.querySelectorAll<HTMLElement>('[data-bui-allow-create]')) delete root.dataset.buiAllowCreate;
      for (const cell of doc.querySelectorAll<HTMLElement>('[data-bui-cell-wrap]')) delete cell.dataset.buiCellWrap;
      for (const cell of doc.querySelectorAll('.bui-title-column, .bui-tag-column, .bui-relation-column, .bui-attachment-column'))
        cell.classList.remove('bui-title-column', 'bui-tag-column', 'bui-relation-column', 'bui-attachment-column');
    }
    for (const {image, pill} of this.attachmentThumbnails.values()) {image.remove(); pill.classList.remove('bui-attachment-with-thumb');}
    this.attachmentThumbnails.clear();
    for (const [img, attributes] of this.tableImages)
      for (const [name, value] of attributes) value === null ? img.removeAttribute(name) : img.setAttribute(name, value);
    this.tableImages.clear();
    for (const adapter of this.adapters.values()) adapter.destroy();
    this.adapters.clear();
    for (const el of this.linkLabels) {
      el.removeAttribute('data-bui-label');
      el.style.removeProperty('--bui-link-font-size');
    }
    this.linkLabels.clear();
    for (const [metadata, button] of this.metaButtons) {button.remove(); metadata.classList.remove('bui-show-aux');}
    this.metaButtons.clear();
    for (const doc of this.appearanceDocuments())
      doc.querySelectorAll('.bui-duplicate-heading,.bui-overdue,.bui-has-bases,.bui-has-ideas,.bui-low-priority,.bui-cover-property,.bui-imported-note').forEach(el =>
        el.classList.remove('bui-duplicate-heading','bui-overdue','bui-has-bases','bui-has-ideas','bui-low-priority','bui-cover-property','bui-imported-note'));
    for (const el of this.edgeEmbeds) {
      el.classList.remove('bui-edge-to-pane');
      el.style.removeProperty('--bui-right-bleed');
    }
    this.edgeEmbeds.clear();
    this.edgeObserver?.disconnect(); this.edgeRoots.clear();
  }

  onunload() {
    this.disposed = true;
    this.fontAppearance.destroy();
    this.creationHistory?.clear();
    this.mobileActions?.clear();
    this.active = false;
    this.mobileDrawer?.setEnabled(false);
    this.hoverHints?.setEnabled(false);
    this.nativeTitleSync?.setEnabled(false);
    this.syncAppearanceDocuments();
    this.observer?.disconnect();
    window.clearTimeout(this.timer);
    window.clearTimeout(this.provisionTimer);
    for (const restore of this.factoryRestores) restore();
    this.clearPresentation();
    for (const doc of this.appearanceDocuments()) doc.body?.classList.remove('bui-enabled', 'bui-touch');
    this.presentationDocs.clear();
    this.app.workspace.trigger('css-change');
  }
}

class Presentation {
  host: HTMLElement;
  private native: HTMLElement;
  private el: HTMLElement;
  private original: NativeCall;
  private wrapped: NativeCall;
  private layoutSignature = '';
  private valueSignature = '';
  private signatureGroups: Group[] = [];
  private signatureEntries: Entry[] = [];
  private signatureFiles: TFile[] = [];
  private dead = false;
  private component = new Component();
  private dragged: Entry | null = null;
  private draggedGroup: Group | null = null;
  private originalHidden: boolean;
  private releaseHistorySurface: () => void;

  constructor(private plugin: NebulaFocus, private view: PresentationView) {
    this.host = view.queryController.viewContainerEl;
    this.native = view.containerEl;
    this.originalHidden = this.native.hidden;
    this.el = this.host.createDiv('bui-presentation');
    this.el.tabIndex = -1;
    this.releaseHistorySurface = this.plugin.registerHistorySurface(view, this.el);
    this.component.load();
    this.original = view.onDataUpdated;
    const original = this.original, render = () => this.render();
    this.wrapped = function(this: unknown, ...args: unknown[]) {
      const result = original.apply(this, args);
      render();
      return result;
    };
    view.onDataUpdated = this.wrapped;
    this.render();
  }

  invalidate(file: TFile) {
    if (this.signatureFiles.includes(file)) this.layoutSignature = '';
  }

  refreshDeadlines() {
    this.el.querySelectorAll<HTMLElement>('[data-bui-due]').forEach(field => {
      const past = overdue(field.dataset.buiDue, new Date(), field.dataset.buiStatus);
      field.classList.toggle('bui-overdue', past);
      field.title = past ? '已超过截止日期' : '';
    });
  }

  render(discovery = false) {
    if (this.dead) return;
    const view = this.view;
    let groups: Group[];
    try {
      const data = view.data;
      if (!record(data) || (data.data !== undefined && !unknownArray(data.data))) {this.fallback(); return;}
      const current: unknown = view.type === 'kanban' ? view.orderedGroups : data.groupedData;
      // Preserve native behaviour for huge collections and unknown configuration.
      if ((unknownArray(data.data) && data.data.length > 500) || !groupsValid(current) ||
          (view.type === 'kanban' && !view.config.groupBy)) {this.fallback(); return;}
      groups = current;
    } catch {this.fallback(); return;}
    let properties: DisplayProperty[];
    try {
      const columns = displayProperties(view.config);
      if (!columns) {this.fallback(); return;}
      properties = columns;
      const layout = JSON.stringify([properties.map(({id, label}) => [id, label]),
        !!view.isReadOnly, !!view.queryController?.isReadOnly, view.config.groupBy,
        view.config.get('image'), view.config.get('cardSize'),
        view.config.get('columnWidth'), groups.map(g => [nativeText(g.key), g.entries.map(e =>
          [e.file.path, e.file.stat.mtime])])]);
      const entries = groups.flatMap(group => group.entries);
      const sameLayout = layout === this.layoutSignature && groups.length === this.signatureGroups.length &&
        groups.every((group, index) => group === this.signatureGroups[index]) &&
        entries.length === this.signatureFiles.length && entries.every((entry, index) =>
          entry === this.signatureEntries[index] && entry.file === this.signatureFiles[index]);
      // Incidental workspace mutations do not change field values. Native data
      // updates must still check formulas even if no file timestamp changed.
      if (sameLayout && discovery) return;
      const values = JSON.stringify(groups.map(group => group.entries.map(entry =>
        properties.map(({id}) => nativeText(entry.getValue(id))))));
      if (sameLayout && values === this.valueSignature) return;
      this.layoutSignature = layout;
      this.valueSignature = values;
      this.signatureGroups = [...groups]; this.signatureEntries = entries;
      this.signatureFiles = entries.map(entry => entry.file);
    } catch { this.fallback(); return; }
    try {
      this.native.hidden = true;
      this.el.hidden = false;
      this.component.unload(); this.component = new Component(); this.component.load();
      this.el.replaceChildren();
      this.el.classList.toggle('bui-board', view.type === 'kanban');
      this.el.classList.toggle('bui-gallery', view.type === 'cards');
      if (view.type === 'kanban') this.el.style.setProperty('--bui-column-width', `${Math.max(240, Math.min(360, Number(view.config.get('columnWidth')) || 260))}px`);
      else this.el.style.setProperty('--bui-card-size', `${Math.max(180, Math.min(360, Number(view.config.get('cardSize')) || 220))}px`);
      for (const group of groups) this.group(group, properties);
      if (!groups.length) this.el.createDiv({cls: 'bui-empty', text: '当前视图没有记录'});
    } catch (error) {
      console.warn('Native Reading UI: native renderer retained', error);
      this.fallback();
    }
  }

  private group(group: Group, properties: DisplayProperty[]) {
    const board = this.view.type === 'kanban';
    const section = this.el.createEl('section', {cls: board ? 'bui-column' : 'bui-gallery-group'});
    if (board || nativeText(group.key)) {
      const heading = section.createDiv('bui-group-heading');
      heading.createEl('h3', {text: nativeText(group.key) || '未设置'});
      heading.createSpan({cls: 'bui-count', text: String(group.entries.length)});
      if (board && !this.view.isReadOnly && typeof this.view.moveColumn === 'function') {
        heading.draggable = true;
        heading.addEventListener('dragstart', event => {
          if ((event.target as Element).closest('button')) {event.preventDefault(); return;}
          this.draggedGroup = group;
          event.dataTransfer?.setData('text/plain', nativeText(group.key) || '');
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        });
        heading.addEventListener('dragend', () => {this.draggedGroup = null;});
        const more = heading.createEl('button', {cls: 'bui-column-action clickable-icon', attr: {type: 'button', 'aria-label': '调整列顺序'}});
        setIcon(more, 'ellipsis');
        more.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation();
          const menu = new Menu(), groups = this.boardGroups();
          if (!groups) return;
          const index = groups.indexOf(group);
          for (const [label, delta] of [['向前移动', -1], ['向后移动', 1]] as const) {
            const target = index + delta;
            if (index < 0 || target < 0 || target >= groups.length) continue;
            menu.addItem(item => item.setTitle(label).setIcon(delta < 0 ? 'arrow-left' : 'arrow-right').onClick(() => {
              this.mutate(() => {
                const groups = this.mutableGroups();
                if (!groups) return;
                const current = groups.indexOf(group), next = current + delta;
                if (current >= 0 && next >= 0 && next < groups.length)
                  return this.view.moveColumn?.(group, next);
              });
            }));
          }
          this.showMenu(menu, more);
        });
      }
      if (board && !this.view.isReadOnly && typeof this.view.createNoteInGroup === 'function') {
        const add = heading.createEl('button', {cls: 'bui-add clickable-icon', attr: {'aria-label': '在此列新建笔记'}});
        setIcon(add, 'plus');
        add.addEventListener('click', () => this.createInGroup(group));
      }
    }
    const list = section.createDiv(board ? 'bui-column-cards' : 'bui-gallery-grid');
    for (const entry of group.entries) this.card(list, entry, properties);
    if (board && !this.view.isReadOnly && typeof this.view.createNoteInGroup === 'function') {
      const add = section.createEl('button', {cls: 'bui-column-new', attr: {'aria-label': `在${nativeText(group.key) || '未设置'}列新建笔记`}});
      setIcon(add.createSpan(), 'plus');
      add.createSpan({text: '新建'});
      add.addEventListener('click', () => this.createInGroup(group));
    }
    if (board) {
      section.addEventListener('dragover', event => {
        if (!this.draggedGroup && (!this.dragged || !this.canMove(this.dragged.file))) return;
        event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        section.classList.add('bui-drop-target');
      });
      section.addEventListener('dragleave', event => {
        if (!(event.relatedTarget instanceof Node) || !section.contains(event.relatedTarget)) section.classList.remove('bui-drop-target');
      });
      section.addEventListener('drop', event => {
        if (this.draggedGroup) {
          event.preventDefault();
          section.classList.remove('bui-drop-target');
          const moved = this.draggedGroup; this.draggedGroup = null;
          this.mutate(() => {
            const groups = this.mutableGroups();
            if (groups?.includes(moved) && groups.includes(group))
              return this.view.moveColumn?.(moved, groups.indexOf(group));
          });
          return;
        }
        if (!this.dragged || !this.canMove(this.dragged.file)) return;
        event.preventDefault();
        const entry = this.dragged; this.dragged = null;
        section.classList.remove('bui-drop-target');
        // Only an explicit user drop invokes the original native mutation.
        this.moveCard(entry, group);
      });
    }
  }

  private card(parent: HTMLElement, entry: Entry, properties: DisplayProperty[]) {
    const app = this.plugin.app;
    const board = this.view.type === 'kanban';
    const card = parent.createEl('article', {cls: 'bui-card'});
    card.dataset.path = entry.file.path;
    const cover = this.plugin.cover(entry, this.view);
    if (cover) {
      const image = card.createEl('img', {cls: 'bui-cover', attr: {
        src: cover, alt: entry.file.basename, loading: 'lazy', draggable: 'false',
      }});
      image.addEventListener('error', () => image.remove(), {once: true});
    }
    const content = card.createDiv('bui-card-content');
    const actions = content.createDiv('bui-card-actions');
    const more = actions.createEl('button', {cls: 'bui-card-action clickable-icon', attr: {type: 'button', 'aria-label': `操作：${entry.file.basename}`}});
    setIcon(more, 'ellipsis');
    more.addEventListener('click', event => {event.preventDefault(); event.stopPropagation(); this.showMenu(this.cardMenu(entry), more);});
    const title = content.createEl('a', {cls: 'bui-card-title internal-link', text: entry.file.basename,
      attr: {href: entry.file.path, 'data-href': entry.file.path}});
    const openNote = async (event: MouseEvent) => {
      try {await this.plugin.openPageFromElement(entry.file, card, event);}
      catch (error) {
        console.error('[Nebula Focus] 无法打开笔记', error);
        new Notice('无法打开笔记，请重试');
      }
    };
    title.addEventListener('click', event => {
      event.preventDefault();
      void openNote(event);
    });
    card.addEventListener('click', event => {
      if ((event.target as Element).closest('a,button,input')) return;
      void openNote(event);
    });
    card.addEventListener('contextmenu', event => {
      event.preventDefault();
      this.cardMenu(entry).showAtMouseEvent(event);
    });
    if (board && this.canMove(entry.file)) {
      card.draggable = true;
      card.addEventListener('dragstart', event => {
        this.dragged = entry;
        event.dataTransfer?.setData('text/plain', entry.file.path);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      });
      card.addEventListener('dragend', () => {
        this.dragged = null;
        this.el.querySelectorAll('.bui-drop-target').forEach(el => el.classList.remove('bui-drop-target'));
      });
    }
    const fields = content.createDiv(board ? 'bui-card-fields' : 'bui-card-meta');
    const fm: Record<string, unknown> = app.metadataCache.getFileCache(entry.file)?.frontmatter ?? {};
    for (const {id: prop, label} of properties) {
      if (prop === 'file.name') continue;
      let value: unknown;
      try { value = entry.getValue(prop); } catch {continue;}
      if (!renderedValue(value)) continue;
      const name = propertyName(prop);
      const raw = Object.prototype.hasOwnProperty.call(fm, name) ? fm[name]
        : (value?.data !== undefined ? value.data : nativeText(value));
      if (!value || isEmpty(raw) || (raw === 'null' && value.data === undefined && !Object.prototype.hasOwnProperty.call(fm, name))) continue;
      const field = fields.createDiv('bui-field');
      field.dataset.property = name;
      field.createSpan({cls: 'bui-field-label', text: label});
      const output = field.createDiv('bui-field-value');
      if (typeof value.renderTo === 'function') value.renderTo(output, nativeAppField(app, 'renderContext'));
      else output.textContent = nativeText(value);
      if (isDueProperty(prop)) {
        field.dataset.buiDue = nativeText(fm[name] ?? value.data ?? nativeText(value));
        field.dataset.buiStatus = nativeText(fm.状态 ?? fm.status);
        const past = overdue(field.dataset.buiDue, new Date(), field.dataset.buiStatus);
        field.classList.toggle('bui-overdue', past);
        if (past) field.title = '已超过截止日期';
      }
      if (name === '项目下一步') field.classList.add('bui-next-step');
      if (name === '项目摘要') field.classList.add('bui-summary');
    }
  }

  private boardGroups(): Group[] | null {
    const groups = this.view.orderedGroups;
    return groupsValid(groups) ? groups : null;
  }

  private mutableGroups(): Group[] | null {
    if (this.dead || !this.view._loaded || this.view.queryController.view !== this.view ||
        this.view.isReadOnly || this.view.queryController.isReadOnly) return null;
    return this.boardGroups();
  }

  private canMove(file: TFile): boolean {
    try {return this.view.canMoveCard?.(file) === true;}
    catch {return false;}
  }

  /** Invoke native actions synchronously, while handling both thrown errors and
   * rejected promises. Render hooks remain synchronous; only explicit user
   * actions call this helper. */
  private mutate(action: () => unknown): void {
    const failed = (error: unknown) => {
      const message = error instanceof Error ? error.message
        : record(error) && typeof error.message === 'string' ? error.message : '操作未完成，请重试';
      new Notice(message);
    };
    try {void Promise.resolve(action()).catch(failed);}
    catch (error) {failed(error);}
  }

  private createInGroup(group: Group): void {
    this.mutate(() => {
      if (!this.mutableGroups()?.includes(group)) return;
      return this.view.createNoteInGroup?.(group);
    });
  }

  private moveCard(entry: Entry, group: Group): void {
    this.mutate(() => {
      // A menu or drop may outlive its original group/file. Recheck against
      // the latest native data immediately before invoking the mutation.
      const groups = this.mutableGroups();
      if (!groups?.includes(group) || !groups.some(source => source.entries.some(item => item.file === entry.file)) ||
          !this.canMove(entry.file) || this.plugin.app.vault.getFileByPath(entry.file.path) !== entry.file) return;
      return this.view.moveCardToColumn?.(entry.file, group.key);
    });
  }

  private cardMenu(entry: Entry): Menu {
    const app = this.plugin.app, menu = new Menu();
    menu.addItem(item => item.setTitle('打开笔记').setIcon('file-text').onClick(() => app.workspace.openLinkText(entry.file.path, '')));
    menu.addItem(item => item.setTitle('在新标签页打开').setIcon('file-plus').onClick(() => app.workspace.openLinkText(entry.file.path, '', true)));
    if (this.view.type === 'kanban' && !this.view.isReadOnly && !this.view.queryController?.isReadOnly && this.canMove(entry.file)) {
      const groups = this.boardGroups() ?? [];
      for (const group of groups) {
        if (group.entries.some(e => e.file.path === entry.file.path)) continue;
        menu.addItem(item => item.setTitle(`移至：${nativeText(group.key) || '未设置'}`).setIcon('arrow-right').onClick(() => {
          this.moveCard(entry, group);
        }));
      }
    }
    app.workspace.trigger('file-menu', menu, entry.file, 'link-context-menu');
    return menu;
  }

  private showMenu(menu: Menu, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({x: rect.left, y: rect.bottom});
  }

  private fallback() {
    this.native.hidden = this.originalHidden;
    this.el.hidden = true;
    this.layoutSignature = this.valueSignature = '';
    this.signatureGroups = []; this.signatureEntries = []; this.signatureFiles = [];
  }
  destroy() {
    if (this.dead) return;
    this.dead = true;
    this.releaseHistorySurface();
    if (this.view.onDataUpdated === this.wrapped) this.view.onDataUpdated = this.original;
    this.native.hidden = this.originalHidden;
    this.component.unload();
    this.el.remove();
    if (this.view._loaded && typeof this.view.updateVirtualDisplay === 'function') this.view.updateVirtualDisplay();
  }
}
