import {decimalUnits, formatUnits} from './finance-model';
import {object} from './idea-native';
import type {IdeaEntry} from './idea-native';

type Chart = {digits: number; caption: string; label: string; points: [string, bigint][]; excluded: number};
type Reader = (entry: IdeaEntry, property: string) => unknown;

/** The native query has already applied the view filters. Keep signed values
 * in fixed-point units, converting only the relative column heights to percentages. */
export function columnChart(config: unknown, entries: IdeaEntry[], read: Reader): Chart | null {
  if (!object(config) || config.type !== 'column' || config.aggregate !== 'sum' ||
      typeof config.x !== 'string' || typeof config.y !== 'string' ||
      !/^(?:note|formula)\..+/.test(config.x) || !/^(?:note|formula)\..+/.test(config.y) ||
      (config.sort !== undefined && config.sort !== 'x_ascending' && config.sort !== 'x_descending')) return null;
  const digits = config.digits === undefined ? 2 : config.digits;
  if (typeof digits !== 'number' || !Number.isInteger(digits) || digits < 0 || digits > 6) return null;
  const totals = new Map<string, bigint>();
  let excluded = 0;
  for (const row of entries) {
    const key = read(row, config.x), value = decimalUnits(read(row, config.y), digits);
    if (typeof key !== 'string' || !key.trim() || 'issue' in value) {excluded++; continue;}
    totals.set(key, (totals.get(key) ?? BigInt(0)) + value.units);
  }
  const points = Array.from(totals).sort(([a], [b]) => a.localeCompare(b));
  if (config.sort === 'x_descending') points.reverse();
  return {points, excluded, digits, label: config.y.slice(config.y.indexOf('.') + 1), caption: typeof config.caption === 'string' ? config.caption : ''};
}

export function renderColumnChart(el: HTMLElement, chart: Chart): void {
  const win = el.ownerDocument.win as Window & {createEl: typeof createEl; createDiv: typeof createDiv; createSpan: typeof createSpan};
  const heading = win.createEl('strong');
  heading.textContent = chart.label;
  const area = win.createDiv();
  area.className = 'nf-column-chart';
  area.tabIndex = 0;
  area.setAttribute('role', 'list');
  area.setAttribute('aria-label', chart.label);
  const zero = BigInt(0);
  let min = zero, max = zero;
  for (const [, n] of chart.points) {
    if (n < min) min = n;
    if (n > max) max = n;
  }
  const percent = (n: bigint) => String(Number(n * BigInt(10000) / (max - min || BigInt(1))) / 100) + '%';
  area.style.setProperty('--nf-zero', percent(-min));
  for (const [key, n] of chart.points) {
    const point = win.createDiv();
    point.setAttribute('role', 'listitem');
    point.className = 'nf-column-point';
    const plot = win.createDiv();
    plot.className = 'nf-column-plot';
    const bar = win.createDiv();
    bar.className = n < zero ? 'nf-column-bar is-negative' : 'nf-column-bar';
    bar.style.setProperty('--nf-height', percent(n < zero ? -n : n));
    plot.appendChild(bar);
    const name = win.createSpan(), amount = win.createSpan();
    name.textContent = key;
    amount.textContent = formatUnits(n, chart.digits);
    point.append(plot, name, amount);
    area.appendChild(point);
  }
  const caption = win.createDiv();
  caption.className = 'nf-native-finance-summary-scope';
  caption.textContent = [chart.caption, !chart.points.length && '暂无可绘制数据',
    chart.excluded && (String(chart.excluded) + ' 条缺少分组或有效数值，未计入图表')].filter(Boolean).join(' · ');
  const scroll = el.querySelector('.nf-column-chart')?.scrollLeft ?? 0;
  el.replaceChildren(heading, area, caption);
  area.scrollLeft = scroll;
}
