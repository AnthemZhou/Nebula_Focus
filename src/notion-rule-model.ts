import {summarize} from './notion-aggregate';
import {checkLocalReceipt, type ReceiptSpec} from './local-receipt';
import {evaluateFormula, parseFormula, relationList, type RuleValue} from './notion-formula';

export type Rollup = {function: string; relation_property_name: string; rollup_property_name: string};
export type RuleProperty = {
  type: string; numberFormat?:string; nf_datetime?: boolean; nf_receipt?: ReceiptSpec; formula?: {expression: string};
  relation?: {data_source_id: string; dual_property?: {synced_property_name: string}};
  rollup?: Rollup;
};
export type RuleSources = Record<string, {name?: string; folder?: string; properties: Record<string, RuleProperty>}>;
export type RuleRow = {key: string; source: string; properties: Record<string, unknown>};
export type RuleResult = {name: string; value: RuleValue} | {name: string; error: string};
export const computed = (type: string) => type === 'formula' || type === 'rollup';

function links(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [];
  const values = Array.isArray(value) ? value : [value];
  if (!values.every((v): v is string => typeof v === 'string' && v.length > 0)) throw Error('关联值格式无效');
  return values;
}

function requireAvailable(row:RuleRow,name:string) {
  const unavailable=row.properties.nf_unavailable_fields;
  if (Array.isArray(unavailable) && unavailable.includes(name)) throw Error('这个字段尚未完整导入 ' + name);
}

function validateNumbers(value:RuleValue) {
  if (Array.isArray(value)) value.forEach(validateNumbers);
  else if (typeof value === 'number' && !Number.isFinite(value)) throw Error('计算结果不是有限数值');
}

