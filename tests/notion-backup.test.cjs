const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync, existsSync} = require('node:fs');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');

const script = path.join(__dirname, '../scripts/import-notion-backup.py');
const sourceId = '11111111-1111-4111-8111-111111111111';
const projectSourceId = '22222222-2222-4222-8222-222222222222';
const pageId = '33333333-3333-4333-8333-333333333333';
const projectId = '44444444-4444-4444-8444-444444444444';
const missingId = '55555555-5555-4555-8555-555555555555';
const url = id => `https://www.notion.so/${id.replaceAll('-', '')}`;
const formula = `formulaResult://${sourceId}/${pageId}/result`;
const note = `Records/${sourceId}/${pageId}.md`;
const sha = value => createHash('sha256').update(value).digest('hex');

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'nebula-notion-backup-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const vault = path.join(root, 'vault'); mkdirSync(vault);
  const bundle = {
    snapshotAt: '2026-01-01T00:00:00Z', rootPageId: pageId,
    sources: [
      {id: sourceId, name: '流水样例', schema: {
        '摘要': {type: 'title'}, '金额': {type: 'number', number_format: 'yuan'},
        '日期': {type: 'date'}, '核对': {type: 'checkbox'}, '类别': {type: 'select'},
        '项目': {type: 'relation', dataSourceUrl: `collection://${projectSourceId}`},
        '计算结果': {type: 'formula'}, '附件': {type: 'file'},
      }, rows: [{url: url(pageId), '摘要': '样例收入', '金额': 1234.56, 'date:日期:start': '2026-01-01',
        '核对': '__YES__', '类别': '服务', '项目': JSON.stringify([url(projectId)]), '计算结果': formula}]},
      {id: projectSourceId, name: '项目样例', schema: {'项目名称': {type: 'title'}},
        rows: [{url: url(projectId), '项目名称': '虚构项目'}]},
    ],
    pages: [{id: pageId, title: '样例收入', url: url(pageId),
      text: `<page><content>原始正文\n\n项目：<mention url="${url(projectId)}" />\n日期：<date start="2026-01-01" /></content></page>`},
    {id: projectId, title: '虚构项目', url: url(projectId), content: '项目说明。'}],
    computed: {}, assets: {},
  };
  const output = path.join(vault, 'Backup');
  const read = relative => readFileSync(path.join(output, relative), 'utf8');
  const run = (...extra) => {
    writeFileSync(path.join(root, 'bundle.json'), JSON.stringify(bundle));
    return spawnSync('python3', [script, '--bundle', path.join(root, 'bundle.json'), '--vault', vault,
      '--folder', 'Backup', ...extra], {encoding: 'utf8'});
  };
  return {root, vault, output, bundle, read, run};
}

