import {AbstractInputSuggest, App} from 'obsidian';

type NativeMethod = (this: unknown, ...args: unknown[]) => unknown;
type PropertySuggest = Record<string, unknown> & {context: {key: string}; close: NativeMethod};
type Patch = {name: string; original: NativeMethod; wrapper: NativeMethod; descriptor?: PropertyDescriptor};
const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined;
const isMethod = (value: unknown): value is NativeMethod => typeof value === 'function';
/** These editors can belong to another window, so avoid the global Element constructor. */
function suggestInput(suggest: Record<string, unknown>): Element | undefined {
  const input = suggest.textInputEl ?? suggest.inputEl, value = record(input);
  return value?.nodeType === 1 && typeof value.tagName === 'string' &&
    typeof value.closest === 'function' && typeof value.matches === 'function' ? input as Element : undefined;
}
function callMethod(target: unknown, name: string, ...args: unknown[]): unknown {
  const object = record(target), method = object?.[name];
  return isMethod(method) ? method.apply(object, args) : undefined;
}
const CLASSIFICATIONS = new Set(['状态', '类型', '重要性', '领域', '优先级', '分类', '发布平台', '内容类型',
  'status', 'type', 'priority', 'area', 'domain']);
const normalize = (key: string) => key.replace(/^note\./, '').normalize('NFC').trim().toLowerCase();