// All results are transient. A missing, external or conflicting link makes its
// rollup unavailable instead of contributing a plausible but incomplete total.
export class NotionRuleModel {
  private byKey = new Map<string, RuleRow>();
  private parsed = new Map<string, ReturnType<typeof parseFormula>>();
  private results = new Map<RuleRow, Map<string, RuleValue>>();
  private computing = new Map<RuleRow, Set<string>>();
  private inverse = new Map<string, Map<string, Set<string>>>();
  constructor(readonly sources: RuleSources, private rows: RuleRow[],
    private resolve: (reference: string, row: RuleRow) => string | undefined, private rich = false,
    private observe?: (parent:string,child:string)=>void, private clock = new Date()) {
    for (const row of rows) {
      if (this.byKey.has(row.key)) throw Error('记录路径重复');
      this.byKey.set(row.key, row);
    }
  }
  fields(row: RuleRow, selection: string[] = []): RuleResult[] {
    const schema = this.sources[row.source]?.properties;
    if (!schema) throw Error('记录所属数据库不在规则文件中');
    const names = selection.length ? [...new Set(selection)] : Object.keys(schema).filter(name => computed(schema[name].type));
    return names.map(name => {
      if (!Object.hasOwn(schema,name) || !computed(schema[name].type)) return {name,error:'字段不是已定义的公式或汇总'};
      try {return {name, value: this.get(row, name)};}
      catch (error) {return {name, error: error instanceof Error ? error.message : '无法核算'};}
    });
  }
  private reverseIndex(source: string, name: string) {
    const cacheKey = JSON.stringify([source,name]);
    let index = this.inverse.get(cacheKey);
    if (index) return index;
    index = new Map();
    for (const row of this.rows) {
      if (row.source !== source) continue;
      for (const link of links(row.properties[name])) {
        const key = this.resolve(link, row);
        if (!key) continue;
        let members = index.get(key); if (!members) index.set(key, members = new Set());
        members.add(row.key);
      }
    }
    this.inverse.set(cacheKey,index); return index;
  }
  private related(row: RuleRow, name: string) {
    requireAvailable(row,name);
    const relation = this.sources[row.source].properties[name]?.relation;
    if (!relation) throw Error('缺少汇总关联字段');
    const members = new Set<string>();
    const back = relation.dual_property?.synced_property_name;
    for (const ref of links(row.properties[name])) {
      const key = this.resolve(ref, row), target = key ? this.byKey.get(key) : undefined;
      if (!target || target.source !== relation.data_source_id) throw Error('有未导入或跨库的关联记录');
      members.add(target.key);
    }
    // Locally created records can carry the reverse relation before the parent
    // note is edited. Include that membership exactly once.
    if (back) {
      // The index already resolves every backlink. Re-scanning a shared
      // parent's entire list for each child would make this quadratic.
      const reverse = this.reverseIndex(relation.data_source_id,back).get(row.key);
      for (const key of members) {
        if (!reverse?.has(key)) throw Error('双向关联不一致，需核对关联记录');
      }
      if (reverse) for (const key of reverse) members.add(key);
    }
    return members;
  }
  private rollup(row: RuleRow, p: RuleProperty): RuleValue {
    const spec = p.rollup;
    if (!spec) throw Error('不支持的汇总方式');
    const members = this.related(row, spec.relation_property_name);
    const values = Array.from(members, key => {
      this.observe?.(row.key,key);
      return this.get(this.byKey.get(key)!, spec.rollup_property_name);
    });
    return summarize(spec.function, values);
  }
  get(row: RuleRow, name: string, end = false): RuleValue {
    const schema = this.sources[row.source]?.properties;
    if (!schema || !Object.hasOwn(schema, name)) throw Error('找不到字段 ' + name);
    const spec = schema[name], raw = row.properties[name];
    if (!computed(spec.type)) requireAvailable(row,name);
    if (end && spec.type==='date') {
      const ranges=row.properties.nf_date_ranges;
      if (ranges && typeof ranges==='object' && Object.hasOwn(ranges,name)) {
        const range=(ranges as Record<string,{start?:unknown;end?:unknown}>)[name];
        if (range?.start===raw && typeof range?.end==='string' && range.end) return range.end;
      }
    }
    if (!computed(spec.type) && !(spec.type === 'relation' && spec.relation)) {
      if (spec.type === 'relation' || spec.type === 'multi_select' || spec.type === 'people' || spec.type === 'files') return links(raw);
      if (raw === undefined || raw === null) {
        if (spec.type === 'checkbox') return false;
        return ['title','rich_text','text','select','status'].includes(spec.type) ? '' : null;
      }
      if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') return raw;
      throw Error('不支持的字段值 ' + name);
    }
    let cache = this.results.get(row); if (!cache) this.results.set(row, cache = new Map<string, RuleValue>());
    if (cache.has(name)) return cache.get(name)!;
    let stack = this.computing.get(row); if (!stack) this.computing.set(row, stack = new Set());
    if (stack.has(name)) throw Error('循环计算依赖 ' + name);
    stack.add(name);
    try {
      let value: RuleValue;
      if (spec.type === 'relation') {
        const members = this.related(row, name);
        value = relationList([...members], (key, property, end) => {
          if (!members.has(key)) throw Error('无效的关联记录');
          this.observe?.(row.key,key);
          return this.get(this.byKey.get(key)!, property,end);
        });
      } else if (spec.type === 'rollup') value = this.rollup(row, spec);
      else {
        const expr = spec.formula?.expression;
        if (!expr) throw Error('缺少公式原文');
        let parsed = this.parsed.get(expr);
        if (!parsed) {parsed = parseFormula(expr); this.parsed.set(expr,parsed);}
        const receiptStatus = spec.nf_receipt && checkLocalReceipt(spec.nf_receipt,row,{
          rows:this.rows,
          linked:(from,field)=>links(from.properties[field]).map(ref=>{
            const target=this.byKey.get(this.resolve(ref,from)??'');
            if (!target || target.source!==this.sources[from.source]?.properties[field]?.relation?.data_source_id)
              throw Error('凭证引用的来源不可用');
            return target;
          }),
        });
        value = receiptStatus ?? evaluateFormula(parsed, (property,end) => this.get(row,property,end), undefined, this.rich,undefined,this.clock);
      }
      validateNumbers(value);
      cache.set(name,value); return value;
    } finally {stack.delete(name);}
  }
}
