import type {App, TFile} from 'obsidian';
import {computed, NotionRuleModel, type RuleRow} from './notion-rule-model';
import {belongsToSource, findRules, readSources, resolveRuleLink, ruleScope} from './notion-rule-workspace';
import {RecordError, type RecordData} from './record-rules';
import type {RuleValue} from './notion-formula';

export type Computations = ReturnType<typeof recordCalculations>;
export function recordCalculations(app: App, file: TFile, text: string, selection: unknown) {
  if (selection !== true && (!Array.isArray(selection) || !selection.length ||
      !selection.every((field): field is string => typeof field === 'string' && !!field)))
    throw new RecordError('invalid_computed', 'computed 需要为 true 或公式字段名数组');
  const sources = readSources(text), rows = new Map<string, RuleRow>();
  const inScope = ruleScope(app, file);
  let model: NotionRuleModel;
  const evaluate = (row: RuleRow, keys: string[]) => {
    model ??= new NotionRuleModel(sources, [...rows.values()], (ref, from) => {
      const link = /^\[\[([^|#\]]+)(?:\|[^\]]*)?\]\]$/.exec(ref);
      if (!link) return undefined;
      // Canonical API links also work before Obsidian's link index catches up.
      const path = link[1].endsWith('.md') ? link[1] : link[1] + '.md';
      return rows.has(path) ? path : resolveRuleLink(app, ref, from);
    });
    return model.fields(row, keys);
  };
  return {
    inScope,
    add(record: RecordData) {
      const source = record.properties.nf_source_collection;
      if (belongsToSource(file,sources,source,record.path))
        rows.set(record.path, {key: record.path, source, properties: record.properties});
    },
    filtered(record: RecordData, fields: Set<string>): RecordData {
      const row = rows.get(record.path);
      if (!row) return record;
      const schema = sources[row.source].properties;
      const keys = [...fields].filter(key => computed(schema[key]?.type ?? ''));
      if (!keys.length) return record;
      const properties = {...record.properties};
      for (const result of evaluate(row, keys)) {
        if ('error' in result) throw new RecordError('computed_filter_unavailable', '无法核实视图依赖的公式', {path: row.key, ...result});
        properties[result.name] = result.value;
      }
      return {...record, properties};
    },
    result(record: RecordData) {
      const row = rows.get(record.path);
      if (!row) throw new RecordError('no_calculation_rules', '此记录未绑定本工作区的核算数据源');
      if (selection !== true) {
        const fields = sources[row.source].properties;
        const invalid = selection.filter(key => !Object.hasOwn(fields, key) || !computed(fields[key].type));
        if (invalid.length) throw new RecordError('invalid_computed', '所选字段须为此数据源中的公式或汇总', {fields: invalid});
      }
      const values = Object.create(null) as Record<string, RuleValue>;
      const errors = Object.create(null) as Record<string, string>;
      for (const result of evaluate(row, selection === true ? [] : selection)) {
        if ('error' in result) errors[result.name] = result.error;
        else values[result.name] = result.value;
      }
      return {values, errors};
    },
  };
}

export function recordRulesFile(app: App, database: TFile, folder: unknown) {
  const file = (typeof folder === 'string' ? findRules(app, folder + '/record.md') : null) ??
    findRules(app, database.path);
  if (!file) throw new RecordError('no_calculation_rules', '未找到此数据库对应的 Notion 核算规则');
  return file;
}
