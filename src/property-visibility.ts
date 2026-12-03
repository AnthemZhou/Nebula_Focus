import {Menu, Notice, parseYaml, type App, type TFile} from 'obsidian';
import {parseRecordLayouts, RECORD_LAYOUT_FILE, validVisibility, type VisibilityMap, type VisibilityMode} from './record-layout';
import {recordFilter} from './record-rules';
import {callable, nativeElement, record} from './native-presentation';

const modes: Record<VisibilityMode, string> = {shown: '始终显示', folded: '折叠时隐藏', hidden: '始终隐藏'};
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const join = (folder: string, name: string) => folder ? `${folder}/${name}` : name;
function parents(path: string): string[] {
  const parts = path.split('/');
  return parts.map((_, index) => parts.slice(0, -1 - index).join('/'));
}
type Scope = {scope?: string; path?: string; values: VisibilityMap};
const keyFor = (map: VisibilityMap, key: string) => Object.keys(map).find(k => k.toLowerCase() === key.toLowerCase());
function setMode(current: VisibilityMap, key: string, mode: VisibilityMode): VisibilityMap {
  const previous = keyFor(current, key);
  return {...current, [previous ?? key]: mode};
}
function config(text: string) {
  const parsed = parseRecordLayouts(text);
  if (!parsed) throw Error('记录布局配置无效，无法更新属性显示设置');
  return parsed;
}
function readInline(layout: unknown): VisibilityMap {
  if (layout == null) return {};
  if (!object(layout) || Object.hasOwn(layout, 'propertyVisibility') && !validVisibility(layout.propertyVisibility)) {
    throw Error('页面的 nf_record_layout 配置无效');
  }
  return validVisibility(layout.propertyVisibility) ? layout.propertyVisibility : {};
}

export class VisibilityStore {
  private cache = new Map<string, Promise<ReturnType<typeof config>>>();
  private nativeFolders?: Promise<string[]>;
  private writes: Promise<void> = Promise.resolve();

  constructor(private app: App) {}

  invalidate(path: string) {
    this.cache.delete(path);
    if (path.endsWith('.base')) this.nativeFolders = undefined;
  }

  private cached(file: TFile) {
    let read = this.cache.get(file.path);
    if (!read) {
      read = this.app.vault.cachedRead(file).then(config);
      this.cache.set(file.path, read);
    }
    return read;
  }

  // Reading a note never scans its Bases. Look for folder ownership on the first explicit save.
  private async findFolders(): Promise<string[]> {
    const found = new Set<string>();
    for (const base of this.app.vault.getFiles().filter(file => file.extension === 'base')) {
      const text = await this.app.vault.cachedRead(base);
      let parsed: unknown;
      try {parsed = parseYaml(text) as unknown;} catch {continue;}
      if (!object(parsed) || !Array.isArray(parsed.views)) continue;
      for (const view of parsed.views) {
        if (!object(view)) continue;
        const filter = recordFilter([parsed.filters, view.filters]);
        const declared = object(view.nebulaRecords) ? view.nebulaRecords.folder : undefined;
        const isFolderView = !filter.unsupported.length && !filter.properties.size && !filter.scope.exactPath;
        const folder = typeof declared === 'string' ? declared : isFolderView ? filter.scope.folder : undefined;
        if (folder && !folder.split('/').some(part => !part || part === '..' || part === '.')) found.add(folder);
      }
    }
    return [...found].sort((a, b) => b.length - a.length);
  }

  async scope(file: TFile, creating = false): Promise<Scope> {
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const source: unknown = frontmatter?.nf_source_collection;
    const collection = typeof source === 'string' ? source : null;
    const directories = parents(file.path);
    const keys = collection ? [`collection:${collection}`] : directories.filter(Boolean).map(folder => `folder:${folder}`);
    let nearest: string | undefined;
    let workspace: string | undefined;
    for (const folder of directories) {
      const path = join(folder, RECORD_LAYOUT_FILE);
      const sidecar = this.app.vault.getFileByPath(path);
      if (!workspace && this.app.vault.getFileByPath(join(folder, 'nebula-notion-rules.json'))) workspace = path;
      if (!sidecar) continue;
      const parsed = await this.cached(sidecar);
      for (const key of keys) {
        if (parsed.propertyVisibility && Object.hasOwn(parsed.propertyVisibility, key)) {
          return {path, scope: key, values: parsed.propertyVisibility[key]};
        }
      }
      if (collection && Object.hasOwn(parsed.profiles, collection)) {
        nearest ??= path;
        const values = parsed.profiles[collection].propertyVisibility;
        if (values) return {path, scope: keys[0], values};
      }
    }
    if (collection) return {scope: keys[0], path: nearest ?? workspace ?? RECORD_LAYOUT_FILE, values: {}};
    if (creating) {
      this.nativeFolders ??= this.findFolders().catch((error: unknown) => {
        this.nativeFolders = undefined;
        throw error;
      });
      const folder = (await this.nativeFolders).find(parent => file.path.startsWith(parent + '/'));
      if (folder) return {scope: `folder:${folder}`, path: join(folder, RECORD_LAYOUT_FILE), values: {}};
    }
    return {values: readInline(frontmatter?.nf_record_layout)};
  }

