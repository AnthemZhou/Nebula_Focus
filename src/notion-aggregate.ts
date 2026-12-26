import {displayRuleValue, isStyled, type RuleValue} from './notion-text-style';

// A zero amount and an unchecked checkbox are both present values. Notion's
// empty() predicate for formulas deliberately has different semantics.
export const rollupNames = {
  show_original:'显示原始值', show_unique:'显示唯一值',
  count:'统计全部', count_values:'非空计数', unique:'唯一值计数', empty:'空值计数', not_empty:'非空计数',
  percent_empty:'空值占比', percent_not_empty:'非空占比',
  sum:'求和', average:'平均值', median:'中位数', min:'最小值', max:'最大值', range:'极差',
  checked:'已勾选', unchecked:'未勾选', percent_checked:'已勾选占比', percent_unchecked:'未勾选占比',
  earliest_date:'最早日期', latest_date:'最晚日期', date_range:'日期范围（天）',
} as const;
export type RollupMethod = keyof typeof rollupNames;

export function rollupMethods(type?: string) {
  return (Object.keys(rollupNames) as RollupMethod[]).filter(name => {
    if (['sum','average','median','min','max','range'].includes(name)) return ['number','formula','rollup'].includes(type ?? '');
    if (name.includes('checked')) return type === 'checkbox' || type === 'formula';
    if (name.includes('date')) return ['date','created_time','last_edited_time'].includes(type ?? '');
    return true;
  });
}

export function summarize(method: string, values: RuleValue[]): RuleValue {
  if (!Object.hasOwn(rollupNames, method)) throw Error('不支持的汇总方式');
  if (method === 'show_original') return values;
  if (method === 'count') return values.length;
  const present = values.filter(v => v !== null && v !== '' && (!Array.isArray(v) || v.length > 0));
  const ratio = (count: number) => values.length ? count / values.length : null;
  switch (method) {
    case 'empty': return values.length - present.length;
    case 'count_values': case 'not_empty': return present.length;
    case 'percent_empty': return ratio(values.length - present.length);
    case 'percent_not_empty': return ratio(present.length);
    case 'unique': case 'show_unique': {
      const map = new Map<string, RuleValue>();
      for (const v of present.flat()) {
        const id = JSON.stringify(isStyled(v) ? displayRuleValue(v) : v);
        if (!map.has(id)) map.set(id, v);
      }
      return method === 'unique' ? map.size : Array.from(map.values());
    }
    case 'checked': case 'unchecked': case 'percent_checked': case 'percent_unchecked': {
      if (present.some(v => typeof v !== 'boolean')) throw Error('请选择复选框字段');
      const count = present.filter(v => v === !method.endsWith('unchecked')).length;
      return method.startsWith('percent_') ? ratio(count) : count;
    }
    case 'earliest_date': case 'latest_date': case 'date_range': {
      const days = present.map(v => {
        if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(v) || !Number.isFinite(Date.parse(v)))
          throw Error('汇总字段包含无效日期');
        return v;
      }).sort((a,b) => Date.parse(a) - Date.parse(b));
      if (!days.length) return null;
      if (method === 'date_range') return (Date.parse(days[days.length-1])-Date.parse(days[0])) / 86400000;
      return method === 'earliest_date' ? days[0] : days[days.length-1];
    }
  }
  const numbers = present.map(v => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw Error('汇总字段包含非数值');
    return v;
  });
  if (!numbers.length) return method === 'sum' ? 0 : null;
  if (method === 'sum' || method === 'average') {
    const sum = numbers.reduce((a,b) => a+b, 0);
    return method === 'sum' ? sum : sum / numbers.length;
  }
  numbers.sort((a,b) => a-b);
  const mid = Math.floor(numbers.length/2), min = numbers[0], max = numbers[numbers.length-1];
  return method === 'min' ? min : method === 'max' ? max : method === 'range' ? max - min :
    numbers.length % 2 ? numbers[mid] : (numbers[mid-1] + numbers[mid])/2;
}
