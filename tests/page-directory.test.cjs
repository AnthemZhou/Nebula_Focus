const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./page-sidebar-fixture.cjs');

async function setup(mobile = false,createEntry) {
  const f = fixture({expanded:['Home'],favorites:['Alpha.md']},true,{mobile});
  const File = f.find('Alpha.md').constructor, Folder = f.find('Home').constructor;
  const home = f.find('Home');
  const add = new Folder('Home/Ideas',[
    new File('Home/Ideas/First.md'),
    new File('Home/Ideas/Second.md'),
    new Folder('Home/Ideas/Empty',[]),
  ]);
  add.parent = home;
  home.children.push(add, new File('Home/Board.base'),new Folder('Home/Board',[new File('Home/Board/Item.md')]));
  f.sidebar.createEntry=createEntry;
  await f.view.onOpen();
  f.only = id => {
    f.row(id).dispatchEvent(new f.win.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    f.menuAction('只看此目录');
  };
  f.back = () => f.click(f.doc.querySelector('.bui-pages-back'));
  f.label = () => f.doc.querySelector('.bui-pages-branch').textContent;
  return f;
}

test('focusing a branch removes ancestor indents, remembers its own expansion and restores a previous scroll position',async () => {
  const f = await setup(true);
  try {
    const scroll = f.doc.querySelector('.bui-pages-scroll');
    scroll.scrollTop = 128;
    f.only('Home');
    assert.equal(f.label(),'Home');
    assert.equal(scroll.scrollTop,0);
    assert.equal(f.row('Home'),undefined);
    assert.equal(f.row('Alpha.md'),undefined);
    assert.equal(f.doc.querySelector('.bui-page-favorite'),null);
    assert.equal(f.row('Home/Ideas').getAttribute('aria-level'),'1');
    f.click(f.row('Home/Ideas').querySelector('.bui-page-disclosure'));
    assert.equal(f.row('Home/Ideas/First.md').getAttribute('aria-level'),'2');
    scroll.scrollTop = 24;
    f.only('Home/Ideas');
    assert.equal(f.row('Home/Ideas/First.md').getAttribute('aria-level'),'1');
    assert.equal(f.label(),'Ideas');
    const state = f.view.captureNavigation();
    f.back();assert.equal(f.label(),'Home');assert.equal(scroll.scrollTop,24);
    assert.ok(f.row('Home/Ideas/First.md'));
    f.back();assert.equal(f.label(),'');assert.equal(scroll.scrollTop,128);
    assert.ok(f.row('Home'));
    assert.ok(f.doc.querySelector('.bui-page-favorite'));
    assert.equal(f.row('Home/Ideas/First.md'),undefined);
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.opens,[]);
    f.view.restoreNavigation(state);
    assert.equal(f.label(),'Ideas');
    assert.equal(f.row('Home/Ideas/First.md').getAttribute('aria-level'),'1');
  } finally {f.close();}
});

test('the magnifier uses the current branch, creating a page uses that folder and locating an outside page exits it',async () => {
  const f = await setup(true);
  try {
    f.only('Home/Ideas');
    f.click(f.doc.querySelector('.bui-pages-search-button'));
    const modal = f.modals.at(-1);
    assert.equal(modal.searchScope.id,'Home/Ideas');
    assert.match(modal.contentEl.querySelector('.bui-search-filter').textContent,/Ideas/);
    modal.close();
    f.click(f.doc.querySelector('.bui-pages-create'));await f.settle();
    assert.equal(f.created.at(-1).file,'Home/Ideas/未命名.md');
    assert.ok(f.row('Home/Ideas/未命名.md'));
    assert.deepEqual(f.sidebar.settings.expanded,['Home'],'working in a scoped folder leaves the main tree alone');
    f.setActive('Alpha.md'); f.view.syncActivePage();
    assert.equal(f.label(),'Ideas','a background tab change should not force a new branch');
    f.click(f.doc.querySelector('.bui-pages-locate'));
    assert.equal(f.label(),'');
    assert.equal(f.doc.activeElement,f.row('Alpha.md'));
    assert.ok(f.row('Alpha.md').classList.contains('is-active'));
  } finally {f.close();}
});

test('keyboard entry, empty folder and missing parents always have a way back', async () => {
  const f = await setup();
  try {
    f.key(f.row('Home/Ideas'),'ArrowRight',{altKey:true});
    assert.equal(f.label(),'Ideas');
    f.click(f.row('Home/Ideas/Empty'));
    assert.equal(f.label(),'Empty');
    assert.match(f.doc.querySelector('.bui-pages-empty').textContent,/新建文件夹/);
    f.back();
    f.key(f.row('Home/Ideas/First.md'),'Escape');
    assert.equal(f.doc.activeElement,f.row('Home/Ideas'));
    f.only('Home');f.only('Home/Ideas');
    await f.sidebar.update(s=>({...s,hiddenPaths:['Home/Ideas']}));
    assert.equal(f.label(),'Home');
    assert.ok(f.row('Home/Child.md'));
    assert.equal(f.row('Home/Ideas'),undefined);
    f.back();assert.ok(f.row('Alpha.md'));
  } finally {f.close();}
});

