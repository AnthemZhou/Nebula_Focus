import {Notice, type App, type Plugin, type TFile} from 'obsidian';
import {noteHeader} from './note-source';
import {ruleTimes} from './notion-rule-clock';
import {computed, NotionRuleModel, type RuleRow, type RuleSources} from './notion-rule-model';
import {equivalentCalculation, patchCalculated} from './notion-rule-refresh';
import {findRules, readRuleDocument, resolveRuleLink, RULES_FILE, ruleFiles, sourceFolder} from './notion-rule-workspace';
import {writableKey} from './record-rules';
import type {RuleValue} from './notion-formula';
import type {RecordService} from './record-api';

type Update = {file:TFile; row:RuleRow; changes:Map<string,RuleValue>};
export type CalculationReport = {evaluated:number; written:number; errors:number; firstError?:string; waiting:boolean};
const yieldFrame = () => new Promise<void>(resolve => window.setTimeout(resolve, 0));

// Track dependencies actually read, including references inside relation
// filters. This cache only narrows the next pass. It never stores results.
export class CalculationIndex {
  private graph = new Map<string,Set<string>>();
  private inputs = new Map<string,Set<string>>();
  private times = new Map<string,string>();
  private membership = new Map<string,string>();
  private definition?:string;
  private dirty = new Set<string>();
  private revision=0;
  nextTick?:number;
  mark(path:string) {this.dirty.add(path);this.revision++;}
  invalidate() {
    this.revision++;this.definition=undefined;this.nextTick=undefined;this.dirty.clear();
    this.membership.clear();this.graph.clear();this.inputs.clear();this.times.clear();
  }
  start(text:string, sources:RuleSources, rows:RuleRow[], clock=new Date()) {
    const revision=this.revision;
    const links=new Map<string,string[]>();
    let all=this.definition!==text || this.membership.size!==rows.length;
    const times=ruleTimes(sources,clock);
    const timed=new Set<string>();
    for (const [source,stamp] of times.stamps) if (this.times.get(source)!==stamp) timed.add(source);
    const affected=new Set(this.dirty);
    for (const [id,db] of Object.entries(sources)) {
      const fields=Object.entries(db.properties);
      // Custom checks can inspect unrelated records outside a relation.
      if (fields.some(([,p])=>p.nf_receipt)) all=true;
      links.set(id,fields.filter(([,p])=>p.type==='relation').map(([name])=>name));
    }
    const stamp=(r:RuleRow)=>JSON.stringify([r.source,r.properties.nf_source_id,...links.get(r.source)!.map(k=>r.properties[k])]);
    if (!all) {
      for (const row of rows) {
        if (timed.has(row.source)) affected.add(row.key);
        if (!this.membership.has(row.key) || (this.dirty.has(row.key) && this.membership.get(row.key)!==stamp(row))) {
          all=true;
          break;
        }
      }
    }
    // Set iterators visit newly appended consumers, so chains and cycles
    // terminate without recursion. A changed relation rebuilds the graph.
    if (!all) for (const path of affected) for (const key of this.graph.get(path) ?? []) affected.add(key);
    // Stage only newly observed inputs. A cancelled pass cannot pollute the
    // next edit, and conditional reads can release old dependencies.
    const reads=new Map<string,Set<string>>();
    return {
      selected: (path:string)=>all || affected.has(path),
      observe:(parent:string,child:string)=>{
        let dependencies=reads.get(parent);
        if (!dependencies) reads.set(parent,dependencies=new Set());
        dependencies.add(child);
      },
      commit:()=>{
        if (revision!==this.revision) return;
        this.revision++;
        this.nextTick=times.next;this.times=times.stamps;
        if (all) {
          this.membership=new Map(rows.map(row=>[row.key,stamp(row)]));
          this.graph.clear();this.inputs.clear();
        } else for (const parent of affected) {
          for (const child of this.inputs.get(parent) ?? []) {
            const edges=this.graph.get(child);
            edges?.delete(parent);
            if (!edges?.size) this.graph.delete(child);
          }
          this.inputs.delete(parent);
        }
        for (const [parent,dependencies] of reads) {
          let inputs=this.inputs.get(parent);
          if (!inputs) this.inputs.set(parent,inputs=new Set());
          for (const child of dependencies) {
            inputs.add(child);
            let edges=this.graph.get(child);
            if (!edges) this.graph.set(child,edges=new Set());
            edges.add(parent);
          }
        }
        this.definition=text;
        this.dirty.clear();
      },
    };
  }
}

