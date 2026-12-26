import type {RuleProperty} from './notion-rule-model';
import type {RuleValue} from './notion-text-style';

export function displayFormat(spec?:RuleProperty) {
  return spec?.numberFormat ?? (spec?.rollup?.function?.startsWith('percent_') ? 'percent' : undefined);
}
export function formattedResult(value:RuleValue,spec?:RuleProperty) {
  const format=displayFormat(spec);
  return typeof value==='number' && format ? numberText(value,format) ?? value : value;
}

// Formatting is display-only. Sorts, saved values, links and formula inputs
// always use the original number, including all of its fractional digits.
const currencies = {
  yuan:'CNY',dollar:'USD',euro:'EUR',yen:'JPY',pound:'GBP',won:'KRW',rupee:'INR',canadian_dollar:'CAD',
  australian_dollar:'AUD',hong_kong_dollar:'HKD',singapore_dollar:'SGD',new_taiwan_dollar:'TWD',
  cny:'CNY',usd:'USD',eur:'EUR',jpy:'JPY',gbp:'GBP',hkd:'HKD',twd:'TWD',cad:'CAD',aud:'AUD',
};
const formats=new Map<string,Intl.NumberFormat>();
export function numberText(value:number,format:string,digits?:number) {
  const currency=Object.hasOwn(currencies,format)?currencies[format as keyof typeof currencies]:undefined;
  if (!currency && !['number','number_with_commas','percent'].includes(format)) return;
  if (digits!==undefined && (!Number.isInteger(digits) || digits<0 || digits>15)) throw Error('小数位数应为 0 至 15 的整数');
  const key=format+'/'+String(digits);
  let formatter=formats.get(key);
  if (!formatter) {
    const style:Intl.NumberFormatOptions=currency?{style:'currency',currency} :
      format==='percent'?{style:'percent',maximumFractionDigits:2} :
        {style:'decimal',useGrouping:format==='number_with_commas',maximumFractionDigits:6};
    if (digits!==undefined) style.minimumFractionDigits=style.maximumFractionDigits=digits;
    formatter=new Intl.NumberFormat('zh-CN',style);
    formats.set(key,formatter);
  }
  return formatter.format(value);
}
