// Parse the declarative subset used by imported Notion finance schemas. A new
// operator or function must fail visibly, including inside an unchosen branch.
import {displayRuleValue, isStyled, joinText, styleText, type RuleValue} from './notion-text-style';
export {displayRuleValue, type RuleValue} from './notion-text-style';
type Expr = {kind: 'literal'; value: RuleValue} | {kind: 'variable'; name: string} |
  {kind: 'call'; name: string; args: Expr[]};
type GetProperty = (name: string) => RuleValue;

// Keep row access separate from the serializable formula value. A plain list
// containing a path or ID must never grant current.prop access to that note.
type ReadMember = (key: string, name: string) => RuleValue;
const readers = new WeakMap<RuleValue[], ReadMember>();
export function relationList(keys: string[], read: ReadMember) {
  readers.set(keys, read);
  return keys;
}

const precedence: Record<string, number> = {or: 1, and: 2, '==': 3, '!=': 3, '>': 4, '<': 4, '>=': 4, '<=': 4, '+': 5, '-': 5, '*': 6, '/': 6};
const arities: Record<string, [number, number]> = {
  prop: [1, 1], abs: [1, 1], and: [2, Infinity], contains: [2, 2], empty: [1, 1],
  filter: [2, 2], first: [1, 1], format: [1, 1], formatDate: [2, 2], if: [3, 3], ifs: [2, Infinity], includes: [2, 2],
  join: [2, 2], length: [1, 1], lets: [3, Infinity], max: [1, Infinity], not: [1, 1], or: [2, Infinity],
  map: [2, 2], round: [1, 1], some: [2, 2], split: [2, 2], style: [1, Infinity], substring: [2, 3], sum: [1, Infinity],
  toNumber: [1, 1], trim: [1, 1], unstyle: [1, Infinity],
};
export function parseFormula(source: string, checkArity = false): Expr {
  const tokens = source.match(/"(?:\\.|[^"\\])*"|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_][\w]*|==|!=|<=|>=|\S/gu) ?? [];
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
    if (member && (receiver.kind !== 'variable' || receiver.name !== 'current'))
      throw Error('关联字段需要使用 current.prop');
    if (receiver && !member) args.unshift(receiver);
    const [min, max] = arities[name];
    if (checkArity && (args.length < min || args.length > max || (name === 'lets' && args.length % 2 === 0)))
      throw Error(name + ' 的参数数量不正确');
    return {kind: 'call', name: member ? 'currentProp' : name, args};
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
    else if (/^[A-Za-z_]/.test(token)) left = tokens[index] === '(' ? call(token) : {kind: 'variable', name: token};
    else throw Error('未支持的公式符号 ' + token);
    while (tokens[index] === '.') {index++; left = call(tokens[index++], left);}
    while (Object.hasOwn(precedence, tokens[index]) && precedence[tokens[index]] >= min) {
      const name = tokens[index++], right = expression(precedence[name] + 1);
      left = {kind: 'call', name, args: [left, right]};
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
  current?: GetProperty): RuleValue {
  if (node.kind === 'literal') return node.value;
  if (node.kind === 'variable') {
    if (!variables.has(node.name)) throw Error('未定义的公式变量 ' + node.name);
    return variables.get(node.name)!;
  }
  const args = node.args;
  const run = (arg: Expr) => evaluateFormula(arg, get, variables, rich, current);
  const at = (i: number) => {if (!args[i]) throw Error('公式参数不足'); return run(args[i]);};
  const n = (i: number) => numeric(at(i)), s = (i: number) => displayRuleValue(at(i));
  // Notion numeric ordering with an unset property is false; arithmetic
  // and toNumber have their own coercion rules.
  const compare = (predicate: (a: number, b: number) => boolean) => {
    const a = at(0), b = at(1);
    return a !== null && b !== null && predicate(numeric(a), numeric(b));
  };
  switch (node.name) {
    case 'prop': return get(s(0));
    case 'currentProp': {
      if (!current) throw Error('current.prop 需要关联记录');
      return current(s(0));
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
        scope.set(binding.name, evaluateFormula(args[i+1], get, scope, rich, current));
      }
      return evaluateFormula(args[args.length-1], get, scope, rich, current);
    }
    case 'empty': return empty(at(0));
    case 'and': return args.every(arg => !empty(run(arg)));
    case 'or': return args.some(arg => !empty(run(arg)));
    case 'not': return empty(at(0));
    case '==': case '!=': {
      const left = at(0), right = at(1);
      const equal = equalityValue(left) === equalityValue(right);
      return node.name === '==' ? equal : !equal;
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
    case 'round': return Math.round(n(0));
    case 'max': return Math.max(...args.map(arg => numeric(run(arg))));
    case 'format': return s(0);
    case 'style': case 'unstyle': return rich ? styleText(at(0), args.slice(1).map(arg => displayRuleValue(run(arg))), node.name === 'unstyle') : s(0);
    case 'toNumber': return n(0);
    case 'length': {const value = at(0); return Array.isArray(value) ? value.length : Array.from(displayRuleValue(value)).length;}
    case 'filter': case 'map': case 'some': {
      const list = at(0);
      if (!Array.isArray(list) || args.length !== 2) throw Error(node.name + ' 需要列表和表达式');
      const read = readers.get(list);
      const each = (item: RuleValue, index: number) => {
        const scope = new Map(variables);
        scope.set('current', item);
        scope.set('index', index);
        const property = read && typeof item === 'string' ? (name: string) => read(item, name) : undefined;
        return evaluateFormula(args[1], get, scope, rich, property);
      };
      if (node.name === 'map') return list.map(each);
      const matches = (item: RuleValue, index: number) => !empty(each(item, index));
      if (node.name === 'some') return list.some(matches);
      const filtered = list.filter(matches);
      if (read) readers.set(filtered, read);
      return filtered;
    }
    case 'first': {
      const list = at(0);
      if (!Array.isArray(list)) throw Error('first 需要列表');
      return list[0] ?? null;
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
    case 'formatDate': {
      const value = s(0);
      if (s(1) !== 'YYYY-MM' || !/^\d{4}-\d{2}-\d{2}(?:$|T\d{2}:\d{2})/.test(value)) throw Error('仅支持按原始日期取月份');
      return value.slice(0,7);
    }
    default: throw Error('未支持的公式操作 ' + node.name);
  }
}
