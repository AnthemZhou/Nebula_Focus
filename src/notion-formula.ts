// Parse the declarative subset used by imported Notion schemas. A new
// operator or function must fail visibly, including inside an unchosen branch.
import {numberText} from './notion-number';
import {summarize} from './notion-aggregate';
import {betweenDates, dateNumber, formatCalendar, isoDate, localDate, looksLikeDate, offsetDate} from './notion-formula-date';
import {displayRuleValue, isStyled, joinText, styleText, type RuleValue} from './notion-text-style';
export {displayRuleValue, type RuleValue} from './notion-text-style';
type Expr = {kind: 'literal'; value: RuleValue} | {kind: 'variable'; name: string} |
  {kind: 'call'; name: string; args: Expr[]};
type GetProperty = (name: string, end?:boolean) => RuleValue;

// Keep row access separate from the serializable formula value. A plain list
// containing a path or ID must never grant current.prop access to that note.
type ReadMember = (key: string, name: string, end?:boolean) => RuleValue;
const readers = new WeakMap<RuleValue[], ReadMember>();
export function relationList(keys: string[], read: ReadMember) {
  readers.set(keys, read);
  return keys;
}

const precedence: Record<string, number> = {or: 1, and: 2, '==': 3, '!=': 3, '>': 4, '<': 4, '>=': 4, '<=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6};
const arities: Record<string, [number, number]> = {
  prop: [1, 1], abs: [1, 1], and: [2, Infinity], contains: [2, 2], empty: [1, 1],
  filter: [2, 2], first: [1, 1], format: [1, 1], formatDate: [2, 2], if: [3, 3], ifs: [2, Infinity], includes: [2, 2],
  join: [2, 2], length: [1, 1], lets: [3, Infinity], max: [1, Infinity], not: [1, 1], or: [2, Infinity],
  map: [2, 2], round: [1, 2], some: [2, 2], split: [2, 2], style: [1, Infinity], substring: [2, 3], sum: [1, Infinity],
  min: [1, Infinity], mean: [1, Infinity], median: [1, Infinity], floor: [1,1], ceil: [1,1],
  mod: [2,2], pow: [2,2], sqrt: [1,1], sign: [1,1], let: [3,3], every: [2,2],
  unique: [1,1], last: [1,1], at: [2,2], slice: [2,3], reverse: [1,1], flat: [1,1],
  lower: [1,1], upper: [1,1], concat: [1,Infinity],
  today:[0,0], now:[0,0], parseDate:[1,1], timestamp:[1,1], fromTimestamp:[1,1],
  day:[1,1], date:[1,1], year:[1,1], month:[1,1], week:[1,1], hour:[1,1], minute:[1,1],
  dateAdd:[3,3], dateSubtract:[3,3], dateBetween:[3,3], dateRange:[2,2], dateStart:[1,1], dateEnd:[1,1],
  find:[2,2], findIndex:[2,2], sort:[1,2], equal:[2,2], unequal:[2,2],
  exp:[1,1], ln:[1,1], log10:[1,1], log2:[1,1], pi:[0,0], e:[0,0],
  formatNumber:[1,3], toNumber: [1, 1], trim: [1, 1], unstyle: [1, Infinity],
};
export function parseFormula(source: string, checkArity = false): Expr {
  if (source.length>65536) throw Error('公式过长');
  const tokens = (source.match(/"(?:\\.|[^"\\])*"|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[\p{L}_][\p{L}\p{N}_]*|\/\*[\s\S]*?\*\/|==|!=|<=|>=|&&|\|\||\S/gu) ?? [])
    .filter(t=>!t.startsWith('/*')).map(t=>t==='&&'?'and':t==='||'?'or':t==='!'?'not':t);
  if (tokens.length > 8192) throw Error('公式过长');
  let index = 0;
  function consume(token: string) {
    if (tokens[index] !== token) throw Error('公式缺少 ' + token);
    index++;
  }
  function argumentsUntil(end: string): Expr[] {
    const result: Expr[] = [];
    if (tokens[index] !== end) {
      result.push(expression(0));
      while (tokens[index] === ',') { index++; result.push(expression(0)); }
    }
    consume(end);
    return result;
  }
  function call(name: string, receiver?: Expr): Expr {
    if (!Object.hasOwn(arities, name)) throw Error('未支持的公式函数 ' + name);
    consume('(');
    const args = argumentsUntil(')');
    const member = receiver && name === 'prop';
    const selected = member && receiver.kind==='call' && ['first','last','at','find'].includes(receiver.name);
    if (member && !selected && (receiver.kind !== 'variable' || receiver.name !== 'current'))
      throw Error('关联字段需要使用 current.prop 或选择一条关联记录');
    if (receiver && !member) args.unshift(receiver);
    const [min, max] = arities[name];
    if (checkArity && (args.length < min || args.length > max || (name === 'lets' && args.length % 2 === 0)))
      throw Error(name + ' 的参数数量不正确');
    if (selected) return {kind:'call',name:'memberProp',args:[receiver,...args]};
    return {kind: 'call', name: member ? 'currentProp' : name === 'let' ? 'lets' : name, args};
  }
  function expression(min: number): Expr {
    const token = tokens[index++];
    let left: Expr;
    if (!token) throw Error('公式缺少值');
    if (token.startsWith('"')) left = {kind: 'literal', value: JSON.parse(token) as string};
    else if (/^\d/.test(token)) left = {kind: 'literal', value: Number(token)};
    else if (token === 'true' || token === 'false') left = {kind: 'literal', value: token === 'true'};
    else if (token === '(') {left = expression(0); consume(')');}
    else if (token === '[') left = {kind: 'call', name: 'list', args: argumentsUntil(']')};
    else if (token === '-' || (token === 'not' && tokens[index] !== '('))
      left = {kind: 'call', name: token === '-' ? 'negate' : 'not', args: [expression(7)]};
    else if (/^[\p{L}_]/u.test(token)) left = tokens[index] === '(' ? call(token) : {kind: 'variable', name: token};
    else throw Error('未支持的公式符号 ' + token);
    while (tokens[index] === '.') {index++; left = call(tokens[index++], left);}
    while (Object.hasOwn(precedence, tokens[index]) && precedence[tokens[index]] >= min) {
      const name = tokens[index++], right = expression(precedence[name] + 1);
      left = {kind: 'call', name, args: [left, right]};
    }
    if (!min && tokens[index]==='?') {
      index++;
      const yes=expression(0);
      consume(':');
      left={kind:'call',name:'if',args:[left,yes,expression(0)]};
    }
    return left;
  }
  const result = expression(0);
  if (index !== tokens.length) throw Error('公式尾部有未解析内容');
  return result;
}

function numeric(value: RuleValue): number {
  const number = Number(displayRuleValue(value));
  if (!Number.isFinite(number)) throw Error('非有效数值');
  return number;
}
const empty = (v: RuleValue) => v === null || v === false || v === '' || v === 0 || (Array.isArray(v) && !v.length);
function equalityValue(value: RuleValue) {
  return isStyled(value) ? displayRuleValue(value) : value;
}
export function evaluateFormula(node: Expr, get: GetProperty, variables = new Map<string, RuleValue>(), rich = false,
  current?: GetProperty, clock=new Date()): RuleValue {
  if (node.kind === 'literal') return node.value;
  if (node.kind === 'variable') {
    if (!variables.has(node.name)) throw Error('未定义的公式变量 ' + node.name);
    return variables.get(node.name)!;
  }
  const args = node.args;
  const run = (arg: Expr) => evaluateFormula(arg, get, variables, rich, current, clock);
  const at = (i: number) => {if (!args[i]) throw Error('公式参数不足'); return run(args[i]);};
  const n = (i: number) => numeric(at(i)), s = (i: number) => displayRuleValue(at(i));
  // Notion numeric ordering with an unset property is false; arithmetic
  // and toNumber have their own coercion rules.
  const compare = (predicate: (a: number, b: number) => boolean) => {
    const a = at(0), b = at(1);
    if (a===null || b===null) return false;
    if (looksLikeDate(a) && looksLikeDate(b)) return predicate(isoDate(a).instant,isoDate(b).instant);
    return predicate(numeric(a),numeric(b));
  };
  switch (node.name) {
    case 'prop': return get(s(0));
    case 'currentProp': {
      if (!current) throw Error('current.prop 需要关联记录');
      return current(s(0));
    }
    case 'memberProp': {
      const selector=args[0];
      if (selector.kind!=='call') throw Error('请选择一条关联记录');
      const list=run(selector.args[0]);
      const read=Array.isArray(list) && readers.get(list);
      if (!read) throw Error('需要关联记录');
      const key=at(0);
      if (key===null) return null;
      if (typeof key!=='string') throw Error('关联值无效');
      return read(key,s(1));
    }
    case 'list': return args.map(run);
    case 'if': return !empty(at(0)) ? at(1) : at(2);
    case 'ifs': {
      for (let i = 0; i + 1 < args.length; i += 2) if (!empty(at(i))) return at(i + 1);
      return args.length % 2 ? at(args.length - 1) : null;
    }
    case 'lets': {
      const scope = new Map(variables);
      if (args.length % 2 !== 1) throw Error('变量绑定不完整');
      for (let i = 0; i + 1 < args.length; i += 2) {
        const binding = args[i]; if (binding.kind !== 'variable') throw Error('无效的变量绑定');
        scope.set(binding.name, evaluateFormula(args[i+1], get, scope, rich, current, clock));
      }
      return evaluateFormula(args[args.length-1], get, scope, rich, current, clock);
    }
    case 'empty': return empty(at(0));
    case 'and': return args.every(arg => !empty(run(arg)));
    case 'or': return args.some(arg => !empty(run(arg)));
    case 'not': return empty(at(0));
    case 'equal': case 'unequal': case '==': case '!=': {
      const left = at(0), right = at(1);
      const equal = equalityValue(left) === equalityValue(right);
      return node.name === '==' || node.name === 'equal' ? equal : !equal;
    }
    case '>': return compare((a,b) => a > b);
    case '<': return compare((a,b) => a < b);
    case '>=': return compare((a,b) => a >= b);
    case '<=': return compare((a,b) => a <= b);
    case '+': {
      const a = at(0), b = at(1);
      if (isStyled(a) || isStyled(b)) return joinText(a,b);
      return typeof a === 'string' || typeof b === 'string'
        ? displayRuleValue(a) + displayRuleValue(b) : numeric(a) + numeric(b);
    }
    case '-': return n(0) - n(1);
    case '*': return n(0) * n(1);
    case '/': {const result=n(0) / n(1); if (!Number.isFinite(result)) throw Error('除数为零'); return result;}
    case 'negate': return -n(0);
    case 'abs': return Math.abs(n(0));
    case 'round': {
      const digits = args.length === 2 ? n(1) : 0;
      if (!Number.isInteger(digits) || Math.abs(digits) > 15) throw Error('小数位数应为 -15 至 15 的整数');
      const factor = Math.pow(10,digits);
      return Math.round(n(0) * factor) / factor;
    }
    case 'ceil': return Math.ceil(n(0));
    case 'floor': return Math.floor(n(0));
    case 'sign': return Math.sign(n(0));
    case 'pi': return Math.PI;
    case 'e': return Math.E;
    case 'exp': return Math.exp(n(0));
    case 'ln': return Math.log(n(0));
    case 'log2': return Math.log2(n(0));
    case 'log10': return Math.log10(n(0));
    case 'sqrt': return Math.sqrt(n(0));
    case 'pow': return Math.pow(n(0), n(1));
    case '%': case 'mod': {const b = n(1); if (!b) throw Error('除数为零'); return n(0) % b;}
    case 'max': case 'min': case 'mean': case 'median':
      return summarize(node.name === 'mean' ? 'average' : node.name, args.map(run).flat());
    case 'format': return s(0);
    case 'formatNumber': {
      const text=numberText(n(0),args.length>=2?s(1):'number',args.length>2?n(2):undefined);
      if (text===undefined) throw Error('未支持的数字格式');
      return text;
    }
    case 'style': case 'unstyle': return rich ? styleText(at(0), args.slice(1).map(arg => displayRuleValue(run(arg))), node.name === 'unstyle') : s(0);
    case 'toNumber': {
      const value=at(0);
      return looksLikeDate(value) ? isoDate(value).instant : typeof value==='boolean' ? Number(value) : numeric(value);
    }
    case 'length': {const value = at(0); return Array.isArray(value) ? value.length : Array.from(displayRuleValue(value)).length;}
    case 'filter': case 'map': case 'some': case 'every': case 'find': case 'findIndex': case 'sort': {
      const list = at(0);
      if (!Array.isArray(list) || (args.length !== 2 && node.name!=='sort')) throw Error(node.name + ' 需要列表和表达式');
      const read = readers.get(list);
      const each = (item: RuleValue, index: number) => {
        const scope = new Map(variables);
        scope.set('current', item);
        scope.set('index', index);
        const property = read && typeof item === 'string' ? (name: string,end?:boolean) => read(item, name,end) : undefined;
        return evaluateFormula(args[1], get, scope, rich, property, clock);
      };
      if (node.name === 'sort') {
        const ordered=list.map((item,i)=>({item,by:args.length===2?each(item,i):item})).sort((a,b)=>
          typeof a.by==='number' && typeof b.by==='number' ? a.by-b.by :
            displayRuleValue(a.by).localeCompare(displayRuleValue(b.by),undefined,{numeric:true})).map(x=>x.item);
        if (read) readers.set(ordered,read);
        return ordered;
      }
      if (node.name === 'map') return list.map(each);
      const matches = (item: RuleValue, index: number) => !empty(each(item, index));
      if (node.name === 'find') return list.find(matches) ?? null;
      if (node.name === 'findIndex') return list.findIndex(matches);
      if (node.name === 'every') return list.every(matches);
      if (node.name === 'some') return list.some(matches);
      const filtered = list.filter(matches);
      if (read) readers.set(filtered, read);
      return filtered;
    }
    case 'lower': return s(0).toLowerCase();
    case 'upper': return s(0).toUpperCase();
    case 'concat': {
      const lists = args.map(run);
      if (!lists.every(Array.isArray)) throw Error('concat 需要列表');
      return lists.flat() as RuleValue[];
    }
    case 'last': case 'at': case 'unique': case 'flat': case 'slice': case 'reverse': case 'first': {
      const list = at(0);
      if (!Array.isArray(list)) throw Error(node.name + ' 需要列表');
      if (node.name === 'first') return list[0] ?? null;
      if (node.name === 'last') return list[list.length-1] ?? null;
      if (node.name === 'at') return list[n(1)] ?? null;
      if (node.name === 'flat') return list.flat();
      const output = node.name === 'slice' ? list.slice(n(1), args.length > 2 ? n(2) : undefined) :
        node.name === 'reverse' ? [...list].reverse() : summarize('show_unique', list) as RuleValue[];
      const reader = readers.get(list);
      if (reader) readers.set(output, reader);
      return output;
    }
    case 'sum': {
      if (!args.length) throw Error('sum 需要数值或列表');
      let total = 0;
      for (const value of args.map(run).flat()) {
        if (value === null || value === '') continue;
        if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('sum 需要数值列表');
        total += value;
      }
      return total;
    }
    case 'includes': {
      const value = at(0);
      if (!Array.isArray(value)) throw Error('includes 需要列表');
      const needle = equalityValue(at(1));
      return value.some(item => equalityValue(item) === needle);
    }
    case 'contains': return s(0).includes(s(1));
    case 'split': {
      const text = s(0), delimiter = s(1);
      return delimiter ? text.split(delimiter) : Array.from(text);
    }
    case 'join': {
      const list = at(0), delimiter = s(1);
      if (!Array.isArray(list)) throw Error('join 需要列表');
      return list.map(displayRuleValue).join(delimiter);
    }
    case 'trim': return s(0).trim();
    case 'substring': return Array.from(s(0)).slice(n(1), args.length > 2 ? n(2) : undefined).join('');
    case 'now': case 'today': return localDate(clock,node.name==='now');
    case 'parseDate': {const value=s(0);if (!value) return null;isoDate(value);return value;}
    case 'fromTimestamp': return localDate(new Date(n(0)),true);
    case 'formatDate': return formatCalendar(s(0),s(1));
    case 'minute': case 'hour': case 'day': case 'date': case 'week': case 'month': case 'year': case 'timestamp': {
      const value=s(0);
      return value ? dateNumber(node.name,value) : null;
    }
    case 'dateAdd': case 'dateSubtract': {
      const value=s(0);
      return value ? offsetDate(value,n(1)*(node.name==='dateAdd'?1:-1),s(2)) : null;
    }
    case 'dateBetween': {
      const a=s(0), b=s(1);
      return a && b ? betweenDates(a,b,s(2)) : null;
    }
    case 'dateRange': {
      const a=s(0), b=s(1);
      if (!a || !b) return null;
      isoDate(a);isoDate(b);
      return a+' → '+b;
    }
    case 'dateStart': case 'dateEnd': {
      const input=args[0],end=node.name==='dateEnd';
      let value:string;
      if (end && input?.kind==='call' && (input.name==='prop' || input.name==='currentProp')) {
        const read=input.name==='prop'?get:current;
        if (!read || !input.args[0]) throw Error('日期字段无效');
        value=displayRuleValue(read(displayRuleValue(run(input.args[0])),true));
      } else value=s(0);
      if (!value) return null;
      const parts=value.split(' → ');
      const date=parts[end?parts.length-1:0];
      isoDate(date);
      return date;
    }
    default: throw Error('未支持的公式操作 ' + node.name);
  }
}