test('backup preserves native data and creates an offline linked record graph with provenance', t => {
  const f = fixture(t);
  const result = f.run(); assert.equal(result.status, 0, result.stderr);
  const content = f.read(note);
  assert.match(content, /"金额": 1234\.56/);
  assert.match(content, /"核对": true/);
  assert.match(content, /"日期": "2026-01-01"/);
  assert.match(content, /"nf_source_id": "33333333-/);
  assert.match(content, /"nf_unavailable_fields": \["计算结果"\]/);
  assert(!content.includes(`"计算结果": 0`));
  assert(content.includes(`[[Backup/Records/${projectSourceId}/${projectId}|虚构项目]]`));
  assert(content.includes('原始正文\n\n项目：[['));
  assert(content.includes('日期：2026-01-01'));
  const index = JSON.parse(f.read('index.json'));
  assert.equal(index.records[pageId].path, `Backup/${note}`);
  assert.deepEqual(index.records[pageId].relations['项目'], [projectId]);
  const report = JSON.parse(f.read('import-report.json'));
  assert.equal(report.recordCount, 2);
  assert(report.issues.some(issue => issue.kind === 'missing-computed-value'));
  assert.deepEqual(JSON.parse(f.read(report.sourceSnapshot)), f.bundle);
  const base = JSON.parse(f.read(`Bases/${sourceId}.base`));
  assert.equal(base.formulas['记录'], 'file.asLink(note["摘要"])');
  assert(base.views[0].order.includes('note.金额'));
  assert(base.filters.and[0].includes(sourceId));
});

test('resolved computed values remain explicitly marked as snapshots and missing relations remain URLs', t => {
  const f = fixture(t);
  f.bundle.computed[formula] = {value: -0.42};
  f.bundle.sources[0].rows[0]['项目'] = [url(projectId), url(missingId)];
  const result = f.run(); assert.equal(result.status, 0, result.stderr);
  assert.match(f.read(note), /"计算结果": -0\.42/);
  assert.match(f.read(note), /"nf_snapshot_fields": \["计算结果"\]/);
  assert(f.read(note).includes(url(missingId)));
  assert(JSON.parse(f.read('import-report.json')).issues.some(issue => issue.kind === 'unresolved-relation'));
});

test('repeat imports are idempotent, refresh untouched notes, and never overwrite local edits', t => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const original = f.read(note);
  assert.equal(f.run().status, 0);
  assert.equal(f.read(note), original);
  assert.equal(JSON.parse(f.read('import-report.json')).written, 0);
  f.bundle.sources[0].rows[0]['金额'] = 200;
  assert.equal(f.run().status, 0);
  assert.match(f.read(note), /"金额": 200/);
  const manual = f.read(note) + '\n本地手写补充。\n';
  writeFileSync(path.join(f.output, note), manual);
  f.bundle.sources[0].rows[0]['金额'] = 300;
  assert.equal(f.run().status, 2);
  assert.equal(f.read(note), manual);
  const conflict = JSON.parse(f.read('import-report.json')).conflicts.find(item => item.path === note);
  assert(conflict);
  assert.match(f.read(conflict.incoming), /"金额": 300/);
  assert.equal(JSON.parse(f.read('index.json')).records[pageId].snapshotStatus, 'local-edits-preserved');
  assert.equal(existsSync(path.join(f.output, '.nebula-import.lock')), false);
});

test('records absent from a later partial sample are not deleted', t => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const original = f.read(note);
  f.bundle.sources[0].rows = [];
  f.bundle.pages = f.bundle.pages.filter(page => page.id !== pageId);
  delete f.bundle.rootPageId;
  assert.equal(f.run().status, 0);
  assert.equal(f.read(note), original);
  assert.equal(JSON.parse(f.read('index.json')).records[pageId].snapshotStatus, 'retained-from-earlier-import');
});

test('downloaded attachments are copied by hash and referenced locally; bad hashes stop the import', t => {
  const f = fixture(t);
  const source = path.join(f.root, 'receipt.pdf');
  writeFileSync(source, 'fictional receipt fixture');
  const reference = 'notion-file-block://fixture/receipt';
  const bytes = readFileSync(source);
  f.bundle.assets[reference] = {path: source, sha256: sha(bytes)};
  f.bundle.sources[0].rows[0]['附件'] = JSON.stringify([reference]);
  assert.equal(f.run().status, 0);
  assert(f.read(note).includes(`[[Backup/Attachments/${sha(bytes)}.pdf]]`));
  assert.equal(f.read(`Attachments/${sha(bytes)}.pdf`), bytes.toString());
  f.bundle.assets[reference].sha256 = 'bad';
  const bad = f.run(); assert.equal(bad.status, 1); assert.match(bad.stderr, /hash mismatch/);
});

test('explicit attachment names retain Unicode, sanitize wiki syntax, and preserve local edits on reimport', t => {
  const f = fixture(t);
  const source = path.join(f.root, 'local-file.pdf');
  const bytes = Buffer.from('fictional named receipt');
  writeFileSync(source, bytes);
  const reference = 'https://prod-files-secure.s3.us-west-2.amazonaws.com/example/receipt.pdf?X-Amz-Signature=fictional';
  f.bundle.assets[reference] = {path: source, sha256: sha(bytes), name: '报销[凭证]|第一张\n中文 样例.pdf'};
  f.bundle.sources[0].rows[0]['附件'] = [reference];
  assert.equal(f.run().status, 0);
  const expected = `[[Backup/Attachments/${sha(bytes)}.pdf|报销 凭证 第一张 中文 样例.pdf]]`;
  assert.ok(f.read(note).includes(expected));
  assert.equal(f.read(`Attachments/${sha(bytes)}.pdf`), bytes.toString());
  const original = f.read(note);
  assert.equal(f.run().status, 0);
  assert.equal(f.read(note), original);
  assert.equal(JSON.parse(f.read('import-report.json')).written, 0);
  const manual = original + '\n保留本地补充。\n';
  writeFileSync(path.join(f.output, note), manual);
  f.bundle.assets[reference].name = '新名称凭证.pdf';
  assert.equal(f.run().status, 2);
  assert.equal(f.read(note), manual);
  const conflict = JSON.parse(f.read('import-report.json')).conflicts.find(item => item.path === note);
  assert.ok(f.read(conflict.incoming).includes(`[[Backup/Attachments/${sha(bytes)}.pdf|新名称凭证.pdf]]`));
  assert.equal(f.read(`Attachments/${sha(bytes)}.pdf`), bytes.toString());
});

