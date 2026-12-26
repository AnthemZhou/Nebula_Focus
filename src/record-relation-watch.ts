import {Notice, TFile, type App, type Plugin} from 'obsidian';
import {findRules, readSources, sourceFolder} from './notion-rule-workspace';
import {noteSource} from './note-source';
import {relationStamp} from './record-relations';
import {writableKey} from './record-rules';
import type {RecordService} from './record-api';

type State = {source: string; importedAt: unknown; links: Record<string,string>};
function state(properties?: Record<string,unknown>): State | undefined {
  const source = properties?.nf_source_collection;
  if (!properties || typeof source !== 'string') return;
  const links = Object.create(null) as Record<string,string>;
  for (const [key, value] of Object.entries(properties)) {
    if (!key.startsWith('nf_') && (Array.isArray(value) ? value : [value]).some(item => typeof item === 'string' && item.startsWith('[[')))
      links[key] = relationStamp(value);
  }
  return {source, importedAt:properties.nf_imported_at, links};
}

/** Observe actual file changes after indexing. Initial indexing simply seeds the
 * baseline. Covers native Bases edits, the note properties panel and native undo.
 * Both native and AI writes share a queue and preserve unrelated record fields. */
export class RecordRelationWatch {
  private previous = new Map<string,State>();
  private dirty = new Set<string>();
  private created = new Set<string>();
  private stopped = false;
  constructor(private app: App, private records: () => RecordService) {}
  register(plugin: Plugin) {
    plugin.register(() => {this.stopped = true; this.previous.clear(); this.dirty.clear(); this.created.clear();});
    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      plugin.registerEvent(this.app.vault.on('modify', file => {
        if (!(file instanceof TFile) || file.extension !== 'md' || !findRules(this.app,file.path)) return;
        // Vault modify precedes the asynchronous metadata update. On a warm
        // cache this is the previous version, even for the first edit after startup.
        if (!this.previous.has(file.path) && !this.created.has(file.path)) {
          const before = state(this.app.metadataCache.getFileCache(file)?.frontmatter);
          if (before) this.previous.set(file.path, before);
        }
        this.dirty.add(file.path);
      }));
      plugin.registerEvent(this.app.vault.on('create', file => {
        if (file instanceof TFile && file.extension === 'md' && findRules(this.app,file.path)) this.created.add(file.path);
      }));
      plugin.registerEvent(this.app.vault.on('rename', (file, from) => {
        const value = this.previous.get(from);
        this.previous.delete(from); this.created.delete(from); this.dirty.delete(from);
        if (value) this.previous.set(file.path, value);
      }));
      plugin.registerEvent(this.app.vault.on('delete', file => {
        this.previous.delete(file.path); this.dirty.delete(file.path); this.created.delete(file.path);
      }));
      plugin.registerEvent(this.app.metadataCache.on('changed', (file, _data, cache) => {
        if (!this.dirty.has(file.path) && !this.created.has(file.path) && !cache.frontmatter?.nf_source_collection) return;
        if (!findRules(this.app,file.path)) return;
        const before = this.previous.get(file.path), after = state(cache.frontmatter);
        const edited = this.dirty.delete(file.path), added = this.created.has(file.path);
        if (!after) {this.previous.delete(file.path);this.created.delete(file.path);return;}
        this.created.delete(file.path);
        this.previous.set(file.path, after);
        // An import delivers both ends from the same source snapshot. Seed the
        // baseline without fanning a bulk import out into reciprocal note writes.
        if (!edited && !added || !added && !before || !before && cache.frontmatter?.nf_source_id ||
            before && (before.source !== after.source || before.importedAt !== after.importedAt)) return;
        const service = this.records();
        const changes = [...new Set([...Object.keys(before?.links ?? {}), ...Object.keys(after.links)])].filter(key =>
          before?.links[key] !== after.links[key] && !service.relations.consumeMirror(file.path, key, cache.frontmatter?.[key]));
        if (changes.length) void service.queueWrite(() => this.reconcile(file, changes, after))
          .catch(error => {if (!this.stopped) new Notice('双向关联待同步：' + file.basename + ' · ' + (error instanceof Error ? error.message : String(error)));});
      }));
    });
    plugin.addCommand({id:'reconcile-current-record-relations', name:'重新同步当前记录的双向关联', checkCallback: checking => {
      const file = this.app.workspace.getActiveFile();
      if (!file || file.extension !== 'md' || !this.app.metadataCache.getFileCache(file)?.frontmatter?.nf_source_collection || !findRules(this.app,file.path)) return false;
      if (!checking) void this.records().queueWrite(() => this.reconcile(file))
        .then(() => new Notice('已核对当前记录的双向关联')).catch(error => new Notice(String(error)));
      return true;
    }});
  }
  async reconcile(file: TFile, changed?: string[], observed?: State) {
    if (this.stopped || this.app.vault.getFileByPath(file.path) !== file) return;
    const rules = findRules(this.app,file.path);
    if (!rules) return;
    const row = noteSource(await this.app.vault.read(file)).properties, source = row.nf_source_collection;
    if (typeof source !== 'string' || observed && observed.source !== source) return;
    const current = state(row)!;
    const sources = readSources(await this.app.vault.read(rules));
    const root = sourceFolder(rules,sources,source);
    if (!root || !file.path.startsWith(root+'/')) return;
    const definitions = sources[source].properties;
    const fields = Object.entries(definitions).flatMap(([key, spec]) => {
      const relation = spec.relation, inverseProperty = relation?.dual_property?.synced_property_name;
      if (spec.type !== 'relation' || !relation || !inverseProperty || changed && !changed.includes(key)) return [];
      const other = sources[relation.data_source_id]?.properties[inverseProperty];
      if (!writableKey(inverseProperty) || other?.type !== 'relation' || other.relation?.data_source_id !== source)
        throw Error('对端数据源或双向关联定义不完整：' + key);
      // Never replay an older cache event after a newer one arrived.
      if (observed && (observed.links[key] ?? '[]') !== (current.links[key] ?? '[]')) return [];
      if (!changed && Array.isArray(row.nf_unavailable_fields) && row.nf_unavailable_fields.includes(key)) return [];
      const targetFolder = sourceFolder(rules,sources,relation.data_source_id);
      if (!targetFolder) throw Error('对端数据源目录无效');
      return [{key,inverseProperty,targetCollection:relation.data_source_id,targetFolder}];
    });
    const title = Object.entries(definitions).find(([,spec]) => spec.type === 'title')?.[0];
    await this.records().relations.sync(file, fields, title && typeof row[title] === 'string' ? row[title] : file.basename);
  }
}
