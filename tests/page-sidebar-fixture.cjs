const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const {JSDOM} = require('jsdom');
const code = buildSync({entryPoints: ['src/page-sidebar.ts'], bundle: true, platform: 'node', format: 'cjs', external: ['obsidian'], write: false}).outputFiles[0].text;

function fixture(initial, initialEnabled = true, options = {}) {
  const dom = new JSDOM('<!doctype html><body></body>'), win = dom.window, doc = win.document;
  win.HTMLElement.prototype.createEl = function(tag, options = {}) {
    const el = doc.createElement(tag);
    if (options.cls) el.className = options.cls;
    if (options.text) el.textContent = options.text;
    for (const [key, value] of Object.entries(options.attr || {})) el.setAttribute(key, value);
    for (const key of ['type', 'placeholder']) if (options[key]) el[key] = options[key];
    this.append(el); return el;
  };
  win.HTMLElement.prototype.createDiv = function(options) {return this.createEl('div', options);};
  win.HTMLElement.prototype.createSpan = function(options) {return this.createEl('span', options);};
  doc.win = win;
  win.createFragment = () => doc.createDocumentFragment();
  win.DocumentFragment.prototype.createEl = win.HTMLElement.prototype.createEl;
  win.DocumentFragment.prototype.createDiv = win.HTMLElement.prototype.createDiv;
  class Component {registerEvent() {}}
  class TFile {constructor(path) {this.path = path; this.name = path.split('/').pop(); this.extension = path.split('.').pop(); this.basename = this.name.slice(0, -(this.extension.length + 1));}}
  class TFolder {constructor(path, children) {this.path = path; this.name = path.split('/').pop(); this.children = children; for (const child of children) child.parent = this;}}
  const root = new TFolder('/', [new TFile('Home.md'), new TFolder('Home', [new TFile('Home/Child.md')]), new TFile('Alpha.md'), new TFile('Zebra.md')]);
  let active = 'Home.md', failSave = false, activeType = 'markdown', collapsed = 0, failOpen = false, sidebarFocused = false;
  const platform = {isMobileApp: !!options.mobile, isPhone: !!options.mobile};
  const writes = [], opens = [], notices = [], menus = [], commands = [], created = [], modals = [], settingTabs = [], layoutReady = [];
  const contents = new Map(), metadata = new Map(), disk = new Map([['.obsidian/core-plugins.json', JSON.stringify({bookmarks: true})]]), reads = [];
  const events = () => {
    const listeners = new Set();
    return {on(name, callback) {const ref = {name, callback}; listeners.add(ref); return ref;},
      offref(ref) {listeners.delete(ref);},
      trigger(name, ...args) {for (const ref of [...listeners]) if (ref.name === name) ref.callback(...args);},
      count: () => listeners.size};
  };
  const vaultEvents = events(), metadataEvents = events(), workspaceEvents = events();
  let readBody = file => contents.get(file.path) ?? '';
  const leaves = [], revealed = [], viewStates = []; let switchHook;
  const addLeaf = (type, currentView, state = {type, state: {}}) => {
    const leaf = {view: currentView ?? {getViewType: () => type}, state,
      getViewState() {return this.state;}, getContainer: () => app.workspace.rootSplit, getRoot: () => app.workspace.leftSplit,
      async setViewState(next) {
        viewStates.push({leaf: this, state: next}); await switchHook?.(this, next);
        await this.view.onClose?.(); this.state = next;
        this.view = next.type === 'nebula-pages' ? new module.exports.PageSidebarView(this, sidebar) : {getViewType: () => next.type};
        await this.view.onOpen?.();
      }};
    if (currentView) currentView.leaf = leaf; leaves.push(leaf); return leaf;
  };
  const find = (path, node = root) => node.path === path ? node : node.children?.map(child => find(path, child)).find(Boolean);
  class View extends Component {constructor(leaf, type) {super(); this.leaf = leaf; this.type = type;} getViewType() {return this.type;}}
  class FileView extends View {constructor(file, leaf) {super(leaf, 'markdown'); this.file = file;}}
  const contentLeaf = {getContainer: () => app.workspace.rootSplit, getRoot: () => app.workspace.rootSplit,
    get view() {return activeType === 'markdown' ? new FileView(find(active), this) : new View(this, activeType);}};
  const app = {metadataCache: {...metadataEvents, getFileCache: file => metadata.get(file.path) ?? {}},
    vault: {...vaultEvents, configDir: '.obsidian', getRoot: () => root, getName: () => '测试库', getAbstractFileByPath: path => find(path),
    getFileByPath(path) {const entry = find(path); return entry instanceof TFile ? entry : null;},
    async cachedRead(file) {reads.push(file.path); return readBody(file);},
    adapter: {async exists(path) {return disk.has(path);}, async read(path) {reads.push(path); if (!disk.has(path)) throw new Error('ENOENT'); return disk.get(path);}},
    async createFolder(path) {created.push({folder: path}); const parent = find(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/'); const folder = new TFolder(path, []); folder.parent = parent; parent.children.push(folder); return folder;},
    async create(path, content) {created.push({file: path, content}); const file = new TFile(path); const parent = find(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/'); file.parent = parent; parent.children.push(file); return file;}},
    workspace: {...workspaceEvents, rootSplit: {}, onLayoutReady(fn) {layoutReady.push(fn);}, getActiveFile: () => find(active),
      getActiveViewOfType(Type) {const current = sidebarFocused ? view : contentLeaf.view; return current instanceof Type ? current : null;},
      getMostRecentLeaf: () => contentLeaf, leftSplit: {collapse() {collapsed++;}},
      getLeavesOfType: type => leaves.filter(leaf => leaf.view.getViewType() === type),
      iterateAllLeaves: callback => leaves.forEach(callback), getLeftLeaf: split => split ? addLeaf('empty') : leaves[0] ?? addLeaf('empty'),
      revealLeaf: async leaf => {revealed.push(leaf);},
      getLeaf: mode => ({async openFile(file, state) {if (failOpen) throw new Error('cannot open'); opens.push({path: file.path, mode, ...(state ? {state} : {})}); active = file.path; activeType = 'markdown'; sidebarFocused = false;}})}};
  class ItemView extends View {constructor(leaf) {super(leaf); this.app = app; this.contentEl = doc.createElement('div'); doc.body.append(this.contentEl);}}
  class Modal {
    constructor() {
      this.app = app; this.containerEl = doc.createElement('div'); this.containerEl.className = 'modal-container';
      this.containerEl.createDiv({cls: 'modal-bg'}); this.modalEl = this.containerEl.createDiv({cls: 'modal'});
      this.contentEl = this.modalEl.createDiv({cls: 'modal-content'}); doc.body.append(this.containerEl); modals.push(this);
    }
    setTitle(title) {this.title = title;}
    onOpen() {}
    onClose() {}
    open() {this.closed = false; this.onOpen();}
    close() {if (this.closed) return; this.closed = true; this.onClose(); this.containerEl.remove();}
  }
  class Menu {constructor() {menus.push(this); this.items = [];} setUseNativeMenu() {return this;} addItem(fn) {const item = {setTitle(title) {this.title = title; return this;}, setIcon() {return this;}, setChecked() {return this;}, setDisabled(disabled) {this.disabled = disabled; return this;}, onClick(fn) {this.click = fn; return this;}}; fn(item); this.items.push(item); return this;} addSeparator() {} showAtPosition() {}}
  const obsidian = {PluginSettingTab: class {constructor(app) {this.app = app;} update() {}}, Platform: platform, Component, View, ItemView, FileView, MarkdownView: FileView, TFile, TFolder, Modal, Menu, Notice: class {constructor(value) {notices.push(value);} hide() {this.hidden = true;}}, setIcon: (el, icon) => {el.dataset.icon = icon;},
    parseYaml:require('yaml').parse,
    getFrontMatterInfo: raw => ({contentStart: /^---\r?\n[\s\S]*?\n---(?:\r?\n|$)/.exec(raw)?.[0].length ?? 0}),
    normalizePath: path => path.replace(/\\/g, '/').replace(/\/+$/, ''),
    getAllTags: cache => [...(cache.tags ?? []).map(item => item.tag), ...(cache.frontmatter?.tags ?? []).map(tag => '#' + tag.replace(/^#/, ''))]};
  const module = {exports: {}};
  new Function('module', 'exports', 'require', 'window', 'console', code)(module, module.exports, name => {assert.equal(name, 'obsidian'); return obsidian;}, win, {error() {}});
  const ribbonIcon = doc.createElement('div');
  const plugin = {app, registerView() {}, addCommand(command) {commands.push(command);}, addRibbonIcon() {return ribbonIcon;}, addSettingTab(tab) {settingTabs.push(tab);}};
  const sidebar = new module.exports.PageSidebar(plugin, initial, async value => {if (failSave) throw new Error('disk full'); writes.push(JSON.parse(JSON.stringify(value)));}, initialEnabled);
  const view = new module.exports.PageSidebarView({getContainer: () => app.workspace.rootSplit, getRoot: () => app.workspace.leftSplit}, sidebar);
  const click = (el, options = {}) => el.dispatchEvent(new win.MouseEvent('click', {bubbles: true, cancelable: true, ...options}));
  const key = (el, name, options = {}) => el.dispatchEvent(new win.KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true, ...options}));
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {dom, doc, win, root, sidebar, view, writes, opens, notices, menus, commands, created, modals, settingTabs, layoutReady, ribbonIcon, find, click, key, settle,
    leaves, revealed, viewStates, addLeaf, app, contents, metadata, disk, reads, setReadBody: reader => {readBody = reader;}, setSwitchHook: hook => {switchHook = hook;},
    collapsed: () => collapsed, platform, setActive: path => {active = path; activeType = 'markdown'; sidebarFocused = false;}, setActiveType: type => {activeType = type; sidebarFocused = false;}, focusSidebar: () => {sidebarFocused = true;}, failOpen: () => {failOpen = true;},
    menuAction(label) {
      if (!platform.isPhone) return menus.at(-1).items.find(item=>item.title===label).click();
      const sheet=modals.at(-1);
      assert.ok(sheet.modalEl.classList.contains('bui-sidebar-action-sheet'),'expected the mobile action sheet');
      const action=[...sheet.contentEl.querySelectorAll('button')].find(item=>item.getAttribute('aria-label')===label);
      assert.ok(action && !action.disabled, 'expected available action '+label);
      action.click();
      assert.equal(sheet.closed,true);
      return this.settle();
    },
    row: id => [...doc.querySelectorAll('.bui-page-row')].find(row => row.dataset.id === id),
    failSave() {failSave = true;}, restoreSave() {failSave = false;}, close() {for (const current of [...sidebar.views]) current.onClose(); view.onClose(); sidebar.onunload(); win.close();}};
}

module.exports = {fixture};
