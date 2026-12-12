const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {transformSync} = require('esbuild');
const mod = {exports: {}};
new Function('module', 'exports', transformSync(readFileSync('src/page-tree.ts', 'utf8'), {loader: 'ts', format: 'cjs'}).code)(mod, mod.exports);
const {buildPageTree, readPageTreeSettings, flattenPages, filterPages, reorderPages, remapPageSettings, validPageName} = mod.exports;
const file = path => ({path, name: path.split('/').pop(), extension: path.split('.').pop()});
const folder = (path, children) => ({path, name: path.split('/').pop(), children});
const state = value => readPageTreeSettings(value);

test('sibling and internal folder notes each appear once, with page and folder siblings intermixed', () => {
  const root = folder('/', [file('Home.md'), folder('Home', [file('Home/Child.md')]), file('Beta.md'),
    folder('Alpha', [file('Alpha/Alpha.md'), file('Alpha/Nested.md')]), file('10.md'), file('2.md')]);
  const before = JSON.stringify(root), nodes = buildPageTree(root, state());
  assert.deepEqual(nodes.map(n => n.title), ['2', '10', 'Alpha', 'Beta', 'Home']);
  assert.equal(nodes[2].filePath, 'Alpha/Alpha.md'); assert.equal(nodes[4].filePath, 'Home.md');
  assert.deepEqual(nodes[2].children.map(n => n.id), ['Alpha/Nested.md']);
  assert.equal(flattenPages(nodes).filter(n => n.filePath === 'Home.md').length, 1);
  assert.equal(JSON.stringify(root), before);
});

test('a sibling and an internal note with the same title both remain reachable when both exist', () => {
  const nodes = buildPageTree(folder('/', [file('A.md'), folder('A', [file('A/A.md')])]), state());
  assert.equal(nodes[0].filePath, 'A.md'); assert.equal(nodes[0].children[0].filePath, 'A/A.md');
});

test('only exact names merge; database and page navigation preserves optional attachment visibility without changing the files', () => {
  const root = folder('/', [folder('Alpha', []), file('alpha.md'), folder('Media', [file('Media/a.png')]), file('Export.csv'), file('Data.base'), file('Board.canvas')]);
  const pages = buildPageTree(root, state());
  assert.equal(pages.find(n => n.id === 'Alpha').filePath, undefined);
  assert.ok(pages.some(n => n.id === 'alpha.md'));
  assert.ok(!pages.some(n => n.id === 'Media' || n.id === 'Export.csv'));
  assert.equal(pages.find(n => n.id === 'Data.base').kind, 'database'); assert.ok(!pages.some(n => n.id === 'Board.canvas'));
  const all = flattenPages(buildPageTree(root, state({showAttachments: true})));
  assert.ok(all.some(n => n.id === 'Media/a.png')); assert.ok(all.some(n => n.id === 'Export.csv'));
  assert.ok(all.some(n => n.id === 'Board.canvas')); assert.ok(all.some(n => n.id === 'Data.base'));
});

test('manual order is per parent, supports a leaf becoming a folder note and retains new pages', () => {
  const root = folder('/', [file('A.md'), folder('A', [file('A/Z.md'), file('A/Y.md')]), file('B.md'), file('C.md')]);
  const nodes = buildPageTree(root, state({order: {'/': ['missing', 'B.md', 'A.md'], A: ['A/Z.md']}}));
  assert.deepEqual(nodes.map(n => n.id), ['B.md', 'A', 'C.md']);
  assert.deepEqual(nodes[1].children.map(n => n.id), ['A/Z.md', 'A/Y.md']);
  const alpha = buildPageTree(root, state({sort: 'name', order: {'/': ['B.md']}}));
  assert.deepEqual(alpha.map(n => n.id), ['A', 'B.md', 'C.md']);
});

test('search finds collapsed descendants while retaining ancestors and never mutates the tree', () => {
  const nodes = buildPageTree(folder('/', [folder('Parent', [file('Parent/Needle.md'), file('Parent/Other.md')]), file('Else.md')]), state());
  const before = JSON.stringify(nodes), matches = filterPages(nodes, 'NEEDLE');
  assert.deepEqual(flattenPages(matches).map(n => n.id), ['Parent', 'Parent/Needle.md']);
  assert.equal(filterPages(nodes, 'parent')[0].children.length, 2);
  assert.deepEqual(filterPages(nodes, 'missing'), []); assert.equal(JSON.stringify(nodes), before);
});

