import {isImeKey} from './ime-key';
import {fitMobileSheet} from './mobile-sheet';
import {Modal, type App, type TFile} from 'obsidian';
import {notionColors, renderRuleValue} from './notion-text-style';
import {parseFormula, type RuleValue} from './notion-formula';
import {FunctionPicker} from './notion-function-picker';
import {callTemplate} from './notion-formula-help';
import {rollupNames, rollupMethods} from './notion-aggregate';
import {formattedResult} from './notion-number';
import {rollupDetail} from './notion-rollup-detail';
import {previewSwitcher} from './notion-preview-picker';
import {RuleWatch} from './notion-rule-watch';
import type {RuleRow, Rollup, RuleSources, RuleProperty} from './notion-rule-model';
import {loadRuleWorkspace, readRuleDocument} from './notion-rule-workspace';

type Workspace = Awaited<ReturnType<typeof loadRuleWorkspace>>;
export type NewCalculation = {source:string; save:(property:RuleProperty)=>Promise<void>};

// Refresh the data under a draft without reopening the editor, resetting the
// keyboard, or replacing the user's expression and aggregation choices.
function followDraft(app:App,host:HTMLElement,rules:TFile,workspace:Workspace,current:()=>RuleRow,
  receive:(next:Workspace)=>void,fail:(error:Error)=>void) {
  let generation=0;
  const watch=new RuleWatch(app,host.ownerDocument.defaultView!,()=>{
    const id=++generation;
    void loadRuleWorkspace(app,rules).then(fresh=>{
      if (generation!==id) return;
      track(fresh);
      receive(fresh);
    }).catch((error:unknown)=>{
      if (generation===id) fail(error instanceof Error?error:Error('无法刷新预览，请重新打开。'));
    });
  });
  const track=(data:Workspace)=>{
    watch.start([rules]);
    watch.include(rules,data.sources,new Set([current().source]));
  };
  track(workspace);
  return ()=>{generation++;watch.close();};
}

function editTarget(workspace:Workspace, path:string, field:string, type:'formula'|'rollup', adding?:NewCalculation, emptySource?:string) {
  const existing = workspace.rows.get(path);
  if (!adding && !existing && (path || !emptySource)) throw Error('未找到用于预览的记录');
  const source = adding?.source ?? existing?.source ?? emptySource!;
  const db = workspace.sources[source];
  if (!db || existing && existing.source !== source) throw Error('预览记录所属的数据库已改变');
  const row = existing ?? {key:'',source,properties:{}};
  if (!adding) return row;
  if (Object.hasOwn(db.properties,field)) throw Error('此名称已被使用');
  const spec: RuleProperty = {type};
  if (type==='rollup') {
    const key = Object.keys(db.properties).find(name => {
      const target = db.properties[name].relation?.data_source_id;
      return target && workspace.sources[target]?.properties;
    });
    if (!key) throw Error('这个数据库没有可用于汇总的关联字段');
    const fields = workspace.sources[db.properties[key].relation!.data_source_id].properties;
    const name = Object.keys(fields).find(k=>fields[k].type==='number') ?? Object.keys(fields)[0];
    if (!name) throw Error('关联数据库没有可用的目标字段');
    spec.rollup={relation_property_name:key,rollup_property_name:name,function:fields[name].type==='number'?'sum':'count'};
  }
  // A private draft allows the same preview and dependency checks as editing
  // a real field. Closing either editor never creates an empty field.
  workspace.sources = {...workspace.sources,[source]:{...db,properties:{...db.properties,[field]:spec}}};
  return row;
}

