import {Component, FuzzySuggestModal, ItemView, MarkdownRenderer, Menu, Notice, Platform, Plugin, TFile, WorkspaceTabs, setIcon, type WorkspaceLeaf} from 'obsidian';
import {formatReminderDate, noteReminders, readReminderPreferences, reminderDay, reminderSections, reminderTitle, type Reminder, type ReminderPreferences} from './reminder-model';
import type {RightWorkspaceController} from './right-workspace';

export const REMINDERS_VIEW = 'nebula-reminders';
export class RemindersController extends Component {
  preferences: ReminderPreferences;
  onNameChange?: () => void;
  readonly views = new Set<RemindersView>();
  private stopped = false;
  private enabled: boolean;
  private timer = 0;
  private displayedDay = '';
  private generation = 0;
  private opening?: Promise<void>;
  private writes: Promise<unknown> = Promise.resolve();
  private cache = new Map<string, {file: TFile; stamp: string; rows: Reminder[]}>();
  rows: Reminder[] = [];
  error = '';
  loading = true;
  constructor(readonly plugin: Plugin, initial: unknown, private save: (state: ReminderPreferences) => Promise<void>,
    readonly navigation: RightWorkspaceController, enabled: boolean, private coldStart: boolean) {
    super(); this.preferences = readReminderPreferences(initial); this.enabled = enabled;
  }
  get app() {return this.plugin.app;}
  get displayName() {return this.preferences.name ?? '提醒事项';}
  async rename() {
    await this.open();
    if (this.stopped || !this.enabled) return;
    for (const view of this.views) if (view.leaf === this.app.workspace.getMostRecentLeaf()) {view.beginRename(); return;}
  }
  onload() {
    this.plugin.registerView(REMINDERS_VIEW, leaf => new RemindersView(leaf, this));
    this.plugin.addCommand({id: 'open-reminders', name: '打开提醒事项', checkCallback: checking => {
      if (!this.enabled) return false; if (!checking) void this.open(); return true;
    }});
    this.registerEvent(this.app.metadataCache.on('changed', file => {this.invalidate(file.path);}));
    // Resolution can run after a single edit. Discover newly indexed notes,
    // keeping the other notes' task text cached until their own change event.
    this.registerEvent(this.app.metadataCache.on('resolved', () => this.schedule()));
    this.registerEvent(this.app.vault.on('delete', file => {this.invalidate(file.path); this.refreshDatabaseSource(file.path);}));
    this.registerEvent(this.app.vault.on('create', file => {
      if (file instanceof TFile && file.extension === 'md') this.invalidate(file.path);
      this.refreshDatabaseSource(file.path);
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      this.invalidate(oldPath);
      if (this.preferences.databases.includes(oldPath)) void this.update(state => ({...state, databases: state.databases.map(path => path === oldPath ? file.path : path)}));
    }));
    this.registerInterval(window.setInterval(() => {
      if (this.error || this.displayedDay !== reminderDay()) this.schedule();
    }, 60_000));
    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      if (this.enabled && this.coldStart && this.preferences.openOnStartup) void this.open();
      this.schedule();
    });
  }
  open(): Promise<void> {
    if (this.stopped || !this.enabled) return Promise.resolve();
    if (this.opening) return this.opening;
    this.opening = this.openView().catch(error => {console.error('[Nebula Focus] 提醒事项未能打开', error); new Notice('提醒事项未能打开，请重试');})
      .finally(() => {this.opening = undefined;});
    return this.opening;
  }
  private async openView() {
    const workspace = this.app.workspace, roots: WorkspaceLeaf[] = [];
    // Workspace traversal stops when its callback returns a truthy value.
    // Array.push() would return a count and hide every tab after the first.
    workspace.iterateRootLeaves(leaf => {roots.push(leaf);});
    let leaf = roots.find(item => item.getViewState().type === REMINDERS_VIEW);
    if (!leaf) {
      const first = roots.find(item => item.getContainer() === workspace.rootSplit);
      leaf = !Platform.isMobileApp && first?.parent instanceof WorkspaceTabs
        ? workspace.createLeafInParent(first.parent, roots.filter(item => item.parent === first.parent).length)
        : workspace.getLeaf('tab');
      await leaf.setViewState({type: REMINDERS_VIEW, active: false});
    } else {
      // Background tabs are restored lazily. Let Obsidian load its existing
      // view before deciding whether a stale plugin instance needs replacing.
      if (leaf.isDeferred) await leaf.loadIfDeferred();
      if (this.stopped || leaf.getViewState().type !== REMINDERS_VIEW) return;
      if (!(leaf.view instanceof RemindersView && leaf.view.host === this)) {
        await leaf.setViewState({type: 'empty', active: false});
        if (this.stopped || leaf.getViewState().type !== 'empty') return;
        await leaf.setViewState({type: REMINDERS_VIEW, active: false});
      }
    }
    if (!this.stopped && this.enabled && leaf.getViewState().type === REMINDERS_VIEW) {
      await workspace.revealLeaf(leaf);
      if (this.stopped || !this.enabled || leaf.getViewState().type !== REMINDERS_VIEW) return;
      // Revealing a tab alone does not always make it the active main page.
      // Do not focus an embedded editor (or raise a mobile keyboard) here.
      workspace.setActiveLeaf(leaf, {focus: false});
      if (Platform.isMobileApp) workspace.leftSplit.collapse();
      this.schedule();
    }
  }
  setEnabled(value: boolean) {this.enabled = value; if (value) this.schedule();}
  setOpenOnStartup(value: boolean) {return this.update(state => ({...state, openOnStartup: value}));}
  private invalidate(path: string) {
    this.generation++;
    this.cache.delete(path);
    this.schedule();
  }
  private refreshDatabaseSource(path: string) {
    if (this.preferences.databases.includes(path)) for (const view of this.views) view.renderDatabases(true);
  }
  private schedule() {
    if (this.stopped || !this.enabled || this.timer || !this.views.size) return;
    this.timer = window.setTimeout(() => {this.timer = 0; void this.refresh();}, 120);
  }
  requestRefresh() {this.schedule();}
  async refresh() {
    const generation = ++this.generation, files = this.app.vault.getMarkdownFiles(), rows: Reminder[] = [];
    let cursor = 0, failed = 0;
    await Promise.all(Array.from({length: 4}, async () => {
      while (cursor < files.length && !this.stopped && generation === this.generation) {
        const file = files[cursor++];
        const stamp = `${file.stat.mtime}:${file.stat.size}`, hit = this.cache.get(file.path);
        if (hit?.file === file && hit.stamp === stamp) {rows.push(...hit.rows); continue;}
        const cache = this.app.metadataCache.getFileCache(file);
        if (!cache) continue;
        try {
          const needsText = cache.listItems?.some(item => item.task === ' ');
          const found = noteReminders(file.path, file.basename, needsText ? await this.app.vault.cachedRead(file) : '', cache);
          if (this.stopped || generation !== this.generation) return;
          this.cache.set(file.path, {file, stamp, rows: found}); rows.push(...found);
        } catch {failed++;}
      }
    }));
    if (this.stopped || generation !== this.generation) return;
    const paths = new Set(files.map(file => file.path));
    for (const path of this.cache.keys()) if (!paths.has(path)) this.cache.delete(path);
    const error = failed ? `${failed} 篇笔记暂时无法读取，其余提醒已显示。` : '';
    const today = reminderDay();
    // Cached rows are immutable and reads can finish in a different order.
    // Keep the focused button and any open sections when nothing has changed.
    if (!this.loading && today === this.displayedDay && error === this.error && rows.length === this.rows.length) {
      const previous = new Set(this.rows);
      if (rows.every(row => previous.has(row))) return;
    }
    this.displayedDay = today;
    // reminderSections sorts and groups in one pass at display time.
    this.rows = rows; this.loading = false;
    this.error = error;
    for (const view of this.views) view.renderReminders();
  }
  update(change: (state: ReminderPreferences) => ReminderPreferences): Promise<boolean> {
    const work = this.writes.then(async () => {
      if (this.stopped) return false;
      const next = readReminderPreferences(change(this.preferences)); await this.save(next);
      const renamed = next.name !== this.preferences.name;
      this.preferences = next;
      if (!this.stopped) {
        const views = [...this.views];
        for (const view of views) {view.renderTitle(); view.renderDatabases();}
        if (renamed) this.onNameChange?.();
        for (const view of renamed ? views : []) {
          if (this.stopped) break;
          if (!this.views.has(view) || view.leaf.view !== view || view.leaf.getViewState().type !== REMINDERS_VIEW) continue;
          try {await view.leaf.setViewState({...view.leaf.getViewState(), active: false});}
          catch (error) {console.error('[Nebula Focus] 提醒事项标签标题暂未刷新', error);}
        }
      }
      return true;
    }).catch(error => {console.error('[Nebula Focus] 提醒事项设置未保存', error); new Notice('提醒事项设置未保存，请重试'); return false;});
    this.writes = work; return work;
  }
  chooseDatabase() {
    if (this.preferences.databases.length >= 24) {new Notice('已添加 24 个数据库，请先移除不需要的视图'); return;}
    new ReminderDatabasePicker(this.plugin, file => {void this.update(state => ({...state, databases: [...state.databases, file.path]}));}, this.preferences.databases).open();
  }
  async openReminder(row: Reminder, source: HTMLElement, event: MouseEvent) {
    const file = this.app.vault.getFileByPath(row.path); if (!file) return;
    const leaf = await this.navigation.openFileFromElement(file, source, event);
    if (row.line !== undefined && leaf?.getViewState().state?.file === row.path) leaf.setEphemeralState({line: row.line, focus: true});
  }
  onunload() {this.stopped = true; this.generation++; window.clearTimeout(this.timer); this.cache.clear();}
}

