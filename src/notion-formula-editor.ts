import {Modal, type App, type TFile} from 'obsidian';
import {notionColors, renderRuleValue} from './notion-text-style';
import {parseFormula, type RuleValue} from './notion-formula';
import {NotionRuleModel, type RuleRow, type RuleSources} from './notion-rule-model';
import {loadRuleWorkspace, readRuleDocument, resolveRuleLink} from './notion-rule-workspace';

type Workspace = Awaited<ReturnType<typeof loadRuleWorkspace>>;

// Tokenize incomplete drafts as well as valid formulas so typing an opening
// quote or parenthesis doesn't remove highlighting from the rest of the editor.
function highlightFormula(mirror: HTMLElement, source: string) {
  const fragment = new mirror.ownerDocument.defaultView!.DocumentFragment();
  const tokens = /"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_][\w]*|\s+|==|!=|<=|>=|[\s\S]/gu;
  let previous = '', fieldArgument = false;
  for (const match of source.matchAll(tokens)) {
    const token = match[0];
    if (!token.trim()) {fragment.append(token); continue;}
    let kind: string;
    if (token.startsWith('"')) kind = fieldArgument ? 'field' : 'string';
    else if (/^\d/.test(token)) kind = 'number';
    else if (/^(true|false)$/.test(token)) kind = 'literal';
    else if (/^[A-Za-z_]/.test(token)) {
      const next = source.slice(match.index + token.length).trimStart()[0];
      kind = next === '(' ? 'function' : /^(and|or|not)$/.test(token) ? 'operator' : 'variable';
    } else kind = /^[+*/<>=!%-]/.test(token) ? 'operator' : 'punctuation';
    fragment.createSpan({cls:'bui-syntax-' + kind, text:token});
    fieldArgument = previous === 'prop' && token === '(';
    previous = token;
  }
  if (source.endsWith('\n')) fragment.append('\u200b');
  mirror.replaceChildren(fragment);
}

function formulaField(sources: RuleSources, source: string, field: string) {
  const schema = Object.hasOwn(sources, source) && sources[source].properties;
  const spec = schema && Object.hasOwn(schema, field) && schema[field];
  if (!spec || spec.type !== 'formula') throw Error('此字段没有可编辑的公式');
  return spec;
}

// Follow literal property references even inside a branch the preview record
// does not take. A rollup dependency belongs to its relation's target schema.
function validateDependencies(sources: RuleSources, source: string, field: string, draft: string) {
  const visiting = new Set<string>(), done = new Set<string>();
  function visit(sourceId: string, name: string) {
    const id = JSON.stringify([sourceId, name]);
    if (visiting.has(id)) throw Error('循环计算依赖 ' + name);
    if (done.has(id)) return;
    const schema = sources[sourceId]?.properties;
    if (!schema || !Object.hasOwn(schema, name)) throw Error('找不到字段 ' + name);
    const spec = schema[name];
    visiting.add(id);
    if (spec.type === 'formula') {
      const expression = sourceId === source && name === field ? draft : spec.formula?.expression;
      if (!expression?.trim()) throw Error('请输入公式 · ' + name);
      // Track the destination of a relation through lets and filter so a
      // nested current.prop is checked against its own schema even on empty lists.
      const walk = (node: ReturnType<typeof parseFormula>, variables: Map<string,string | undefined>): string | undefined => {
        if (node.kind === 'variable') {
          if (!variables.has(node.name)) throw Error('未定义的公式变量 ' + node.name);
          return variables.get(node.name);
        }
        if (node.kind !== 'call') return;
        if (node.name === 'lets') {
          const local = new Map(variables);
          for (let i = 0; i + 1 < node.args.length; i += 2) {
            const binding = node.args[i];
            if (binding.kind !== 'variable') throw Error('无效的变量绑定');
            local.set(binding.name, walk(node.args[i + 1], local));
          }
          return walk(node.args[node.args.length - 1], local);
        }
        if (node.name === 'filter' || node.name === 'map' || node.name === 'some') {
          const target = walk(node.args[0], variables);
          const local = new Map(variables);
          local.set('current', target);
          local.set('index', undefined);
          walk(node.args[1], local);
          return node.name === 'filter' ? target : undefined;
        }
        if (node.name === 'prop' || node.name === 'currentProp') {
          const target = node.name === 'prop' ? sourceId : variables.get('current');
          if (!target) throw Error('current.prop 需要关联记录');
          const property = node.args[0];
          if (property?.kind === 'literal' && typeof property.value === 'string') {
            visit(target, property.value);
            return sources[target].properties[property.value].relation?.data_source_id;
          }
        }
        node.args.forEach(arg => walk(arg, variables));
      };
      walk(parseFormula(expression, sourceId === source && name === field), new Map());
    } else if (spec.type === 'rollup' && spec.rollup) {
      const target = schema[spec.rollup.relation_property_name]?.relation?.data_source_id;
      if (target && sources[target]) visit(target, spec.rollup.rollup_property_name);
    }
    visiting.delete(id);
    done.add(id);
  }
  visit(source, field);
}

export function previewFormula(app: App, workspace: Workspace, row: RuleRow, field: string, draft: string): RuleValue {
  const {sources, rows} = workspace;
  const spec = formulaField(sources, row.source, field);
  validateDependencies(sources, row.source, field, draft);
  const properties = {...sources[row.source].properties, [field]: {...spec, formula: {expression: draft}}};
  const model = new NotionRuleModel({...sources, [row.source]: {properties}}, [...rows.values()],
    (ref, from) => resolveRuleLink(app, ref, from), true);
  return model.get(row, field);
}