  save(file: TFile, key: string, mode: VisibilityMode): Promise<void> {
    const write = this.writes.then(async () => {
      if (this.app.vault.getFileByPath(file.path) !== file) throw Error('页面已被移除，请重新打开');
      const scope = await this.scope(file, true);
      if (!scope.scope || !scope.path) {
        await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
          const current = frontmatter.nf_record_layout;
          const propertyVisibility = setMode(readInline(current), key, mode);
          frontmatter.nf_record_layout = {...(object(current) ? current : {}), propertyVisibility};
        });
        return;
      }
      const {scope: id, path} = scope;
      const update = (text: string) => {
        const parsed = config(text);
        const allRules = parsed.propertyVisibility ?? {};
        parsed.propertyVisibility = {...allRules, [id]: setMode(allRules[id] ?? scope.values, key, mode)};
        const next = JSON.stringify(parsed, null, 2) + '\n';
        config(next);
        return next;
      };
      let target = this.app.vault.getFileByPath(path);
      if (!target) {
        try {
          await this.app.vault.create(path, update('{"version":1,"profiles":{}}'));
          this.invalidate(path);
          return;
        } catch (error) {
          target = this.app.vault.getFileByPath(path);
          if (!target) throw error;
        }
      }
      await this.app.vault.process(target, update);
      this.invalidate(path);
    });
    this.writes = write.catch(() => {});
    return write;
  }
}

type Panel = {
  file: TFile;
  token: number;
  values: VisibilityMap;
  expanded: boolean;
  hiddenNames: string[];
  context: (event: MouseEvent) => void;
  footer?: HTMLElement;
  folded?: HTMLButtonElement;
  restore?: HTMLButtonElement;
};
export class PropertyVisibility {
  readonly store: VisibilityStore;
  private panels = new Map<HTMLElement, Panel>();

  constructor(app: App, private refresh: () => void) {
    this.store = new VisibilityStore(app);
  }

  private load(node: HTMLElement, panel: Panel) {
    const token = ++panel.token;
    void this.store.scope(panel.file).then(scope => {
      if (this.panels.get(node) !== panel || panel.token !== token) return;
      panel.values = scope.values;
      this.refresh();
    }).catch(() => { /* Writing revalidates the source and reports any layout error to the user. */ });
  }

  changed(path: string) {
    this.store.invalidate(path);
    const shared = path.endsWith('/' + RECORD_LAYOUT_FILE) || path === RECORD_LAYOUT_FILE;
    for (const [node, panel] of this.panels) {
      if (shared || panel.file.path === path) this.load(node, panel);
    }
  }

  private change(panel: Panel, key: string, mode: VisibilityMode) {
    void this.store.save(panel.file, key, mode).then(() => {
      for (const [node, current] of this.panels) this.load(node, current);
    }).catch((error: unknown) => {
      new Notice(error instanceof Error ? error.message : '无法保存属性显示设置');
    });
  }

  private choices(menu: Menu, panel: Panel, key: string) {
    const stored = keyFor(panel.values, key);
    const selected = stored ? panel.values[stored] : 'shown';
    for (const [mode, label] of Object.entries(modes) as [VisibilityMode, string][]) {
      menu.addItem(item => item.setTitle(label).setChecked(selected === mode).onClick(() => this.change(panel, key, mode)));
    }
  }

  private menuAt(node: HTMLElement, menu: Menu) {
    const rect = node.getBoundingClientRect();
    menu.showAtPosition({x: rect.left, y: rect.bottom}, node.ownerDocument);
  }

  private addMenu(menu: Menu, key: string, panel: Panel, label: HTMLElement) {
    menu.addItem(item => {
      item.setSection('action').setTitle('属性是否可见').setIcon('eye');
      // Obsidian's desktop menus can expose a native submenu. Older hosts open the same choices in a separate menu.
      if (record(item) && callable(item.setSubmenu)) {
        const submenu = item.setSubmenu();
        if (submenu instanceof Menu) {
          this.choices(submenu, panel, key);
          return;
        }
      }
      item.onClick(() => {
        const choices = new Menu();
        this.choices(choices, panel, key);
        this.menuAt(label, choices);
      });
    });
  }

  private property(event: MouseEvent) {
    if (!nativeElement(event.target)) return;
    const label = event.target.closest<HTMLElement>('.metadata-property-key');
    const row = label?.closest<HTMLElement>('.metadata-property[data-property-key]');
    const node = row?.closest<HTMLElement>('.metadata-container');
    const panel = node && this.panels.get(node);
    if (!label || !row || !panel) return;
    // data-property-key is lowercased by Obsidian; the input retains the author's spelling.
    const input = label.querySelector<HTMLInputElement>('.metadata-property-key-input')?.value;
    const key = input?.toLowerCase() === row.dataset.propertyKey ? input : row.dataset.propertyKey;
    if (!key || key === 'nf_record_layout') return;
    return {label, key, panel};
  }

