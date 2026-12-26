import {Notice, type App, type TFile} from 'obsidian';
import {isNativeTableView, object, type IdeaView, type IdeaEntry} from './idea-native';
import {FormulaEditor, RollupEditor} from './notion-formula-editor';
import {findRules, loadRuleWorkspace} from './notion-rule-workspace';
import {formattedResult,numberText} from './notion-number';
import {ruleTrigger} from './notion-text-style';
import {NativeRichText} from './notion-rich-text';
import {calendarParts, NotionDateTimeCells} from './notion-datetime-cell';
import {editableInterval,recordDate} from './record-date';
import type {TablePreview} from './table-preview';
import {guardTouchScrollClicks} from './mobile-popover';
import {IDEA_TAG_READ_ONLY} from './idea-tag-support';

type Workspace = Awaited<ReturnType<typeof loadRuleWorkspace>>;
type Scope = {file: TFile; workspace?: Workspace};
type Painted = {scope: Scope; path: string; key: string; element: HTMLElement};
type Period = {button:HTMLButtonElement;release:()=>void;view:IdeaView;key:string;path:string;entry:IdeaEntry;start:string;end:string};

// The sortable Bases property remains a single date. The end date belongs
// only to the imported start value, never to a new date chosen locally.
function rangeEnd(properties: Record<string, unknown>, key: string) {
  const ranges = properties.nf_date_ranges;
  const span = object(ranges) && Object.hasOwn(ranges, key) && ranges[key];
  if (!object(span) || span.start !== properties[key] || typeof span.start !== 'string' || typeof span.end !== 'string') return;
  const start = calendarParts(span.start), end = calendarParts(span.end);
  if (!start?.day || !end?.day || start.time || end.time || start.day > end.day) return;
  return {start: start.day, end: end.day};
}

/** Use the same formula and palette in editable native tables and the live
 * summary. Keep the native editor in place for reuse when a row is recycled. */
export class NativeFormulaCells {
  private scopes = new Map<string, Scope>();
  private painted = new Map<HTMLElement, Painted>();
  private richText = new NativeRichText();
  private dateTimes = new NotionDateTimeCells();
  private dates = new Map<HTMLElement, {input: HTMLInputElement; path: string; key: string; day: string; saving: boolean}>();
  private ranges = new Map<HTMLElement, HTMLElement>();
  private periods=new Map<HTMLElement,Period>();
  constructor(private app: App, private redraw: () => void,private preview?:TablePreview) {}

  private removePeriod(inner:HTMLElement) {
    const item=this.periods.get(inner);
    item?.release();item?.button.remove();this.periods.delete(inner);
  }
  private paintPeriod(inner:HTMLElement,properties:Record<string,unknown>|undefined,path:string,key:string,view?:IdeaView,entry?:IdeaEntry) {
    const saved=properties?.nf_date_ranges && this.preview ? editableInterval(properties[key],properties.nf_date_ranges,key):undefined;
    const old=this.periods.get(inner);
    if (!view) inner.querySelector('.bui-calendar-period')?.remove();
    const preview=this.preview;
    const allowed=()=>!!view && !!entry && preview?.canEditPeriod(view,key) && !inner.closest(IDEA_TAG_READ_ONLY)
      && !inner.querySelector('.metadata-input-longtext[contenteditable="false"],input:is(:disabled,[readonly]):not(.bui-calendar-day)');
    if (!saved || !saved.end || !preview || view && !allowed()) {
      if (old) this.removePeriod(inner);
      return false;
    }
    if (old && old.button.parentElement===inner && old.entry===entry && old.view===view && old.path===path &&
      old.key===key && old.start===saved.start && old.end===saved.end) return true;
    if (old) this.removePeriod(inner);
    const format=(value:string)=>{
      const parts=calendarParts(value)!;
      return parts.day.replace(/-/g,'/')+(parts.time?' '+parts.time:'');
    };
    const start=format(saved.start),end=format(saved.end);
    const button=inner.createEl('button',{cls:'bui-calendar-period',attr:{type:'button','aria-label':'编辑日期区间 · '+key+' · '+start+' → '+end}});
    button.createSpan({text:start});button.createSpan({text:'→ '+end});
    if (view && entry) {
      const binding={view,entry,path,key,button,release:guardTouchScrollClicks(button),start:saved.start,end:saved.end};
      this.periods.set(inner,binding);
      const current=()=>this.periods.get(inner)===binding && button.isConnected && entry.file.path===path && !!allowed() &&
        !!view.rows?.some(row=>row.entry?.file===entry.file && row.cells?.some(c=>c.prop==='note.'+key && c.el?.contains(button)));
      button.onpointerdown=button.onmousedown=e=>e.stopPropagation();
      button.onclick=e=>{
        e.preventDefault();e.stopPropagation();
        if (current()) void preview.period(view,entry.file,key,saved,current).catch(()=>new Notice('未能读取这条记录的日期'));
      };
    }
    return true;
  }