// The native chooser stores the selected link separately from the label it renders.
const importId = /(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{32})/i;
function compactLinkPaths(popup: HTMLElement, app: App, sourcePath: string) {
  const rows = Array.from(popup.querySelectorAll<HTMLElement>('.suggestion-item'), el => ({
    title: el.querySelector<HTMLElement>('.suggestion-title'), note: el.querySelector<HTMLElement>('.suggestion-note'),
  }));
  const counts = new Map<string, number>();
  let changed = false;
  for (const {title, note} of rows) if (title) {
    const original = title.textContent ?? '';
    if (importId.test(original)) {
      const path = note?.textContent || original;
      const file = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
      const cache = file && app.metadataCache.getFileCache(file), aliases: unknown = cache?.frontmatter?.aliases;
      const candidates: unknown[] = [cache?.frontmatter?.title, ...(Array.isArray(aliases) ? aliases as unknown[] : [aliases]),
        cache?.headings?.find(h => h.level === 1)?.heading, original.split('/').pop()];
      title.textContent = candidates.filter((s): s is string => typeof s === 'string').map(s =>
        s.replace(/\.md$/i, '').replace(importId, '').replace(/[-_\s]+$/, '').trim()).find(Boolean) || '未命名页面';
      changed = true;
    }
    const label = title.textContent ?? '';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  for (const {title, note} of rows) {
    if (!title || !note || !importId.test(note.textContent ?? '')) continue;
    const parents = (note.textContent ?? '').split('/').slice(0, -1)
      .filter(part => !['Records', 'Pages', 'Bases', 'Views'].includes(part) && !importId.test(part));
    const source = (counts.get(title.textContent ?? '') ?? 0) > 1 ? parents.join(' / ') : '';
    note.textContent = source;
    note.hidden = !source;
    changed = true;
  }
  return changed;
}

/** Disable property-history completion for free prose and media, while keeping
 * native editing and explicitly requested [[ link completion intact.
 *
 * Obsidian 1.14.5's property suggest inherits AbstractInputSuggest. Closing the
 * actual suggest removes its keymap scope and selected values; hiding its DOM
 * would leave Enter/Tab capable of accepting an invisible old value.
 */
export class PropertySuggestions {
  private patches: Patch[] = [];
  private active = false;
  private generation = 0;
  private instances = new WeakMap<Element, PropertySuggest>();
  private tracking = new Map<PropertySuggest, () => void>();
  private prototype = record(AbstractInputSuggest?.prototype);

  constructor(private app: App) {}

  /** Call on each existing plugin scan. No view/editor recreation is needed. */
  refresh(root: ParentNode) {
    if (!this.active && !this.install()) return;
    const doc = (root as Node).ownerDocument ?? root as Document;
    const input = doc.activeElement;
    if (!input || !this.suppressedInput(input)) return;
    const instance = this.instances.get(input);
    if (instance) {this.dismiss(instance); return;}
    // A popup may already be open when the presentation is enabled. This is
    // the only case whose suggest instance predates all our wrappers.
    this.dismissExistingPopup(input, doc);
  }

  private install(): boolean {
    const target = this.prototype;
    if (!target) return false;
    const names = ['onInputChange', 'showSuggestions'];
    if (names.some(name => typeof target[name] !== 'function' || (() => {
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      return descriptor && !descriptor.configurable && !descriptor.writable;
    })())) return false;
    this.active = true;
    const generation = ++this.generation;
    const suppress = (suggest: unknown) => {
      if (!this.active || this.generation !== generation || !this.isPropertySuggest(suggest)) return false;
      const input = suggestInput(suggest);
      if (!input) return false;
      this.instances.set(input, suggest);
      if (!this.suppressedInput(input, suggest.context.key, callMethod(suggest, 'getValue'))) return false;
      this.dismiss(suggest);
      return true;
    };
    const releasePopup = (suggest: unknown) => this.tracking.get(suggest as PropertySuggest)?.();
    const shown = (suggest: unknown) => {if (this.isPropertySuggest(suggest)) this.trackPopup(suggest);};
    for (const name of [...names, 'close']) {
      const original = target[name], descriptor = Object.getOwnPropertyDescriptor(target, name);
      if (!isMethod(original)) continue;
      const wrapper = function(this: unknown, ...args: unknown[]) {
        if (name === 'close') {
          releasePopup(this);
          return original.apply(this, args);
        }
        if (suppress(this)) return;
        const result = original.apply(this, args);
        if (name === 'showSuggestions') shown(this);
        return result;
      };
      target[name] = wrapper;
      this.patches.push({name, original, wrapper, descriptor});
    }
    return true;
  }

  private trackPopup(suggest: PropertySuggest) {
    const input = suggestInput(suggest), popup = suggest.suggestEl as HTMLElement | undefined;
    if (!input || !popup?.isConnected || !input.closest('.bases-td, .metadata-property')) return;
    if (compactLinkPaths(popup, this.app, typeof suggest.sourcePath === 'string' ? suggest.sourcePath : '') && suggest.lastRect)
      callMethod(suggest, 'reposition', suggest.lastRect);
    const reposition = suggest.autoReposition, doc = input.ownerDocument, win = doc.defaultView;
    if (!win || !isMethod(reposition) || this.tracking.has(suggest)) return;
    // Bases places recycled rows after handling a page scroll. Anchor once per
    // frame after that layout, and keep scrolling inside the chooser independent.
    let frame = 0;
    const nativeScroll = reposition as EventListener;
    const scroll = (event: Event) => {
      const target = event.target;
      if (target !== doc && !(target instanceof win.Element && target.contains(input))) return;
      if (frame) return;
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        if (!popup.isConnected || !input.isConnected) {suggest.close(); return;}
        const rect = input.getBoundingClientRect();
        const clip = target instanceof win.Element ? target.getBoundingClientRect() : undefined;
        if (!rect.height || rect.bottom <= Math.max(0, clip?.top ?? 0) ||
            rect.top >= Math.min(win.innerHeight, clip?.bottom ?? win.innerHeight)) {suggest.close(); return;}
        reposition.call(suggest);
      });
    };
    doc.removeEventListener('scroll', nativeScroll, true);
    doc.addEventListener('scroll', scroll, {capture:true, passive:true});
    this.tracking.set(suggest, () => {
      this.tracking.delete(suggest);
      if (frame) win.cancelAnimationFrame(frame);
      doc.removeEventListener('scroll', scroll, true);
      if (popup.isConnected) doc.addEventListener('scroll', nativeScroll, {capture:true, passive:true});
    });
  }

  private isPropertySuggest(suggest: unknown): suggest is PropertySuggest {
    const value = record(suggest);
    if (!value || value.app !== this.app || typeof record(value.context)?.key !== 'string' ||
      !suggestInput(value) || !isMethod(value.close)) return false;
    return callMethod(record(value.suggestEl)?.classList, 'contains', 'mod-property-value') === true;
  }

  private keyFor(input: Element): string | null {
    return input.closest<HTMLElement>('.metadata-property[data-property-key]')?.dataset.propertyKey ??
      input.closest<HTMLElement>('.bases-td[data-property]')?.dataset.property ?? null;
  }

  private suppressedInput(input: Element, explicitKey?: string, value?: unknown): boolean {
    const rawKey = explicitKey ?? this.keyFor(input);
    if (!rawKey) return false;
    const key = normalize(rawKey);
    if (CLASSIFICATIONS.has(key)) return false;
    const text = typeof value === 'string' ? value :
      input.tagName === 'INPUT' || input.tagName === 'TEXTAREA' ? (input as HTMLInputElement).value : input.textContent ?? '';
    // Match the native link branch exactly. Plain URLs/pasted text still use
    // the original editor's normal commit behavior without history suggestions.
    if (text.startsWith('[[')) return false;
    return key === '文件和媒体' || input.matches('.metadata-input-longtext');
  }

  private dismiss(suggest: PropertySuggest) {
    callMethod(suggest.runnable, 'cancel');
    callMethod(record(suggest.manager)?.runnable, 'cancel');
    suggest.close();
    // Native close clears values when isOpen; also clear a pending/closed
    // chooser so a stale async result cannot remain selected offscreen.
    callMethod(suggest.suggestions, 'setSuggestions', []);
  }

  private dismissExistingPopup(input: Element, doc: Document) {
    const key = this.keyFor(input);
    if (!key) return;
    const popups = [...doc.querySelectorAll<HTMLElement>('.suggestion-container.mod-property-value[data-property-key]')];
    const popup = popups[popups.length - 1];
    if (!popup || normalize(popup.dataset.propertyKey ?? '') !== normalize(key)) return;
    const stack = record(callMethod(this.app.keymap, 'getWindowStack', doc.defaultView));
    const values = record(stack?.scope)?.keys;
    if (!Array.isArray(values)) return;
    const bindings: unknown[] = values;
    // Verify the specific native property-value scope before calling its Escape
    // callback. No keyboard event is dispatched to the editor, so its own Escape
    // handler cannot revert text, blur, commit, or interrupt IME composition.
    if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab', '#', '^'].every(key => bindings.some(binding => record(binding)?.key === key))) return;
    if (!doc.defaultView) return;
    for (const binding of bindings) {
      const escape = record(binding), callback = escape?.func;
      if (escape?.key !== 'Escape' || !isMethod(callback) || !/\.onEscapeKey\(/.test(Function.prototype.toString.call(callback))) continue;
      callback.call(escape, new doc.defaultView.KeyboardEvent('keydown', {key: 'Escape'}));
      break;
    }
  }

  clear() {
    this.active = false; this.generation++;
    for (const release of this.tracking.values()) release();
    if (!this.prototype) return;
    for (const patch of this.patches) if (this.prototype[patch.name] === patch.wrapper) {
      if (patch.descriptor) Object.defineProperty(this.prototype, patch.name, patch.descriptor);
      else delete this.prototype[patch.name];
    }
    this.patches = [];
  }
}