test('manual sorting never accepts missing targets, self-drops or cross-parent moves', () => {
  const nodes = ['A', 'B', 'C'].map(id => ({id, parent: '/'}));
  assert.deepEqual(reorderPages(nodes, 'C', 'A', false), ['C', 'A', 'B']);
  assert.deepEqual(reorderPages(nodes, 'A', 'C', true), ['B', 'C', 'A']);
  assert.equal(reorderPages(nodes, 'A', 'A', false), null);
  assert.equal(reorderPages(nodes, 'A', 'X', false), null);
  assert.equal(reorderPages([...nodes, {id: 'D', parent: 'Nested'}], 'D', 'A', false), null);
});

test('folder rename migrates favorites, hidden paths, expanded paths and per-folder order without touching prefix siblings', () => {
  const initial = state({favorites: ['A/X.md', 'AB/X.md'], hiddenPaths: ['A/X.md', 'AB'], expanded: ['A', 'A/Child', 'AB'], order: {'/': ['A', 'AB'], A: ['A/X.md']}});
  const next = remapPageSettings(initial, 'A', 'New');
  assert.deepEqual(next.favorites, ['New/X.md', 'AB/X.md']);
  assert.deepEqual(next.expanded, ['New', 'New/Child', 'AB']);
  assert.deepEqual(next.hiddenPaths, ['New/X.md', 'AB']);
  assert.deepEqual(next.order, {'/': ['New', 'AB'], New: ['New/X.md']});
  assert.equal(initial.favorites[0], 'A/X.md');
});

test('settings tolerate partial/malformed values and filesystem-like special names', () => {
  assert.deepEqual(state(null), {expanded: [], favorites: [], order: {}, sort: 'manual', showAttachments: false, openOnStartup: false, hiddenPaths: []});
  const settings = state({expanded: ['a', 3, 'a'], favorites: false, order: JSON.parse('{"__proto__":["A"],"/":true}'), sort: 'unknown'});
  assert.deepEqual(settings.expanded, ['a']); assert.deepEqual(settings.order.__proto__, ['A']);
  assert.equal(Object.hasOwn(settings.order, '/'), false);
});

test('hidden paths remove only matching files or folder subtrees, without mutating the vault or preferences', () => {
  const root = folder('/', [file('Home.md'), folder('Home', [file('Home/Child.md')]),
    folder('Homeward', [file('Homeward/Keep.md')]), file('Guide.md'), file('Guide.md.bak'), file('Data.base')]);
  const settings = state({hiddenPaths: [' Home/ ', 'Guide.md'], favorites: ['Home', 'Guide.md'], showAttachments: true,
    futurePreference: {value: 12}});
  const before = JSON.stringify(root), saved = JSON.stringify(settings);
  const nodes = flattenPages(buildPageTree(root, settings));
  assert.deepEqual(nodes.map(n => n.id).sort(), ['Data.base', 'Guide.md.bak', 'Home.md', 'Homeward', 'Homeward/Keep.md'].sort());
  assert.equal(JSON.stringify(root), before); assert.equal(JSON.stringify(settings), saved);
  assert.deepEqual(settings.futurePreference, {value: 12});
  assert.ok(flattenPages(buildPageTree(root, state({...settings, hiddenPaths: []}))).some(n => n.id === 'Home/Child.md'));
});

test('hidden internal folder notes cannot reappear as merged page aliases', () => {
  const root = folder('/', [folder('A', [file('A/A.md'), file('A/Child.md')])]);
  const [node] = buildPageTree(root, state({hiddenPaths: ['A/A.md']}));
  assert.equal(node.kind, 'folder'); assert.equal(node.filePath, undefined);
  assert.deepEqual(node.children.map(n => n.filePath), ['A/Child.md']);
});

test('user databases are visible while generated view configurations stay hidden', () => {
  const root = folder('/', [folder('Nebula Views', [file('Nebula Views/Source.base'), folder('Nebula Views/Home', [file('Nebula Views/Home/clone.base')])]),
    folder('Nebula Views backup', [file('Nebula Views backup/Keep.base')]), file('Manual.base'), file('Home.md'),
    folder('Finance', [file('Finance/Dashboard.md'), file('Finance/Transactions.base')])]);
  const before = JSON.stringify(root), nodes = flattenPages(buildPageTree(root, state({showAttachments: true})));
  assert.deepEqual(nodes.map(n => n.id).sort(), ['Home.md', 'Finance', 'Finance/Dashboard.md','Finance/Transactions.base','Manual.base','Nebula Views backup','Nebula Views backup/Keep.base'].sort());
  assert.equal(JSON.stringify(root), before);
});