  private scope(path: string) {
    const rules = findRules(this.app, path);
    if (!rules) return;
    let scope = this.scopes.get(rules.path);
    if (!scope) {
      scope = {file:rules};
      this.scopes.set(rules.path, scope);
      const pending = scope;
      void loadRuleWorkspace(this.app, rules).then(workspace => {
        if (this.scopes.get(rules.path) !== pending) return;
        pending.workspace = workspace;
        this.redraw();
      }).catch(() => { /* Show native values until the local rules are available. */ });
    }
    return scope;
  }

  private dayCell(inner: HTMLElement, path: string, key: string, raw: unknown, view?: IdeaView, entry?: IdeaEntry) {
    const day = recordDate(raw)?.text.slice(0,10) ??
      (raw == null || raw === '' ? '' : typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : undefined);
    let state = this.dates.get(inner);
    if (state && (state.path !== path || state.key !== key || state.input.parentElement !== inner || day === undefined)) {
      state.input.remove(); this.dates.delete(inner); state = undefined;
    }
    if (day === undefined) return;
    const editable = () => view && typeof view.updateProperty === 'function' && view._loaded !== false &&
      !view.readOnly && !view.isReadOnly && !view.queryController?.readOnly && !view.queryController?.isReadOnly &&
      !inner.closest(IDEA_TAG_READ_ONLY) && !inner.querySelector('.metadata-input-longtext[contenteditable="false"],input[type=datetime-local]:is(:disabled,[readonly])');
    if (!state) {
      const input = inner.createEl('input', {type:'date', cls:'metadata-input metadata-input-text mod-date bui-calendar-day', attr:{'aria-label':key, max:'9999-12-31'}});
      input.value = day;
      if (!view || !entry) return; // Detached measurement clone.
      const bound = {input, path, key, day, saving:false};
      this.dates.set(inner, bound); state = bound;
      input.onpointerdown = input.onmousedown = event => event.stopPropagation();
      input.onclick = event => {
        event.stopPropagation();
        try {if (editable()) input.showPicker?.();} catch { /* Mobile uses its native date input. */ }
      };
      input.onchange = () => {
        const next = input.value;
        if (bound.saving || bound !== this.dates.get(inner) || !editable() || !input.isConnected || view.rows?.find(row => row.entry?.file === entry.file)?.cells?.some(cell =>
          cell.prop === 'note.' + key && cell.el?.contains(input)) !== true) return;
        if (next === bound.day) return;
        bound.saving = true; input.disabled = true;
        void Promise.resolve().then(() => view.updateProperty!(entry.file, key, next || null)).then(() => {
          if (this.dates.get(inner) === bound) bound.day = next;
        }).catch(() => {
          if (this.dates.get(inner) === bound) input.value = bound.day;
          new Notice('日期未能保存，请重试');
        }).finally(() => {bound.saving = false; if (this.dates.get(inner) === bound) input.disabled = !editable();});
      };
    }
    state.input.disabled = state.saving || !editable();
    if (!state.saving && state.day !== day) {state.input.value = day; state.day = day;}
  }

  private removeRange(inner: HTMLElement) {
    this.ranges.get(inner)?.remove();
    this.ranges.delete(inner);
    inner.removeEventListener('change', this.dateChanged, true);
  }
  private dateChanged = (event: Event) => this.removeRange(event.currentTarget as HTMLElement);
  private paintRange(inner: HTMLElement, properties: Record<string, unknown> | undefined, key: string, live: boolean) {
    const span = properties && rangeEnd(properties, key);
    let label = this.ranges.get(inner);
    if (!live) inner.querySelector('.bui-range-end')?.remove();
    if (!span) {
      if (label) this.removeRange(inner);
      return;
    }
    const input = inner.querySelector<HTMLInputElement>('input[type=date]');
    if (live && input && input.value !== span.start) {
      if (label) this.removeRange(inner);
      return;
    }
    if (!label || label.parentElement !== inner) {
      label = inner.createSpan({cls:'bui-range-end'});
      if (live) {
        this.ranges.set(inner, label);
        inner.addEventListener('change', this.dateChanged, true);
      }
    }
    const text = '→ ' + span.end.replace(/-/g, '/');
    if (label.textContent !== text) label.setText(text);
  }