test('browsing database records never creates an untyped Markdown file in the records folder',async () => {
  const f = await setup(true);
  try {
    f.only('Home/Board');
    assert.ok(f.row('Home/Board/Item.md'));
    assert.equal(f.doc.querySelector('.bui-pages-create').textContent,'打开数据库');
    assert.equal(f.doc.querySelector('.bui-pages-create span').dataset.icon,'table-2');
    f.click(f.doc.querySelector('.bui-pages-create'));await f.settle();
    assert.deepEqual(f.opens,[{path:'Home/Board.base',mode:false}]);
    assert.deepEqual(f.created,[]);
    assert.equal(f.collapsed(),1);
  } finally {f.close();}
});

test('an imported records folder with no matching view can be searched without accidentally creating an empty record',async () => {
  const f = fixture({expanded:['Home','Home/Records']},true,{mobile:true});
  try {
    const File = f.find('Alpha.md').constructor, Folder = f.find('Home').constructor;
    const id = 'Home/Records/'+'a'.repeat(32);
    f.find('Home').children.push(...['schema.json','manifest.json','index.json'].map(n=>new File('Home/'+n)),
      new Folder('Home/Records',[new Folder(id,[new File(id+'/Example.md')])]));
    await f.view.onOpen();
    f.key(f.row(id),'ArrowRight',{altKey:true});
    const action = f.doc.querySelector('.bui-pages-create');
    assert.equal(action.textContent,'搜索记录');
    f.click(action);
    assert.equal(f.modals.at(-1).searchScope.id,id);
    f.modals.at(-1).close();
    await f.sidebar.createPage(f.view.nodeIndex.get(id));
    assert.deepEqual(f.created,[]);
    assert.deepEqual(f.writes,[]);
    assert.match(f.notices.at(-1),/从数据库视图新建记录/);
  } finally {f.close();}
});

test('disclosure remains responsive across deferred preference writes and reverses only failed state',async () => {
  const f = await setup();
  try {
    const saves = [];
    let finish;
    f.sidebar.save = value=>new Promise(resolve=>{saves.push(value);finish=resolve;});
    const a = f.sidebar.disclose({id:'Home',open:false});
    assert.equal(f.row('Home/Child.md'),undefined);
    await f.settle();
    const b = f.sidebar.disclose({id:'Home',open:true});
    const c = f.sidebar.disclose({section:'pages',open:false});
    assert.ok(f.row('Home/Child.md'));
    assert.equal(f.row('Alpha.md'),undefined);
    finish();await f.settle();
    assert.equal(saves.length,2);
    finish();
    await Promise.all([a,b,c]);
    assert.deepEqual(f.sidebar.settings.expanded,['Home']);
    assert.deepEqual(f.sidebar.settings.collapsedSections,['pages']);
    f.sidebar.save = async()=>{throw Error('read only');};
    const d = f.sidebar.disclose({section:'pages',open:true});
    assert.ok(f.row('Alpha.md'));
    assert.equal(await d,false);
    assert.equal(f.row('Alpha.md'),undefined);
    assert.ok(f.row('Home/Child.md'));
  } finally {f.close();}
});