  installMenu(): () => void {
    const augment = (menu: Menu, event: MouseEvent) => {
      const context = this.property(event);
      if (context) this.addMenu(menu, context.key, context.panel, context.label);
    };
    const method: unknown = Object.getOwnPropertyDescriptor(Menu.prototype, 'showAtMouseEvent')?.value;
    if (!callable(method)) return () => {};
    const original = method as (this: Menu, event: MouseEvent) => Menu;
    function show(this: Menu, event: MouseEvent) {
      augment(this, event);
      return original.call(this, event);
    }
    Menu.prototype.showAtMouseEvent = show;
    return () => {
      if (Menu.prototype.showAtMouseEvent === show) Menu.prototype.showAtMouseEvent = original;
    };
  }

  private onContext(event: MouseEvent) {
    if (!nativeElement(event.target) || event.target.closest('.metadata-property-icon')) return;
    const context = this.property(event);
    if (!context) return;
    const {label, key, panel} = context;
    const win = label.ownerDocument.defaultView;
    if (!win) return;
    event.preventDefault();
    event.stopPropagation();
    const icon = label.querySelector<HTMLElement>('.metadata-property-icon');
    // Use the host's own type/copy/delete menu for the key input as well as its icon.
    if (icon) {
      const nativeEvent = new win.MouseEvent('contextmenu', {bubbles: true, cancelable: true, view: win, clientX: event.clientX, clientY: event.clientY});
      if (!icon.dispatchEvent(nativeEvent)) return;
    }
    const menu = new Menu();
    this.addMenu(menu, key, panel, label);
    this.menuAt(label, menu);
  }

  private button(node: HTMLElement, panel: Panel, action: (button: HTMLButtonElement) => void) {
    if (!panel.footer) {
      panel.footer = node.createDiv({cls: 'bui-visibility-controls'});
    }
    const button = panel.footer.createEl('button');
    button.type = 'button';
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      action(button);
    });
    return button;
  }

  private manageHidden(button: HTMLButtonElement, panel: Panel) {
    const menu = new Menu();
    for (const name of panel.hiddenNames) {
      menu.addItem(item => item.setTitle(name).setIcon('eye-off').onClick(() => {
        const choices = new Menu();
        this.choices(choices, panel, name);
        this.menuAt(button, choices);
      }));
    }
    this.menuAt(button, menu);
  }

  private panelFor(node: HTMLElement, file: TFile): Panel {
    const previous = this.panels.get(node);
    if (previous?.file === file) return previous;
    if (previous) this.remove(node, previous);
    const panel: Panel = {file, token: 0, values: {}, expanded: false, hiddenNames: [], context: event => this.onContext(event)};
    this.panels.set(node, panel);
    node.addEventListener('contextmenu', panel.context, true);
    this.load(node, panel);
    return panel;
  }

  decorate(node: HTMLElement, file: TFile) {
    const panel = this.panelFor(node, file);
    let folded = 0;
    for (const row of node.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]')) {
      const key = keyFor(panel.values, row.dataset.propertyKey ?? '');
      const mode = key ? panel.values[key] : undefined;
      if (mode === 'folded') folded++;
      if (mode && row.dataset.buiPropertyVisibility !== mode) row.dataset.buiPropertyVisibility = mode;
      if (!mode && row.hasAttribute('data-bui-property-visibility')) row.removeAttribute('data-bui-property-visibility');
    }
    if (!folded) panel.expanded = false;
    node.classList.toggle('bui-properties-expanded', panel.expanded);
    if (folded && !panel.folded) {
      panel.folded = this.button(node, panel, () => {
        panel.expanded = !panel.expanded;
        this.decorate(node, file);
      });
    }
    if (panel.folded) {
      panel.folded.hidden = !folded;
      panel.folded.setAttribute('aria-expanded', String(panel.expanded));
      const text = panel.expanded ? '收起其他属性' : `其他 ${folded} 个属性`;
      if (panel.folded.textContent !== text) panel.folded.textContent = text;
    }

    panel.hiddenNames = Object.keys(panel.values).filter(key => panel.values[key] === 'hidden');
    if (panel.hiddenNames.length && !panel.restore) {
      panel.restore = this.button(node, panel, button => this.manageHidden(button, panel));
    }
    if (panel.restore) {
      panel.restore.hidden = !panel.hiddenNames.length;
      const text = `管理隐藏属性（${panel.hiddenNames.length}）`;
      if (panel.restore.textContent !== text) panel.restore.textContent = text;
    }
    if (panel.footer && !node.contains(panel.footer)) node.append(panel.footer);
    return panel.values;
  }

  private remove(node: HTMLElement, panel: Panel) {
    panel.token++;
    node.removeEventListener('contextmenu', panel.context, true);
    panel.footer?.remove();
    node.classList.remove('bui-properties-expanded');
    for (const row of node.querySelectorAll('[data-bui-property-visibility]')) row.removeAttribute('data-bui-property-visibility');
    this.panels.delete(node);
  }

  prune() {
    for (const [node, panel] of this.panels) if (!node.isConnected) this.remove(node, panel);
  }

  clear() {
    for (const [node, panel] of this.panels) this.remove(node, panel);
  }
}
