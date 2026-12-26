const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const YAML = require('yaml');
const {webcrypto} = require('node:crypto');
const front = content => {const match = /^---\r?\n([^]*?)\r?\n---(?:\r?\n|$)/.exec(content); return {exists: !!match, frontmatter: match?.[1] ?? '', contentStart: match?.[0].length ?? 0};};
class TFile {constructor(path) {this.path = path; this.name = path.split('/').pop(); this.extension = this.name.split('.').pop(); this.basename = this.name.slice(0, -this.extension.length - 1); this.stat={mtime:1,size:10};}}
class TFolder {constructor(path) {this.path = path;}}
const mod = {exports: {}};
new Function('require', 'module', 'exports', 'crypto', buildSync({entryPoints: ['src/record-api.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['obsidian','yaml']}).outputFiles[0].text)(name => name==='yaml' ? YAML : ({TFile, TFolder, getFrontMatterInfo: front, parseYaml: YAML.parse, stringifyYaml: YAML.stringify}), mod, mod.exports, webcrypto);
const {RecordService} = mod.exports;
const base = {filters: {and: ['file.ext == "md"', 'file.inFolder("Records")']}, views: [{name: '待报销', type: 'table', filters: {and: ['note["nf_source_collection"] == "costs"', '报销状态 != "已报销"']},
  order: ['note.费用内容', '金额', '日期', '报销状态', '凭证', '项目', '完成', '公式'], numberProperties: ['金额'], dateProperties: ['日期'],
  nebulaTable: {titleColumn: 'note.费用内容', titleProperty: '费用内容', wrap: true, tags: {报销状态: 'single'}, attachments: ['凭证']},
  nebulaRecords: {fields: {报销状态: {type: 'select', options: ['未报销', '已报销']}, 项目: {type: 'relation'}, 完成: {type: 'checkbox'}, 公式: {readOnly: true}}}}]};
function fixture(config = base) {
  const files = new Map(), contents = new Map(); let processHook;
  const add = (path, content) => {const file = new TFile(path); files.set(path, file); contents.set(path, content); return file;};
  add('Views/Finance.base', YAML.stringify(config)); files.set('Records', new TFolder('Records'));
  add('Projects/A.md', '# Project'); add('Attachments/receipt.png', 'image');
  const vault = {getName: () => '测试库', getFiles: () => [...files.values()].filter(file => file instanceof TFile), getMarkdownFiles: () => [...files.values()].filter(file => file.extension === 'md'),
    getFileByPath: path => files.get(path) instanceof TFile ? files.get(path) : null, getAbstractFileByPath: path => files.get(path), read: async file => contents.get(file.path),
    create: async (path, content) => {if (files.has(path)) throw Error('exists'); return add(path, content);}, createFolder: async path => {files.set(path, new TFolder(path));},
    createBinary: async (path, data) => {if (files.has(path)) throw Error('exists'); return add(path, data);},
    process: async (file, fn) => {if (processHook) processHook(file); const next = fn(contents.get(file.path)); contents.set(file.path, next); return next;}};
  const app = {vault, metadataCache: {getFirstLinkpathDest: path => vault.getFileByPath(path) ?? vault.getFileByPath(path + '.md')}, fileManager: {getAvailablePathForAttachment: async name => 'Attachments/' + name}};
  const service = new RecordService(app);
  const call = input => service.handle({database: 'Views/Finance.base', view: '待报销', ...input});
  return {app, service, call, add, files, contents, hook: fn => {processHook = fn;}};
}
const create = {action: 'create', title: '打车报销', requestId: 'expense-1', properties: {金额: 23.5, 日期: '2026-11-15', 报销状态: '未报销', 凭证: ['[[Attachments/receipt.png]]'], 项目: ['[[Projects/A]]']}, body: '客户拜访\n'};
const good = response => {assert.equal(response.ok, true, JSON.stringify(response)); return response.result;};
const error = (response, code) => {assert.equal(response.ok, false); assert.equal(response.error.code, code, JSON.stringify(response));};

test('discovers views and schema with title mapping, typed fields and scoped defaults', async () => {
  const f = fixture();
  const list = good(await f.service.handle({action: 'databases'})); assert.equal(list.databases[0].canCreate, true);
  const schema = good(await f.call({action: 'schema'})); assert.equal(schema.titleProperty, '费用内容'); assert.equal(schema.folder, 'Records');
  assert.equal(schema.defaults.nf_source_collection, 'costs');
  assert.equal(schema.fields.find(f => f.key === '金额').type, 'number'); assert.equal(schema.fields.find(f => f.key === '凭证').type, 'attachment');
  assert.equal(schema.fields.find(f => f.key === 'nf_source_collection').writable, false);
});
test('creates once, applies collection defaults, returns encoded real page link and retries idempotently', async () => {
  const f = fixture(), result = good(await f.call(create)); assert.equal(result.path, 'Records/打车报销.md'); assert.equal(result.created, true);
  assert.match(result.markdownLink, /obsidian:\/\/open\?vault=%/); assert.equal(result.revision.length, 64);
  const properties = YAML.parse(front(f.contents.get(result.path)).frontmatter); assert.equal(properties.nf_source_collection, 'costs'); assert.equal(properties.费用内容, create.title);
  assert.deepEqual(properties.凭证, create.properties.凭证); assert.equal(result.body, create.body);
  assert.equal(good(await f.call(create)).idempotent, true);
  error(await f.call({...create, properties: {...create.properties, 金额: 24}}), 'request_id_conflict');
  error(await f.call({...create, requestId: 'another'}), 'duplicate_title');
});
test('updates exactly one record and preserves unrelated properties and body', async () => {
  const f = fixture(), before = good(await f.call(create));
  const after = good(await f.call({action: 'update', path: before.path, expectedRevision: before.revision, properties: {金额: 25, 日期: null}, append: '补充说明'}));
  assert.equal(after.properties.金额, 25); assert.equal(after.properties.日期, undefined); assert.equal(after.properties.费用内容, create.title);
  assert.equal(after.body, '客户拜访\n补充说明'); assert.notEqual(after.revision, before.revision);
  error(await f.call({action: 'update', path: before.path, expectedRevision: before.revision, properties: {金额: 1}}), 'revision_conflict');
  assert.equal(good(await f.call({action: 'read', path: before.path})).properties.金额, 25);
});
test('atomic compare-and-write rejects an edit made after the initial read', async () => {
  const f = fixture(), before = good(await f.call(create));
  f.hook(file => f.contents.set(file.path, f.contents.get(file.path) + '手工修改'));
  error(await f.call({action: 'update', path: before.path, expectedRevision: before.revision, append: 'AI 修改'}), 'revision_conflict');
  assert.ok(f.contents.get(before.path).endsWith('手工修改'));
});
test('retry remains idempotent after the record leaves the selected view', async () => {
  const f = fixture(), before = good(await f.call(create));
  const after = good(await f.call({action: 'update', path: before.path, expectedRevision: before.revision, properties: {报销状态: '已报销'}}));
  assert.equal(after.matchesView, false); assert.equal(good(await f.call({action: 'query'})).total, 0);
  assert.equal(good(await f.call(create)).idempotent, true);
});
test('invalid fields, values and attachment links never create a note', async () => {
  for (const [properties, code] of [[{未知: 1}, 'unknown_field'], [{金额: '23'}, 'invalid_field_type'], [{日期: '2026-02-30'}, 'invalid_field_type'],
    [{报销状态: '不存在'}, 'unknown_option'], [{公式: 'unsafe'}, 'read_only_field'], [{nf_source_collection: 'other'}, 'read_only_field'],
    [{凭证: ['[[Missing.png]]']}, 'unresolved_link'], [{项目: ['[[Attachments/receipt.png]]']}, 'unresolved_link']]) {
    const f = fixture(); error(await f.call({...create, properties}), code); assert.equal(f.files.has('Records/打车报销.md'), false);
  }
});
test('rejects wrong vault, traversal, raw frontmatter and files outside the selected view', async () => {
  const f = fixture(); error(await f.call({...create, vault: '其他库'}), 'wrong_vault');
  error(await f.call({action: 'schema', database: '../bad.base'}), 'invalid_path');
  error(await f.call({...create, body: '---\na: 1\n---\nhi'}), 'invalid_body');
  error(await f.call({action: 'read', path: 'Projects/A.md'}), 'record_not_found');
});
test('unsupported filters fail closed instead of widening database scope', async () => {
  for (const filter of ['file.hasTag("expense")', 'file.name.startsWith("secret")', 'app.vault.delete()']) {
    const config = structuredClone(base); config.views[0].filters = {and: [filter]}; const f = fixture(config);
    assert.equal(good(await f.service.handle({action: 'databases'})).databases[0].canCreate, false);
    error(await f.call(create), 'unsupported_filter');
  }
});
test('self views are hidden by default, require explicit view and cannot create', async () => {
  const config = structuredClone(base); config.filters = {and: ['file.path == "Projects/A.md"']}; config.views[0].filters = undefined; config.views.push({...config.views[0], name: 'second'});
  const f = fixture(config); assert.equal(good(await f.service.handle({action: 'databases'})).databases.length, 0);
  assert.equal(good(await f.service.handle({action: 'databases', includeSelf: true})).databases.length, 2);
  error(await f.call({action: 'schema', view: undefined}), 'ambiguous_view'); error(await f.call(create), 'creation_unavailable');
});
test('concurrent create calls share one queue and return one created file', async () => {
  const f = fixture(), results = await Promise.all([f.call(create), f.call(create)]);
  assert.equal(good(results[0]).created, true); assert.equal(good(results[1]).idempotent, true);
});
test('does not overwrite a filename collision belonging to a different collection', async () => {
  const f = fixture(); f.add('Records/打车报销.md', '---\nnf_source_collection: other\n---\noriginal');
  error(await f.call(create), 'path_exists'); assert.ok(f.contents.get('Records/打车报销.md').endsWith('original'));
});
test('attachments store original bytes and validate size and extension', async () => {
  const f = fixture(), data = new Uint8Array([1, 2, 3]).buffer;
  const saved = await f.service.storeAttachment('new.png', data); assert.equal(f.contents.get(saved.path), data); assert.ok(saved.wikiLink.includes('new.png'));
  await assert.rejects(() => f.service.storeAttachment('bad.exe', data), /图片/);
});

test('directed relation persists the exact page, rejecting another ledger and another source', async () => {
  const config = structuredClone(base);
  config.views[0].nebulaRecords.fields.项目 = {type:'relation', targetCollection:'projects', targetFolder:'Projects'};
  const f = fixture(config);
  f.add('Projects/A.md','---\nnf_source_collection: projects\n---\n');
  f.add('Projects/Other.md','---\nnf_source_collection: invoices\n---\n');
  f.add('Archive/A.md','---\nnf_source_collection: projects\n---\n');
  for (const path of ['Projects/Other','Archive/A']) {
    error(await f.call({...create,properties:{项目:[`[[${path}]]`]}}),'wrong_relation_target');
  }
  const input = {...create,properties:{项目:['[[Projects/A.md|示例]]']}};
  const before = good(await f.call(input));
  assert.deepEqual(input.properties.项目,['[[Projects/A.md|示例]]']);
  assert.deepEqual(good(await f.call({action:'read',path:before.path})).properties.项目,['[[Projects/A|示例]]']);
  assert.equal(good(await f.call(input)).idempotent,true);
  error(await f.call({action:'update',path:before.path,expectedRevision:before.revision,properties:{项目:['[[Archive/A]]']}}),'wrong_relation_target');
});

test('people persist verified IDs and display names together, including same-name members', async () => {
  const config=structuredClone(base), people=[{id:'person-1',name:'同名成员'},{id:'person-2',name:'同名成员'}];
  config.views[0].nebulaRecords.fields.操作人={type:'people',people};
  config.views[0].nebulaRecords.fields.操作时间={type:'datetime'};
  const f=fixture(config), snapshot=new Map(f.contents);
  const schema=good(await f.call({action:'schema'}));assert.deepEqual(schema.fields.find(field=>field.key==='操作人').people,people);
  good(await f.call({action:'query'}));assert.deepEqual(f.contents,snapshot);
  for(const input of ['联系人', ['同名成员'], ['person-9'], ['person-1','person-1']]) {
    error(await f.call({...create,properties:{操作人:input}}),typeof input==='string'?'invalid_field_type':'unknown_person');
  }
  const result=good(await f.call({...create,properties:{操作人:['person-2'],操作时间:'2026-12-01T13:10:00+08:00'}}));
  const read=good(await f.call({action:'read',path:result.path}));
  assert.deepEqual(read.properties.操作人,['同名成员']);assert.deepEqual(read.people.操作人,[people[1]]);
  assert.deepEqual(read.properties.操作时间,'2026-12-01T13:10:00+08:00');
  const changed=good(await f.call({action:'update',path:read.path,expectedRevision:read.revision,properties:{操作人:['person-1'],操作时间:'2026-12-01'}}));
  assert.deepEqual(changed.people.操作人,[people[0]]);assert.equal(changed.properties.操作时间,'2026-12-01');
  const removed=good(await f.call({action:'update',path:read.path,expectedRevision:changed.revision,properties:{操作人:null}}));
  assert.equal(removed.properties.操作人,undefined);assert.equal(removed.people,undefined);
});

test('dual relations recover an interrupted create, reparent including retry after leaving a view, and clear without losing other members',async()=>{
  const config=structuredClone(base);
  config.views[0].nebulaRecords.fields.项目={type:'relation',targetFolder:'Projects',targetCollection:'projects',inverseProperty:'子记录'};
  const f=fixture(config), parent=id=>f.add(`Projects/${id}.md`,'---\nnf_source_collection: projects\n子记录: ["[[Records/其他|旧链接]]"]\n---\n# 正文');
  parent('A');parent('B');
  const members=id=>YAML.parse(front(f.contents.get('Projects/'+id+'.md')).frontmatter).子记录;
  f.hook(file=>{if(file.path==='Projects/A.md')throw Error('temporary disk error');});
  error(await f.call(create),'relation_sync_pending');
  assert.equal(f.files.has('Records/打车报销.md'),true);
  assert.deepEqual(good(await f.call({action:'read',path:'Records/打车报销.md'})).pendingRelations,['项目']);
  f.hook(undefined);const done=good(await f.call(create));
  assert.equal(done.idempotent,true);assert.equal(members('A').length,2);
  assert.equal(done.pendingRelations,undefined);
  const move={action:'update',path:done.path,expectedRevision:done.revision,properties:{项目:['[[Projects/B]]'],报销状态:'已报销'}};
  f.hook(file=>{if(file.path==='Projects/B.md')throw Error('temporary disk error');});
  error(await f.call(move),'relation_sync_pending');
  f.hook(undefined);const moved=good(await f.call(move));
  assert.equal(moved.idempotent,true);assert.equal(moved.matchesView,false);
  assert.deepEqual(members('A'),['[[Records/其他|旧链接]]']);
  assert.deepEqual(members('B'),['[[Records/其他|旧链接]]','[[Records/打车报销|打车报销]]']);
  assert.ok(f.contents.get('Projects/B.md').endsWith('# 正文'));
  // An unfiltered view can clear an already-settled record.
  config.views.push({...config.views[0],name:'全部',filters:'note.nf_source_collection == "costs"'});
  f.add('Views/Finance.base',YAML.stringify(config));
  const cleared=good(await f.call({action:'update',view:'全部',path:done.path,expectedRevision:moved.revision,properties:{项目:null}}));
  assert.equal(cleared.updated,true);assert.deepEqual(members('B'),['[[Records/其他|旧链接]]']);
});

test('concurrent edit of the inverse field survives an interruption and same-request retry',async()=>{
  const config=structuredClone(base);
  config.views[0].nebulaRecords.fields.项目={type:'relation',targetFolder:'Projects',targetCollection:'projects',inverseProperty:'子记录'};
  const f=fixture(config);
  f.add('Projects/A.md','---\nnf_source_collection: projects\n子记录: []\n---\n正文');
  f.hook(file=>{if(file.path==='Projects/A.md'){f.hook(undefined);f.contents.set(file.path,'---\nnf_source_collection: projects\n子记录: ["[[Records/并发编辑]]"]\n---\n新正文');}});
  error(await f.call(create),'relation_sync_pending');
  assert.ok(f.contents.get('Projects/A.md').includes('并发编辑'));
  assert.equal(good(await f.call(create)).idempotent,true);
  assert.deepEqual(YAML.parse(front(f.contents.get('Projects/A.md')).frontmatter).子记录,['[[Records/并发编辑]]','[[Records/打车报销|打车报销]]']);
  assert.ok(f.contents.get('Projects/A.md').endsWith('新正文'));
});

test('generated relation, empty and guarded text filters page through all results without writes',async()=>{
  const config=structuredClone(base);
  config.views[0].filters={and:['note["金额"].isEmpty()','!note["项目"].isEmpty()','note["备注"] && note["备注"].contains("测试")',
    'list(note["项目"]).contains(link("Projects/A"))']};
  const f=fixture(config);
  for(let i=103;i>0;i--) f.add(`Records/${i}.md`,'---\n项目: ["[[Projects/A|方案]]"]\n备注: 分页测试\n---\n');
  f.add('Records/excluded.md','---\n项目: ["[[Archive/A|方案]]"]\n备注: 分页测试\n---\n');
  const snapshot=new Map(f.contents), first=good(await f.call({action:'query',limit:100}));
  const last=good(await f.call({action:'query',limit:100,offset:first.nextOffset}));
  assert.equal(first.total,103);assert.equal(first.nextOffset,100);assert.equal(last.nextOffset,null);
  const paths=[...first.records,...last.records].map(record=>record.path);
  assert.deepEqual(paths,[...new Set(paths)].sort());assert.equal(paths.length,103);assert.deepEqual(f.contents,snapshot);
});

test('native metadata events sync real edits and undo, while initial indexing does not repair or log',async()=>{
  const f=fixture(), listeners={}, mod={exports:{}}, commands=[], notices=[];
  new Function('require','module','exports',buildSync({entryPoints:['src/record-relation-watch.ts'],bundle:true,
    write:false,platform:'node',format:'cjs',external:['obsidian','yaml']}).outputFiles[0].text)(name=>name==='yaml'?YAML:({TFile,getFrontMatterInfo:front,parseYaml:YAML.parse,Notice:class{constructor(text){notices.push(text);}}}),mod,mod.exports);
  const app=f.app;
  for(const emitter of [app.vault,app.metadataCache]) emitter.on=(event,callback)=>{listeners[event]=callback;return event;};
  app.metadataCache.getFileCache=file=>({frontmatter:YAML.parse(front(f.contents.get(file.path)).frontmatter)});
  const src='Finance/Records/costs/row.md',dest='Finance/Records/projects/A.md';
  const row={nf_source_collection:'costs',名称:'记录',关联:[]};
  const body=value=>'---\n'+YAML.stringify(value).trimEnd()+'\n---\n正文';
  const file=f.add(src,body(row));f.add(dest,body({nf_source_collection:'projects',子记录:[]}));
  f.add('Finance/nebula-notion-rules.json',JSON.stringify({version:1,sources:{costs:{properties:{
    名称:{type:'title'},关联:{type:'relation',relation:{data_source_id:'projects',dual_property:{synced_property_name:'子记录'}}}}},
    projects:{properties:{子记录:{type:'relation',relation:{data_source_id:'costs',dual_property:{synced_property_name:'关联'}}}}}}}));
  app.workspace={onLayoutReady:fn=>fn(),getActiveFile:()=>file};
  const watch=new mod.exports.RecordRelationWatch(app,()=>f.service);
  let startupReads = 0;
  const cached = app.metadataCache.getFileCache;
  app.metadataCache.getFileCache = entry => {startupReads++; return cached(entry);};
  watch.register({register(){},registerEvent(){},addCommand:c=>commands.push(c)});
  assert.equal(startupReads,0);
  assert.equal(commands[0].checkCallback(true),true);
  const notify=async()=>{listeners.changed(file,'',app.metadataCache.getFileCache(file));await f.service.queueWrite(async()=>{});};
  const inverse=()=>YAML.parse(front(f.contents.get(dest)).frontmatter).子记录;
  // First edit after loading a warm vault, before any metadata changed event.
  assert.deepEqual(inverse(),[]);
  for(const [value,wanted] of [[['[[Finance/Records/projects/A]]'],['[[Finance/Records/costs/row|记录]]']],[[],[]]]) {
    listeners.modify(file);f.contents.set(src,body({...row,关联:value}));await notify();assert.deepEqual(inverse(),wanted);
  }
  assert.equal(notices.length,0);assert.equal(commands[0].checkCallback(true),true);
});

test('opt-in ledger read and filtered query recalculate from all current records without cache or writes', async()=>{
  const config=structuredClone(base);
  config.views[0].filters={and:['note.nf_source_collection == "costs"','note["计算值"] > 5']};
  const f=fixture(config);
  const sources={
    costs:{properties:{项目:{type:'relation',relation:{data_source_id:'projects'}},
      计算值:{type:'rollup',rollup:{function:'sum',relation_property_name:'项目',rollup_property_name:'分值'}},
      不可计算:{type:'formula',formula:{expression:'badFunction()'}}}},
    projects:{properties:{输入:{type:'number'},分值:{type:'formula',formula:{expression:'prop("输入") * 2'}}}},
  };
  f.add('nebula-notion-rules.json',JSON.stringify({version:1,sources}));
  f.add('Records/item.md','---\nnf_source_collection: costs\n项目: ["[[Projects/A|说明]]"]\n计算值: 1\n不可计算: 99\n---\n');
  f.add('Projects/A.md','---\nnf_source_collection: projects\n输入: 9\n分值: 0\n---\n');
  f.add('_source/clone.md','---\nnf_source_collection: projects\n输入: 999\n---\n');
  let before=new Map(f.contents);
  const legacy=good(await f.call({action:'query'}));assert.equal(legacy.total,0);
  const live=good(await f.call({action:'query',computed:['计算值']}));assert.equal(live.total,1);
  assert.equal(live.records[0].properties.计算值,18);
  assert.deepEqual(f.contents,before);
  f.add('Projects/A.md','---\nnf_source_collection: projects\n输入: 11\n---\n');before=new Map(f.contents);
  const detail=good(await f.call({action:'read',path:'Records/item.md',computed:true}));
  assert.equal(detail.properties.计算值,22);
  assert.ok(detail.computed.errors.不可计算);assert.equal(detail.properties.不可计算,undefined);
  assert.deepEqual(f.contents,before);
  error(await f.call({action:'read',path:'Records/item.md',computed:['项目']}),'invalid_computed');
  error(await f.call({action:'create',computed:true,title:'示例',requestId:'example'}),'invalid_computed');
});

test('standalone project and publishing kits declare usable schemas and support an independent record lifecycle',async()=>{
  const fs=require('node:fs');
  for(const [database,view,titleKey,folder,properties,patch] of [
    ['Projects/项目跟踪.base','全部任务','任务','Projects/Tasks',{阶段:'设计',预计工时:2},{状态:'已完成'}],
    ['Content/发布计划.base','选题排期','选题','Content/Posts',{渠道:'专栏',浏览量:0},{进度:'制作中'}],
  ]){
    const f=fixture();
    f.add(database,fs.readFileSync('examples/vault/'+database,'utf8'));
    f.files.set(folder,new TFolder(folder));
    const call=async(action,fields={})=>good(await f.call({database,view,action,...fields}));
    const schema=await call('schema');
    assert.equal(schema.titleProperty,titleKey);
    assert.equal(schema.folder,folder);assert.equal(schema.canCreate,true);
    const {path,markdownLink}=await call('create',{title:'模板试用',requestId:'test-template-001',properties});
    assert.equal(path,folder+'/模板试用.md');assert.ok(markdownLink);
    const current=await call('read',{path});
    assert.equal(current.properties[titleKey],'模板试用');
    await call('update',{path,expectedRevision:current.revision,properties:patch});
    const next=await call('read',{path});
    for (const [key,value] of Object.entries({...properties,...patch})) assert.equal(next.properties[key],value);
  }
});

async function reviewedFixture(config=base) {
  const f=fixture(config),seen=[],trashed=[];
  f.app.vault.trash=async(file,system)=>{trashed.push([file.path,system]);f.files.delete(file.path);};
  const review=async(input,approve=()=>true)=>{
    const schema=good(await f.call({action:'schema'}));
    const request={vault:'测试库',database:schema.database,view:schema.view,schemaRevision:schema.schemaRevision,...input};
    return f.service.reviewChange(request,new AbortController().signal,async preview=>{
      seen.push(preview);return approve(preview);
    });
  };
  return {...f,review,seen,trashed};
}

test('interactive delete only trashes the reviewed record, never via the unrestricted CLI handler',async()=>{
  const f=await reviewedFixture(), record=good(await f.call(create));
  const request={action:'delete',path:record.path,expectedRevision:record.revision};
  error(await f.call({...request,confirmed:true}),'unknown_action');
  error(await f.review({...request,path:'Projects/A.md'}),'record_not_found');
  error(await f.review({...request,expectedRevision:'stale'}),'revision_conflict');
  assert.equal(f.seen.length,0);
  error(await f.review(request,()=>false),'cancelled');
  assert.equal(f.seen[0].path,record.path);
  assert.equal(f.trashed.length,0);
  assert.equal(good(await f.review(request)).trashed,true);
  assert.deepEqual(f.trashed,[[record.path,false]]);
  assert.ok(f.files.has('Attachments/receipt.png') && f.files.has('Projects/A.md'));
});
test('interactive deletion detects edits and file replacement during confirmation',async()=>{
  for(const replace of [true,false]){
    const f=await reviewedFixture(),record=good(await f.call(create));
    const result=await f.review({action:'delete',path:record.path,expectedRevision:record.revision},()=>{
      if(replace) f.add(record.path,f.contents.get(record.path));
      else f.contents.set(record.path,'manual change');
      return true;
    });
    error(result,'revision_conflict'); assert.equal(f.trashed.length,0);
  }
});
test('display column changes preserve notes, filters, adjacent views and other source lines',async()=>{
  const config=structuredClone(base);
  config.views.push({name:'其他视图',type:'table',order:['file.name','note.金额']});
  const f=await reviewedFixture(config),record=good(await f.call(create)),before=f.contents.get(record.path);
  const path='Views/Finance.base',source=f.contents.get(path)+'# keep original comment\n';f.contents.set(path,source);
  const add={action:'addColumn',column:'人工补充'};
  error(await f.review(add,()=>false),'cancelled');assert.equal(f.contents.get(path),source);
  assert.equal(good(await f.review(add)).columns.at(-1),'note.人工补充');
  error(await f.review(add),'invalid_column');
  assert.equal(good(await f.review({action:'replaceColumn',column:'人工补充',replacement:'说明'})).columns.at(-1),'note.说明');
  error(await f.review({action:'removeColumn',column:'费用内容'}),'invalid_column');
  error(await f.review({action:'addColumn',column:'nf_internal'}),'invalid_column');
  good(await f.review({action:'removeColumn',column:'说明'}));
  assert.equal(f.contents.get(record.path),before);
  assert.deepEqual(YAML.parse(f.contents.get(path)),config);
  assert.ok(f.contents.get(path).endsWith('# keep original comment\n'));
  f.hook(file=>f.contents.set(file.path,source+'# edited\n'));
  error(await f.review(add),'database_changed');assert.equal(f.contents.get(path),source+'# edited\n');
});

test('rules protect newly computed fields from direct writes through an older view',async()=>{
 const f=fixture();
 f.add('nebula-notion-rules.json',JSON.stringify({version:1,sources:{costs:{properties:{金额:{type:'number'},派生:{type:'formula',formula:{expression:'prop("金额")*2'}}}}}}));
 f.add('Records/Fixture.md','---\nnf_source_collection: costs\n金额: 4\n派生: 8\n---\n');
 const schema=good(await f.call({action:'schema'}));
 assert.equal(schema.fields.find(field=>field.key==='派生').writable,false);
 assert.equal(schema.fields.find(field=>field.key==='金额').writable,true);
 error(await f.call({...create,properties:{派生:42}}),'read_only_field');
});

test('writes day and timed ranges together, preserves scalar start, protects existing ends and supports explicit removal', async () => {
  const config=structuredClone(base);
  config.views[0].nebulaRecords.fields.Period={type:'datetime'};
  const f=fixture(config), 日期={start:'2026-11-30',end:'2026-12-02'},
    Period={start:'2026-11-30T08:30:15.397+02:00',end:'2026-11-30T09:30Z'};
  const initial=good(await f.call({...create,properties:{...create.properties,日期,Period}}));
  assert.equal(initial.properties.日期,日期.start); assert.equal(initial.properties.Period,Period.start);
  assert.deepEqual({...initial.dateRanges},{日期,Period});
  const read=good(await f.call({action:'read',path:initial.path}));
  assert.deepEqual({...read.dateRanges},{日期,Period}); assert.equal(read.properties.nf_date_ranges,undefined);
  const update=(r,properties)=>f.call({action:'update',path:r.path,expectedRevision:r.revision,properties});
  error(await update(read,{日期:'2026-11-20'}),'date_range_conflict');
  for(const value of [{start:日期.end,end:日期.start},{start:日期.start},{start:日期.start,end:Period.end},{...日期,extra:'no'}])
    error(await update(read,{日期:value}),'invalid_field_type');
  const extended={...日期,end:'2026-12-04'};
  const changed=good(await update(read,{日期:extended,Period:Period.start}));
  assert.deepEqual({...changed.dateRanges},{日期:extended,Period});
  const one=good(await update(changed,{日期:{start:日期.start,end:null}}));
  assert.deepEqual({...one.dateRanges},{Period}); assert.equal(one.properties.日期,日期.start);
  const last=good(await update(one,{Period:null}));
  assert.equal(last.dateRanges,undefined); assert.equal(last.body,create.body);
  assert.doesNotMatch(f.contents.get(initial.path),/nf_date_ranges|Period:/);
});
test('leaves imported ranges with newer or unsupported metadata intact', async () => {
  const f=fixture(), initial=good(await f.call(create));
  f.contents.set(initial.path,f.contents.get(initial.path).replace('---','---\nnf_date_ranges:\n  日期: {start: "2026-11-09", end: "2026-11-21"}'));
  const read=good(await f.call({action:'read',path:initial.path}));
  assert.equal(read.dateRanges,undefined);
  error(await f.call({action:'update',path:read.path,expectedRevision:read.revision,properties:{日期:null}}),'date_range_conflict');
  good(await f.call({action:'update',path:read.path,expectedRevision:read.revision,properties:{金额:31}}));
  assert.match(f.contents.get(initial.path),/2026-11-21/);
});

test('an edit from a related record requires the same Base definition that opened the preview',async()=>{
 const f=fixture(),before=good(await f.call(create));
 const {schemaRevision}=good(await f.call({action:'schema'}));
 const change={action:'update',path:before.path,expectedRevision:before.revision,properties:{金额:32},expectedSchemaRevision:schemaRevision};
 const path='Views/Finance.base',source=f.contents.get(path),note=f.contents.get(before.path);
 f.contents.set(path,source+'\n# updated while the editor remained open\n');
 error(await f.call(change),'database_changed');
 assert.equal(f.contents.get(before.path),note);
 f.contents.set(path,source);
 assert.equal(good(await f.call(change)).properties.金额,32);
});

test('quick entry checks the source view before reading any rows or creating a file',async()=>{
 const f=fixture(),{schemaRevision}=good(await f.call({action:'schema'}));
 const path='Views/Finance.base',source=f.contents.get(path),size=f.contents.size;
 f.contents.set(path,source+'\n# view changed\n');
 error(await f.call({...create,expectedSchemaRevision:schemaRevision}),'database_changed');
 assert.equal(f.contents.size,size);
 f.contents.set(path,source);
 assert.equal(good(await f.call({...create,expectedSchemaRevision:schemaRevision})).created,true);
});