test('desktop add button, row menu and scoped mobile capture target the selected Base',async()=>{
 for(const mobile of [false,true]) {
  const calls=[],f=await setup(mobile,async p=>{calls.push(p);return true;});
  try {
   const node=f.row('Home/Board');
   const plus=node.querySelector('.bui-page-add-child');
   if (!mobile) {
    assert.equal(f.doc.getElementById(plus.getAttribute('aria-labelledby')).textContent,'在 Board 中新建条目');
    f.click(plus);await f.settle();
    node.dispatchEvent(new f.win.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    f.menuAction('新建条目');await f.settle();
   } else assert.equal(plus,null);
   f.only('Home/Board');
   const action=f.doc.querySelector('.bui-pages-create');
   assert.equal(action.textContent,'新建条目');
   f.click(action);await f.settle();
   assert.deepEqual(calls,Array(mobile?1:3).fill('Home/Board.base'));
   assert.equal(f.label(),'Board');
   assert.deepEqual(f.created,[]);assert.deepEqual(f.opens,[]);
  } finally {f.close();}
 }
});
test('capture falls back to the original Base for unsupported views and never appends a loose file',async()=>{
 const f=await setup(true,async()=>false);
 try {
  f.only('Home/Board');f.click(f.doc.querySelector('.bui-pages-create'));await f.settle();
  assert.deepEqual(f.opens,[{path:'Home/Board.base',mode:false}]);
  assert.deepEqual(f.created,[]);
 } finally {f.close();}
});

async function viewFixture(mobile=false) {
  const f=await setup(mobile);
  const path='Home/Board.base',db=f.find(path),stored=new Map();
  f.app.loadLocalStorage=key=>stored.get(key);
  f.app.saveLocalStorage=(key,value)=>{if(value)stored.set(key,value);else stored.delete(key);};
  f.contents.set(path,JSON.stringify({views:['表格','进度','计划','路线','查看','其他','笔记'].map((name,i)=>
    ({name,type:i===1?'nebula-board':'table'}))}));
  const action=async(id,label)=>{
    f.row(id).dispatchEvent(new f.win.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    await f.menuAction(label);await f.settle();
  };
  const picker=async()=>{await action('Home/Board','选择数据库视图');return f.modals.at(-1).contentEl;};
  const star=async()=>{const p=await picker();f.click(p.querySelectorAll('.bui-view-star')[1]);await f.settle();return p;};
  return Object.assign(f,{path,db,stored,picker,star,action});
}
test('per-device view stars never modify the Base, switch only the named view, and handle records from activity',async()=>{
  for(const mobile of [false,true]) {
    const f=await viewFixture(mobile);
    try {
      const before=f.contents.get(f.path);
      f.click(f.row('Home/Board'));await f.settle();
      assert.equal(f.reads.filter(p=>p===f.path).length,0,'no eager layout reads');
      const modal=await f.star();
      assert.equal(modal.querySelectorAll('.bui-view-star')[1].getAttribute('aria-pressed'),'true');
      assert.equal(f.opens.length,1);
      assert.equal(modal.querySelector('.bui-view-option button').textContent,'表格');
      const input=modal.querySelector('input'),empty=modal.querySelector('[role=status]');
      input.value='xyz';input.oninput();
      assert.equal(empty.hidden,false);assert.equal(modal.querySelectorAll('.bui-view-option:not([hidden])').length,0);
      input.value='看板';input.oninput();
      assert.equal(empty.hidden,true);
      assert.equal(modal.querySelectorAll('.bui-view-option:not([hidden])').length,1);
      f.key(input,'Enter',{isComposing:true});await f.settle();
      assert.equal(f.opens.length,1);
      f.key(input,'Enter');await f.settle();
      assert.equal(f.opens.at(-1).state.state.viewName,'进度');
      assert.equal(f.contents.get(f.path),before);
      f.click(f.row('Home/Board').querySelector('.bui-page-disclosure'));await f.settle();
      await f.action('Home/Board/Item.md','打开所属数据库');
      assert.equal(f.opens.length,3);
      assert.equal(f.opens.at(-1).path,f.path);
      assert.equal(f.opens.at(-1).state.state.viewName,'进度');
      const next=await f.star();
      assert.equal(next.querySelectorAll('.bui-view-star')[1].getAttribute('aria-pressed'),'false');
      assert.equal(f.stored.size,0);
    }finally{f.close();}
  }
});
test('a delayed preferred view lookup cannot replace a more recent selection or keep a deleted layout',async()=>{
  const f=await viewFixture();
  try {
    await f.star();f.modals.at(-1).close();
    let release;
    f.setReadBody(file=>new Promise(done=>release=()=>done(f.contents.get(file.path))));
    f.click(f.row('Home/Board'));await f.settle();
    f.click(f.row('Alpha.md'));await f.settle();
    release();await f.settle();
    assert.deepEqual(f.opens.map(row=>row.path),['Alpha.md']);
    f.setReadBody(()=>JSON.stringify({views:[{name:'新名称',type:'table'}]}));
    f.click(f.row('Home/Board'));await f.settle();
    assert.equal(f.opens.at(-1).path,f.path);
    assert.equal(f.opens.at(-1).state,undefined);
    assert.equal(f.stored.size,0);
  } finally{f.close();}
});
test('duplicate names cannot be starred and a changed layout list invalidates a pending choice',async()=>{
  const f=await viewFixture(true);
  try {
    f.contents.set(f.path,'views: [{name: 概览}, {name: 概览}, {name: 其他}]');
    const modal=await f.picker();
    assert.equal(modal.querySelectorAll('button[disabled]').length,2);
    assert.equal(modal.querySelectorAll('.bui-view-star').length,1);
    f.contents.set(f.path,'views: [{name: 新视图}]');
    f.click(modal.querySelector('.bui-view-star'));await f.settle();
    assert.equal(f.stored.size,0);assert.equal(f.opens.length,0);
    assert.match(f.notices.at(-1),/重新选择/);
  }finally{f.close();}
});
