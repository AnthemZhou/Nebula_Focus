// Parse the declarative subset used by imported Notion schemas. A new
// operator or function must fail visibly, including inside an unchosen branch.
import {bind, flattenList, readerAt, reorder, scopeOf, uniqueMembers, type ReadField, type Reference, type Variables} from './notion-formula-value';
export {relationList} from './notion-formula-value';
import {numberText} from './notion-number';
import {summarize} from './notion-aggregate';
import {matchText,repeatText} from './notion-pattern';
import {checkTree,FormulaPass} from './notion-formula-pass';
import {betweenDates, dateEdge, dateNumber, formatCalendar, isoDate, localDate, looksLikeDate, offsetDate} from './notion-formula-date';
import {displayRuleValue, isStyled, joinText, linkText, styleText, type RuleValue} from './notion-text-style';
export {displayRuleValue, type RuleValue} from './notion-text-style';
export type Expr = {kind: 'literal'; value: RuleValue} | {kind: 'variable'; name: string} |
  {kind: 'call'; name: string; args: Expr[]};
const precedence: Record<string, number> = {or: 1, and: 2, '==': 3, '!=': 3, '>': 4, '<': 4, '>=': 4, '<=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6};
const arities: Record<string, [number, number]> = {
  id:[0,1],name:[1,1],email:[1,1],link:[2,2],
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
  add:[2,2],subtract:[2,2],multiply:[2,2],divide:[2,2],cbrt:[1,1],
  test:[2,2],match:[2,2],replace:[3,3],replaceAll:[3,3],repeat:[2,2],
};
export const formulaNames=Object.keys(arities);
export function parseFormula(source: string, checkArity = false): Expr {
  if (source.length>65536) throw Error('公式过长');
  const tokens = (source.match(/"(?:\\.|[^"\\])*"|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[\p{L}_][\p{L}\p{N}_]*|\/\*[\s\S]*?\*\/|==|!=|<=|>=|&&|\|\||\S/gu) ?? [])
    .filter(t=>!t.startsWith('/*')).map(t=>t==='&&'?'and':t==='||'?'or':t==='!'?'not':t);
  if (tokens.length > 8192) throw Error('公式过长');
  let index = 0,depth=0;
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
    const selected = member && (receiver.kind==='variable' && receiver.name!=='current' ||
      receiver.kind==='call' && ['first','last','at','find'].includes(receiver.name));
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
    if (++depth>192) throw Error('公式嵌套过深，请拆分计算');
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
    depth--;
    return left;
  }
  const result = expression(0);
  if (index !== tokens.length) throw Error('公式尾部有未解析内容');
  checkTree(result);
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
export function evaluateFormula(node: Expr, get: ReadField, variables:Variables = new Map(), rich = false,
  current?: ReadField, clock=new Date(), reference?:Reference,pass=new FormulaPass()): RuleValue {
  const cache=pass.start(node,!reference && variables.size>0);
  const cached=cache?.get(node);
  if (cached!==undefined) return cached;
  const value=evaluateNode(node,get,variables,rich,current,clock,reference,pass);
  pass.charge(value);
  cache?.set(node,value);
  return value;
}
function evaluateNode(node:Expr,get:ReadField,variables:Variables,rich:boolean,
  current:ReadField|undefined,clock:Date,reference:Reference|undefined,pass:FormulaPass):RuleValue {
  if (node.kind === 'literal') return node.value;
  if (node.kind === 'variable') {
    if (!variables.has(node.name)) throw Error('未定义的公式变量 ' + node.name);
    if (reference) reference.read=variables.refs?.get(node.name);
    return variables.get(node.name)!;
  }
  const args = node.args;
  const capture = (arg:Expr, ref?:Reference) => evaluateFormula(arg,get,variables,rich,current,clock,ref,pass);
  const run = (arg:Expr)=>capture(arg);
  const result = (arg:Expr)=>capture(arg,reference);
  const at = (i: number) => {if (!args[i]) throw Error('公式参数不足'); return run(args[i]);};
  const n = (i: number) => numeric(at(i)), s = (i: number) => displayRuleValue(at(i));
  const combined=()=>{
    const parts=args.map(run);
    pass.charge(parts);
    return parts;
  };
  // Notion numeric ordering with an unset property is false; arithmetic
  // and toNumber have their own coercion rules.
  const compare = (predicate: (a: number, b: number) => boolean) => {
    const a = at(0), b = at(1);
    if (a===null || b===null) return false;
    if (looksLikeDate(a) && looksLikeDate(b)) return predicate(isoDate(dateEdge(a)).instant,isoDate(dateEdge(b)).instant);
    return predicate(numeric(a),numeric(b));
  };
  switch (node.name) {
    case 'prop': case 'currentProp': case 'memberProp': {
      let read=node.name==='prop'?get:current;
      if (node.name==='memberProp') {
        const member:Reference={};
        if (capture(args[0],member)===null) return null;
        read=member.read;
      }
      if (!read) throw Error('需要关联记录');
      const key=s(node.name==='memberProp'?1:0);
      if (reference) reference.read=field=>{
        if (typeof field==='string' || field.info==='id' || field.field) throw Error('需要关联记录');
        return read({...field,field:key});
      };
      return read(key);
    }
    case 'name': case 'email': case 'id': {
      if (node.name==='id' && !args.length) return get({info:'id'});
      const member:Reference={};
      if (capture(args[0],member)===null) return null;
      if (!member.read) throw Error(node.name==='id'?'请选择一条关联记录':'请选择一位成员');
      return member.read({info:node.name});
    }
    case 'list': return args.map(run);
    case 'if': return result(args[!empty(at(0))?1:2]);
    case 'ifs': {
      for (let i = 0; i + 1 < args.length; i += 2) if (!empty(at(i))) return result(args[i+1]);
      return args.length % 2 ? result(args[args.length-1]) : null;
    }
    case 'lets': {
      const scope = scopeOf(variables);
      if (args.length % 2 !== 1) throw Error('变量绑定不完整');
      for (let i = 0; i + 1 < args.length; i += 2) {
        const binding = args[i]; if (binding.kind !== 'variable') throw Error('无效的变量绑定');
        const ref:Reference={};
        bind(scope,binding.name,evaluateFormula(args[i+1],get,scope,rich,current,clock,ref,pass),ref);
      }
      return evaluateFormula(args[args.length-1], get, scope, rich, current, clock,reference,pass);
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
    case 'add': return n(0)+n(1);
    case 'subtract': case '-': return n(0) - n(1);
    case 'multiply': case '*': return n(0) * n(1);
    case 'divide': case '/': {
      const result=n(0)/n(1);
      if (!Number.isFinite(result)) throw Error('除数为零');
      return result;
    }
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
    case 'cbrt': return Math.cbrt(n(0));
    case 'pow': return Math.pow(n(0), n(1));
    case '%': case 'mod': {const b = n(1); if (!b) throw Error('除数为零'); return n(0) % b;}
    case 'max': case 'min': case 'mean': case 'median':
      return summarize(node.name === 'mean' ? 'average' : node.name, combined().flat());
    case 'format': return s(0);
    case 'link': {
      const label=at(0),url=s(1);
      return rich?linkText(label,url):displayRuleValue(label);
    }
    case 'formatNumber': {
      const text=numberText(n(0),args.length>=2?s(1):'number',args.length>2?n(2):undefined);
      if (text===undefined) throw Error('未支持的数字格式');
      return text;
    }
    case 'style': case 'unstyle': return rich ? styleText(at(0), args.slice(1).map(arg => displayRuleValue(run(arg))), node.name === 'unstyle') : s(0);
    case 'toNumber': {
      const value=at(0);
      return looksLikeDate(value) ? isoDate(dateEdge(value)).instant : typeof value==='boolean' ? Number(value) : numeric(value);
    }
    case 'length': {const value = at(0); return Array.isArray(value) ? value.length : Array.from(displayRuleValue(value)).length;}
    case 'filter': case 'map': case 'some': case 'every': case 'find': case 'findIndex': case 'sort': {
      const list = at(0);
      if (!Array.isArray(list) || (args.length !== 2 && node.name!=='sort')) throw Error(node.name + ' 需要列表和表达式');
      const each = (item: RuleValue, index: number) => {
        const scope=scopeOf(variables),property=readerAt(list,index);
        bind(scope,'current',item,{read:property});
        bind(scope,'index',index);
        return evaluateFormula(args[1], get, scope, rich, property, clock,undefined,pass);
      };
      if (node.name === 'sort') {
        const ordered=list.map((item,i)=>({i,by:args.length===2?each(item,i):item})).sort((a,b)=>
          typeof a.by==='number' && typeof b.by==='number' ? a.by-b.by :
            displayRuleValue(a.by).localeCompare(displayRuleValue(b.by),undefined,{numeric:true})).map(x=>x.i);
        return reorder(list,ordered);
      }
      if (node.name === 'map') return list.map(each);
      const matches = (item: RuleValue, index: number) => !empty(each(item, index));
      if (node.name === 'find') {
        const i=list.findIndex(matches);
        if (reference) reference.read=readerAt(list,i);
        return list[i]??null;
      }
      if (node.name === 'findIndex') return list.findIndex(matches);
      if (node.name === 'every') return list.every(matches);
      if (node.name === 'some') return list.some(matches);
      return reorder(list,Array.from(list.keys()).filter(i=>matches(list[i],i)));
    }
    case 'lower': return s(0).toLowerCase();
    case 'upper': return s(0).toUpperCase();
    case 'concat': {
      const lists = combined();
      if (!lists.every(Array.isArray)) throw Error('concat 需要列表');
      return flattenList(lists);
    }
    case 'last': case 'at': case 'unique': case 'flat': case 'slice': case 'reverse': case 'first': {
      const list = at(0);
      if (!Array.isArray(list)) throw Error(node.name + ' 需要列表');
      if (node.name==='first' || node.name==='last' || node.name==='at') {
        const i=node.name==='first'?0:node.name==='last'?list.length-1:n(1);
        if (reference) reference.read=readerAt(list,i);
        return list[i]??null;
      }
      if (node.name==='flat') return flattenList(list);
      const indices=Array.from(list.keys());
      if (node.name==='slice') return reorder(list,indices.slice(n(1),args.length>2?n(2):undefined));
      if (node.name==='reverse') return reorder(list,indices.reverse());
      return uniqueMembers(list)??summarize('show_unique',list);
    }
    case 'sum': {
      if (!args.length) throw Error('sum 需要数值或列表');
      let total = 0;
      for (const value of combined().flat()) {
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
    case 'repeat': return repeatText(s(0),n(1));
    case 'test': case 'match':return matchText(node.name,s(0),s(1));
    case 'replace': case 'replaceAll':return matchText(node.name,s(0),s(1),s(2));
    case 'split': {
      const text = s(0), delimiter = s(1);
      return delimiter ? text.split(delimiter) : Array.from(text);
    }
    case 'join': {
      const list = at(0), delimiter = s(1);
      if (!Array.isArray(list)) throw Error('join 需要列表');
      pass.join(list.length,delimiter);
      return list.map(displayRuleValue).join(delimiter);
    }
    case 'trim': return s(0).trim();
    case 'substring': return Array.from(s(0)).slice(n(1), args.length > 2 ? n(2) : undefined).join('');
    case 'now': case 'today': return localDate(clock,node.name==='now');
    case 'parseDate': {const value=s(0);if (!value) return null;isoDate(value);return value;}
    case 'fromTimestamp': return localDate(new Date(n(0)),true);
    case 'formatDate': return formatCalendar(dateEdge(s(0)),s(1));
    case 'minute': case 'hour': case 'day': case 'date': case 'week': case 'month': case 'year': case 'timestamp': {
      const value=s(0);
      return value ? dateNumber(node.name,dateEdge(value)) : null;
    }
    case 'dateAdd': case 'dateSubtract': {
      const value=s(0);
      return value ? offsetDate(dateEdge(value),n(1)*(node.name==='dateAdd'?1:-1),s(2)) : null;
    }
    case 'dateBetween': {
      const a=s(0), b=s(1);
      return a && b ? betweenDates(dateEdge(a),dateEdge(b),s(2)) : null;
    }
    case 'dateRange': {
      const a=dateEdge(s(0)), b=dateEdge(s(1),true);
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
      const date=dateEdge(value,end);
      isoDate(date);
      return date;
    }
    default: throw Error('未支持的公式操作 ' + node.name);
  }
}
