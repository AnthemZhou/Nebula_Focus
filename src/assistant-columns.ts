import {isScalar, isSeq, parseDocument} from 'yaml';
import {fieldKey, object, writableKey, RecordError} from './record-rules';

const invalid = (message: string): never => {throw new RecordError('invalid_column', message);};

function columnKey(value: unknown) {
  if (typeof value !== 'string') return invalid('缺少列名');
  const key = fieldKey(value.trim());
  if (!writableKey(key) || key.startsWith('note.') || key.length > 100 || /[\r\n\t\u202a-\u202e\u2066-\u2069]/u.test(key))
    return invalid('请使用普通笔记属性名');
  return key;
}

/** Change only the explicit order of one view. Never remove backing data
 * or rewrite the filters, formulas, field definitions or adjacent views. */
export function planColumns(source: string, viewIndex: number, view: Record<string, unknown>,
  title: string | null, input: Record<string, unknown>) {
  if (view.type !== 'table' || viewIndex < 0 || !Array.isArray(view.order) ||
      !view.order.length || !view.order.every(item => typeof item === 'string'))
    return invalid('请选择已配置显示列的表格视图');
  const order: string[] = [...view.order];
  const keys = order.map(fieldKey);
  const key = columnKey(input.column);
  const index = keys.indexOf(key);
  const next = input.action === 'replaceColumn' ? columnKey(input.replacement) : key;
  if (input.action !== 'removeColumn' && keys.includes(next)) return invalid('目标列已在当前视图中');
  if (input.action !== 'addColumn') {
    if (index < 0 || keys.lastIndexOf(key) !== index) return invalid('请指定当前视图中唯一的一列');
    const primary = object(view.nebulaTable) ? view.nebulaTable.titleColumn : null;
    if (key === title || order[index] === primary) return invalid('不能移除或替换视图标题列');
  }
  const path = ['views', viewIndex, 'order'];
  const doc = parseDocument(source);
  const seq = doc.getIn(path, true);
  if (doc.errors.length || !isSeq(seq) || !seq.range || seq.anchor ||
      !seq.items.every((item, i) => isScalar(item) && item.value === order[i] && !item.anchor))
    return invalid('该视图列配置无法安全修改');
  let summary: string;
  if (input.action === 'addColumn') {
    summary = `添加列「${key}」`; order.push('note.' + key); seq.add('note.' + key);
  } else if (input.action === 'removeColumn') {
    if (order.length === 1) return invalid('表格至少要保留一列');
    summary = `移除列「${key}」`; order.splice(index, 1); seq.delete(index);
  } else if (input.action === 'replaceColumn') {
    summary = `将「${key}」列替换为「${next}」`; order[index] = 'note.' + next; seq.set(index, order[index]);
  } else return invalid('不支持此列操作');

  // Use the YAML printer for quoting and comments, but splice only the
  // sequence. Reject unusual indentation instead of changing other keys.
  const generated = doc.toString({lineWidth: 0});
  const printed = parseDocument(generated).getIn(path, true);
  if (!isSeq(printed) || !printed.range) return invalid('列配置无法写入');
  const [start, end] = seq.range;
  let fragment = generated.slice(printed.range[0], printed.range[1]);
  if (source.includes('\r\n')) fragment = fragment.replaceAll('\n', '\r\n');
  const result = source.slice(0, start) + fragment + source.slice(end);
  const check = parseDocument(result);
  if (check.errors.length || JSON.stringify(check.toJS()) !== JSON.stringify(doc.toJS()))
    return invalid('列配置校验失败，保留原视图');
  return {summary, result, order};
}