// Build a fresh dependency graph from the index. Source, relation and formula
// edits all follow the same path. Unchanged records never need a disk read.
export async function updateLocalCalculations(app: App, rules: TFile, current: () => boolean,
  writing: (path:string, text:string) => void, index?:CalculationIndex, clock=new Date()): Promise<CalculationReport> {
  const report: CalculationReport = {evaluated:0,written:0,errors:0,waiting:false};
  const definition=await app.vault.cachedRead(rules);
  const config = readRuleDocument(definition);
  if (config.autoRefresh !== true || !current()) {index?.invalidate();return report;}
  const sources = config.sources, rows: RuleRow[] = [], ids = new Set<string>();
  const folders = new Map<string,string>(), fields = new Map<string,string[]>();
  for (const [id,source] of Object.entries(sources)) {
    const folder = sourceFolder(rules, sources, id);
    if (!folder) throw Error('数据库目录不正确，已暂停自动核算');
    folders.set(id, folder+'/');
    fields.set(id, Object.keys(source.properties).filter(k => computed(source.properties[k].type)));
  }
  const files = new Map<string,TFile>();
  for (const file of ruleFiles(app,rules)) {
    const cache = app.metadataCache.getFileCache(file);
    if (!cache && [...folders.values()].some(prefix => file.path.startsWith(prefix))) {
      report.waiting = true;
      return report;
    }
    const props = cache?.frontmatter, id:unknown = props?.nf_source_collection;
    if (!props || typeof id !== 'string' || !folders.has(id) || !file.path.startsWith(folders.get(id)!)) continue;
    if (typeof props.nf_source_id === 'string' && props.nf_source_id) {
      if (ids.has(props.nf_source_id)) throw Error('记录来源 ID 重复，已暂停自动核算');
      ids.add(props.nf_source_id);
    }
    rows.push({key:file.path,source:id,properties:props});
    files.set(file.path,file);
  }
  const pass=index?.start(definition,sources,rows,clock);
  const model = new NotionRuleModel(sources, rows, (ref, row) => resolveRuleLink(app, ref, row),false,pass?.observe,clock);
  const writes: Update[] = [];
  let start = performance.now();
  for (const row of rows) {
    if (!current()) return report;
    if (pass && !pass.selected(row.key)) continue;
    const selection = fields.get(row.source)!;
    if (!selection.length) continue;
    const changes = new Map<string,RuleValue>();
    for (const field of model.fields(row,selection)) {
      report.evaluated++;
      const name = field.name;
      if ('error' in field || !writableKey(name)) {
        report.errors++;
        report.firstError ??= name + ' · ' + ('error' in field ? field.error : '保留属性');
        continue;
      }
      if (field.value === null ? Object.hasOwn(row.properties,name) : !equivalentCalculation(row.properties[name],field.value))
        changes.set(name,field.value);
    }
    if (changes.size) writes.push({file:files.get(row.key)!,row,changes});
    if (performance.now() - start > 8) {await yieldFrame(); start = performance.now();}
  }
  // A stale child could otherwise let its parent commit a total before
  // discovering the child's conflicting edit. Check all write candidates
  // together, then compare again inside the atomic per-note operation.
  const originals = new Map<string,string>();
  for (const {row,file} of writes) {
    if (!current()) return report;
    const text = await app.vault.read(file);
    const live = noteHeader(text).properties;
    for (const key of ['nf_source_id','nf_source_collection','nf_unavailable_fields','nf_date_ranges','nf_people', ...Object.keys(sources[row.source].properties)]) {
      if (JSON.stringify(live[key]) !== JSON.stringify(row.properties[key])) {
        report.errors++;
        report.firstError = '笔记属性已变化，等待重新索引';
        report.waiting = true;
        return report;
      }
    }
    originals.set(row.key,text);
  }
  for (const {file,row,changes} of writes) {
    if (!current() || app.vault.getFileByPath(row.key) !== file || findRules(app,row.key) !== rules) break;
    try {
      await app.vault.process(file, text => {
        if (!current() || file.path !== row.key) throw Error('正在同步');
        if (text !== originals.get(row.key)) throw Error('笔记已在其他位置修改');
        const next = patchCalculated(text,changes);
        writing(row.key,next);
        return next;
      });
      report.written++;
    } catch (error) {
      if (!current()) break;
      report.errors++;
      report.firstError ??= error instanceof Error ? error.message : '写入失败';
      break;
    }
  }
  if (current() && !report.errors && !report.waiting && report.written===writes.length) pass?.commit();
  else index?.invalidate();
  return report;
}