  private paint(cell: HTMLElement, path: string, prop: string, scope: Scope | undefined, view?: IdeaView, entry?: IdeaEntry) {
    const inner = cell.querySelector<HTMLElement>('.bases-table-cell');
    if (!inner) return;
    const previous = this.painted.get(inner);
    const key = prop.startsWith('note.') ? prop.slice(5) : '';
    const workspace = scope?.workspace, row = workspace?.rows.get(path);
    const property = row && workspace?.sources[row.source].properties[key];
    const type = property?.type;
    if (view) this.richText.refresh(inner, type === 'rich_text' ? row?.properties : undefined, key);
    const period=(type==='date' || this.periods.has(inner)) &&
      this.paintPeriod(inner,type==='date'?row?.properties:undefined,path,key,view,entry);
    // Notion allows individual cells in a single date property to include
    // time. Preserve the clock when changing a day in such a mixed column.
    const withTime = type === 'date' && !period && (property?.nf_datetime || !!recordDate(row?.properties[key]));
    if (withTime && row) {
      if (!view) inner.querySelector('.bui-datetime-controls')?.remove();
      this.dateTimes.refresh(inner,path,key,row.properties[key],view,entry);
    } else this.dateTimes.remove(inner);
    if (type === 'date' && !period && !withTime && row && inner.querySelector('.metadata-input-longtext, input[type=datetime-local]')) {
      // Native date-only cells already have a picker. For mixed text/timestamps
      // expose the same date input, writing through Bases only on an explicit change.
      if (!view) inner.querySelector('.bui-calendar-day')?.remove();
      this.dayCell(inner, path, key, row.properties[key], view, entry);
    } else {
      const old = this.dates.get(inner);
      if (old) {old.input.remove(); this.dates.delete(inner);}
    }
    if (type === 'date' || this.ranges.has(inner))
      this.paintRange(inner, type === 'date' && !period && !withTime ? row?.properties : undefined, key, !!view);
    if (previous && previous.scope === scope && previous.path === path && previous.key === key && previous.element.parentElement === inner) return;
    if (previous) {previous.element.remove(); this.painted.delete(inner);}
    if (!scope || !workspace || !row) return;
    const raw=row.properties[key], format=property?.numberFormat;
    if (type==='number' && typeof raw==='number' && format && format!=='number') {
      const label=numberText(raw,format);
      if (label===undefined) return;
      if (!view) inner.querySelector('.bui-number-display')?.remove();
      const element=inner.createSpan({cls:'bui-number-display',text:label,attr:{'aria-hidden':'true'}});
      if (view) this.painted.set(inner,{scope,path,key,element});
      return;
    }
    if (type !== 'formula' && type !== 'rollup') return;
    const [field] = workspace.model.fields(row, [key]);
    const label = type === 'formula' ? '编辑公式' : '编辑汇总';
    const {element,button}=ruleTrigger(inner,'error' in field?'未取得 · '+field.error:formattedResult(field.value,property),
      label+' · '+key,'bui-native-formula bui-formula-trigger'+(type==='rollup'?' bui-native-rollup':''));
    if (!view) return;
    element.onpointerdown = element.onmousedown = event => event.stopPropagation();
    button.onclick = event => {
      event.stopPropagation();
      new (type === 'formula' ? FormulaEditor : RollupEditor)(this.app, scope.file, path, key).open();
    };
    this.painted.set(inner, {scope, path, key, element});
  }

  refresh(view: unknown, root: HTMLElement) {
    if (!isNativeTableView(view)) return;
    for (const row of view.rows ?? []) {
      if (!row.entry) continue;
      const path = row.entry.file.path;
      const scope = row.entry.getRawProperty?.('nf_source_collection') ? this.scope(path) : undefined;
      for (const cell of row.cells ?? []) {
        if (cell.el && root.contains(cell.el)) this.paint(cell.el, path, cell.prop ?? '', scope, view, row.entry);
      }
    }
  }
  measure(row: HTMLElement, path: string) {
    if (!this.scopes.size) return;
    const rules = findRules(this.app, path), scope = rules && this.scopes.get(rules.path);
    if (!scope?.workspace?.rows.has(path)) return;
    for (const cell of Array.from(row.children) as HTMLElement[]) this.paint(cell, path, cell.dataset.property ?? '', scope);
  }
  invalidate(path: string) {
    for (const [key, scope] of this.scopes) {
      if (path.startsWith(key.slice(0,-scope.file.name.length))) this.scopes.delete(key);
    }
  }
  prune() {
    this.richText.prune();
    this.dateTimes.prune();
    for(const [inner,item] of this.periods) if (!inner.isConnected || item.button.parentElement!==inner) this.removePeriod(inner);
    for (const [inner, label] of this.ranges) if (!inner.isConnected || label.parentElement !== inner) this.removeRange(inner);
    for (const [inner, state] of this.dates) if (!inner.isConnected || state.input.parentElement !== inner) {state.input.remove(); this.dates.delete(inner);}
    for (const [el, state] of this.painted) if (!el.isConnected || state.element.parentElement !== el) {
      state.element.remove(); this.painted.delete(el);
    }
  }
  clear() {
    this.richText.clear();
    this.dateTimes.clear();
    for(const inner of this.periods.keys()) this.removePeriod(inner);
    for (const inner of this.ranges.keys()) this.removeRange(inner);
    for (const state of this.dates.values()) state.input.remove();
    this.dates.clear();
    this.scopes.clear();
    for (const state of this.painted.values()) state.element.remove();
    this.painted.clear();
  }
}
