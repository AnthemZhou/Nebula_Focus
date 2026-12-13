import {tableProfile} from './table-profile';

export const STATISTICS = {count: '记录数', sum: '合计', average: '平均值', min: '最小值', max: '最大值'};
export type Statistic = keyof typeof STATISTICS;
type Mode = Statistic | 'off' | 'chart' | 'money';
export type SummaryConfig = {get(key: string): unknown};

function statistic(value: unknown): value is Statistic {
  return typeof value === 'string' && Object.hasOwn(STATISTICS, value);
}

/** Old layouts opted into currency calculations with showSummaries. Ordinary
 * tables never opt in through a field name, a record value or a folder name. */
function preset(config: SummaryConfig): Mode {
  if (config.get('nebulaChart')) return 'chart';
  return config.get('showSummaries') === true && tableProfile(config) ? 'money' : 'off';
}

function mapped(config: SummaryConfig): boolean {
  return ['amountProperty', 'currencyProperty', 'directionProperty', 'incomeValue', 'expenseValue'].every(key => {
    const value = config.get(key);
    return typeof value === 'string' && !!value.trim();
  });
}

export function summaryMode(config: SummaryConfig): Mode {
  const selected = config.get('nebulaSummary');
  if (selected == null) return preset(config);
  if (statistic(selected)) return selected;
  if (selected === 'chart' && config.get('nebulaChart')) return selected;
  if (selected === 'money' && (mapped(config) || preset(config) === 'money')) return selected;
  return 'off';
}

export function summaryField(config: SummaryConfig, key: string): string {
  const value = config.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

/** Keep native row settings intact even on tables without nebulaTable metadata.
 * Read the live view config on each visibility check so a mode change is immediate. */
export function tableStatisticsOptions(options: unknown, config: unknown): unknown {
  if (!Array.isArray(options) || !config || typeof config !== 'object' ||
      !('get' in config) || typeof config.get !== 'function') return options;
  const view = config as SummaryConfig;
  const present = (items: unknown[]): boolean => items.some(item =>
    !!item && typeof item === 'object' && (('key' in item && item.key === 'nebulaSummary') ||
    ('items' in item && Array.isArray(item.items) && present(item.items))));
  if (present(options)) return options;
  const initial = preset(view);
  const choices = {off: '关闭', ...STATISTICS,
    ...(initial === 'chart' ? {chart: '柱状图'} : {}),
    ...(initial === 'money' || mapped(view) ? {money: '按币种汇总'} : {})};
  const native: unknown[] = options;
  return [...native, {type: 'group', displayName: '视图统计', items: [
    {type: 'dropdown', key: 'nebulaSummary', displayName: '统计方式', default: initial, options: choices},
    {type: 'property', key: 'nebulaSummaryProperty', displayName: '统计字段', placeholder: '选择数字字段',
      shouldHide: () => {const mode = summaryMode(view); return !statistic(mode) || mode === 'count';}},
    {type: 'property', key: 'nebulaSummaryGroupBy', displayName: '分组字段', placeholder: '不分组',
      shouldHide: () => !statistic(summaryMode(view))},
  ]}];
}
