const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./page-sidebar-fixture.cjs');

function action(f, label) {
  return f.menuAction(label);
}
function manage(f) {
  f.click(f.doc.querySelector('.bui-pages-options')); action(f,'已隐藏的项目');
  return f.modals.at(-1).contentEl;
}
async function hide(f,id) {
  f.row(id).dispatchEvent(new f.win.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
  await action(f,'在侧栏中隐藏'); await f.settle();
}

test('hiding and undoing a merged project is presentation only and preserves pins and previous exclusions',async () => {
  const f = fixture({favorites:['Home'],hiddenPaths:['Home/Child.md']});
  try {
    await f.view.onOpen();
    await hide(f,'Home');
    assert.equal(f.row('Home'),undefined);
    assert.equal(f.row('Home.md'),undefined);
    assert.equal(f.doc.querySelector('.bui-page-favorite'),null);
    assert.deepEqual(f.sidebar.settings.hiddenPaths,['Home/Child.md','Home','Home.md']);
    assert.deepEqual(f.sidebar.settings.favorites,['Home']);
    assert.equal(f.find('Home').children.length,1);
    const undo = f.notices.at(-1).querySelector('button');
    f.click(undo); f.click(undo); await f.settle();
    assert.ok(f.row('Home'));
    assert.ok(f.doc.querySelector('.bui-page-favorite'));
    assert.deepEqual(f.sidebar.settings.hiddenPaths,['Home/Child.md']);
    assert.deepEqual(f.created,[]);
  } finally {f.close();}
});

test('a database and its sibling record directory are one mobile restore action',async () => {
  const f = fixture(undefined,true,{mobile:true});
  try {
    const Folder = f.find('Home').constructor, File = f.find('Home.md').constructor;
    f.root.children.push(new Folder('Projects',[new File('Projects/Alpha.md')]),new File('Projects.base'));
    await f.view.onOpen();
    f.click(f.row('Projects').querySelector('.bui-page-more'));await action(f,'在侧栏中隐藏');
    assert.equal(f.row('Projects'),undefined);
    assert.equal(f.row('Projects.base'),undefined);
    assert.deepEqual(f.sidebar.settings.hiddenPaths,['Projects','Projects.base']);
    const m = manage(f);
    assert.equal(m.querySelectorAll('.bui-hidden-item').length,1);
    f.click(m.querySelector('.bui-hidden-item button'));await f.settle();
    assert.deepEqual(f.sidebar.settings.hiddenPaths,[]);
    assert.ok(f.row('Projects'));
    assert.ok(f.find('Projects/Alpha.md'));
    assert.deepEqual(f.opens,[]);
    assert.deepEqual(f.created,[]);
  } finally {f.close();}
});

test('hidden manager handles missing items, filters by parent and never surfaces import IDs',async () => {
  const technical = '12345678-1234-4567-abcd-123456789abc';
  const f = fixture({hiddenPaths:['Alpha.md','Zebra.md', 'Home','Home.md','Old/'+technical+'.md',
    ...Array.from({length:54},(_,i)=>'legacy/old-' + i + '.md')]});
  try {
    await f.view.onOpen();
    const empty = f.doc.querySelector('.bui-pages-empty button');
    f.click(empty);
    const m = f.modals.at(-1).contentEl;
    assert.equal(m.querySelectorAll('.bui-hidden-item').length,40);
    assert.ok(!m.textContent.includes(technical));
    f.click(m.querySelector('.bui-hidden-more'));
    assert.equal(m.querySelectorAll('.bui-hidden-item').length,58);
    const q = m.querySelector('input');q.value='OLD';q.dispatchEvent(new f.win.Event('input'));
    assert.ok(m.textContent.includes('未命名'));
    q.value='alpha';q.dispatchEvent(new f.win.Event('input'));
    assert.equal(m.querySelectorAll('.bui-hidden-item').length,1);
    f.click(m.querySelector('.bui-hidden-item button'));await f.settle();
    assert.ok(f.row('Alpha.md'));
    assert.equal(f.sidebar.settings.hiddenPaths.length,58);
  } finally {f.close();}
});

test('restoring a row beyond the first batch preserves pagination, focus, scroll position and query changes',async () => {
  const f = fixture({hiddenPaths:Array.from({length:98},(_,i)=>'Archive/Item '+i+'.md')},true,{mobile:true});
  try {
    await f.view.onOpen();
    const m = manage(f), rows = () => [...m.querySelectorAll('.bui-hidden-item button')];
    const list = m.querySelector('.bui-hidden-list');
    f.click(m.querySelector('.bui-hidden-more'));
    assert.equal(rows().length,80);
    m.scrollTop = 20; list.scrollTop = 2300;
    f.click(rows()[54]); await f.settle();
    assert.equal(rows().length,80);
    assert.equal(f.doc.activeElement,rows()[54]);
    assert.match(rows()[54].getAttribute('aria-label'),/55/);
    assert.equal(m.scrollTop,20); assert.equal(list.scrollTop,2300);
    const query = m.querySelector('input');
    f.click(rows()[57]);
    query.value = 'ITEM';query.focus();query.dispatchEvent(new f.win.Event('input'));
    await f.settle();
    assert.equal(f.doc.activeElement,query);
    assert.equal(rows().length,40);
    assert.equal(f.sidebar.settings.hiddenPaths.length,96);
    assert.equal(list.scrollTop,0);
  } finally {f.close();}
});

test('a failed hide or restore keeps the previous setting and does not claim success', async () => {
  const f = fixture({hiddenPaths:['Zebra.md']});
  try {
    await f.view.onOpen(); f.failSave();
    await hide(f,'Alpha.md');
    assert.ok(f.row('Alpha.md'));
    assert.deepEqual(f.sidebar.settings.hiddenPaths,['Zebra.md']);
    assert.match(f.notices.at(-1),/未能保存/);
    const m = manage(f);
    const restore = m.querySelector('.bui-hidden-item button');
    f.click(restore); await f.settle();
    assert.equal(restore.disabled,false);
    assert.equal(f.row('Zebra.md'),undefined);
    f.restoreSave();
    f.click(restore);await f.settle();
    assert.ok(f.row('Zebra.md'));
  } finally {f.close();}
});
