import type {App, TFile} from 'obsidian';
import {noteSource} from './note-source';
import {patchCalculated} from './notion-rule-refresh';
import {RecordError, object, type RecordField} from './record-rules';

type Dual = {key: string; targetFolder: string; targetCollection: string; inverseProperty: string};
export function dualFields(fields: RecordField[], keys: string[]): Dual[] {
  return fields.flatMap(field => field.targetFolder && field.targetCollection && field.inverseProperty && keys.includes(field.key) ?
    [{key:field.key, targetFolder:field.targetFolder, targetCollection:field.targetCollection, inverseProperty:field.inverseProperty}] : []);
}
const linksOf = (value: unknown): string[] => {
  if (value == null || value === '') return [];
  const links = Array.isArray(value) ? value : [value];
  if (!links.every((item): item is string => typeof item === 'string')) throw new RecordError('invalid_relation', '关联字段含无效链接');
  return links;
};
export const relationStamp = (value: unknown) => JSON.stringify(value ?? []);
export const RELATION_PENDING = 'nf_relation_pending';

/** A committed source edge is authoritative for this edit. Touch only that
 * record's membership on the other end, preserving unrelated links and YAML.
 * Reconciling against the target collection makes a retry after an interrupted
 * move or clear independent of which of the previous writes already landed. */
export class RecordRelations {
  constructor(private app: App, private enabled: () => boolean) {}
  private mirrored = new Map<string, Map<string,string>>();

  consumeMirror(path: string, key: string, value: unknown) {
    const keys = this.mirrored.get(path);
    if (!keys?.has(key)) return false;
    const matches = keys.get(key) === relationStamp(value);
    keys.delete(key); if (!keys.size) this.mirrored.delete(path);
    return matches;
  }
  private resolve(link: string, sourcePath: string): string | undefined {
    const match = /^\[\[([^|#\]]+)(?:\|[^\]]*)?\]\]$/.exec(link);
    if (!match) return;
    const path = match[1].endsWith('.md') ? match[1] : match[1]+'.md';
    return this.app.vault.getFileByPath(path)?.path ?? this.app.metadataCache.getFirstLinkpathDest(match[1], sourcePath)?.path;
  }
  async sync(source: TFile, fields: Dual[], title: string) {
    if (!fields.length) return;
    const original = noteSource(await this.app.vault.read(source)).properties;
    const guard = async (field: Dual) => {
      if (!this.enabled() || this.app.vault.getFileByPath(source.path) !== source)
        throw Error('源页面已关闭、删除或移动');
      const live = noteSource(await this.app.vault.read(source)).properties;
      if (live.nf_source_collection !== original.nf_source_collection ||
          relationStamp(live[field.key]) !== relationStamp(original[field.key])) throw Error('源关联已被其他操作修改');
    };
    try {
      for (const field of fields) {
        const wanted = new Set<string>();
        for (const link of linksOf(original[field.key])) {
          const path = this.resolve(link, source.path), target = path && this.app.vault.getFileByPath(path);
          if (!target || !target.path.startsWith(field.targetFolder + '/') ||
              noteSource(await this.app.vault.read(target)).properties.nf_source_collection !== field.targetCollection)
            throw Error('关联目标已移动或不属于指定数据源');
          wanted.add(target.path);
        }
        const targets = this.app.vault.getMarkdownFiles().filter(file => file.path.startsWith(field.targetFolder + '/'));
        for (const file of targets) {
          const text = await this.app.vault.read(file), properties = noteSource(text).properties;
          if (properties.nf_source_collection !== field.targetCollection) continue;
          const key = field.inverseProperty, should = wanted.has(file.path);
          const isSource = (ref: string) => this.resolve(ref, file.path) === source.path;
          const needsEdit = (links: string[]) => links.filter(isSource).length !== (should ? 1 : 0);
          if (!needsEdit(linksOf(properties[key]))) continue;
          await guard(field);
          await this.app.vault.process(file, current => {
            if (!this.enabled() || this.app.vault.getFileByPath(file.path) !== file) throw Error('关联页面已变化');
            const now = noteSource(current).properties;
            if (now.nf_source_collection !== field.targetCollection ||
                Array.isArray(now.nf_unavailable_fields) && now.nf_unavailable_fields.includes(key)) throw Error('对端字段不可用');
            const links = linksOf(now[key]);
            if (!needsEdit(links)) return current;
            // An unrelated property may have changed. A competing edit to this
            // relation cannot safely be merged into the previously read intent.
            if (relationStamp(now[key]) !== relationStamp(properties[key])) throw Error('对端关联发生并发修改');
            const next = links.filter(ref => !isSource(ref));
            if (should) next.push(`[[${source.path.replace(/\.md$/, '')}|${title.replace(/[\]|\r\n]/g,' ')}]]`);
            const result = patchCalculated(current, new Map([[key,next]]));
            let stamps = this.mirrored.get(file.path);
            if (!stamps) {
              stamps = new Map<string, string>();
              this.mirrored.set(file.path, stamps);
            }
            stamps.set(key, relationStamp(next));
            return result;
          });
        }
        await guard(field);
      }
      const pending = original[RELATION_PENDING];
      if (object(pending) && Array.isArray(pending.fields) && pending.fields.every(key => fields.some(field => field.key === key))) {
        await this.app.vault.process(source, current => {
          const live = noteSource(current).properties;
          if (!this.enabled() || this.app.vault.getFileByPath(source.path) !== source ||
              relationStamp(live[RELATION_PENDING]) !== relationStamp(pending) ||
              fields.some(field => relationStamp(live[field.key]) !== relationStamp(original[field.key])))
            throw Error('记录的同步状态已变化');
          return patchCalculated(current, new Map([[RELATION_PENDING,null]]));
        });
      }
    } catch (error) {
      throw new RecordError('relation_sync_pending', '源记录已保存，双向关联尚未全部同步。核对源记录后重试同一请求。', {
        path:source.path, fields:fields.map(field => field.key), reason:error instanceof Error ? error.message : String(error)});
    }
  }
}
