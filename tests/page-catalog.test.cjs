const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const mod = {exports: {}};
new Function('module', 'exports', buildSync({entryPoints: ['src/sidebar-catalog.ts'], bundle: true, platform: 'node', format: 'cjs', write: false}).outputFiles[0].text)(mod,mod.exports);
const {SidebarCatalog, pageParents, pageLocation, readableName} = mod.exports;

const file = (path, title, parent = '/', kind = 'page') =>
  ({id: path, parent, title, filePath: path, kind, children: []});
const group = (id, title, parent='/') =>
  ({id, parent, title, folderPath: id, kind: 'folder', children: []});
const key = '12345678-9abc-1234-5678-abcdefabcdef';
function example() {
  const home = {...file('Home.md', '工作台'), id:'Home', folderPath:'Home'};
  const db = {...file('Home/Bases/' + key + '.base', '任务列表', 'Home', 'database'),
    id: 'Home/Records/' + key, folderPath: 'Home/Records/' + key};
  const ref = file(db.id + '/one.md','整理 任务 A',db.id);
  const draft = file('Home/Example.md','会议纪要','Home');
  const document = file('Else/Doc.md','会议纪要','Else');
  const attachment = file('Home/clip.png','clip.png','Home','attachment');
  const empty = group('Home/Empty','空文件夹','Home');
  const log = file('Tasks.md','任务');
  const table = file('Home/DB.base','会议纪要数据库','Home','database');
  const nodes = [home,db,ref,draft,attachment,empty,group('Else','个人'),document,log,table];
  return {home,db,ref,draft,document,log,table,nodes};
}

test('picker ranks visible titles, aliases and multi-word context matches without returning whole branches', () => {
  const {nodes,draft,document,db,ref,log,table} = example();
  const seen = [];
  const catalog = new SidebarCatalog(nodes, n => {
    seen.push(n);
    if (n===draft) return [true, '讨论简报', key];
    if (n===document) return '个人速记';
  });
  assert.equal(catalog.find('').matches.length,5);
  assert.deepEqual(seen, [], 'blank opening does no alias lookups');
  assert.deepEqual(catalog.find('任务').matches,[log,db,ref]);
  assert.deepEqual(catalog.find('  会议纪要 ').matches,[draft,document,table]);
  assert.deepEqual(catalog.find('个人 会议').matches,[document]);
  assert.deepEqual(catalog.find('讨论简报').matches,[draft]);
  assert.deepEqual(catalog.find('整理／Ａ').matches,[ref]);
  assert.deepEqual(catalog.find('工作台 任务列表 整理').matches,[ref]);
  assert.deepEqual(catalog.find('任务列表').matches,[db]);
  assert.deepEqual(catalog.find(key).matches,[]);
  assert.deepEqual(catalog.find('个人速').matches,[document]);
  assert.equal(seen.length, 5, 'title changes reuse the in-modal metadata index');
  assert.ok(catalog.find('missing').remaining.every(n => n.kind==='page'));
});

test('folder results require explicit text and an available destination, and never enter the body scan',()=>{
  const {nodes,home,db,draft}=example();
  const catalog=new SidebarCatalog(nodes,n=>n===draft?['Ａ版 简报-'+key,key]:[]);
  const folder=catalog.index.get('Home/Empty');
  const includeFolder=node=>node===folder;
  const scope={kind:'branch',id:home.id};
  assert.deepEqual(catalog.find('空文件',{includeFolder,scope}).matches,[folder]);
  assert.equal(catalog.find('',{includeFolder,scope}).matches.includes(folder),false);
  assert.deepEqual(catalog.find('空文件',{includeFolder,scope:{...scope,id:db.id}}).matches,[]);
  assert.deepEqual(catalog.find('空文件',{includeFolder,scope:{kind:'databases'}}).matches,[]);
  assert.deepEqual(catalog.find('空文件',{includeFolder:()=>false}).matches,[]);
  assert.equal(catalog.find('其他',{includeFolder}).remaining.includes(folder),false);
  assert.deepEqual(catalog.find('工作台/a版',{includeFolder}).matches,[draft]);
  assert.equal(catalog.matchingAlias(draft,'A版'),'Ａ版 简报');
  assert.equal(catalog.matchingAlias(draft,'会议'),undefined);
  assert.equal(catalog.matchingAlias(draft,key),undefined);
});

test('catalog uses actual ancestry and scopes even when a database lives in another directory', () => {
  const {nodes,db,ref,table,home,draft} = example();
  const catalog = new SidebarCatalog(nodes);
  assert.deepEqual(pageParents(ref,catalog.index),[home,db]);
  assert.equal(pageLocation(pageParents(ref,catalog.index)), '工作台 › 任务列表');
  assert.equal(catalog.index.get(home.filePath),home);
  assert.equal(catalog.index.get(db.filePath),db);
  const scope = {kind:'branch', id:db.id, title:db.title};
  assert.deepEqual(catalog.find('',{scope}).matches,[ref]);
  assert.deepEqual(catalog.find('任务',{scope}).matches,[ref]);
  assert.deepEqual(catalog.find('会议',{scope}).remaining,[ref]);
  assert.deepEqual(catalog.find('',{scope:{...scope,id:home.filePath}}).matches,[db,ref,draft,table]);
  assert.deepEqual(catalog.find('',{scope:{...scope,id:'no-such'}}).matches,[]);
  assert.deepEqual(catalog.find('',{scope:{kind:'databases'}}).matches,[db,table]);
  assert.deepEqual(catalog.find('任务',{scope:{kind:'databases'}}).remaining,[]);
});

test('recent files ignore stale paths and system entries, never the same result twice', () => {
  const {nodes,db,ref,home} = example();
  const catalog = new SidebarCatalog(nodes);
  const recent = [db.filePath,ref.filePath,db.filePath,'old.md','Home/clip.png','.config/private.md',home.id,home.filePath];
  const results = catalog.find('',{recent});
  assert.deepEqual(results.recent,[db,ref,home]);
  assert.ok(!results.matches.some(n=>results.recent.includes(n)));
  assert.deepEqual(catalog.find('任务',{recent}).recent,[]);
});

test('friendly labels handle generated ids and bounded paths without hiding normal dates or looping', () => {
  assert.equal(readableName('简报 2025-05-04'), '简报 2025-05-04');
  assert.equal(readableName('整理-'+key),'整理');
  assert.equal(readableName(key, '未命名数据库'),'未命名数据库');
  const parts = Array.from('甲乙丙丁戊己',title=>group(title,title));
  assert.equal(pageLocation(parts),'甲 › … › 戊 › 己');
  assert.equal(pageLocation(parts,false),'甲 › 乙 › 丙 › 丁 › 戊 › 己');
  const a = group('a','a','b'), b = group('b','b','a');
  assert.deepEqual(pageParents(a,new SidebarCatalog([a,b]).index),[b]);
});
