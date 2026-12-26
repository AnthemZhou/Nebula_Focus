import {revision} from './record-revision';
import {applyIntervals,intervalSummary} from './record-intervals';
import {App, TFile, TFolder, getFrontMatterInfo, parseYaml, stringifyYaml} from 'obsidian';
import {RecordError, object, recordFilter, recordSchema, safePath, validateFields, type RecordData, type RecordField} from './record-rules';
import {planColumns} from './assistant-columns';
import {noteSource} from './note-source';
import {recordCalculations, recordRulesFile, type Computations} from './record-calculations';
import {findRules, readSources} from './notion-rule-workspace';
import {computed} from './notion-rule-model';
import {dualFields, RELATION_PENDING, RecordRelations} from './record-relations';

const MAX_BODY = 200_000;
const REQUEST_ID = 'nf_record_request_id', REQUEST_HASH = 'nf_record_request_hash';
const RELATION_UPDATE = 'nf_last_relation_update';
type Snapshot = RecordData & {file: TFile; content: string};
type Database = {file: TFile; source: string; base: Record<string, unknown>; view: Record<string, unknown>;
  filter: ReturnType<typeof recordFilter>; records: Snapshot[]; candidates: Snapshot[]; schema: ReturnType<typeof recordSchema>; calculations?: Computations};