// Listen after layout, coalesce bursts (including reciprocal relation writes)
// and cancel stale passes immediately, before the next metadata event arrives.
export class LocalCalculations {
  private disposed = false;
  private version = 0;
  private timer?: number;
  private pending = new Set<string>();
  private own = new Map<string,string>();
  private indexes = new Map<string,CalculationIndex>();
  private waiting = false;
  private lastProblem = '';
  constructor(private app:App, private service:()=>RecordService) {}
  register(plugin:Plugin) {
    plugin.register(() => {
      this.disposed = true;
      window.clearTimeout(this.timer);
      this.pending.clear(); this.own.clear(); this.indexes.clear();
    });
    this.app.workspace.onLayoutReady(() => {
      if (this.disposed) return;
      const {vault,metadataCache} = this.app;
      plugin.registerEvent(vault.on('modify', file => {
        if (file.name === RULES_FILE) {this.indexes.delete(file.path);this.schedule(); return;}
        if (!file.path.endsWith('.md') || !findRules(this.app,file.path)) return;
        if (!this.own.has(file.path)) {
          this.pending.add(file.path);
          this.schedule(500);
        }
      }));
      plugin.registerEvent(vault.on('create', file => {
        if (file.name === RULES_FILE || (file.path.endsWith('.md') && findRules(this.app,file.path))) {
          this.indexes.clear();this.schedule();
        }
      }));
      const remove = (path:string) => {
        this.own.delete(path); this.pending.delete(path);
        if (path.endsWith(RULES_FILE) || (path.endsWith('.md') && findRules(this.app,path))) {
          this.indexes.clear();this.schedule();
        }
      };
      plugin.registerEvent(vault.on('delete', file => remove(file.path)));
      plugin.registerEvent(vault.on('rename', (file,old) => {remove(old); remove(file.path);}));
      plugin.registerEvent(metadataCache.on('changed',(file,text,cache) => {
        const own = this.own.get(file.path);
        this.own.delete(file.path);
        const pending = this.pending.delete(file.path);
        if (own === text && !pending) return;
        const rules = findRules(this.app,file.path);
        if (rules && (pending || cache.frontmatter?.nf_source_collection)) {
          this.indexes.get(rules.path)?.mark(file.path);
          this.schedule();
        }
      }));
      plugin.registerEvent(metadataCache.on('resolved', () => {
        if (this.waiting || this.pending.size) this.schedule();
      }));
      this.schedule(1250);
    });
  }
  // A body-only save (or a sync client touching an unchanged file) may
  // trigger modify without a later changed event. Check those files after
  // the debounce and block only their own workspace while its index lags.
  private async ready(rules:TFile,index:CalculationIndex,current:()=>boolean) {
    for (const path of this.pending) {
      const file=this.app.vault.getFileByPath(path);
      const owner=findRules(this.app,path);
      if (!file || !owner) {this.pending.delete(path);continue;}
      if (owner.path!==rules.path) continue;
      const text=await this.app.vault.cachedRead(file);
      if (!current()) return false;
      const cached=this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
      const live=noteHeader(text).properties;
      if (Object.keys(live).some(key=>JSON.stringify(live[key])!==JSON.stringify(cached[key])) ||
          Object.keys(cached).some(key=>key!=='position' && !Object.hasOwn(live,key))) return false;
      index.mark(path);
      this.pending.delete(path);
    }
    return true;
  }
  private schedule(delay=300) {
    if (this.disposed) return;
    const version = ++this.version;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.disposed) return;
      const rules = this.app.vault.getFiles().filter(f => f.name === RULES_FILE);
      if (!rules.length) return;
      const current = () => !this.disposed && version === this.version;
      void this.service().queueWrite(async () => {
        this.waiting = false;
        let problem = '';
        let wake=Infinity;
        for (const file of rules) {
          if (!current()) return;
          let index=this.indexes.get(file.path);
          if (!index) this.indexes.set(file.path,index=new CalculationIndex());
          try {
            if (!await this.ready(file,index,current)) {this.waiting=true;continue;}
            const result = await updateLocalCalculations(this.app,file,current,(path,text) => this.own.set(path,text),index);
            if (!result.waiting && index.nextTick!==undefined) wake=Math.min(wake,index.nextTick);
            if (result.waiting) this.waiting = true;
            if (result.errors) problem = '部分计算未更新，已保留原值。' + (result.firstError ?? '');
          } catch (error) {
            index.invalidate();
            problem = error instanceof Error ? error.message : '本地核算失败';
          }
        }
        if (current()) {
          this.problem(problem);
          if (Number.isFinite(wake)) this.schedule(Math.max(100,wake-Date.now()+40));
        }
      }).catch(error => {if (current()) this.problem(error instanceof Error ? error.message : '本地核算失败');});
    },delay);
  }
  private problem(problem:string) {
    if (problem && problem !== this.lastProblem) new Notice(problem);
    this.lastProblem = problem;
  }
}