test('empty sanitized attachment labels fall back to the original unaliased hash link', t => {
  const f = fixture(t);
  const source = path.join(f.root, 'receipt.pdf');
  writeFileSync(source, 'fictional empty-label receipt');
  const bytes = readFileSync(source);
  const reference = 'notion-file-block://fixture/named-receipt';
  f.bundle.assets[reference] = {path: source, name: '[]|\n\r'};
  f.bundle.sources[0].rows[0]['附件'] = [reference];
  assert.equal(f.run().status, 0);
  assert.ok(f.read(note).includes(`[[Backup/Attachments/${sha(bytes)}.pdf]]`));
  assert.ok(!f.read(note).includes('.pdf|'));
});

test('undownloaded signed Notion attachments remain source references, while ordinary external URLs remain usable', t => {
  const f = fixture(t);
  const known = [
    'https://prod-files-secure.s3.us-west-2.amazonaws.com/fixture/receipt.pdf?X-Amz-Signature=fictional&X-Amz-Expires=60',
    'https://prod-files-secure.s3.amazonaws.com/fixture/receipt.pdf?x-amz-signature=fictional',
    'https://prod-files-public.s3.us-west-2.amazonaws.com/fixture/receipt.pdf?X-Amz-Signature=fictional',
    'https://files.notion.so/fixture/receipt.pdf?X-Amz-Signature=fictional',
    'https://s3-us-west-2.amazonaws.com/secure.notion-static.com/fixture/receipt.pdf?X-Amz-Signature=fictional',
  ];
  const external = [
    'https://example.org/receipt.pdf',
    'https://example.org/receipt.pdf?X-Amz-Signature=external',
    'https://another-bucket.s3.us-west-2.amazonaws.com/receipt.pdf?X-Amz-Signature=external',
    'https://prod-files-secure.s3.us-west-2.amazonaws.com.evil.example/receipt.pdf?X-Amz-Signature=external',
    'https://prod-files-secure.s3.us-west-2.amazonaws.com/fixture/public.pdf',
  ];
  f.bundle.sources[0].rows[0]['附件'] = [...known, ...external];
  assert.equal(f.run().status, 0);
  const values = JSON.parse(/^"附件": (.*)$/m.exec(f.read(note))[1]);
  assert.deepEqual(values.slice(0, known.length), known.map(() => '未下载的 Notion 附件（原始引用保存在快照中）'));
  assert.deepEqual(values.slice(known.length), external);
  const report = JSON.parse(f.read('import-report.json'));
  for (const reference of known) {
    assert.ok(!f.read(note).includes(reference));
    assert.ok(report.issues.some(item => item.detail === reference));
    assert.ok(f.read(report.sourceSnapshot).includes(reference));
  }
});

test('unsupported body blocks and truncated pages are retained and reported', t => {
  const f = fixture(t);
  f.bundle.pages[0].text = '<content>Original\n<custom-block>keep it</custom-block></content>';
  f.bundle.pages[0].metadata = {truncated: true, unknown_block_count: 2};
  assert.equal(f.run().status, 0);
  assert(f.read(note).includes('<custom-block>keep it</custom-block>'));
  const issues = JSON.parse(f.read('import-report.json')).issues;
  assert(issues.some(issue => issue.kind === 'incomplete-page-truncated'));
  assert(issues.some(issue => issue.kind === 'source-markup-preserved'));
});

