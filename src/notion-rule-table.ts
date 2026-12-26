import {BasesView, debounce, type Plugin, type QueryController} from 'obsidian';
import {displayRuleValue, ruleTrigger} from './notion-text-style';
import {formattedResult} from './notion-number';
import {findRules, loadRuleWorkspace, RULES_FILE} from './notion-rule-workspace';
import {applyColumnWrap, tableProfile} from './table-profile';
import {FormulaEditor, RollupEditor} from './notion-formula-editor';
import {relatedRuleSources, RuleTimer} from './notion-rule-clock';

const TYPE = 'nebula-rule-table';

/** Display query members in native order, evaluating calculated columns from
 * the same local dependency graph as the dashboard. Never edit stored results. */
class RuleTable extends BasesView {
  type = TYPE;
  private generation = 0;
  private timer = new RuleTimer();
  private scope?: string;
  constructor(controller: QueryController, private host: HTMLElement) {
    super(controller);
    // Bases hides empty inline embeds and waits for them to become visible
    // before delivering their first query result.
    host.setText('正在读取核算规则…');
  }
  onload() {
    const refresh = debounce(() => this.onDataUpdated(), 120, true);
    this.register(() => refresh.cancel());
    const changed = (file: {path: string}) => {
      if (this.scope !== undefined && file.path.startsWith(this.scope)) refresh();
    };
    this.registerEvent(this.app.metadataCache.on('changed', changed));
    this.registerEvent(this.app.metadataCache.on('resolved', refresh));
    this.registerEvent(this.app.vault.on('modify', file => {if (file.name === RULES_FILE) changed(file);}));
    this.registerEvent(this.app.vault.on('delete', changed));
    this.registerEvent(this.app.vault.on('rename', (file, old) => {changed(file); changed({path:old});}));
  }
  onunload() {this.generation++;this.timer.reset();}
  onDataUpdated() {void this.render(++this.generation);}
  private async render(generation: number) {
    this.timer.reset();
    try {
      const first = this.data.data[0];
      if (!first) {this.host.setText('没有符合条件的记录'); return;}
      const rules = findRules(this.app, first.file.path);
      if (!rules) throw Error('此视图需要本地核算规则文件');
      this.scope = rules.path.slice(0, -rules.name.length);
      const {model, rows, sources} = await loadRuleWorkspace(this.app, rules);
      if (generation !== this.generation) return;
      const displayed = new Set<string>();
      for (const entry of this.data.data) {
        const row=rows.get(entry.file.path);
        if (row) displayed.add(row.source);
      }
      this.timer.include(this.host.ownerDocument?.defaultView,sources,relatedRuleSources(sources,displayed),()=>this.onDataUpdated());
      const table = this.host.createEl('table', {cls:'bui-live-rule-table'});
      const columns = this.data.properties, header = table.createTHead().insertRow();
      const profile = tableProfile(this);
      const widths = this.config.get('columnSize');
      const firstRow = rows.get(first.file.path);
      for (const prop of columns) {
        const name = this.config.getDisplayName(prop);
        const th = header.createEl('th', {attr: {scope: 'col'}});
        const key = prop.startsWith('note.') ? prop.slice(5) : '';
        const saved = widths && typeof widths === 'object' ?
          (widths as Record<string, unknown>)[prop] ?? (widths as Record<string, unknown>)[key] : null;
        const isTitle = profile?.titleColumn === prop || prop === 'file.name';
        const width = typeof saved === 'number' && Number.isFinite(saved) && saved > 0 ? saved : isTitle ? 240 : 150;
        th.style.setProperty('--bui-rule-width', width + 'px');
        if (isTitle) table.style.setProperty('--bui-rule-title-width', width + 'px');
        if (firstRow && key && sources[firstRow.source].properties[key]?.type === 'formula') {
          th.createSpan({cls: 'bui-formula-symbol', text: 'Σ', attr: {'aria-hidden': 'true'}});
          th.createSpan({text: name});
        } else th.setText(name);
      }
      for (const group of this.data.groupedData) {
        const body = table.createTBody();
        if (group.hasKey()) body.insertRow().createEl('th', {text:group.key?.toString()}).colSpan = columns.length;
        for (const entry of group.entries) {
          const tr = body.insertRow(), row = rows.get(entry.file.path);
          for (const prop of columns) {
            const cell = tr.insertCell(), key = prop.startsWith('note.') ? prop.slice(5) : '';
            applyColumnWrap(cell, profile, prop);
            const spec = row && sources[row.source].properties[key];
            if (profile?.titleColumn === prop || prop === 'file.name') {
              const label = profile && row?.properties[profile.titleProperty];
              const link = cell.createEl('a', {cls:'internal-link', text:typeof label === 'string' ? label : entry.file.basename});
              link.setAttribute('href', entry.file.path);
              link.dataset.href = entry.file.path;
              link.onclick = event => {
                event.preventDefault();
                event.stopPropagation();
                void this.app.workspace.getLeaf(event.ctrlKey || event.metaKey).openFile(entry.file);
              };
            } else if (!row) {
              cell.setText('缺少本地记录或规则');
            } else if (spec?.type === 'formula' || spec?.type === 'rollup') {
              const [result] = model.fields(row, [key]);
              const formatted = 'value' in result ? formattedResult(result.value,spec) : null;
              const value = 'error' in result ? '未取得 · ' + result.error : displayRuleValue(formatted);
              const label = spec.type === 'formula' ? '编辑公式' : '编辑汇总';
              const {button}=ruleTrigger(cell,'error' in result?value:formatted,key+' · '+(value || '空值')+' · '+label);
              button.onclick = () => new (spec.type === 'formula' ? FormulaEditor : RollupEditor)(this.app, rules, row.key, key).open();
              cell.classList.toggle('is-numeric', 'value' in result && typeof result.value === 'number');
            } else cell.setText(entry.getValue(prop)?.toString() ?? '');
          }
        }
      }
      this.host.replaceChildren(table);
    } catch (error) {
      if (generation === this.generation) this.host.setText(error instanceof Error ? error.message : '读取本地核算失败');
    }
  }
}
export function registerRuleTable(plugin: Plugin) {
  plugin.registerBasesView(TYPE, {name:'实时核算表', icon:'calculator', factory:(controller, el) => new RuleTable(controller, el)});
}