export class RemindersView extends ItemView {
  private expanded = new Map<string, boolean>();
  private list?: HTMLElement;
  private databases?: HTMLElement;
  private databaseComponent?: Component;
  private databaseSignature = '';
  private titleEl?: HTMLElement;
  private titleInput?: HTMLInputElement;
  private pendingCount?: HTMLElement;
  constructor(leaf: WorkspaceLeaf, readonly host: RemindersController) {super(leaf);}
  getViewType() {return REMINDERS_VIEW;}
  getDisplayText() {return this.host.displayName;}
  getIcon() {return 'list-todo';}
  onPaneMenu(menu: Menu, source: string) {
    super.onPaneMenu(menu, source);
    if (Platform.isPhone) menu.addItem(item => item.setTitle('重命名提醒事项').setIcon('pencil').onClick(() => this.beginRename()));
  }
  private detachBase(path: string) {
    void this.host.update(state => ({...state, databases: state.databases.filter(item => item !== path)}));
  }
  private databaseMenu(event: MouseEvent) {
    const menu = new Menu();
    menu.addItem(item => item.setTitle('添加数据库').setIcon('plus').onClick(() => this.host.chooseDatabase()));
    for (const path of this.host.preferences.databases) {
      const name = this.app.vault.getFileByPath(path)?.basename ?? path;
      menu.addItem(item => item.setTitle(`移除引用 · ${name}`).setIcon('unlink').onClick(() => this.detachBase(path)));
    }
    menu.showAtMouseEvent(event);
  }
  async onOpen() {
    this.databaseSignature = '';
    this.titleInput = undefined;
    this.contentEl.classList.add('nf-reminders'); this.contentEl.replaceChildren(); this.host.views.add(this);
    const header = this.contentEl.createDiv({cls: 'nf-reminders-header'});
    this.titleEl = header.createEl('h1', {text: this.host.displayName, attr: {tabindex: '0', role: 'button', 'aria-label': '重命名提醒事项'}});
    this.titleEl.addEventListener('click', () => this.beginRename());
    this.titleEl.addEventListener('keydown', event => {
      if (event.target === this.titleEl && (event.key === 'Enter' || event.key === ' ')) {event.preventDefault(); this.beginRename();}
    });
    if (Platform.isPhone) {
      // The phone navigation bar already displays the editable page title.
      const toggle = header.createEl('button', {cls: 'nf-reminders-toggle', attr: {'aria-expanded': 'true'}});
      toggle.createSpan({text: '待处理'});
      this.pendingCount = toggle.createSpan({cls: 'nf-reminders-total'});
      setIcon(toggle.createSpan(), 'chevron-down');
      toggle.addEventListener('click', () => {
        if (!this.list) return;
        this.list.hidden = !this.list.hidden;
        toggle.setAttribute('aria-expanded', String(!this.list.hidden));
      });
      const manage = header.createEl('button', {cls: 'nf-reminders-manage', attr: {'aria-label': '管理数据库', 'aria-haspopup': 'menu'}});
      setIcon(manage.createSpan(), 'table-2');
      manage.createSpan({text: '数据库'});
      setIcon(manage.createSpan(), 'chevron-down');
      manage.addEventListener('click', event => this.databaseMenu(event));
    } else {
      header.createEl('button', {text: '添加数据库'}).addEventListener('click', () => this.host.chooseDatabase());
      this.contentEl.createEl('p', {cls: 'nf-reminders-description', text: '来自笔记中的未完成任务与截止日期。点开来源继续处理。'});
    }
    this.list = this.contentEl.createDiv({cls: 'nf-reminders-list'});
    this.databases = this.contentEl.createDiv({cls: 'nf-reminder-databases'});
    this.renderReminders(); this.renderDatabases(); this.host.requestRefresh();
  }
  renderTitle() {if (this.titleEl && !this.titleInput) this.titleEl.textContent = this.host.displayName;}
  beginRename() {
    if (!this.titleEl || this.titleInput) return;
    this.titleEl.replaceChildren();
    const input = this.titleEl.createEl('input', {cls: 'nf-reminders-title-input', attr: {'aria-label': '提醒事项名称', maxlength: '80'}});
    this.titleInput = input; input.value = this.host.displayName;
    let finished = false, composing = false, blurredDuringComposition = false;
    const finish = (commit: boolean) => {
      if (finished || composing || this.titleInput !== input || !input.isConnected) return;
      finished = true; const value = input.value.trim(); this.titleInput = undefined;
      this.renderTitle();
      if (commit && value && value !== this.host.displayName) void this.host.update(state => ({...state, name: value}));
    };
    input.addEventListener('compositionstart', () => {composing = true;});
    input.addEventListener('compositionend', () => {
      composing = false;
      // iOS may blur the field before delivering the final composition value.
      // Wait until that input turn completes, then commit only if focus stayed
      // away and the same view/editor is still mounted.
      if (blurredDuringComposition) void Promise.resolve().then(() => {
        blurredDuringComposition = false;
        if (input.ownerDocument.activeElement !== input) finish(true);
      });
    });
    input.addEventListener('keydown', event => {
      event.stopPropagation(); if (event.isComposing || composing) return;
      if (event.key === 'Enter' || event.key === 'Escape') {event.preventDefault(); finish(event.key === 'Enter');}
    });
    input.addEventListener('blur', () => {
      if (composing) blurredDuringComposition = true;
      else finish(true);
    }); input.focus(); input.select();
  }
  renderReminders() {
    if (!this.list) return;
    if (this.pendingCount) this.pendingCount.textContent = this.host.loading && !this.host.rows.length ? '…' : String(this.host.rows.length);
    this.list.replaceChildren();
    if (this.host.error) this.list.createEl('p', {cls: 'nf-reminders-description', text: this.host.error});
    if (!this.host.rows.length) {this.list.createEl('p', {cls: 'nf-reminders-empty', text: this.host.loading ? '正在读取提醒…' : '目前没有未完成任务或待处理的截止日期。'}); return;}
    const today = reminderDay();
    for (const group of reminderSections(this.host.rows, today)) {
      const section = this.list.createEl('details', {cls: 'nf-reminder-section'});
      section.dataset.section = group.key;
      section.classList.toggle('is-overdue', group.overdue);
      section.open = this.expanded.get(group.key) ?? group.key !== 'undated';
      section.addEventListener('toggle', () => {if (section.isConnected) this.expanded.set(group.key, section.open);});
      const heading = section.createEl('summary');
      heading.createSpan({cls: 'nf-reminder-section-label', text: group.label});
      if (group.dateLabel) heading.createSpan({cls: 'nf-reminder-section-date', text: group.dateLabel});
      heading.createSpan({cls: 'nf-reminder-count', text: String(group.rows.length), attr: {'aria-label': `${group.rows.length} 项`}});
      for (const row of group.rows) {
        const button = section.createEl('button', {cls: 'nf-reminder-row', attr: {title: row.path}});
        button.classList.toggle('is-overdue', group.overdue);
        const text = button.createSpan({cls: 'nf-reminder-content'});
        text.createSpan({cls: 'nf-reminder-label', text: reminderTitle(row)});
        const meta = text.createSpan({cls: 'nf-reminder-meta'});
        if (group.overdue && row.due) meta.createEl('time', {cls: 'nf-reminder-date', text: formatReminderDate(row.due, today), attr: {datetime: row.due}});
        meta.createSpan({cls: 'nf-reminder-source', text: row.kind === 'task' ? row.source : '页面截止日期'});
        button.addEventListener('click', event => {void this.host.openReminder(row, this.contentEl, event);});
      }
    }
  }
  renderDatabases(force = false) {
    if (!this.databases) return;
    const signature = JSON.stringify(this.host.preferences.databases); if (!force && signature === this.databaseSignature) return;
    this.databaseSignature = signature;
    if (this.databaseComponent) this.removeChild(this.databaseComponent);
    const component = this.addChild(new Component()); this.databaseComponent = component;
    this.databases.replaceChildren();
    for (const path of this.host.preferences.databases) {
      const file = this.app.vault.getFileByPath(path), section = this.databases.createEl('section', {cls: 'nf-reminder-database'});
      const header = section.createDiv({cls: 'nf-reminder-database-header'});
      header.createEl('h2', {text: file?.basename ?? path.split('/').at(-1) ?? path});
      if (!Platform.isPhone) {
        const remove = header.createEl('button', {cls: 'clickable-icon', attr: {'aria-label': '从提醒事项移除此数据库'}}); setIcon(remove, 'x');
        remove.addEventListener('click', () => this.detachBase(path));
      }
      const embed = section.createDiv({cls: 'nf-reminder-base'});
      if (!file) {embed.textContent = '找不到原数据库；移除此引用不会删除记录。'; continue;}
      if (Platform.isPhone) {
        // The embed can mount after MarkdownRenderer resolves, or replace
        // its toolbar on a view switch. Ignore edits inside the grid.
        const syncHeading = () => {
          const button = embed.querySelector('.bases-header .bases-toolbar-views-menu .text-icon-button');
          const name = (button?.querySelector('.text-button-label') ?? button)?.textContent?.trim();
          header.hidden = name === file.basename;
        };
        const observer = new MutationObserver(records => {
          if (records.some(record => !record.target.parentElement?.closest('.bases-tbody, .bases-cards-container'))) syncHeading();
        });
        observer.observe(embed, {subtree: true, childList: true, characterData: true});
        component.register(() => observer.disconnect());
      }
      void MarkdownRenderer.render(this.app, `![[${path}]]`, embed, path, component).catch(() => {
        if (embed.isConnected) embed.textContent = '数据库暂时无法显示，请从原生文件列表打开检查。';
      });
    }
  }
  async onClose() {
    this.host.views.delete(this);
    this.titleInput = undefined; this.titleEl = undefined; this.pendingCount = undefined;
    if (this.databaseComponent) this.removeChild(this.databaseComponent);
    this.databaseComponent = undefined; this.contentEl.replaceChildren();
  }
}
class ReminderDatabasePicker extends FuzzySuggestModal<TFile> {
  constructor(plugin: Plugin, private choose: (file: TFile) => void, private included: string[]) {
    super(plugin.app); this.setPlaceholder('选择已有数据库');
  }
  getItems() {return this.app.vault.getFiles().filter(file => file.extension === 'base' && !this.included.includes(file.path) && readReminderPreferences({databases: [file.path]}).databases.length);}
  getItemText(file: TFile) {return `${file.basename} — ${file.path}`;}
  onChooseItem(file: TFile) {this.choose(file);}
}