// Tokenize incomplete drafts as well as valid formulas so typing an opening
// quote or parenthesis doesn't remove highlighting from the rest of the editor.
function highlightFormula(mirror: HTMLElement, source: string) {
  const fragment = new mirror.ownerDocument.defaultView!.DocumentFragment();
  const tokens = /"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[\p{L}_][\p{L}\p{N}_]*|\s+|==|!=|<=|>=|[\s\S]/gu;
  let previous = '', fieldArgument = false;
  for (const match of source.matchAll(tokens)) {
    const token = match[0];
    if (!token.trim()) {fragment.append(token); continue;}
    let kind: string;
    if (token.startsWith('"')) kind = fieldArgument ? 'field' : 'string';
    else if (/^\d/.test(token)) kind = 'number';
    else if (/^(true|false)$/.test(token)) kind = 'literal';
    else if (/^[\p{L}_]/u.test(token)) {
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

// Programmatic text replacement does not consistently scroll a textarea to
// the new selection. The mirror shares all font and line metrics with it.
function revealArgument(input:HTMLTextAreaElement,mirror:HTMLElement) {
  const doc=input.ownerDocument,start=input.selectionStart;
  doc.defaultView?.requestAnimationFrame?.(()=>{
    if (doc.activeElement!==input || input.selectionStart!==start || !input.isConnected) return;
    const walker=doc.createTreeWalker(mirror,4);
    let offset=start;
    for (let node=walker.nextNode();node;node=walker.nextNode()) {
      const length=node.textContent?.length??0;
      if (offset>=length) {offset-=length;continue;}
      const range=doc.createRange();
      range.setStart(node,offset);
      range.setEnd(node,offset+1);
      const target=range.getBoundingClientRect?.(),box=mirror.getBoundingClientRect();
      if (!target || !target.height) return;
      if (target.top<box.top+4 || target.bottom>box.bottom-4) {
        input.scrollTop+=target.top-box.top-(box.height-target.height)/2;
        mirror.scrollTop=input.scrollTop;
      }
      break;
    }
  });
}

// Follow literal property references even inside a branch the preview record
// does not take. A rollup dependency belongs to its relation's target schema.
export function validateDependencies(sources: RuleSources, source: string, field: string, draft?: string) {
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
      const expression = sourceId === source && name === field && draft !== undefined ? draft : spec.formula?.expression;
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
        if (['slice','unique','reverse','first','last','at'].includes(node.name)) {
          const target = walk(node.args[0], variables);
          node.args.slice(1).forEach(arg => walk(arg, variables));
          return target;
        }
        if (['filter','map','some','every','find','findIndex','sort'].includes(node.name)) {
          const target = walk(node.args[0], variables);
          const local = new Map(variables);
          local.set('current', target);
          local.set('index', undefined);
          if (node.args[1]) walk(node.args[1], local);
          return ['filter','find','sort'].includes(node.name) ? target : undefined;
        }
        if (node.name==='memberProp') {
          const target=walk(node.args[0],variables),key=node.args[1];
          if (!target || key?.kind!=='literal' || typeof key.value!=='string') throw Error('请选择关联记录中的属性');
          visit(target,key.value);
          return sources[target].properties[key.value].relation?.data_source_id;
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
      if (!target || !Object.hasOwn(sources,target)) throw Error('找不到关联数据库');
      visit(target, spec.rollup.rollup_property_name);
    }
    visiting.delete(id);
    done.add(id);
  }
  visit(source, field);
}

export function previewFormula(workspace: Workspace, row: RuleRow, field: string, draft: string): RuleValue {
  const {sources} = workspace;
  const spec = formulaField(sources, row.source, field);
  validateDependencies(sources, row.source, field, draft);
  const properties = {...sources[row.source].properties, [field]: {...spec, formula: {expression: draft}}};
  const model = workspace.model.forDraft({...sources, [row.source]: {...sources[row.source],properties}});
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
  private releaseSheet?: () => void;
  private releaseDraft?: () => void;
  private closed = false;
  constructor(app: App, private rules: TFile, private rowPath: string, private field: string, private adding?:NewCalculation, private emptySource?:string) {super(app);}

  async onOpen() {
    this.releaseSheet = fitMobileSheet(this.contentEl);
    this.setTitle((this.adding?'新建公式 · ':'编辑公式 · ') + this.field);
    this.contentEl.addClass('bui-formula-editor');
    try {
      const workspace = await loadRuleWorkspace(this.app, this.rules);
      if (this.closed) return;
      const row = editTarget(workspace,this.rowPath,this.field,'formula',this.adding,this.emptySource);
      const original = formulaField(workspace.sources, row.source, this.field).formula?.expression ?? '';
      this.showForm(workspace, row, original);
    } catch (error) {
      if (!this.closed) this.contentEl.setText(error instanceof Error ? error.message : '读取公式失败');
    }
  }

  private showForm(workspace: Workspace, row: RuleRow, original: string) {
    const el = this.contentEl, properties = workspace.sources[row.source].properties;
    const toolbar = el.createDiv({cls:'bui-formula-toolbar'});
    const additions=toolbar.createDiv(),decoration=toolbar.createDiv();
    const picker = additions.createEl('select', {attr: {'aria-label': '插入字段'}});
    picker.createEl('option', {value: '', text: '插入字段'});
    for (const field of Object.keys(properties)) {
      if (field !== this.field) picker.createEl('option', {text: field, value: field});
    }
    const functions=additions.createEl('button',{text:'插入函数',attr:{type:'button','aria-haspopup':'dialog'}});
    const code = el.createDiv({cls:'bui-formula-code'});
    const mirror = code.createDiv({cls:'bui-formula-highlight', attr:{'aria-hidden':'true'}});
    const input = code.createEl('textarea', {attr: {'aria-label': '公式表达式', spellcheck: 'false', autocapitalize:'off', autocorrect:'off'}});
    input.value = original;
    const syncScroll = () => {mirror.scrollTop = input.scrollTop; mirror.scrollLeft = input.scrollLeft;};
    input.onscroll = syncScroll;
    const result = el.createDiv({cls:'bui-formula-result'});
    const caption=result.createDiv({cls:'nf-preview-caption'});
    const preview = result.createEl('output', {cls: 'bui-formula-preview', attr: {'aria-live': 'polite'}});
    const actions = el.createDiv({cls: 'modal-button-container'});
    const undo=actions.createEl('button',{cls:'nf-formula-undo',text:'撤回',attr:{type:'button',title:'撤回插入','aria-label':'撤回插入'}});
    undo.hidden=true;
    actions.createEl('button', {text: '取消'}).onclick = () => this.close();
    const save = actions.createEl('button', {cls: 'mod-cta', text: '保存公式'});
    let conflict:Error|undefined,composing=false;
    const showError = (error: unknown) => {
      preview.setText(error instanceof Error ? error.message : '公式处理失败');
      preview.addClass('is-error');
    };
    const update = () => {
      if (composing) return;
      highlightFormula(mirror, input.value);
      syncScroll();
      try {
        if (conflict) throw conflict;
        const result = previewFormula(workspace, row, this.field, input.value);
        renderRuleValue(preview,formattedResult(result,workspace.sources[row.source].properties[this.field]),'（空）');
        preview.removeClass('is-error');
        save.disabled = input.value === original;
      } catch (error) {
        showError(error);
        save.disabled = true;
      }
    };
    // setRangeText does not reliably create a native undo entry on iOS.
    // Retain only contiguous toolbar edits, never overwrite subsequent typing.
    const history:{value:string;start:number;end:number;after:string}[]=[];
    const insert=(text:string,start:number,end:number,left=text.length,right=left)=>{
      const entry={value:input.value,start:input.selectionStart,end:input.selectionEnd,after:''};
      input.setRangeText(text,start,end,'end');
      input.setSelectionRange(start+left,start+right);
      entry.after=input.value;
      if (history.length>=12) history.shift();
      history.push(entry);
      undo.hidden=false;
      input.focus();
      update();
      revealArgument(input,mirror);
    };
    const restore=()=>{
      const last=history[history.length-1];
      if (input.disabled || composing || !last || input.value!==last.after) return false;
      history.pop();
      input.value=last.value;
      input.setSelectionRange(last.start,last.end);
      undo.hidden=!history.length;
      input.focus();
      update();
      revealArgument(input,mirror);
      return true;
    };
    undo.onclick=restore;
    functions.onclick=()=>{
      if (composing || input.disabled) return;
      const start=input.selectionStart,end=input.selectionEnd,before=input.value,selection=before.slice(start,end).trim();
      new FunctionPicker(this.app,properties,this.field,selection,fn=>{
        if (this.closed || input.disabled || input.value!==before) return;
        const snippet=callTemplate(fn,selection);
        insert(snippet.text,start,end,snippet.start,snippet.end);
      }).open();
    };
    const describe=previewSwitcher(this.app,caption,()=>({row,rows:workspace.rows,sources:workspace.sources}),next=>{
      if (!input.disabled) {row=next;describe();update();}
    });
    describe();
    for (const background of [false, true]) {
      const label = background ? '背景色' : '文字颜色';
      const colors = decoration.createEl('select', {attr: {'aria-label': label}});
      colors.createEl('option', {value: '', text: label});
      for (const [value, text] of Object.entries(notionColors)) colors.createEl('option', {value, text});
      colors.onchange = () => {
        if (!colors.value || input.disabled || composing) return;
        const selected = input.selectionStart !== input.selectionEnd;
        const start = selected ? input.selectionStart : 0;
        const end = selected ? input.selectionEnd : input.value.length;
        const expression = input.value.slice(start, end).trim() || '""';
        const mark = colors.value + (background ? '_background' : '');
        const text='style(' + expression + ', "' + mark + '")';
        colors.value = '';
        insert(text,start,end,0,text.length);
      };
    }
    input.addEventListener('compositionstart',()=>{
      composing=true;
      code.addClass('is-composing');
      save.disabled=true;
    });
    input.addEventListener('compositionend',()=>{
      composing=false;
      code.removeClass('is-composing');
      update();
    });
    input.oninput = () => {history.length=0;undo.hidden=true;update();};
    picker.onchange = () => {
      if (!picker.value || input.disabled || composing) return;
      const text='prop(' + JSON.stringify(picker.value) + ')';
      picker.value = '';
      insert(text,input.selectionStart,input.selectionEnd);
    };
    save.onclick = async () => {
      if (save.disabled) return;
      save.disabled = input.disabled = functions.disabled = undo.disabled = picker.disabled = true;
      try {
        if (this.adding) await this.adding.save({type:'formula',formula:{expression:input.value}});
        else await saveFormula(this.app, this.rules, row.source, this.field, original, input.value);
        this.close();
      } catch (error) {
        input.disabled = functions.disabled = undo.disabled = picker.disabled = false;
        update();
        showError(error);
      }
    };
    input.onkeydown = event => {
      if (composing || isImeKey(event) || !(event.metaKey || event.ctrlKey)) return;
      if (event.key==='Enter') {event.preventDefault(); save.click();}
      if (!event.shiftKey && event.key==='z' && restore()) {event.preventDefault();event.stopPropagation();}
    };
    update();
    this.releaseDraft=followDraft(this.app,el,this.rules,workspace,()=>row,fresh=>{
      if (input.disabled) return;
      const next=editTarget(fresh,row.key,this.field,'formula',this.adding,this.emptySource);
      if (row.source!==next.source || (formulaField(fresh.sources,next.source,this.field).formula?.expression ?? '')!==original)
        throw Error('公式已在别处修改。草稿已保留，请复制后重新打开。');
      workspace=fresh;row=next;conflict=undefined;
      describe();update();
    },error=>{conflict=error;showError(error);save.disabled=true;});
    input.focus();
    input.setSelectionRange(0, 0);
  }
  onClose() {
    this.releaseSheet?.();
    this.releaseDraft?.();
    this.closed = true; this.contentEl.empty();
  }
}

export function withRollup(sources:RuleSources, source:string, field:string, draft:Rollup): RuleSources {
  const db = sources[source], spec = db?.properties[field];
  if (spec?.type !== 'rollup') throw Error('找不到汇总字段');
  const relation = db.properties[draft.relation_property_name]?.relation;
  const target = relation && sources[relation.data_source_id]?.properties[draft.rollup_property_name];
  if (!target || !rollupMethods(target.type).some(method => draft.function === method)) throw Error('请选择有效的关联、字段和计算方式');
  const next = {...sources, [source]:{...db, properties:{...db.properties, [field]:{...spec, rollup:draft}}}};
  validateDependencies(next,source,field);
  return next;
}

export function saveRollup(app:App,rules:TFile,source:string,field:string,original:Rollup,draft:Rollup) {
  return app.vault.process(rules,text => {
    const config = readRuleDocument(text);
    if (JSON.stringify(config.sources[source]?.properties[field]?.rollup) !== JSON.stringify(original))
      throw Error('汇总已在别处修改，请重新打开后再编辑。');
    config.sources = withRollup(config.sources,source,field,draft);
    return JSON.stringify(config,null,2)+'\n';
  });
}

export class RollupEditor extends Modal {
  private releaseSheet?: () => void;
  private releaseDraft?: () => void;
  private closed = false;
  constructor(app: App, private rules:TFile, private rowPath:string, private field:string, private adding?:NewCalculation, private emptySource?:string) {super(app);}
  async onOpen() {
    this.releaseSheet = fitMobileSheet(this.contentEl);
    this.setTitle((this.adding?'新建汇总 · ':'编辑汇总 · ') + this.field);
    this.contentEl.addClass('bui-formula-editor','bui-rollup-editor');
    try {
      const workspace = await loadRuleWorkspace(this.app,this.rules);
      if (this.closed) return;
      const row = editTarget(workspace,this.rowPath,this.field,'rollup',this.adding,this.emptySource);
      const rollup = workspace.sources[row.source]?.properties[this.field]?.rollup;
      if (!rollup) throw Error('缺少原始汇总规则');
      this.showForm(workspace,row,rollup);
    } catch (error) {if (!this.closed) this.contentEl.setText(error instanceof Error ? error.message : '读取汇总失败');}
  }
  onClose() {
    this.releaseSheet?.();
    this.releaseDraft?.();
    this.closed = true; this.contentEl.empty();
  }
  private showForm(workspace:Workspace,row:RuleRow,original:Rollup) {
    let {sources,rows}=workspace;
    let schema=sources[row.source].properties;
    let conflict:Error|undefined;
    const select = (name:string) => {
      const label = this.contentEl.createEl('label');
      label.createSpan({text:name});
      return label.createEl('select',{attr:{'aria-label':name}});
    };
    const relation = select('关联'), property = select('目标字段'), method = select('计算方式');
    for (const [key,spec] of Object.entries(schema)) {
      if (spec.relation && Object.hasOwn(sources,spec.relation.data_source_id))
        relation.createEl('option',{text:key,value:key});
    }
    relation.value = original.relation_property_name;
    this.contentEl.createDiv({text:'更改将应用于这个数据库的全部记录。', cls:'setting-item-description'});
    const resultBox=this.contentEl.createDiv({cls:'nf-rollup-output'});
    const caption=resultBox.createDiv({cls:'nf-preview-caption'});
    const preview = resultBox.createEl('output',{cls:'bui-formula-preview',attr:{'aria-live':'polite'}});
    const detail=resultBox.createDiv({cls:'nf-rollup-detail'});
    const actions = this.contentEl.createDiv({cls:'modal-button-container'});
    actions.createEl('button',{text:'取消'}).onclick = () => this.close();
    const save = actions.createEl('button',{text:'保存汇总',cls:'mod-cta'});
    const draft = ():Rollup => ({relation_property_name:relation.value,rollup_property_name:property.value,function:method.value});
    const fail = (error:unknown) => {
      preview.addClass('is-error');
      preview.setText(error instanceof Error ? error.message : '无法计算');
      save.disabled = true;
    };
    const update = () => {
      let displayed=false;
      try {
        if (conflict) throw conflict;
        const spec = draft();
        const model = workspace.model.forDraft(withRollup(sources,row.source,this.field,spec));
        if (row.key) {
          rollupDetail(this.app,detail,model,row,spec);
          displayed=true;
        }
        const result = model.get(row,this.field);
        preview.removeClass('is-error');
        preview.empty();
        if (!caption.querySelector('button')) preview.createSpan({text:'预览  '});
        renderRuleValue(preview.createSpan(),formattedResult(result,{...schema[this.field],type:'rollup',rollup:spec}),'（空）');
        save.disabled = !this.adding && original.function === spec.function && original.rollup_property_name === spec.rollup_property_name &&
          original.relation_property_name === spec.relation_property_name;
      } catch (error) {
        if (!displayed) detail.empty();
        fail(error);
      }
    };
    const describe=previewSwitcher(this.app,caption,()=>({row,rows,sources}),next=>{
      if (method.disabled || row.key===next.key) return;
      row=next;
      detail.empty();
      describe();update();
    });
    describe();
    const target = () => sources[schema[relation.value]?.relation?.data_source_id ?? '']?.properties ?? {};
    const methods = () => {
      const prior = method.value || original.function;
      method.empty();
      const alias=original.function==='not_empty'?'count_values':'not_empty';
      for (const key of rollupMethods(target()[property.value]?.type))
        if (key!==alias) method.createEl('option',{text:rollupNames[key],value:key});
      if (Array.from(method.options).some(o => o.value === prior)) method.value = prior;
      update();
    };
    const fields = () => {
      const prior = property.value || original.rollup_property_name;
      property.empty();
      const keys = Object.keys(target());
      for (const name of keys) property.createEl('option',{text:name,value:name});
      if (keys.includes(prior)) property.value = prior;
      methods();
    };
    relation.onchange = fields;
    property.onchange = methods;
    method.onchange = update;
    save.onclick = async () => {
      if (save.disabled) return;
      save.disabled = property.disabled = relation.disabled = method.disabled = true;
      try {
        if (this.adding) await this.adding.save({type:'rollup',rollup:draft()});
        else await saveRollup(this.app,this.rules,row.source,this.field,original,draft());
        this.close();
      } catch (error) {property.disabled = relation.disabled = method.disabled = false; fail(error);}
    };
    fields();
    this.releaseDraft=followDraft(this.app,this.contentEl,this.rules,workspace,()=>row,fresh=>{
      if (method.disabled) return;
      const next=editTarget(fresh,row.key,this.field,'rollup',this.adding,this.emptySource);
      const nextSchema=fresh.sources[next.source].properties;
      if (row.source!==next.source || JSON.stringify(nextSchema[this.field]?.rollup)!==JSON.stringify(original))
        throw Error('汇总已在别处修改，请重新打开后再编辑。');
      workspace=fresh;sources=fresh.sources;rows=fresh.rows;row=next;schema=nextSchema;conflict=undefined;
      describe();update();
    },error=>{conflict=error;detail.empty();fail(error);});
  }
}
