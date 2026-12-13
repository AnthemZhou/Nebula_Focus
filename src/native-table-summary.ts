import {columnChart, renderColumnChart} from './native-column-chart';
import {NullValue, NumberValue, StringValue} from 'obsidian';
import {unavailableFormula} from './finance-model';
import {currencySummary, renderCurrencySummary} from './native-finance-summary';
import {homeQueryEntries, renderHomeSummary, summarizeHome} from './home-summary';
import {STATISTICS, summaryField, summaryMode, type SummaryConfig} from './table-statistics';
import {isIdeaEntry, object} from './idea-native';
import type {IdeaEntry, IdeaFile} from './idea-native';
import {isUnavailableValue} from './unavailable-value';

function isSummaryConfig(value: unknown): value is SummaryConfig {
  return object(value) && typeof value.get === 'function';
}

/** Accept host Value objects and raw primitives without converting lists to money.
 * NumberValue remains a number so decimalUnits can reject unsafe numeric precision;
 * StringValue retains exact source decimals, including values beyond Number limits.
 */
function scalar(value: unknown): unknown {
  if (value === null || value === undefined || value instanceof NullValue) return null;
  if (value instanceof NumberValue) return Number(value.toString());
  if (value instanceof StringValue) return value.toString();
  return value;
}

function currentEntries(view: Record<string, unknown>): IdeaEntry[] | null {
  const controller = object(view.queryController) ? view.queryController : null;
  // queryData is the current filter result, not virtualized visible rows. Never
  // fall back to all vault files or group entries to synthesize a wider balance.
  const query = view.queryData ?? controller?.queryData ?? view.data;
  if (!object(query) || !Array.isArray(query.data) || !query.data.every(isIdeaEntry)) return null;
  return query.data;
}

type SummaryNode = {el: HTMLElement; signature: string};
type CreationWindow = Window & {createEl: typeof createEl; createFragment: typeof createFragment};

/** A read-only sibling of a native table. Native row virtualization cannot clear it. */
export class NativeTableSummary {
  private nodes = new Map<HTMLElement, SummaryNode>();

  constructor(private metadata: (file: IdeaFile) => unknown) {}

  refresh(value: unknown, root: HTMLElement): void {
    for (const [host, item] of this.nodes) if (host !== root && !host.isConnected) {
      item.el.remove(); this.nodes.delete(host);
    }
    try {
      if (!object(value) || value.type !== 'table' || !isSummaryConfig(value.config) || !root.parentElement) {
        this.remove(root); return;
      }
      const config = value.config;
      const mode = summaryMode(config);
      if (mode === 'off' || value._loaded === false) {this.remove(root); return;}
      if (mode !== 'money' && mode !== 'chart') {
        const entries = homeQueryEntries(value);
        if (!entries) {this.remove(root); return;}
        const property = mode === 'count' ? '' : summaryField(config, 'nebulaSummaryProperty');
        const groupBy = summaryField(config, 'nebulaSummaryGroupBy');
        const label = (field: string) => field.replace(/^(?:note|formula|file)\./, '');
        const caption = groupBy
          ? [label(property), STATISTICS[mode], '按' + label(groupBy) + '分组'].filter(Boolean).join(' · ')
          : label(property) || STATISTICS[mode];
        const node = this.mount(root, caption, 'statistics');
        renderHomeSummary(node.el, summarizeHome(entries, {operation: mode, property, groupBy}), caption);
        return;
      }
      const entries = currentEntries(value);
      if (!entries) {this.remove(root); return;}
      const read = (entry: IdeaEntry, prop: string): unknown => {
        const value = scalar(entry.getValue ? entry.getValue(prop)
          : prop.startsWith('note.') ? entry.getRawProperty?.(prop.slice(5)) : null);
        if (prop.startsWith('note.') && isUnavailableValue(value)) {
          const metadata = this.metadata(entry.file);
          const unavailable: unknown = object(metadata) ? metadata.nf_unavailable_fields : undefined;
          if (Array.isArray(unavailable) && unavailable.includes(prop.slice(5))) return null;
        }
        return typeof value === 'string' && unavailableFormula(value.trim()) ? null : value;
      };
      const result = mode === 'chart' ? columnChart(config.get('nebulaChart'), entries, read)
        : currencySummary(config, entries, read);
      if (!result) {this.remove(root); return;}
      const node = this.mount(root, 'points' in result ? result.label : '当前筛选记录的收支汇总', mode);
      const signature = JSON.stringify(result, (_key, item: unknown) => typeof item === 'bigint' ? item.toString() : item);
      if (node.signature === signature) return;
      if ('points' in result) renderColumnChart(node.el, result);
      else renderCurrencySummary(node.el, result);
      node.signature = signature;
    } catch {
      // An unrecognized native query or transient cache failure must not leave
      // stale totals visible or interrupt the table's own editing lifecycle.
      this.remove(root);
    }
  }

  clear(): void {
    for (const {el} of this.nodes.values()) el.remove();
    this.nodes.clear();
  }

  private remove(root: HTMLElement): void {
    this.nodes.get(root)?.el.remove(); this.nodes.delete(root);
  }

  private mount(root: HTMLElement, label: string, mode: 'chart' | 'money' | 'statistics') {
    let node = this.nodes.get(root);
    if (!node || node.el.dataset.mode !== mode) {
      node?.el.remove();
      const win = root.ownerDocument.win as CreationWindow;
      const el = win.createEl('section');
      el.className = mode === 'money' ? 'nf-table-summary nf-native-finance-summary' : 'nf-table-summary';
      el.dataset.mode = mode;
      node = {el, signature: ''};
      this.nodes.set(root, node);
    }
    if (node.el.getAttribute('aria-label') !== label) node.el.setAttribute('aria-label', label);
    if (node.el.nextElementSibling !== root) root.before(node.el);
    return node;
  }
}