test('Notion encoded file descriptors never become misleading local filesystem links', t => {
  const f = fixture(t);
  const descriptor = 'file://%7B%22id%22%3A%22fictional%22%7D';
  f.bundle.sources[0].rows[0]['附件'] = JSON.stringify([descriptor]);
  assert.equal(f.run().status, 0);
  assert(!f.read(note).includes('file://'));
  assert(f.read(note).includes('未下载的 Notion 附件'));
  const report = JSON.parse(f.read('import-report.json'));
  assert(report.issues.some(item => item.detail === descriptor));
  assert(f.read(report.sourceSnapshot).includes(descriptor));
});

test('invalid IDs, duplicate records, numeric strings and traversal fail before any import writes', t => {
  for (const change of [
    f => {f.bundle.sources[0].rows[0].url = 'https://evil.example/' + pageId;},
    f => {f.bundle.sources[0].rows.push({...f.bundle.sources[0].rows[0]});},
    f => {f.bundle.sources[0].rows[0]['金额'] = '1,234.56';},
    f => {f.bundle.sources[0].schema.nf_source_id = {type: 'text'};},
  ]) {
    const f = fixture(t); change(f);
    assert.equal(f.run().status, 1);
    assert.equal(existsSync(f.output), false);
  }
  const f = fixture(t);
  assert.equal(f.run('--folder', '../outside').status, 1);
  assert.equal(existsSync(path.join(f.root, 'outside')), false);
});

test('output symlinks and active import locks are rejected', t => {
  const f = fixture(t);
  mkdirSync(path.join(f.root, 'private'));
  symlinkSync(path.join(f.root, 'private'), f.output);
  assert.equal(f.run().status, 1);
  assert.equal(existsSync(path.join(f.root, 'private', 'manifest.json')), false);
  rmSync(f.output);
  mkdirSync(f.output);
  writeFileSync(path.join(f.output, '.nebula-import.lock'), '');
  const locked = f.run(); assert.equal(locked.status, 1); assert.match(locked.stderr, /Another import/);
});