test('hidden path preferences normalize separators and duplicates without accepting traversal or URLs', () => {
  assert.deepEqual(state({hiddenPaths: [' A\\B.md ', '/A/B.md/', 'A//C', '', '/', '../A', 'A/../B', 'https://example.com', 17]}).hiddenPaths,
    ['A/B.md', 'A/C']);
});

test('new page names reject traversal and invalid filename characters', () => {
  for (const value of ['', ' ', '../secret', '.obsidian', 'A/B', 'A\\B', 'A:B', 'A\nB']) assert.equal(validPageName(value), null);
  assert.equal(validPageName(' 页面.md '), '页面'); assert.equal(validPageName('A < B'), null);
});

test('imported databases and their records use readable labels while preserving real paths', () => {
  const id = '00000000-0000-4000-a000-000000000001', row = '00000000-0000-4000-a000-000000000002';
  const doc = folder('Team', ['manifest.json','schema.json','index.json'].map(n=>file('Team/'+n)).concat([
    folder('Team/Pages',[file('Team/Pages/Guide-'+row+'.md')]),
    folder('Team/Records',[folder('Team/Records/'+id,[file('Team/Records/'+id+'/'+row+'.md')])]),
    folder('Team/Views',[file('Team/Views/alternate.base')]),folder('Team/Bases',[file('Team/Bases/'+id+'.base')])
  ]));
  const nodes=buildPageTree(folder('/',[doc]),state(),{sources:()=>new Map([[id,'Invoices']]),page:()=> 'Record title'});
  assert.deepEqual(nodes[0].children.map(c=>c.title),['Database','Pages']);
  const db=nodes[0].children[0].children[0];
  assert.equal(db.title,'Invoices'); assert.equal(db.filePath,'Team/Bases/'+id+'.base');
  assert.equal(db.children[0].title,'Record title'); assert.equal(db.children[0].id,'Team/Records/'+id+'/'+row+'.md');
});

test('import labels ignore opaque aliases and clean exported filename suffixes', () => {
  const id = '00000000-0000-4000-a000-000000000011';
  const front = {nf_source_id:id, aliases:[id]};
  const label = mod.exports.importedPageLabel;
  assert.equal(label(id, front, 'Meeting'), 'Meeting');
  assert.equal(label(id, {...front, aliases:[id, 'Checklist']}), 'Checklist');
  assert.equal(label('Checklist-' + id, front), 'Checklist');
  assert.equal(label(id, front, id), '未命名页面');
  assert.equal(label('Ordinary note', {aliases:['Other name']}), undefined);
});

test('a database without records appears once with its name even before the importer creates its folder', () => {
  const id = '00000000-0000-4000-a000-000000000003', path = 'Team/Bases/' + id + '.base';
  for (const records of [[], [folder('Team/Records', [])]]) {
    const project = folder('Team', [
      ...['manifest.json', 'schema.json', 'index.json'].map(n => file('Team/' + n)),
      folder('Team/Pages', []), folder('Team/Bases', [file(path)]), ...records,
    ]);
    const [tree] = buildPageTree(folder('/', [project]), state(), {sources: () => new Map([[id, 'Tasks']]), page: () => undefined});
    assert.deepEqual(tree.children.map(n => n.title), ['Database', 'Pages']);
    assert.deepEqual(tree.children[0].children.map(n => [n.title,n.filePath]), [['Tasks',path]]);
  }
});

test('recent updates use the newest visible descendant or folder note, with stable natural ties', () => {
  const dated = (path, mtime) => ({...file(path), stat: {mtime}});
  const root = folder('/', [
    dated('A.md', 10), folder('A', [dated('A/2.md', 20), dated('A/10.md', 20), dated('A/Hidden.md', 500)]),
    dated('B.base', 30), folder('C', [dated('C/C.md', 40), dated('C/Old.md', 1)]),
  ]);
  const settings = state({sort: 'modified', hiddenPaths: ['A/Hidden.md']});
  const nodes = buildPageTree(root, settings);
  assert.deepEqual(nodes.map(n => n.id), ['C', 'B.base', 'A']);
  assert.deepEqual(nodes[2].children.map(n => n.id), ['A/2.md', 'A/10.md']);
  root.children[1].children[1].stat.mtime = 50;
  const updated = buildPageTree(root, settings);
  assert.equal(updated[0].id, 'A');
  assert.equal(updated[0].children[0].id, 'A/10.md');
});
