const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./page-sidebar-fixture.cjs');

function prompt(f, kind, parent, calculated = false) {
  f.sidebar.promptCreate(kind, parent, calculated);
  const modal = f.modals.at(-1), el = modal.contentEl;
  return {modal, el, input: el.querySelector('[type=text]'), save: el.querySelector('.mod-cta'),
    status: el.querySelector('[role=status]'), check: el.querySelector('[type=checkbox]')};
}

test('create a regular database inside a project from a phone, then open it and close the drawer', async () => {
  const f = fixture(undefined, true, {mobile:true});
  try {
    await f.view.onOpen();
    const home = f.sidebar.tree().find(n=>n.id === 'Home');
    const m = prompt(f,'database',home);
    assert.match(m.el.querySelector('.bui-create-destination').textContent,/Home/);
    assert.equal(f.doc.activeElement, m.input);
    m.input.value = '  灵感整理.base  ';
    f.key(m.input,'Enter',{isComposing:true}); await f.settle();
    assert.deepEqual(f.created,[]);
    f.key(m.input,'Enter'); f.click(m.save); await f.settle();
    assert.equal(m.modal.closed,true);
    assert.equal(f.created.length,2);
    assert.equal(f.created[0].folder,'Home/灵感整理');
    assert.equal(f.created[1].file,'Home/灵感整理.base');
    const data = JSON.parse(f.created[1].content);
    assert.equal(data.views[0].nebulaRecords.folder,'Home/灵感整理');
    assert.equal(data.views[0].name,'灵感整理');
    assert.equal(f.row('Home/灵感整理').dataset.id,'Home/灵感整理');
    assert.deepEqual(f.opens,[{path:'Home/灵感整理.base',mode:false}]);
    assert.equal(f.collapsed(),1);
  } finally {f.close();}
});

test('calculated database follows the main workspace route, and the command works without a sidebar', async () => {
  for (const enabled of [true,false]) {
    const f = fixture(undefined,enabled,{mobile:true});
    try {
      const bases = [];
      f.sidebar.createCalculatedBase = async path => f.app.vault.create(path+'.base','calculated');
      f.sidebar.rightWorkspace = {async openFileInMain(file) {bases.push(file.path); return {};}};
      const m = prompt(f,'database',undefined,true);
      assert.ok(m.check.checked);
      m.input.value = '计划';
      f.click(m.save); await f.settle();
      assert.equal(f.created.at(-1).content,'calculated');
      assert.deepEqual(bases,['计划.base']);
      assert.equal(f.collapsed(),Number(enabled));
      assert.equal(m.modal.closed,true);
    } finally {f.close();}
  }
});

test('reject invalid names, note collisions and late conflicts before creating a database', async () => {
  const f = fixture();
  try {
    const m = prompt(f,'database');
    for (const name of [' ','.base','..','a/b','CON','a.','Alpha','Home','../escape']) {
      m.input.value = name; f.click(m.save); await f.settle();
      assert.equal(m.input.getAttribute('aria-invalid'),'true',name);
      assert.ok(m.status.textContent);
      assert.equal(m.save.disabled,false);
      assert.equal(m.modal.closed,false);
    }
    m.input.value = 'Z';
    m.input.dispatchEvent(new f.win.Event('input'));
    assert.equal(m.status.textContent,'');
    f.click(m.save);
    f.root.children.push(new (f.find('Alpha.md').constructor)('Z.base'));
    await f.settle();
    assert.match(m.status.textContent,/同名/);
    assert.deepEqual(f.created,[]);
  } finally {f.close();}
});

test('a failed open is recoverable and cannot cause another create or hide the drawer',async () => {
  const f = fixture(undefined,true,{mobile:true});
  try {
    f.failOpen();
    const m = prompt(f,'database');
    m.input.value = '想法';
    f.click(m.save); await f.settle();
    assert.equal(m.modal.closed,true);
    assert.ok(f.find('想法.base'));
    assert.equal(f.collapsed(),0);
    assert.match(f.notices.at(-1),/数据库已创建，但未能打开/);
    f.click(m.save); await f.settle();
    assert.equal(f.created.length,2);
  } finally {f.close();}
});

test('a failed base creation cleans up only the original, still empty new folder',async () => {
  for (const addNote of [false,true]) {
    const f = fixture();
    try {
      const trashed = [];
      f.app.fileManager = {async trashFile(folder) {trashed.push(folder);}};
      f.sidebar.createCalculatedBase = async path => {
        if (addNote) await f.app.vault.create(path + '/concurrent.md','');
        throw new Error('写入失败');
      };
      const m = prompt(f,'database',undefined,true);
      m.input.value = '计划'; f.click(m.save); await f.settle();
      assert.equal(m.modal.closed,false);
      assert.equal(m.status.textContent,'写入失败');
      assert.deepEqual(trashed,addNote ? [] : [f.find('计划')]);
    } finally {f.close();}
  }
});

test('creating an empty folder beneath a standalone note reveals the new row',async () => {
  const f = fixture({collapsedSections:['projects']});
  try {
    await f.view.onOpen();
    const m = prompt(f,'folder',f.sidebar.tree().find(n=>n.id==='Alpha.md'));
    m.input.value = '素材'; f.click(m.save); await f.settle();
    assert.ok(m.modal.closed);
    assert.ok(f.row('Alpha/素材'));
    assert.equal(f.doc.activeElement,f.row('Alpha/素材'));
    assert.equal(f.collapsed(),0);
    assert.ok(f.find('Alpha.md'));
    assert.deepEqual(f.opens,[]);
  } finally {f.close();}
});