export type ChangePreview = {database: string; view: string; label: string; summary: string; path?: string};
export type RecordResponse = {ok: true; result: unknown} | {ok: false; error: {code: string; message: string; details?: unknown}};
const scalarText = (value: unknown, label: string, maximum = 1000) => {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new RecordError('invalid_input', `${label} 不能为空，且不能超过 ${maximum} 字符`);
  return value;
};
const canonical = (value: unknown): string => JSON.stringify(value, (_, item: unknown) => object(item) ?
  Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
function filename(title: string) {
  const name = [...title.normalize('NFC')].filter(char => char.charCodeAt(0) >= 32).join('').replace(/[\\/:*?"<>|#[\]^]/g, ' ').replace(/\s+/g, ' ').replace(/^\.+|[. ]+$/g, '').trim();
  if (!name) throw new RecordError('invalid_title', '标题无法转换为有效的文件名');
  return [...name].slice(0, 90).join('');
}
function serialize(properties: Record<string, unknown>, body: string) {
  return Object.keys(properties).length ? `---\n${stringifyYaml(properties).trimEnd()}\n---\n${body}` : body;
}

// Obsidian displays the names. The adjacent metadata retains Notion identity,
// including the case where two authorized people have the same display name.
function applyPeople(patch: Record<string, unknown>, previous: Record<string, unknown>, fields: RecordField[]) {
  const shadow = object(previous.nf_people) ? {...previous.nf_people} : {};
  let changed = false;
  for (const field of fields) {
    if (field.type !== 'people' || !Object.hasOwn(patch, field.key)) continue;
    const ids = patch[field.key];
    if (ids === null) delete shadow[field.key];
    else if (Array.isArray(ids)) {
      const users = ids.map(id => field.people!.find(user => user.id === id)!);
      patch[field.key] = users.map(user => user.name);
      shadow[field.key] = users;
    }
    changed = true;
  }
  if (changed) patch.nf_people = Object.keys(shadow).length ? shadow : null;
}

/** Shared by the desktop CLI bridge and the mobile assistant. No model or
 * network dependency; each accepted update is one compare-and-write operation. */
export class RecordService {
  private pending: Promise<unknown> = Promise.resolve();
  readonly relations: RecordRelations;
  constructor(private app: App, private preferences: () => Record<string, unknown> = () => ({}), private enabled = () => true) {
    this.relations = new RecordRelations(app, enabled);
  }
  queueWrite<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.pending.then(work); this.pending = operation.catch(() => undefined);
    return operation;
  }

  async handle(input: unknown): Promise<RecordResponse> {
    try {
      if (!this.enabled()) throw new RecordError('unavailable', '记录接口已停止');
      if (!object(input)) throw new RecordError('invalid_request', '请求必须为 JSON 对象');
      if (input.vault !== undefined && input.vault !== this.app.vault.getName()) throw new RecordError('wrong_vault', '请求的仓库与当前仓库不一致');
      const run = async () => {
        if (!this.enabled()) throw new RecordError('unavailable', '记录接口已停止');
        switch (input.action) {
          case 'databases': return this.databases(input);
          case 'schema': {const db = await this.database(input); return {...this.describe(db), schemaRevision: await revision(db.source), columns: db.view.order};}
          case 'query': {const db = await this.database(input); const query = typeof input.query === 'string' ? input.query.toLocaleLowerCase() : '';
            const records = db.records.filter(record => !query || this.title(record, db).toLocaleLowerCase().includes(query) || record.content.toLocaleLowerCase().includes(query));
            records.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
            const offset = Number.isSafeInteger(input.offset) && Number(input.offset) >= 0 ? Number(input.offset) : 0;
            const limit = Number.isSafeInteger(input.limit) ? Math.max(1, Math.min(100, Number(input.limit))) : 30;
            return {total: records.length, offset, nextOffset: offset + limit < records.length ? offset + limit : null,
              records: await Promise.all(records.slice(offset, offset + limit).map(record => this.result(record, db, false)))};}
          case 'read': {const db = await this.database(input); return this.result(this.target(db, input.path), db, true);}
          case 'create': return this.create(input);
          case 'update': return this.update(input);
          default: throw new RecordError('unknown_action', '支持 databases、schema、query、read、create、update');
        }
      };
      // Serialise writes from chat and CLI together. Reads remain independent.
      if (['create', 'update'].includes(String(input.action))) {
        return {ok: true, result: await this.queueWrite(run)};
      }
      return {ok: true, result: await run()};
    } catch (error) {
      return {ok: false, error: error instanceof RecordError ? {code: error.code, message: error.message, details: error.details} :
        {code: 'operation_failed', message: error instanceof Error ? error.message : '操作失败'}};
    }
  }

  /** Interactive actions never enter the serialized CLI request handler.
   * The trusted confirmation callback lives in the plugin, not model JSON. */
  async reviewChange(input: Record<string, unknown>, signal: AbortSignal,
    confirm: (change: ChangePreview) => Promise<boolean>): Promise<RecordResponse> {
    const active = () => {
      if (!this.enabled() || signal.aborted) throw new RecordError('cancelled', '操作已停止');
    };
    try {
      active();
      if (input.vault !== this.app.vault.getName()) throw new RecordError('wrong_vault', '仓库不一致');
      const db = await this.database(input);
      const database = db.file.path, view = scalarText(db.view.name, 'view');
      if (view !== input.view || await revision(db.source) !== input.schemaRevision)
        throw new RecordError('database_changed', '视图已变化，请重新读取后再试');
      const scope = {database, view};
      const approve = async (preview: ChangePreview) => {
        active();
        if (!await confirm(preview)) throw new RecordError('cancelled', '已取消本次操作');
        active();
      };
      if (input.action === 'delete') {
        const target = this.target(db, input.path), path = target.path, title = this.title(target, db);
        if (await revision(target.content) !== input.expectedRevision)
          throw new RecordError('revision_conflict', '记录已变化，请重新读取后再试');
        await approve({...scope, label: '移入回收站', summary: title, path});
        return await this.queueWrite(async () => {
          active();
          await this.unchanged(db);
          const current = await this.app.vault.read(target.file);
          active();
          if (this.app.vault.getFileByPath(path) !== target.file || target.file.path !== path ||
              db.file.path !== database || current !== target.content)
            throw new RecordError('revision_conflict', '确认期间记录已改变，未移入回收站');
          await this.app.vault.trash(target.file, false);
          return {ok:true, result:{...scope, title, path, trashed:true}};
        });
      }
      const views = db.base.views as unknown[];
      const plan = planColumns(db.source, views.indexOf(db.view), db.view, db.schema.titleProperty, input);
      await approve({...scope, label:'确认修改视图', summary:plan.summary});
      return await this.queueWrite(async () => {
        active();
        await this.unchanged(db);
        await this.app.vault.process(db.file, current => {
          active();
          if (current !== db.source || db.file.path !== database || this.app.vault.getFileByPath(database) !== db.file)
            throw new RecordError('database_changed', '确认期间视图发生变化，未修改');
          return plan.result;
        });
        return {ok:true, result:{...scope, columns:plan.order, viewChange:plan.summary}};
      });
    } catch (error) {
      return {ok:false, error: error instanceof RecordError ? {code:error.code, message:error.message} :
        {code:'operation_failed', message:'无法完成操作，请检查数据库和目标笔记'}};
    }
  }

  private async databases(input: Record<string, unknown>) {
    const items: unknown[] = [], query = typeof input.query === 'string' ? input.query.toLocaleLowerCase() : '';
    const includeSelf = input.includeSelf === true;
    for (const file of this.app.vault.getFiles().filter(file => file.extension === 'base').sort((a, b) => a.path.localeCompare(b.path))) {
      try {
        safePath(file.path, '.base');
        const base: unknown = parseYaml(await this.app.vault.read(file));
        if (!object(base) || !Array.isArray(base.views)) continue;
        for (const view of base.views) if (object(view) && typeof view.name === 'string') {
          const filter = recordFilter([base.filters, view.filters]);
          if (!includeSelf && filter.scope.exactPath) continue;
          if (query && !`${file.path} ${view.name}`.toLocaleLowerCase().includes(query)) continue;
          const schema = recordSchema(base, view, [], filter);
          items.push({database: file.path, view: view.name, type: view.type, canCreate: schema.canCreate,
            folder: schema.folder, titleProperty: schema.titleProperty, unsupportedFilters: filter.unsupported});
        }
      } catch (error) {items.push({database: file.path, error: error instanceof Error ? error.message : '无法读取配置'});}
    }
    return {vault: this.app.vault.getName(), databases: items};
  }

  private async database(input: Record<string, unknown>): Promise<Database> {
    const path = safePath(input.database, '.base'), file = this.app.vault.getFileByPath(path);
    if (!file) throw new RecordError('database_not_found', '数据库不存在', {path});
    const source = await this.app.vault.read(file), base: unknown = parseYaml(source);
    if (!object(base) || !Array.isArray(base.views)) throw new RecordError('invalid_database', '数据库配置无效');
    if ((input.action==='create' || input.action==='update') && input.expectedSchemaRevision!==undefined &&
        await revision(source)!==input.expectedSchemaRevision)
      throw new RecordError('database_changed', '来源视图已改变，请重新打开后再试');
    const views = base.views.filter(object);
    const matches = input.view === undefined ? views : views.filter(view => view.name === input.view);
    if (matches.length !== 1) throw new RecordError('ambiguous_view', '请指定唯一的数据库视图', {views: views.map(view => view.name)});
    const view = matches[0], filter = recordFilter([base.filters, view.filters]);
    if (filter.unsupported.length) throw new RecordError('unsupported_filter', '该视图包含暂不支持的筛选表达式，未执行操作', {filters: filter.unsupported});
    const records: Snapshot[] = [], candidates: Snapshot[] = [];
    let calculations: Computations | undefined;
    const checked = new Map<TFile, [number, number]>();
    const remember = (note: TFile) => checked.set(note, [note.stat.mtime, note.stat.size]);
    if (input.computed !== undefined && input.computed !== false) {
      if (input.action !== 'read' && input.action !== 'query') throw new RecordError('invalid_computed', '实时核算仅用于 read/query');
      const metadata = object(view.nebulaRecords) ? view.nebulaRecords : object(base.nebulaRecords) ? base.nebulaRecords : {};
      const rules = recordRulesFile(this.app, file, metadata.folder ?? filter.scope.folder);
      remember(rules); remember(file);
      calculations = recordCalculations(this.app, rules, await this.app.vault.read(rules), input.computed);
    }
    const scoped = (note: TFile) => (!filter.scope.exactPath || note.path === filter.scope.exactPath) &&
      (!filter.scope.folder || note.path.startsWith(filter.scope.folder + '/'));
    const ruleMembers = new Set<string>();
    // Use fresh file contents, not possibly delayed frontmatter index entries.
    for (const note of this.app.vault.getMarkdownFiles()) {
      const belongs = calculations?.inScope(note);
      let candidate = scoped(note);
      try {safePath(note.path, '.md');} catch {candidate = false;}
      if (!candidate && !belongs) continue;
      if (calculations) remember(note);
      const content = await this.app.vault.read(note), properties = noteSource(content).properties;
      const record = {path: note.path, file: note, properties, content};
      if (belongs) {ruleMembers.add(note.path); calculations!.add(record);}
      if (candidate) candidates.push(record);
    }
    if (calculations) {
      if (await this.app.vault.read(file) !== source ||
          [...checked].some(([note, [time, size]]) => this.app.vault.getFileByPath(note.path) !== note || note.stat.mtime !== time || note.stat.size !== size) ||
          this.app.vault.getMarkdownFiles().some(note => calculations.inScope(note) && !ruleMembers.has(note.path)))
        throw new RecordError('calculation_conflict', '读取期间工作区发生变化，请重试核算');
    }
    for (const record of candidates) {
      if (Object.hasOwn(filter.scope.defaults, 'nf_source_collection') && record.properties.nf_source_collection !== filter.scope.defaults.nf_source_collection) continue;
      if (filter.test(calculations?.filtered(record, filter.properties) ?? record)) records.push(record);
    }
    const settings = this.preferences(), options = object(settings.tagOptions) ? settings.tagOptions : {};
    const schema = recordSchema(base, view, records, filter, options, file.path);
    // A newly added formula belongs to its source, including views in
    // other .base files that predate the field and do not declare it.
    const sourceId:unknown = schema.defaults.nf_source_collection;
    if (typeof sourceId === 'string') {
      const rules = (schema.folder && findRules(this.app,schema.folder+'/record.md')) || findRules(this.app,path);
      if (rules) {
        const spec = readSources(await this.app.vault.read(rules))[sourceId]?.properties;
        if (spec) for (const field of schema.fields) {
          if (computed(spec[field.key]?.type)) field.writable = false;
        }
      }
    }
    return {file, source, base, view, filter, records, candidates, schema, calculations};
  }
  private describe(db: Database) {
    return {database: db.file.path, view: db.view.name, count: db.records.length, ...db.schema,
      rules: {propertiesUseExactKeys: true, formulasAreReadOnly: true, createRequiresRequestId: true,
        updateRequiresRevision: true, nullRemovesProperty: true,
        dateRanges: '日期可传 YYYY-MM-DD 或带时区的 ISO 时间。区间用 {start,end}，两端精度一致。已有区间请先读取 dateRanges，显式传 end: null 可移除结束日期。',
        liveComputed: '含 Notion 核算规则的数据库可在 read/query 指定 computed:true 或公式/汇总字段名数组，以当前笔记作只读核算；检查 computed.errors。',
        people: '使用已授权人员的 ID 数组，见字段 people，回读 result.people 核对身份。',
        attachments: '使用已存在的库内附件链接，例如 [[Attachments/参考图.png]]'}};
  }
  private title(record: RecordData, db: Database): string {
    const value = db.schema.titleProperty ? record.properties[db.schema.titleProperty] : undefined;
    return typeof value === 'string' && value.trim() ? value : record.path.split('/').pop()!.replace(/\.md$/, '');
  }
  private links(path: string, title: string) {
    const uri = `obsidian://open?vault=${encodeURIComponent(this.app.vault.getName())}&file=${encodeURIComponent(path)}`;
    return {uri, markdownLink: `[${title.replace(/[\\[\]]/g, '\\$&')}](${uri})`, wikiLink: `[[${path.replace(/\.md$/, '')}|${title.replace(/[\]|\r\n]/g, ' ')}]]`};
  }
  private async result(record: Snapshot, db: Database, body: boolean) {
    const title = this.title(record, db);
    const properties = Object.fromEntries(Object.entries(record.properties).filter(([key]) => !key.startsWith('nf_')));
    const dateRanges = intervalSummary(record.properties,db.schema.fields);
    const calculated = db.calculations?.result(record);
    if (calculated) {
      Object.assign(properties, calculated.values);
      for (const key of Object.keys(calculated.errors)) delete properties[key];
    }
    return {database: db.file.path, view: db.view.name, path: record.path, title,
      properties, ...(dateRanges ? {dateRanges} : {}), ...(calculated ? {computed: calculated} : {}),
      ...(object(record.properties.nf_people) ? {people: record.properties.nf_people} : {}),
      ...(object(record.properties[RELATION_PENDING]) ? {pendingRelations: record.properties[RELATION_PENDING].fields} : {}),
      revision: await revision(record.content), ...this.links(record.path, title),
      ...(body ? {body: record.content.slice(getFrontMatterInfo(record.content).contentStart)} : {})};
  }
  private target(db: Database, value: unknown) {
    const path = safePath(value, '.md'), record = db.records.find(record => record.path === path);
    if (!record) throw new RecordError('record_not_found', '记录不存在或不属于指定视图', {path});
    return record;
  }
  private async checkLinks(properties: Record<string, unknown>, db: Database, sourcePath: string) {
    for (const [key, value] of Object.entries(properties)) {
      const field = db.schema.fields.find(field => field.key === key);
      if (!field || !['relation', 'attachment'].includes(field.type) || value === null) continue;
      const links: unknown[] = Array.isArray(value) ? value : [value];
      const directed = field.type === 'relation' && !!(field.targetCollection || field.targetFolder);
      const normalized: string[] = [];
      for (const link of links) {
        if (typeof link !== 'string') throw new RecordError('invalid_link', '链接须为字符串');
        const [reference, ...label] = link.slice(2, -2).split('|');
        if (directed && reference.includes('#')) throw new RecordError('invalid_link', '关联需要完整的页面链接');
        const target = reference.split('#')[0];
        const file = this.app.vault.getFileByPath(target) ?? this.app.vault.getFileByPath(target + '.md') ??
          (directed ? null : this.app.metadataCache.getFirstLinkpathDest(target, sourcePath));
        if (!file || field.type === 'relation' && file.extension !== 'md') throw new RecordError('unresolved_link', `字段 ${key} 引用了不存在的文件`, {link});
        if (directed) {
          if (field.targetFolder && !file.path.startsWith(field.targetFolder + '/') ||
              field.targetCollection && noteSource(await this.app.vault.read(file)).properties.nf_source_collection !== field.targetCollection)
            throw new RecordError('wrong_relation_target', `字段 ${key} 的关联记录不在目标数据源中`, {link, targetCollection: field.targetCollection, targetFolder: field.targetFolder});
          // Store a vault-relative target: moving between two identically named notes
          // or between a live workspace and a backup must not redirect the link.
          normalized.push(`[[${file.path.replace(/\.md$/, '')}${label.length ? '|' + label.join('|') : ''}]]`);
        }
      }
      if (directed) properties[key] = Array.isArray(value) ? normalized : normalized[0];
    }
  }
  private async unchanged(db: Database) {
    if (!this.enabled() || this.app.vault.getFileByPath(db.file.path) !== db.file || await this.app.vault.read(db.file) !== db.source)
      throw new RecordError('database_changed', '数据库配置已改变，请重新读取 schema 后再试');
  }
  private async create(input: Record<string, unknown>) {
    const db = await this.database(input), title = scalarText(input.title, 'title', 300).trim();
    const requestId = scalarText(input.requestId, 'requestId', 128);
    const body = input.body === undefined ? '' : typeof input.body === 'string' && input.body.length <= MAX_BODY ? input.body : null;
    if (body === null || getFrontMatterInfo(body).exists) throw new RecordError('invalid_body', 'body 应为正文，YAML 属性请放在 properties 中');
    if (!db.schema.canCreate) throw new RecordError('creation_unavailable', '无法确定记录目录，或此视图不允许新建。请配置 nebulaRecords.folder');
    const signature = await revision(canonical({database: db.file.path, view: db.view.name, title, body, properties: input.properties ?? {}}));
    const retried = db.candidates.find(record => record.properties[REQUEST_ID] === requestId);
    if (retried) {
      if (retried.properties[REQUEST_HASH] !== signature) throw new RecordError('request_id_conflict', '相同 requestId 对应了不同内容');
      await this.reconcile(db, retried, input.properties);
      return {...await this.result(retried, db, true), created: false, idempotent: true};
    }
    const properties = validateFields(input.properties ?? {}, db.schema.fields);
    if (db.schema.titleProperty) {
      if (Object.hasOwn(properties, db.schema.titleProperty) && properties[db.schema.titleProperty] !== title)
        throw new RecordError('title_conflict', 'title 与标题属性不一致');
      Object.assign(properties, validateFields({[db.schema.titleProperty]: title}, db.schema.fields));
    }
    const duplicate = db.records.find(record => this.title(record, db).normalize('NFC') === title.normalize('NFC'));
    if (duplicate) throw new RecordError('duplicate_title', '该数据库已有同名记录，请更新已有记录或使用不同标题', await this.result(duplicate, db, false));
    const path = `${db.schema.folder ? db.schema.folder + '/' : ''}${filename(title)}.md`;
    await this.checkLinks(properties, db, path);
    applyPeople(properties, {}, db.schema.fields);
    applyIntervals(properties, db.schema.defaults, db.schema.fields);
    const combined: Record<string, unknown> = {...db.schema.defaults, ...properties, [REQUEST_ID]: requestId, [REQUEST_HASH]: signature};
    const dual = dualFields(db.schema.fields, Object.keys(properties));
    if (dual.length) combined[RELATION_PENDING] = {request:signature, fields:dual.map(field => field.key)};
    for (const [key, value] of Object.entries(combined)) if (value === null) delete combined[key];
    if (this.app.vault.getAbstractFileByPath(path)) throw new RecordError('path_exists', '文件路径已存在，未覆盖', {path});
    if (!db.filter.test({path, properties: combined})) throw new RecordError('filter_mismatch', '新记录不满足目标视图的筛选条件', {filters: [db.base.filters, db.view.filters], defaults: db.schema.defaults});
    await this.unchanged(db);
    const folder = db.schema.folder!;
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    if (folder && !(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) throw new RecordError('invalid_folder', '记录目录不可用');
    const content = serialize(combined, body), file = await this.app.vault.create(path, content);
    const record = {file, path, content, properties: combined};
    await this.reconcile(db, record, input.properties);
    return {...await this.result(record, db, true), created: true};
  }
  private async reconcile(db: Database, source: Snapshot, patch: unknown) {
    const fields = dualFields(db.schema.fields, object(patch) ? Object.keys(patch) : []);
    if (!fields.length) return;
    await this.relations.sync(source.file, fields, this.title(source, db));
    source.content = await this.app.vault.read(source.file);
    source.properties = noteSource(source.content).properties;
  }
  private async update(input: Record<string, unknown>) {
    const db = await this.database(input);
    const expected = scalarText(input.expectedRevision, 'expectedRevision', 64);
    const dual = dualFields(db.schema.fields, object(input.properties) ? Object.keys(input.properties) : []);
    const signature = dual.length ? await revision(canonical({database:db.file.path, view:db.view.name,
      path:input.path, expected, properties:input.properties, body:input.body, append:input.append})) : undefined;
    const saved = signature && db.candidates.find(row => row.path === input.path && row.properties[RELATION_UPDATE] === signature);
    if (saved) {
      await this.reconcile(db, saved, input.properties);
      return {...await this.result(saved, db, true), updated:false, idempotent:true, matchesView:db.filter.test(saved)};
    }
    const target = this.target(db, input.path);
    if (signature && object(target.properties[RELATION_PENDING]))
      throw new RecordError('relation_sync_pending', '请先重试上次关联写入，或在源记录执行「重新同步当前记录的双向关联」', {path:target.path});
    if (await revision(target.content) !== expected) throw new RecordError('revision_conflict', '页面已改变，请重新读取后再更新', await this.result(target, db, true));
    const patch = validateFields(input.properties ?? {}, db.schema.fields);
    await this.checkLinks(patch, db, target.path);
    applyPeople(patch, target.properties, db.schema.fields);
    applyIntervals(patch, target.properties, db.schema.fields);
    if (input.body !== undefined && input.append !== undefined) throw new RecordError('invalid_body', 'body 与 append 不能同时指定');
    for (const key of ['body', 'append']) if (input[key] !== undefined && (typeof input[key] !== 'string' || input[key].length > MAX_BODY))
      throw new RecordError('invalid_body', `${key} 必须是正文字符串`);
    const properties = {...target.properties};
    if (signature) {
      properties[RELATION_UPDATE] = signature;
      properties[RELATION_PENDING] = {request:signature, fields:dual.map(field => field.key)};
    }
    for (const [key, value] of Object.entries(patch)) {if (value === null) delete properties[key]; else properties[key] = value;}
    const info = getFrontMatterInfo(target.content), currentBody = target.content.slice(info.contentStart);
    const body = typeof input.body === 'string' ? input.body : typeof input.append === 'string' && input.append ?
      `${currentBody}${currentBody.endsWith('\n') || !currentBody ? '' : '\n'}${input.append}` : currentBody;
    if (getFrontMatterInfo(body).exists) throw new RecordError('invalid_body', '正文不能含起始 YAML 属性区');
    const next = Object.keys(patch).length ? serialize(properties, body) : target.content.slice(0, info.contentStart) + body;
    await this.unchanged(db);
    if (this.app.vault.getFileByPath(target.path) !== target.file) throw new RecordError('revision_conflict', '文件已移动或删除');
    if (next !== target.content) await this.app.vault.process(target.file, current => {
      if (current !== target.content || !this.enabled()) throw new RecordError('revision_conflict', '写入前页面发生变化，未覆盖');
      return next;
    });
    const record = {...target, content:next, properties};
    await this.reconcile(db, record, input.properties);
    return {...await this.result(record, db, true), updated: next !== target.content,
      matchesView: db.filter.test({path: target.path, properties})};
  }

  async storeAttachment(name: string, data: ArrayBuffer) {
    if (!this.enabled()) throw new RecordError('unavailable', '记录接口已停止');
    if (!/\.(png|jpe?g|webp|gif|heic|heif)$/i.test(name) || !data.byteLength || data.byteLength > 20 * 1024 * 1024)
      throw new RecordError('invalid_attachment', '请选择 20 MB 以内的图片');
    const path = await this.app.fileManager.getAvailablePathForAttachment([...name].filter(char => char.charCodeAt(0) >= 32).join('').replace(/[\\/:*?"<>|#[\]^]/g, '_'));
    const file = await this.app.vault.createBinary(path, data);
    return {path: file.path, ...this.links(file.path, file.name)};
  }
}