test('workspace view bundles preserve grouping, summaries, frozen index and typed AI write rules', t => {
  const f = fixture(t);
  Object.assign(f.bundle.sources[0].schema, {
    '项目': {type: 'relation', relation: {type: 'dual_property', data_source_id: projectSourceId,
      dual_property: {synced_property_name: '收支明细'}}},
    '复核项目': {type: 'relation', dataSourceUrl: `{collection://${projectSourceId}}`,
      dual_property: {synced_property_name: '待复核明细'}},
    '单向引用': {type: 'relation', dataSourceUrl: `collection://${projectSourceId}`},
    '状态': {type: 'status', status: {options: [{name: '进行中', color: 'green'}]}},
    '主题': {type: 'multi_select', options: [{name: '设计'}, {name: '开发', color: 'blue'}]},
    '合计': {type: 'rollup'},
  });
  const views = ['按类别', '所有样例'].map((name, i) => ({
    id: [pageId, projectId][i], name, type: 'table', dataSourceUrl: `{collection://${sourceId}}`,
    displayProperties: ['摘要', '类别', '金额'], columnWidths: {'摘要': 220},
  }));
  views[0].summaries = {'金额': 'Sum'};
  views[0].sorts = [{property: '金额', direction: 'descending'}];
  views[0].advancedFilter = {type: 'group', operator: 'and', filters: [
    {property: '项目', operator: 'relation_contains', value: {value: url(projectId)}},
    {property: '类别', operator: 'enum_is', value: {value: '服务'}},
  ]};
  const nativeViews = {
    [pageId]: {configuration: {wrap_cells: true, frozen_column_index: 0,
      properties: [{property_name:'摘要', wrap:false}, {property_name:'金额', wrap:true}, {property_id:'unknown',wrap:true}],
      group_by: {property_name: '类别', group_by: {group_by: 'exact', sort: {type: 'ascending'}}}}},
    [projectId]: {configuration: {frozen_column_index: -1}},
  };
  f.bundle.workspaceViews = {databases: [{id: missingId, name: '样例视图', views}], nativeViews};
  const run = f.run(); assert.equal(run.status, 0, run.stderr);
  const location = `Views/${missingId}.base`;
  const [grouped, all] = JSON.parse(f.read(location)).views;
  assert.deepEqual(grouped.groupBy, {property: 'note.类别', direction: 'ASC'});
  assert.deepEqual(grouped.sort, [{property: 'note.金额', direction: 'DESC'}]);
  assert.deepEqual(grouped.summaries, {'note.金额': 'Sum'}); assert(!all.summaries);
  assert.equal(grouped.nebulaNotionFrozenColumnIndex, 0); assert.equal(all.nebulaNotionFrozenColumnIndex, -1);
  assert.match(grouped.filters.and[1].and[0], /contains\(link\("Backup\/Records\//);
  assert.deepEqual(grouped.nebulaTable.attachments, ['附件']);
  assert.deepEqual(grouped.nebulaTable.columnWrap, {[grouped.nebulaTable.titleColumn]:false,'note.金额':true});
  assert.equal(all.nebulaTable.columnWrap, undefined);
  const rules = grouped.nebulaRecords;
  assert.deepEqual(JSON.parse(f.read(`Bases/${sourceId}.base`)).views[0].nebulaRecords, rules);
  assert.deepEqual(rules.defaults, {nf_source_collection: sourceId});
  assert.equal(rules.folder, `Backup/Records/${sourceId}`);
  assert.equal(rules.fields['计算结果'].readOnly, true); assert.equal(rules.fields['合计'].readOnly, true);
  assert.equal(rules.fields['项目'].type, 'relation'); assert.equal(rules.fields['附件'].type, 'attachment');
  assert.equal(rules.fields['项目'].inverseProperty, '收支明细');
  assert.equal(rules.fields['复核项目'].inverseProperty, '待复核明细');
  assert.equal(rules.fields['复核项目'].targetCollection, projectSourceId);
  assert.equal(rules.fields['单向引用'].inverseProperty, undefined);
  assert.deepEqual(rules.fields['状态'], {type: 'select', options: ['进行中'], optionColors: {'进行中': 'green'}});
  assert.deepEqual(rules.fields['主题'], {type: 'multi-select', options: ['设计','开发'], optionColors: {'开发':'blue'}});
  assert(f.read('Notion 关联数据备份.md').includes(`[[Backup/${location}|样例视图]]`));
  assert.equal(f.run().status, 0); assert.equal(JSON.parse(f.read('import-report.json')).written, 0);
});

test('raw REST view lists resolve encoded property IDs and keep active filters, column order and grouping', t => {
  const f = fixture(t);
  const fields = f.bundle.sources[0].schema;
  for (const [name, id] of Object.entries({'摘要':'title','金额':'Q%3Br','日期':'Dt','核对':'cb',
      '项目':'rel','类别':'cat','计算结果':'f%3F'})) fields[name].id = id;
  const view = {id: pageId, type: 'table', name: '待核对', data_source_id: sourceId, configuration: {
    properties: [{property_id:'title', width:235, visible:true}, {property_id:'rel', visible:false},
      {property_id:'Q;r', width:120, wrap:false}, {property_id:'f?', visible:true}],
    group_by: {property_id:'cat', group_by: {group_by:'exact', sort:{type:'descending'}}},
    frozen_column_index:0, wrap_cells:true},
    filter: {and:[{property:'rel', relation:{contains:projectId}},
      {property:'cb', checkbox:{equals:false}},
      {or:[{property:'f?', formula:{number:{greater_than:0}}}, {property:'cat', select:{is_empty:true}}]}]},
    quick_filters: {Dt:{}, cat:{select:{does_not_equal:'完成'}}},
    sorts: [{property:'Dt',direction:'ascending'}, {property:'Q;r',direction:'descending'}]};
  f.bundle.workspaceViews = {databases:[{id:missingId, name:'筛选视图', views:[{id:pageId}]}],
    nativeViews:{[pageId]: view}};
  const run = f.run(); assert.equal(run.status, 0, run.stderr);
  const [local] = JSON.parse(f.read(`Views/${missingId}.base`)).views;
  assert.deepEqual(local.order, [local.nebulaTable.titleColumn, 'note.金额', 'note.计算结果']);
  assert.deepEqual(local.columnSize, {[local.nebulaTable.titleColumn]:235, 'note.金额':120});
  assert.deepEqual(local.nebulaTable.columnWrap, {'note.金额':false});
  assert.deepEqual(local.sort, [{property:'note.日期', direction:'ASC'}, {property:'note.金额', direction:'DESC'}]);
  assert.deepEqual(local.groupBy, {property:'note.类别', direction:'DESC'});
  assert.deepEqual(local.filters.and[1], {and:[{and:[
    `list(note["项目"]).contains(link("Backup/Records/${projectSourceId}/${projectId}"))`, '!note["核对"]',
    {or:['note["计算结果"] > 0','note["类别"].isEmpty()']} ]}, 'note["类别"] != "完成"']});
  view.filter = {property:'unknown', select:{equals:'无效'}};
  const bad = f.run(); assert.notEqual(bad.status, 0); assert.match(bad.stderr,/Unknown Notion property/);
});

test('a Notion sum chart preserves its axes and filter with a grouped native table fallback', t => {
  const f = fixture(t);
  const fields = f.bundle.sources[0].schema;
  fields['金额'].id = 'amount%3F'; fields['类别'].id = 'category'; fields['计算结果'].id = 'calc';
  const view = {id:pageId, type:'chart', name:'分组统计', data_source_id:sourceId, configuration:{
    chart_type:'column', color_theme:'blue', caption:'仅统计有效项目', sort:'x_ascending',
    x_axis:{property_id:'category', group_by:{group_by:'exact'}},
    y_axis:{property_id:'amount?', aggregator:'sum'}},
    filter:{property:'calc', formula:{string:{equals:'有效'}}}};
  f.bundle.workspaceViews = {databases:[{id:missingId, name:'统计', views:[view]}], nativeViews:{}};
  const run = f.run(); assert.equal(run.status, 0, run.stderr);
  const [local] = JSON.parse(f.read(`Views/${missingId}.base`)).views;
  assert.equal(local.type, 'table');
  assert.deepEqual(local.filters.and.slice(1), ['note["计算结果"] == "有效"']);
  assert.deepEqual(local.order, [local.nebulaTable.titleColumn, 'note.类别', 'note.金额']);
  assert.deepEqual(local.groupBy, {property:'note.类别', direction:'ASC'});
  assert.deepEqual(local.summaries, {'note.金额':'Sum'});
  assert.deepEqual(local.nebulaChart, {type:'column', x:'note.类别', y:'note.金额', aggregate:'sum',
    sort:'x_ascending', color:'blue', caption:'仅统计有效项目'});
  view.configuration.y_axis.aggregator = 'median';
  const bad = f.run(); assert.notEqual(bad.status, 0); assert.match(bad.stderr,/Unsupported Notion chart/);
});

test('date intervals preserve their end and timezone while keeping the sortable start date', t => {
  const f = fixture(t);
  const source = f.bundle.sources[0], row = source.rows[0];
  source.schema['排期'] = {type: 'date'};
  row['date:日期:end'] = '2026-01-05';
  row['排期'] = {start: '2026-03-01T15:00:00', end: '2026-03-01T17:00:00', time_zone: 'Asia/Shanghai'};
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const content = f.read(note);
  assert.match(content, /^"日期": "2026-01-01"$/m);
  assert.match(content, /^"排期": "2026-03-01T15:00:00"$/m);
  const ranges = JSON.parse(content.match(/^"nf_date_ranges": (.*)$/m)[1]);
  assert.deepEqual(ranges['日期'], {start: '2026-01-01', end: '2026-01-05', time_zone: null});
  assert.deepEqual(ranges['排期'], row['排期']);
});

test('offline imports retain linked native card layouts, multi-value choices, line charts and local rules',t=>{
 const f=fixture(t),fields=f.bundle.sources[0].schema;
 fields['金额'].id='amount';fields['摘要'].id='title';fields['类别'].id='state';fields['日期'].id='day';
 fields['计算结果'].formula={expression:'prop("金额") * 2'};
 fields['项目'].relation={data_source_id:projectSourceId};
 fields['计数']={type:'rollup',rollup:{relation_property_name:'项目',rollup_property_name:'项目名称',function:'count'}};
 const ids=[pageId,sourceId,projectId,projectSourceId,missingId];
 const views=['gallery','board','list','feed','chart'].map((type,i)=>({id:ids[i],data_source_id:sourceId,name:'Sample '+i,type,
  configuration:{properties:[{property_id:'title'},{property_id:'amount'}]}}));
 views[0].configuration.cover={type:'page_cover'};
 views[0].quick_filters={state:{select:{equals:['One','Two']}}};
 views[1].configuration.group_by={property_id:'state',sort:{type:'manual'},hide_empty_groups:false};
 views[2].configuration.group_by={property_id:'state',hide_empty_groups:true};
 views[4].configuration={chart_type:'line',x_axis:{property_id:'day'},y_axis:{property_id:'amount',aggregator:'sum'},stack_by:{property_id:'state'}};
 f.bundle.workspaceViews={databases:[{id:missingId,name:'Demo',views}],nativeViews:{}};
 const result=f.run();assert.equal(result.status,0,result.stderr);
 const local=JSON.parse(f.read('Views/'+missingId+'.base')).views;
 assert.deepEqual(local.map(v=>v.type),['nebula-gallery','nebula-board','nebula-list','nebula-feed','nebula-line']);
 assert.deepEqual(local[0].filters.and[1].or,['note["类别"] == "One"','note["类别"] == "Two"']);
 assert.equal(local[1].nebulaLayout.database,'Backup/Views/'+missingId+'.base');
 assert.equal(local[1].nebulaLayout.group,'类别');assert.equal(local[2].nebulaLayout.hideEmpty,true);
 assert.equal(local[4].nebulaLayout.series,'类别');
 const rules=JSON.parse(f.read('nebula-notion-rules.json'));
 assert.equal(rules.autoRefresh,true);assert.equal(rules.sources[sourceId].folder,'Records/'+sourceId);
 assert.deepEqual(rules.sources[sourceId].properties['计算结果'].formula,fields['计算结果'].formula);
 assert.equal(rules.sources[sourceId].properties['计数'].rollup.function,'count');
});
test('offline charts can count rows by month with no numeric field and show the newest month first',t=>{
 const f=fixture(t);
 f.bundle.sources[0].schema['日期'].id='day';
 const chart={id:pageId,type:'chart',name:'By month',data_source_id:sourceId,configuration:{chart_type:'line',
  x_axis:{property_id:'day',group_by:{group_by:'month'}},y_axis:{aggregator:'count'},sort:'x_descending'}};
 f.bundle.workspaceViews={databases:[{id:missingId,name:'Demo',views:[chart]}],nativeViews:{}};
 const result=f.run();assert.equal(result.status,0,result.stderr);
 const view=JSON.parse(f.read('Views/'+missingId+'.base')).views[0];
 assert.deepEqual(view.order,['note.日期']);
 assert.equal(view.nebulaLayout.aggregate,'count');assert.equal(view.nebulaLayout.period,'month');
 assert.equal(view.nebulaLayout.xOrder,'descending');assert.equal(view.nebulaLayout.y,undefined);
});

test('calendar and timeline imports match encoded property IDs to the local dates',t=>{
 const f=fixture(t),schema=f.bundle.sources[0].schema;
 schema['日期'].id='A%2FB';schema['截止日']={id:'end',type:'date'};
 const views=[
  {type:'calendar',id:pageId,name:'Week',data_source_id:sourceId,
   configuration:{date_property_id:'A/B',view_range:'week',show_weekends:false}},
  {type:'timeline',id:projectId,name:'Roadmap',data_source_id:sourceId,
   configuration:{date_property_id:'A/B',end_date_property_id:'end',show_table:false,
    preference:{zoom_level:'bi_week',center_timestamp:1792756800000}}}
 ];
 f.bundle.workspaceViews={databases:[{id:missingId,name:'Demo',views}],nativeViews:{}};
 const result=f.run();assert.equal(result.status,0,result.stderr);
 const local=JSON.parse(f.read('Views/'+missingId+'.base')).views;
 assert.deepEqual(local.map(v=>v.type),['nebula-calendar','nebula-timeline']);
 assert.equal(local[0].nebulaLayout.defaultDate,'日期');assert.equal(local[0].nebulaLayout.weekends,false);
 assert.equal(local[0].nebulaLayout.zoom,'week');
 assert.equal(local[1].nebulaLayout.endDate,'截止日');assert.equal(local[1].nebulaLayout.showTable,false);
 assert.equal(local[1].nebulaLayout.zoom,'bi_week');assert.equal(local[1].nebulaLayout.centerTimestamp,1792756800000);
});
