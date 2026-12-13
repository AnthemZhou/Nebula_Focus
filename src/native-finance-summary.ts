import {formatUnits, summarizeMoney} from './finance-model';
import type {MoneyIssue, MoneySummary} from './finance-model';
import type {IdeaEntry} from './idea-native';
import type {SummaryConfig} from './table-statistics';

const ISSUE_LABELS: Record<MoneyIssue, string> = {
  'missing-amount': '金额为空', 'invalid-amount': '金额无效', precision: '金额精度超出范围',
  'negative-amount': '负金额需确认方向', 'missing-currency': '币种缺失或格式无效',
  'unknown-currency': '币种无法识别', 'unknown-direction': '方向未配置或不属于收支',
};

function setting(config: SummaryConfig, key: string, fallback: string): string {
  const value = config.get(key);
  return typeof value === 'string' ? value : fallback;
}

function property(config: SummaryConfig, key: string, fallback: string): string {
  const value = setting(config, key, fallback);
  return /^(?:note|formula|file)\./.test(value) ? value : `note.${value}`;
}

// Only used for explicitly mapped views and the original currency layouts.
export function currencySummary(config: SummaryConfig, entries: IdeaEntry[], read: (entry: IdeaEntry, key: string) => unknown) {
  const amount = property(config, 'amountProperty', 'note.金额');
  const currency = property(config, 'currencyProperty', 'note.币种');
  const direction = property(config, 'directionProperty', 'note.方向');
  return summarizeMoney(entries.map(entry => ({
    amount: read(entry, amount), currency: read(entry, currency), direction: read(entry, direction),
  })), setting(config, 'incomeValue', '收入'), setting(config, 'expenseValue', '支出'));
}

type CreationWindow = Window & {createEl: typeof createEl; createFragment: typeof createFragment};

export function renderCurrencySummary(el: HTMLElement, result: MoneySummary): void {
  const expanded = el.querySelector('details')?.open ?? false;
  const win = el.ownerDocument.win as CreationWindow;
  const fragment = win.createFragment();
  const add = <K extends keyof HTMLElementTagNameMap>(parent: Node, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
    const child = win.createEl(tag); child.className = cls;
    if (text !== undefined) child.textContent = text;
    parent.appendChild(child); return child;
  };
  add(fragment, 'span', 'nf-native-finance-summary-scope', `当前筛选 · ${result.rows} 条 · ${result.included} 条计入收支`);
  for (const total of result.currencies) {
    const currency = add(fragment, 'div', 'nf-native-finance-currency-group');
    add(currency, 'span', 'nf-native-finance-currency', total.currency);
    const group = add(currency, 'dl', 'nf-native-finance-totals');
    group.setAttribute('aria-label', total.currency);
    for (const [label, value, kind] of [['收入', total.income, 'income'], ['支出', total.expense, 'expense'], ['净额', total.income - total.expense, 'net']] as const) {
      // Keep each label/value pair together when a narrow pane wraps totals.
      const metric = add(group, 'div', 'nf-native-finance-metric');
      add(metric, 'dt', 'nf-native-finance-total-label', label);
      add(metric, 'dd', `nf-native-finance-total-value ${kind}`, formatUnits(value, total.digits));
    }
  }
  if (result.excluded) {
    const details = add(fragment, 'details', 'nf-native-finance-exclusions'); details.open = expanded;
    add(details, 'summary', '', `${result.excluded} 条未计入收支汇总`);
    const list = add(details, 'ul', '');
    for (const [issue, count] of Object.entries(result.issues)) add(list, 'li', '', `${ISSUE_LABELS[issue as MoneyIssue]}：${count}`);
  }
  el.replaceChildren(fragment);
}
