import {App, Modal, Platform, TFile, TFolder, getAllTags, getFrontMatterInfo, normalizePath, setIcon} from 'obsidian';
import type {PageNode} from './page-tree';
import {SidebarCatalog, pageLocation, pageParents, readableName, type SearchScope} from './sidebar-catalog';

interface SidebarSearchActions {
  query: string;
  scope?: SearchScope;
  pages(scoped: boolean): PageNode[];
  recent?(): string[];
  changed(query: string): void;
  openPage(node: PageNode, subpath?: string): Promise<boolean>;
  closed(): void;
}

type SearchMode = '直接搜索' | '标签' | '书签' | '文件列表';
interface SearchResults {
  key: string;
  element: HTMLElement;
  scrollTop: number;
  retry: boolean;
  timer?: number;
  observers?: IntersectionObserver[];
}
const safePath = (path: string) => !path.split('/').some(part => part.startsWith('.')) && path !== 'Nebula Views' && !path.startsWith('Nebula Views/');
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** All four modes stay inside this modal; the caller's sidebar is never replaced. */
export class SidebarSearchModal extends Modal {
  private input!: HTMLInputElement;
  private clearInput?: HTMLButtonElement;
  private results!: HTMLElement;
  private composing = false;
  private choosing = false;
  private stopped = false;
  private opening = false;
  private mode: SearchMode = '直接搜索';
  private modes = new Map<SearchMode, HTMLButtonElement>();
  private folder = '';
  private tag?: string;
  private tagIndex?: {tags: Map<string, Set<PageNode>>; pending: number};
  private cachedResults = new Map<string, SearchResults>();
  private activeResults?: SearchResults;
  private cachedQuery?: string;
  private catalog?: SidebarCatalog;
  private searchScope?: SearchScope;
  private cacheDirty = false;
  private sourceListeners: (() => void)[] = [];
  private publishedQuery = '';
  private renderedKey?: string;
  private cancelResultTouch?: () => void;
  private dismissOutside = (event: PointerEvent) => {
    const target = event.target as HTMLElement | null;
    if (!this.stopped && (target === this.containerEl || target?.classList?.contains('modal-bg'))) this.close();
  };
  constructor(app: App, private actions: SidebarSearchActions) {
    super(app);
    this.searchScope = actions.scope;
  }
  onOpen() {
    this.stopped = false;
    this.setTitle('搜索');
    this.modalEl.classList.add('bui-sidebar-search-modal');
    this.modalEl.setAttribute('aria-label', '搜索');
    this.containerEl.addEventListener('pointerdown', this.dismissOutside);
    this.contentEl.replaceChildren();
    const header = this.contentEl.createDiv({cls: 'bui-sidebar-search-header'});
    const field = header.createDiv({cls: 'bui-sidebar-search-field'});
    setIcon(field.createSpan({cls: 'bui-sidebar-search-icon', attr: {'aria-hidden': 'true'}}), 'search');
    this.input = field.createEl('input', {cls: 'bui-sidebar-search-input', type: 'search', placeholder: '搜索页面…',
      attr: {'aria-label': '搜索页面', autocomplete: 'off'}});
    this.input.value = this.actions.query;
    this.publishedQuery = this.input.value;
    this.renderedKey = undefined;
    const changed = () => {this.cacheDirty = true; this.catalog = undefined; this.tagIndex = undefined;};
    for (const ref of [this.app.vault.on('create', changed), this.app.vault.on('modify', changed),
      this.app.vault.on('delete', changed), this.app.vault.on('rename', changed)]) {
      this.sourceListeners.push(() => this.app.vault.offref(ref));
    }
    const metadata = this.app.metadataCache.on('changed', changed);
    this.sourceListeners.push(() => this.app.metadataCache.offref(metadata));
    if (Platform.isPhone) {
      this.clearInput = field.createEl('button', {cls: 'bui-sidebar-search-clear', attr: {'aria-label': '清空搜索', type: 'button'}});
      setIcon(this.clearInput, 'circle-x');
      this.clearInput.addEventListener('pointerdown', event => event.preventDefault());
      this.clearInput.addEventListener('click', () => {
        this.composing = false; this.input.value = ''; this.update(); this.input.focus();
      });
      const close = header.createEl('button', {cls: 'bui-sidebar-search-close', attr: {'aria-label': '关闭搜索', type: 'button'}});
      setIcon(close, 'x');
      close.addEventListener('click', event => {event.stopPropagation(); this.close();});
    }
    this.results = this.contentEl.createDiv({cls: 'bui-sidebar-search-results', attr: {role: 'region', 'aria-label': '搜索结果'}});
    this.results.addEventListener('scroll', () => this.cancelResultTouch?.(), {capture: true, passive: true});
    const modes = this.contentEl.createDiv({cls: 'bui-sidebar-search-modes', attr: {role: 'group', 'aria-label': '搜索范围'}});
    for (const mode of ['直接搜索', '标签', '书签', '文件列表'] as const) {
      const button = modes.createEl('button', {attr: {type: 'button','aria-pressed': String(mode === this.mode)}});
      // Hide only the redundant word in a narrow drawer. Keep the same
      // accessible name when the user changes text size or rotates the device.
      if (mode === '直接搜索' || mode === '文件列表') {
        const prefix = mode === '直接搜索';
        button.setAttribute('aria-label',mode);
        if (!prefix) button.append('文件');
        button.createSpan({cls:'bui-search-optional',text:prefix ? '直接' : '列表'});
        if (prefix) button.append('搜索');
      } else button.append(mode);
      this.modes.set(mode, button);
      // A category changes the results, not the input's focus. In particular,
      // do not focus the input afterwards: a dismissed keyboard must stay so.
      button.addEventListener('pointerdown', event => {if (event.button === 0) event.preventDefault();});
      button.addEventListener('mousedown', event => {if (event.button === 0) event.preventDefault();});
      button.addEventListener('click', () => {
        if (this.stopped) return;
        this.composing = false; this.mode = mode;
        // Retry unavailable sources, but a normal category tap reuses results.
        const key = this.resultsKey(), previous = this.cachedResults.get(key);
        if (previous?.retry) {this.discardResults(previous); this.renderedKey = undefined;}
        this.update();
      });
    }
    // Match visual and keyboard order on phones: categories, results, then the
    // search field immediately above the software keyboard. Desktop stays put.
    if (Platform.isPhone) this.contentEl.replaceChildren(modes, this.results, header);
    this.input.addEventListener('compositionstart', () => {this.composing = true;});
    this.input.addEventListener('compositionend', () => {this.composing = false; this.update(!this.choosing);});
    this.input.addEventListener('input', () => {if (!this.composing) this.update(!this.choosing);});
    const beginChoice = (event: Event) => {
      this.choosing = !!(event.target as HTMLElement | null)?.closest?.('button');
    };
    this.contentEl.addEventListener('pointerdown', event => {
      beginChoice(event);
      // Keep the keyboard/layout stable until the pressed result's click has
      // opened it. Cancelling pointer focus does not cancel touch scrolling.
      if (event.button === 0 && this.choosing && this.input === this.contentEl.ownerDocument.activeElement) event.preventDefault();
    });
    this.contentEl.addEventListener('touchstart', beginChoice, {passive: true});
    this.contentEl.addEventListener('mousedown', event => {
      if (event.button === 0 && (event.target as HTMLElement | null)?.closest?.('button') &&
          this.input === this.contentEl.ownerDocument.activeElement) event.preventDefault();
    });
    this.input.addEventListener('blur', event => {
      this.composing = false;
      // Do not replace a result between its pointerdown/focus and click.
      // The explicit action below commits the query and completes that choice.
      const button = (event.relatedTarget as HTMLElement | null)?.closest?.('button');
      this.update(!this.choosing && !button);
    });
    const finishChoice = () => {
      this.cancelResultTouch?.(); this.cancelResultTouch = undefined;
      this.choosing = false;
      if (!this.stopped && !this.composing) this.update();
    };
    this.contentEl.addEventListener('click', finishChoice);
    this.contentEl.addEventListener('pointercancel', finishChoice);
    this.contentEl.addEventListener('touchcancel', finishChoice);
    this.contentEl.addEventListener('keydown', event => {
      if (this.composing || event.isComposing) {
        if (event.key === 'Enter' || event.key === 'Escape') event.stopPropagation();
        return;
      }
      this.navigateResults(event);
    });
    this.render(); this.input.focus();
  }
  private navigateResults(event: KeyboardEvent) {
    if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); this.close(); return;}
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (target === this.input && event.key === 'Enter') {
      event.preventDefault();
      this.results.querySelector<HTMLButtonElement>('button.bui-sidebar-search-result')?.click();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    if (target === this.input ? ['Home', 'End'].includes(event.key) : !this.results.contains(target)) return;
    const items = [...this.results.querySelectorAll<HTMLElement>('.bui-sidebar-search-result, .bui-sidebar-search-more')];
    if (!items.length) return;
    const current = items.indexOf(target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowUp' ? (current < 0 ? items.length - 1 : current - 1) : current + 1;
    event.preventDefault(); event.stopPropagation();
    (items[next] ?? this.input).focus();
  }
  private update(render = true) {
    if (this.input.value !== this.publishedQuery) {
      this.publishedQuery = this.input.value;
      this.actions.changed(this.input.value);
    }
    if (render) this.render();
  }
  private resultsKey() {
    return JSON.stringify([this.mode, this.input.value.trim().toLocaleLowerCase(),
      this.mode === '文件列表' ? this.folder : '', this.mode === '标签' ? this.tag : '',
      this.mode === '直接搜索' ? this.searchScope : undefined]);
  }
  private get pane() {return this.activeResults!.element;}
  private isLive(entry: SearchResults) {return !this.stopped && !this.cacheDirty && this.cachedResults.get(entry.key) === entry;}
  private discardResults(entry: SearchResults) {
    if (entry.timer !== undefined) this.contentEl.ownerDocument.defaultView?.clearTimeout(entry.timer);
    for (const observer of entry.observers ?? []) observer.disconnect();
    this.cachedResults.delete(entry.key);
  }
  private searchCatalog() {
    // Reuse the full, sorted tree across keystrokes, but never after vault
    // changes or across modal sessions. Sidebar-hidden notes remain searchable.
    return this.catalog ??= new SidebarCatalog(
      this.actions.pages(!!this.searchScope).filter(node => this.safePath(node.id) && (!node.filePath || this.safePath(node.filePath))),
      node => {
        const file = node.filePath && this.app.vault.getFileByPath(node.filePath);
        return file ? this.app.metadataCache.getFileCache(file)?.frontmatter?.aliases : undefined;
      });
  }
  private clearResults() {
    for (const entry of this.cachedResults.values()) this.discardResults(entry);
    this.activeResults = undefined; this.renderedKey = undefined;
  }
  private render() {
    if (this.stopped || this.opening) return;
    if (this.clearInput) this.clearInput.hidden = !this.input.value;
    const query = this.input.value.trim().toLocaleLowerCase();
    if (this.cachedQuery !== query || this.cacheDirty) {
      this.clearResults(); this.cachedQuery = query; this.cacheDirty = false;
    }
    const key = this.resultsKey();
    // Focus/keyboard events can finalize IME input, but an unchanged query
    // must retain its result nodes and any in-flight full-text search.
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    if (this.activeResults) this.activeResults.scrollTop = this.results.scrollTop;
    for (const [mode, button] of this.modes) button.setAttribute('aria-pressed', String(mode === this.mode));
    const direct = this.searchScope?.kind === 'databases' ? '搜索数据库' : this.searchScope ? '搜索当前目录' : '搜索页面或正文';
    const prompt = {'直接搜索': direct, '标签': '搜索标签', '书签': '搜索书签', '文件列表': '搜索文件'}[this.mode];
    this.input.placeholder = `${prompt}…`; this.input.setAttribute('aria-label', prompt);
    const cached = this.cachedResults.get(key);
    if (cached) {
      this.cachedResults.delete(key); this.cachedResults.set(key, cached);
      this.activeResults = cached;
      this.results.replaceChildren(cached.element); this.results.scrollTop = cached.scrollTop;
      return;
    }
    // Only the active pane is attached; switching back preserves its nodes,
    // scroll position and in-flight work. Bound retained folder/tag history.
    const entry: SearchResults = {key, element: this.results.createDiv(), scrollTop: 0, retry: false};
    this.cachedResults.set(key, entry); this.activeResults = entry;
    while (this.cachedResults.size > 12) this.discardResults(this.cachedResults.values().next().value!);
    this.results.replaceChildren(entry.element); this.results.scrollTop = 0;
    if (this.mode === '标签') {this.renderTags(query); return;}
    if (this.mode === '书签') {void this.renderBookmarks(query, entry); return;}
    if (this.mode === '文件列表') {this.renderFiles(query); return;}
    this.renderDirect(query,entry);
  }

  private renderDirect(query: string, entry: SearchResults) {
    const catalog = this.searchCatalog();
    const {recent, matches, remaining} = catalog.find(query, {scope: this.searchScope, recent: query || this.searchScope ? [] : this.actions.recent?.()});
    const onlyBases = this.searchScope?.kind === 'databases';
    if (this.searchScope) {
      const label = this.searchScope.kind === 'branch' ? this.searchScope.title : '数据库';
      const scope = this.pane.createEl('button', {cls: 'bui-search-filter', attr: {type: 'button', 'aria-label': '取消范围，搜索整个仓库'}});
      setIcon(scope.createSpan(), onlyBases ? 'table-2' : 'folder-open');
      scope.createSpan({text: onlyBases ? `${label} · ${matches.length}` : label});
      setIcon(scope.createSpan(), 'x');
      scope.addEventListener('click', () => {this.searchScope = undefined; this.catalog = undefined; this.render();});
    }
    let shortcutHost: HTMLElement | undefined;
    if (recent.length) {
      const list = this.pane.createEl('section',{cls:'bui-sidebar-search-section'});
      shortcutHost = list.createDiv({cls:'bui-search-match-header'});
      shortcutHost.createEl('h3',{text:'最近打开'});
      for (const node of recent) this.pageButton(list,node,'recent');
    }
    const section = this.pane.createEl('section', {cls: 'bui-sidebar-search-section'});
    const label = onlyBases ? '数据库' : matches.some(node => node.kind === 'database') ? '页面和数据库' : recent.length ? '其他页面' : '页面';
    const heading = section.createDiv({cls:'bui-search-match-header'});
    if (onlyBases) section.setAttribute('aria-label',label);
    else heading.createEl('h3', {text: `${label} · ${matches.length}`});
    if (!this.searchScope && catalog.databases.length) {
      const databases = (shortcutHost ?? heading).createEl('button', {cls:'bui-search-databases',attr:{type:'button'}});
      setIcon(databases.createSpan(),'table-2');
      databases.createSpan({text: `数据库 ${catalog.databases.length}`});
      setIcon(databases.createSpan(),'chevron-right');
      databases.addEventListener('click', () => {this.searchScope = {kind:'databases'}; this.render();});
    }
    this.pageResults(entry, section, matches, node => this.pageButton(section, node, 'tree'));
    if (!query || onlyBases || !remaining.length) {
      if (!matches.length && !recent.length) this.note(onlyBases ? '没有找到匹配的数据库' : this.searchScope && !query ?
        '此处没有可搜索的页面' : query ? '没有找到匹配的页面或正文' : '当前库没有可搜索的页面');
      else if (!matches.length && recent.length) section.remove();
      return;
    }
    this.offerBodySearch(remaining, query, entry, matches.length, heading);
  }
  // Avoid creating thousands of buttons before the user can type. A real
  // button keeps all matches accessible with a keyboard or without observers.
  private pageResults<T>(entry: SearchResults, host: HTMLElement, items: T[], create: (item: T) => HTMLButtonElement) {
    let cursor = 0;
    const Observer = host.ownerDocument.defaultView?.IntersectionObserver;
    let observer: IntersectionObserver | undefined;
    const next = (more: Element) => {
      if (!this.isLive(entry) || this.activeResults !== entry || !more.parentElement) return;
      observer?.unobserve(more);
      const focused = more === host.ownerDocument.activeElement;
      more.remove();
      append(focused);
    };
    const append = (focus = false) => {
      const end = Math.min(cursor + 60, items.length);
      let first: HTMLButtonElement | undefined;
      while (cursor < end) {
        const row = create(items[cursor++]);
        first ??= row;
      }
      if (focus) first?.focus();
      if (cursor === items.length) return;
      const more = host.createEl('button', {cls: 'bui-sidebar-search-back bui-sidebar-search-more', text: '显示更多', attr: {type: 'button'}});
      more.addEventListener('click', () => next(more));
      if (!observer && Observer) {
        observer = new Observer(entries => {
          for (const item of entries) if (item.isIntersecting) next(item.target);
        }, {root: this.results, rootMargin: '0px 0px 300px'});
        (entry.observers ??= []).push(observer);
      }
      observer?.observe(more);
    };
    append();
  }
  private note(text: string, host = this.pane) {return host.createEl('p', {cls: 'bui-sidebar-search-note', text});}
  private pageButton(host: HTMLElement, node: PageNode, layout: 'tree' | 'recent' | 'flat', detail?: string, subpath?: string) {
    // Direct/tag search is a flattened page tree; preserve its ancestry.
    // File browsing already shows one folder, and bookmarks have their own groups.
    const hierarchy = layout === 'tree' && !this.input.value.trim() && !this.searchScope && !detail;
    const parents = layout !== 'flat' ? pageParents(node, this.searchCatalog().index) : [];
    const depth = hierarchy ? Math.min(2, parents.length) : layout === 'tree' && detail ? Math.min(1, parents.length) : 0;
    const isDatabase = node.kind === 'database';
    const title = readableName(node.title, isDatabase ? '未命名数据库' : '未命名页面');
    const location = pageLocation(parents);
    const path = location || (isDatabase ? '数据库' : '顶层页面');
    const button = this.choice(host, title, detail ?? path, () => {void this.openPage(node, subpath);}, isDatabase ? 'table-2' : undefined, depth);
    if (isDatabase) button.classList.add('is-database');
    if (location && parents.length > 4) button.setAttribute('aria-description',pageLocation(parents,false));
    return button;
  }
  private choice(host: HTMLElement, title: string, detail: string, choose: () => void, icon?: string, depth = 0) {
    const button = host.createEl('button', {cls: 'bui-sidebar-search-result', attr:{type:'button'}});
    button.style.setProperty('--bui-search-depth', String(Math.min(8, depth)));
    if (depth) {
      button.classList.add('is-child-page');
      const guides = button.createSpan({cls: 'bui-search-branches', attr: {'aria-hidden': 'true'}});
      for (let level = 0; level < Math.min(8, depth); level++) guides.createSpan({cls: 'bui-search-branch'});
    }
    const label = button.createSpan({cls: 'bui-sidebar-search-title'});
    if (icon) setIcon(label.createSpan({cls: 'bui-sidebar-search-kind'}), icon);
    const query = this.input.value.trim().toLocaleLowerCase();
    const at = query ? title.toLocaleLowerCase().indexOf(query) : -1;
    if (at < 0) label.append(title);
    else {
      label.append(title.slice(0,at));
      label.createEl('mark',{text:title.slice(at,at+query.length)});
      label.append(title.slice(at+query.length));
    }
    if (detail) button.createSpan({cls: 'bui-sidebar-search-path', text: detail});
    // iOS may consume the compatibility click while dismissing a keyboard.
    // Activate a completed, stationary touch at pointerup, before that focus
    // transition. Scrolling, cancellation and long presses remain gestures.
    let press: {id: number; x: number; y: number; at: number} | undefined;
    let suppressTouchClick = false;
    button.addEventListener('pointerdown', event => {
      this.cancelResultTouch?.(); this.cancelResultTouch = undefined;
      suppressTouchClick = event.pointerType === 'touch';
      press = event.pointerType === 'touch' && event.isPrimary !== false && event.button === 0
        ? {id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp} : undefined;
      if (press) this.cancelResultTouch = () => {press = undefined;};
    });
    button.addEventListener('pointermove', event => {
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) press = undefined;
    });
    button.addEventListener('pointercancel', () => {press = undefined;});
    button.addEventListener('pointerup', event => {
      const tap = press; press = undefined;
      if (!tap || tap.id !== event.pointerId || event.timeStamp - tap.at > 600 ||
          Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 10 || this.stopped) return;
      choose();
    });
    button.addEventListener('keydown', () => {suppressTouchClick = false;});
    button.addEventListener('click', () => {
      if (suppressTouchClick) {suppressTouchClick = false; return;}
      if (!this.stopped) choose();
    });
    return button;
  }
  private node(file: TFile, title?: string): PageNode {
    const indexed = this.searchCatalog().index.get(file.path);
    if (indexed?.filePath === file.path) return title ? {...indexed, title} : indexed;
    return {id: file.path, parent: file.parent?.path ?? '', title: title ?? file.basename, filePath: file.path,
      kind: file.extension === 'md' ? 'page' : file.extension === 'base' ? 'database' : 'attachment', children: []};
  }
  // File browsing follows the physical directory. For imported UUID paths
  // use the source's actual label while keeping the real target for opening.
  private fileLabel(path: string, name: string) {
    return readableName(this.searchCatalog().index.get(path)?.title ?? name, '未命名文件夹');
  }
  private folderLabel(path: string) {
    const segments = path.split('/');
    return segments.map((name,i) => this.fileLabel(segments.slice(0,i+1).join('/'), name)).join(' › ');
  }
  private offerBodySearch(pages: PageNode[], query: string, entry: SearchResults, titleCount: number, heading: HTMLElement) {
    const status = heading.createDiv({cls:'bui-search-body-controls'});
    const start = () => {
      if (!this.isLive(entry)) return;
      status.replaceChildren();
      void this.searchBodies(pages,query,entry,status,titleCount);
    };
    // A single keystroke must not hydrate a whole cloud-backed vault. Allow a
    // deliberate full search, including progress and cancellation, in large ones.
    if (pages.length > 120) {
      const button = status.createEl('button',{text:`在 ${pages.length} 篇笔记中查找正文`,attr:{type:'button'}});
      button.addEventListener('click', start, {once:true});
    } else {
      status.textContent = '正在查找正文…';
      entry.timer = this.contentEl.ownerDocument.defaultView!.setTimeout(start,140);
    }
  }
  private async searchBodies(pages: PageNode[], query: string, entry: SearchResults, status: HTMLElement, titleCount: number) {
    const found: {node: PageNode; excerpt: string}[] = [];
    let cursor = 0, failed = 0, completed = 0, finished = false;
    const progress = status.createSpan({text:'正在查找正文…'});
    const stop = status.createEl('button',{text:'停止',attr:{type:'button','aria-label':'停止查找正文'}});
    const live = () => !finished && this.isLive(entry);
    const finish = (partial: boolean) => {
      if (!live()) return;
      finished = true;
      if (partial) {
        entry.retry = true;
        status.replaceChildren(`已停止 · 已查 ${completed}/${pages.length} 篇`);
        const retry = status.createEl('button',{text:'重新查找',attr:{type:'button'}});
        retry.addEventListener('click', () => {
          if (!this.isLive(entry) || this.activeResults !== entry) return;
          section?.remove(); status.replaceChildren();
          entry.retry = false;
          void this.searchBodies(pages,query,entry,status,titleCount);
        });
      } else status.remove();
      if (found.length) showMatches(true);
      else if (!titleCount && !partial) this.note('没有找到匹配的页面或正文', entry.element);
      if (failed) {entry.retry = true; this.note(`${failed} 篇笔记暂时无法读取`, entry.element);}
    };
    let section: HTMLElement | undefined, heading: HTMLElement | undefined, shown = 0;
    const showMatches = (last: boolean) => {
      if (!section) {
        section = entry.element.createEl('section', {cls: 'bui-sidebar-search-section'});
        heading = section.createEl('h3');
      }
      const host = section;
      heading!.textContent = `正文 · ${found.length}`;
      const create = ({node,excerpt}: typeof found[number]) => {
        const button = this.pageButton(host,node,'tree',excerpt);
        button.classList.add('is-body-match');
        return button;
      };
      if (last) this.pageResults(entry,host,found.slice(shown),create);
      else while (shown < Math.min(12,found.length)) create(found[shown++]);
    };
    stop.addEventListener('click', () => finish(true));
    await Promise.all(Array.from({length: 4}, async () => {
      while (live() && cursor < pages.length) {
        const node = pages[cursor++], file = this.app.vault.getAbstractFileByPath(node.filePath!);
        try {
          if (!(file instanceof TFile)) {failed++;}
          else {
            const raw = await this.app.vault.cachedRead(file);
            if (!live()) return;
            const text = raw.slice(getFrontMatterInfo(raw).contentStart);
            const at = text.toLocaleLowerCase().indexOf(query);
            if (at >= 0) found.push({node, excerpt: text.slice(Math.max(0, at - 35), at + query.length + 95).replace(/\s+/g, ' ')});
          }
        } catch {failed++;}
        if (!live()) return;
        completed++;
        if (completed === 1 || completed % 32 === 0) {
          progress.textContent = `正在查找正文 · ${completed}/${pages.length}`;
          if (found.length) showMatches(false);
          if (completed > 1) await new Promise<void>(resolve => this.contentEl.ownerDocument.defaultView!.setTimeout(resolve,0));
        }
      }
    }));
    finish(false);
  }
  private listTags() {
    if (this.tagIndex) return this.tagIndex;
    const tags = new Map<string, Set<PageNode>>(); let pending = 0;
    for (const node of this.searchCatalog().pages) {
      const file = this.app.vault.getAbstractFileByPath(node.filePath!); if (!(file instanceof TFile)) continue;
      const cache = this.app.metadataCache.getFileCache(file); if (!cache) {pending++; continue;}
      for (const tag of getAllTags(cache) ?? []) {
        const list = tags.get(tag) ?? new Set<PageNode>();
        list.add(node); tags.set(tag, list);
      }
    }
    // A parent tag opens its descendants as well. Report the number of
    // unique pages that a tap actually opens, including nested tags.
    for (const [tag, pages] of tags) {
      for (let i = tag.indexOf('/'); i > 0; i = tag.indexOf('/', i+1)) {
        const parent = tags.get(tag.slice(0,i));
        if (parent) for (const page of pages) parent.add(page);
      }
    }
    const result = {tags, pending};
    if (!pending) this.tagIndex = result;
    return result;
  }
  private renderTags(query: string) {
    const {tags,pending} = this.listTags();
    const pane = this.pane;
    if (this.tag) {
      const selected = this.tag;
      this.back(selected, () => {this.tag = undefined; this.render();});
      const matches = [...(tags.get(selected) ?? [])].filter(node => node.title.toLocaleLowerCase().includes(query));
      this.pageResults(this.activeResults!, pane, matches, node => this.pageButton(pane, node, 'tree'));
      if (!matches.length) this.note(query ? '此标签没有匹配的页面' : '此标签没有可用页面');
    } else {
      const visible = [...tags].filter(([tag]) => tag.toLocaleLowerCase().includes(query)).sort(([a], [b]) => a.localeCompare(b));
      this.pageResults(this.activeResults!,pane,visible, ([tag,pages]) => this.choice(pane, tag, `${pages.size} 个页面`, () => {
        this.tag = tag; this.input.value = ''; this.update();
      }, 'tag', Math.min(2, tag.split('/').length - 1)));
      if (!visible.length) this.note(query ? '没有找到匹配的标签' : '笔记中还没有 #标签，可在正文或 tags 属性中添加。');
    }
    if (pending) {this.activeResults!.retry = true; this.note(`${pending} 篇笔记的标签索引尚未准备好，请稍后重试`);}
  }
  private back(label: string, action: () => void) {
    this.pane.createEl('button', {cls: 'bui-sidebar-search-back', text: '返回'}).addEventListener('click', action);
    this.pane.createDiv({cls: 'bui-sidebar-search-location', text: label});
  }
  private renderFiles(query: string) {
    const folder = this.folder ? this.app.vault.getAbstractFileByPath(this.folder) : this.app.vault.getRoot();
    if (!(folder instanceof TFolder)) {this.folder = ''; this.note('文件夹已不存在，请再次选择文件列表'); return;}
    if (this.folder) this.back(this.folderLabel(this.folder), () => {
      this.folder = folder.parent === this.app.vault.getRoot() ? '' : folder.parent?.path ?? ''; this.render();
    });
    const matches = (entry: TFile | TFolder): boolean => this.safePath(entry.path) && (!query || entry.name.toLocaleLowerCase().includes(query) ||
      this.searchCatalog().index.get(entry.path)?.title.toLocaleLowerCase().includes(query) === true ||
      entry instanceof TFolder && entry.children.some(child => (child instanceof TFile || child instanceof TFolder) && matches(child)));
    const entries = folder.children.filter((entry): entry is TFile | TFolder => (entry instanceof TFile || entry instanceof TFolder) && matches(entry))
      .sort((a, b) => Number(b instanceof TFolder) - Number(a instanceof TFolder) || a.name.localeCompare(b.name, 'zh-CN'));
    const pane = this.pane;
    this.pageResults(this.activeResults!, pane, entries, entry => {
      if (entry instanceof TFolder) return this.choice(pane, this.fileLabel(entry.path,entry.name), '文件夹', () => {
        this.folder = entry.path; this.render();
      }, 'folder');
      const node = this.node(entry);
      return this.pageButton(pane, node, 'flat', node.kind === 'page' ? '页面' : node.kind === 'database' ? '数据库' : entry.extension.toUpperCase());
    });
    if (!entries.length) this.note(query ? '没有找到匹配的文件' : '这个文件夹是空的');
  }
  private safePath(path: string) {
    const configDir = this.app.vault.configDir;
    return safePath(path) && path !== configDir && !path.startsWith(`${configDir}/`);
  }
  private async renderBookmarks(query: string, entry: SearchResults) {
    const loading = this.note('正在读取书签…', entry.element), adapter = this.app.vault.adapter;
    try {
      const enabled: unknown = JSON.parse(await adapter.read(normalizePath(`${this.app.vault.configDir}/core-plugins.json`)));
      if (!this.isLive(entry)) return;
      if (!(Array.isArray(enabled) ? enabled.includes('bookmarks') : record(enabled) && enabled.bookmarks === true)) {
        entry.retry = true; loading.textContent = '尚未启用 Obsidian 核心书签；可在设置中启用。'; return;
      }
      const path = normalizePath(`${this.app.vault.configDir}/bookmarks.json`);
      const exists = await adapter.exists(path);
      if (!this.isLive(entry)) return;
      if (!exists) {loading.textContent = '还没有保存的书签'; return;}
      const saved: unknown = JSON.parse(await adapter.read(path));
      if (!this.isLive(entry)) return;
      if (!record(saved) || !Array.isArray(saved.items)) {entry.retry = true; loading.textContent = '此书签格式暂不支持；原文件未改动。'; return;}
      loading.remove(); let count = 0, visited = 0;
      const render = (items: unknown[], host: HTMLElement, depth: number) => {
        if (depth > 20) return;
        for (const item of items) {
          if (++visited > 2000) return;
          if (!record(item)) continue;
          const title = typeof item.title === 'string' ? item.title : '';
          if (item.type === 'group' && Array.isArray(item.items)) {
            const group = host.createEl('section', {cls: 'bui-sidebar-search-section bui-sidebar-bookmark-group'});
            const before = count;
            group.createEl('h3', {text: title || '书签分组'}); render(item.items, group, depth + 1);
            if (before === count) group.remove();
            continue;
          }
          const path = typeof item.path === 'string' ? item.path : '';
          const target = this.safePath(path) ? this.app.vault.getAbstractFileByPath(path) : null;
          const file = target instanceof TFile ? this.node(target,title || undefined) : undefined;
          const label = title || file?.title || (target instanceof TFolder ? this.fileLabel(path,target.name) :
            path ? readableName(path.split('/').pop()!.replace(/\.(?:md|base)$/i,''), '未命名书签') : '') ||
            [item.query, item.url, item.type].find((value): value is string => typeof value === 'string') || '书签';
          if (query && !label.toLocaleLowerCase().includes(query) && !path.toLocaleLowerCase().includes(query)) continue;
          count++;
          if (item.type === 'file' && file) {
            const subpath = typeof item.subpath === 'string' && item.subpath.startsWith('#') ? item.subpath : undefined;
            const parent = pageLocation(pageParents(file,this.searchCatalog().index));
            this.pageButton(host,file,'flat',[parent,subpath].filter(Boolean).join(' › ') || '文件书签',subpath);
          }
          else if (item.type === 'folder' && target instanceof TFolder) this.choice(host, label, '文件夹书签', () => {
            this.mode = '文件列表'; this.folder = target.path; this.input.value = ''; this.update();
          }, 'folder');
          else if (item.type === 'search' && typeof item.query === 'string') {
            const raw = item.query.trim(), text = /^"[^"\\]+"$/.test(raw) ? raw.slice(1, -1) : /^[^\s:[\](){}|"-]+$/.test(raw) && !/^(AND|OR|NOT)$/i.test(raw) ? raw : undefined;
            if (text) this.choice(host, label, '按文本搜索', () => {
              this.mode = '直接搜索'; this.searchScope = undefined; this.catalog = undefined; this.input.value = text; this.update();
            }, 'search');
            else this.note(`${label} — 暂不支持此保存搜索的高级表达式`, host);
          } else if (item.type === 'url' && typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) {
            host.createEl('a', {cls: 'bui-sidebar-search-result', text: label, attr: {href: item.url, target: '_blank', rel: 'noopener noreferrer'}});
          } else this.note(`${label} — ${item.type === 'file' || item.type === 'folder' ? '来源已不存在或不可用' : '暂不支持此书签类型'}`, host);
        }
      };
      render(saved.items, entry.element, 0);
      if (!count) this.note(query ? '没有找到匹配的书签' : '还没有保存的书签', entry.element);
      if (visited > 2000) this.note('书签过多，请在核心书签中整理后重试', entry.element);
    } catch {if (this.isLive(entry)) {entry.retry = true; loading.textContent = '书签暂时无法读取；原配置未改动。';}}
  }
  private async openPage(node: PageNode, subpath?: string) {
    if (this.stopped || this.opening) return;
    this.composing = false;
    this.opening = true;
    try {if (await this.actions.openPage(node, subpath) && !this.stopped) this.close();}
    finally {this.opening = false;}
  }
  onClose() {
    this.stopped = true;
    this.catalog = undefined;
    this.tagIndex = undefined;
    this.cancelResultTouch?.(); this.cancelResultTouch = undefined;
    this.containerEl.removeEventListener('pointerdown', this.dismissOutside);
    for (const dispose of this.sourceListeners.splice(0)) dispose();
    this.clearResults();
    if (this.input) this.update(false);
    this.actions.closed(); this.contentEl.replaceChildren();
  }
}