export function saveFormula(app: App, rules: TFile, source: string, field: string, original: string, draft: string) {
  return app.vault.process(rules, text => {
    const config = readRuleDocument(text);
    const spec = formulaField(config.sources, source, field);
    if ((spec.formula?.expression ?? '') !== original) throw Error('公式已在别处修改，请重新打开后再编辑。');
    validateDependencies(config.sources, source, field, draft);
    spec.formula = {...spec.formula, expression: draft};
    return JSON.stringify(config, null, 2) + '\n';
  });
}

export class FormulaEditor extends Modal {
  private closed = false;
  constructor(app: App, private rules: TFile, private rowPath: string, private field: string) {super(app);}

  async onOpen() {
    this.setTitle('编辑公式 · ' + this.field);
    this.contentEl.addClass('bui-formula-editor');
    try {
      const workspace = await loadRuleWorkspace(this.app, this.rules);
      if (this.closed) return;
      const row = workspace.rows.get(this.rowPath);
      if (!row) throw Error('未找到用于预览的记录');
      const original = formulaField(workspace.sources, row.source, this.field).formula?.expression ?? '';
      this.showForm(workspace, row, original);
    } catch (error) {
      if (!this.closed) this.contentEl.setText(error instanceof Error ? error.message : '读取公式失败');
    }
  }

  private showForm(workspace: Workspace, row: RuleRow, original: string) {
    const el = this.contentEl, properties = workspace.sources[row.source].properties;
    const toolbar = el.createDiv({cls:'bui-formula-toolbar'});
    const picker = toolbar.createEl('select', {attr: {'aria-label': '插入字段'}});
    picker.createEl('option', {value: '', text: '插入字段'});
    for (const field of Object.keys(properties)) {
      if (field !== this.field) picker.createEl('option', {text: field, value: field});
    }
    const code = el.createDiv({cls:'bui-formula-code'});
    const mirror = code.createDiv({cls:'bui-formula-highlight', attr:{'aria-hidden':'true'}});
    const input = code.createEl('textarea', {attr: {'aria-label': '公式表达式', spellcheck: 'false', autocapitalize:'off', autocorrect:'off'}});
    input.value = original;
    const syncScroll = () => {mirror.scrollTop = input.scrollTop; mirror.scrollLeft = input.scrollLeft;};
    input.onscroll = syncScroll;
    const title = Object.keys(properties).find(key => properties[key].type === 'title');
    const recordName = title && row.properties[title];
    const label = typeof recordName === 'string' ? '预览 · ' + recordName : '预览结果';
    el.createDiv({text: label});
    const preview = el.createEl('output', {cls: 'bui-formula-preview', attr: {'aria-live': 'polite'}});
    const actions = el.createDiv({cls: 'modal-button-container'});
    actions.createEl('button', {text: '取消'}).onclick = () => this.close();
    const save = actions.createEl('button', {cls: 'mod-cta', text: '保存公式'});
    const showError = (error: unknown) => {
      preview.setText(error instanceof Error ? error.message : '公式处理失败');
      preview.addClass('is-error');
    };
    const update = () => {
      highlightFormula(mirror, input.value);
      syncScroll();
      try {
        const result = previewFormula(this.app, workspace, row, this.field, input.value);
        renderRuleValue(preview, result, '（空）');
        preview.removeClass('is-error');
        save.disabled = input.value === original;
      } catch (error) {
        showError(error);
        save.disabled = true;
      }
    };
    for (const background of [false, true]) {
      const label = background ? '背景色' : '文字颜色';
      const colors = toolbar.createEl('select', {attr: {'aria-label': label}});
      colors.createEl('option', {value: '', text: label});
      for (const [value, text] of Object.entries(notionColors)) colors.createEl('option', {value, text});
      colors.onchange = () => {
        if (!colors.value || input.disabled) return;
        const selected = input.selectionStart !== input.selectionEnd;
        const start = selected ? input.selectionStart : 0;
        const end = selected ? input.selectionEnd : input.value.length;
        const expression = input.value.slice(start, end).trim() || '""';
        const mark = colors.value + (background ? '_background' : '');
        input.setRangeText('style(' + expression + ', "' + mark + '")', start, end, 'select');
        colors.value = '';
        input.focus();
        update();
      };
    }
    input.oninput = update;
    picker.onchange = () => {
      if (!picker.value) return;
      input.setRangeText('prop(' + JSON.stringify(picker.value) + ')', input.selectionStart, input.selectionEnd, 'end');
      picker.value = '';
      input.focus();
      update();
    };
    save.onclick = async () => {
      if (save.disabled) return;
      save.disabled = input.disabled = picker.disabled = true;
      try {
        await saveFormula(this.app, this.rules, row.source, this.field, original, input.value);
        this.close();
      } catch (error) {
        input.disabled = picker.disabled = false;
        update();
        showError(error);
      }
    };
    input.onkeydown = event => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {event.preventDefault(); save.click();}
    };
    update();
    input.focus();
    input.setSelectionRange(0, 0);
  }
  onClose() {this.closed = true; this.contentEl.empty();}
}
