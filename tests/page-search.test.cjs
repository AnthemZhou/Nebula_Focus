const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./page-sidebar-fixture.cjs');

function searchUi(f) {
  const modal = f.modals.at(-1);
  const q = selector => modal.contentEl.querySelector(selector);
  const buttons = () => [...modal.contentEl.querySelectorAll('button.bui-sidebar-search-result')];
  const names = () => buttons().map(row=>row.querySelector('.bui-sidebar-search-title').textContent);
  const input = q('input');
  const query = text => {
    input.value = text;
    input.dispatchEvent(new f.win.Event('input',{bubbles:true}));
  };
  return {modal, q, buttons, names, query, input};
}
function newFile(f,path) {
  const File = f.find('Alpha.md').constructor;
  const node = new File(path);
  const parent = f.find(path.includes('/') ? path.slice(0,path.lastIndexOf('/')) : '/');
  parent.children.push(node); node.parent = parent;
  return node;
}

test('a database can be found without searching its YAML and can open from its own directory',async()=>{
  for (const mobile of [false,true]) {
    const f = fixture(undefined,true,{mobile});
    try {
      newFile(f,'Home/项目清单.base'); newFile(f,'项目归档.base');
      await f.view.onOpen();
      f.click(f.doc.querySelector('.bui-pages-search-button'));
      const {q,query,names,buttons,modal} = searchUi(f);
      assert.match(q('.bui-search-databases').textContent, /数据库 2/);
      query('项目清单');
      assert.deepEqual(names(),['项目清单']);
      assert.equal(q('mark').textContent,'项目清单');
      assert.equal(q('.bui-sidebar-search-kind').dataset.icon,'table-2');
      assert.equal(q('.bui-sidebar-search-path').textContent,'Home');
      f.click(q('.bui-search-databases'));
      query('');
      assert.deepEqual(names().sort(),['项目归档','项目清单']);
      query('home 项目'); assert.deepEqual(names(),['项目清单']);
      assert.ok(!q('.bui-search-body-controls'));
      f.click(buttons()[0]);await f.settle();
      assert.deepEqual(f.opens,[{path:'Home/项目清单.base',mode:false}]);
      assert.equal(f.collapsed(),+mobile);
      assert.ok(modal.closed);
      assert.deepEqual(f.reads,[]);
    } finally {f.close();}
  }
});

test('blank search reuses Obsidian recent files without saving browsing history, disclosing hidden favorites or repeating pages',async()=>{
  const f = fixture({hiddenPaths:['Zebra.md']});
  try {
    const db = newFile(f,'数据表.base');
    f.app.workspace.getLastOpenFiles=()=>['.config/settings.md','Zebra.md','removed.md','Home/Child.md',db.path,'Home/Child.md'];
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {q,names,query} = searchUi(f);
    assert.equal(q('h3').textContent,'最近打开');
    assert.deepEqual(names().slice(0,2),['Child','数据表']);
    assert.equal(names().filter(name=>name==='Child').length,1);
    assert.ok(q('section .bui-search-databases'), 'database jump stays in the first heading');
    assert.equal(q('section .bui-search-branches'),null);
    assert.equal(q('section .bui-sidebar-search-path').textContent,'Home');
    assert.deepEqual([...q('section').querySelectorAll('.bui-sidebar-search-title')].map(x=>x.textContent),['Child','数据表']);
    query('zeb'); assert.deepEqual(names(),['Zebra'],'explicit finder search can include sidebar-hidden pages');
    assert.deepEqual(f.writes,[]);
  } finally {f.close();}
});

test('text search scans note bodies only and never shows YAML from an imported note as a match',async()=>{
  const f=fixture();
  try {
    f.contents.set('Home/Child.md','---\r\nnf_imported_at: 2026-01-02\r\nnf_source_id: 1234\r\n---\r\n本周安排了集中整理');
    f.contents.set('Alpha.md','---\nnf_source_id: 集中整理\n---\n另一篇');
    await f.view.onOpen(); f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {q,query,names}=searchUi(f);
    query('集中整理');
    await new Promise(resolve=>setTimeout(resolve,175)); await f.settle();
    assert.deepEqual(names(),['Child']);
    assert.equal(q('.is-body-match .bui-sidebar-search-path').textContent,'本周安排了集中整理');
    assert.equal(q('.is-body-match .bui-search-branches').getAttribute('aria-hidden'),'true');
  }finally {f.close();}
});

test('large file and tag directories page through buttons without losing the current folder or focus',async()=>{
  const f=fixture(undefined,true,{mobile:true});
  try {
    for(let i=0;i<138;i++){
      const note=newFile(f,'Home/灵感'+String(i).padStart(3,'0')+'.md');
      f.metadata.set(note.path,{tags:[{tag:'#工作/设计/参考/专题'+i},{tag:'#工作'}]});
    }
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {q,modal,buttons,names,query}=searchUi(f);
    const mode=name=>f.click([...modal.contentEl.querySelectorAll('.bui-sidebar-search-modes button')].find(item=>item.textContent===name));
    mode('标签');assert.equal(buttons().length,60);
    assert.equal(q('.bui-sidebar-search-path').textContent,'138 个页面');
    assert.equal(Math.max(...buttons().map(row=>+row.style.getPropertyValue('--bui-search-depth'))),2);
    const more=q('.bui-sidebar-search-more');more.focus();f.click(more);
    assert.equal(buttons().length,120);assert.equal(f.doc.activeElement,buttons()[60]);
    f.click(buttons()[0]);assert.equal(buttons().length,60);
    query('不存在');assert.match(modal.contentEl.textContent,/此标签没有匹配/);
    query('');mode('文件列表');
    f.click(buttons()[names().indexOf('Home')]);assert.equal(buttons().length,60);
    assert.equal(q('.bui-sidebar-search-location').textContent,'Home');
    f.click(q('.bui-sidebar-search-more'));f.click(q('.bui-sidebar-search-more'));
    assert.equal(buttons().length,139);
    assert.equal(q('.bui-sidebar-search-more'),null);
    f.click(buttons()[names().indexOf('灵感137')]);await f.settle();
    assert.deepEqual(f.opens,[{path:'Home/灵感137.md',mode:false}]);
  }finally {f.close();}
});

test('scoped search follows tree ancestry, highlights matching aliases and restores the independent global query',async()=>{
  const f = fixture(undefined,true,{mobile:true});
  try {
    f.metadata.set('Home/Child.md',{frontmatter:{aliases:['周计划']}});
    await f.view.onOpen();
    f.click(f.doc.querySelector('.bui-pages-search-button'));
    const before = searchUi(f);before.query('Alpha');before.modal.close();
    f.row('Home').dispatchEvent(new f.win.MouseEvent('contextmenu',{bubbles:true}));
    f.menus.at(-1).items.find(i=>i.title==='在此处搜索').click();
    const {q,input,query,names,modal} = searchUi(f);
    assert.equal(input.value,'');
    assert.equal(q('.bui-search-filter').textContent,'Home');
    assert.deepEqual(names(),['Child']);
    query('周计划'); assert.deepEqual(names(),['Child']);assert.equal(q('.bui-sidebar-search-path').textContent,'Home');
    query('Alpha'); assert.deepEqual(names(),[]);
    f.click(q('.bui-search-filter'));assert.deepEqual(names(),['Alpha']);
    query('Zeb');modal.close();
    f.click(f.doc.querySelector('.bui-pages-search-button'));
    assert.equal(searchUi(f).input.value,'Alpha');
    assert.deepEqual(f.writes,[]);
    assert.equal(f.row('Home/Child.md'),undefined);
  } finally {f.close();}
});

test('keyboard navigation moves through actual results and returns to the field, without stealing text-navigation keys',async()=>{
  const f = fixture();
  try {
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {input,buttons} = searchUi(f); const rows=buttons();
    assert.equal(f.key(input,'Home'),true);
    f.key(input,'ArrowDown');assert.equal(f.doc.activeElement,rows[0]);
    f.key(rows[0],'ArrowDown');assert.equal(f.doc.activeElement,rows[1]);
    f.key(rows[1],'End');assert.equal(f.doc.activeElement,rows.at(-1));
    f.key(rows.at(-1),'ArrowDown');assert.equal(f.doc.activeElement,input);
    f.key(input,'ArrowUp');assert.equal(f.doc.activeElement,rows.at(-1));
    f.key(rows.at(-1),'Home');assert.equal(f.doc.activeElement,rows[0]);
    f.key(rows[0],'ArrowUp');assert.equal(f.doc.activeElement,input);
    assert.deepEqual(f.opens,[]);
  } finally {f.close();}
});

test('large title searches avoid speculative cloud reads, support stop and ignore pending results after cancellation',async()=>{
  const f = fixture(undefined,true,{mobile:true});
  try {
    for (let i=0;i<140;i++) newFile(f,'Home/文档 '+i+'.md');
    newFile(f,'Home/归档.base');
    const readers=[];
    f.setReadBody(()=>new Promise(resolve=>readers.push(resolve)));
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {q,query,names,modal} = searchUi(f);
    query('短语');
    await new Promise(resolve=>setTimeout(resolve,185));
    assert.deepEqual(f.reads,[]);
    const start = q('.bui-search-body-controls button');
    assert.match(start.textContent,/144 篇/);
    f.click(start);assert.equal(f.reads.length,4);
    readers.shift()('先找到的短语');await f.settle();
    assert.equal(names().length,1);
    f.click(q('.bui-search-body-controls button'));assert.match(modal.contentEl.textContent,/已停止/);
    const count=f.reads.length;
    readers.splice(0).forEach(resolve=>resolve('不再加入的短语'));await f.settle();
    assert.equal(f.reads.length,count);assert.equal(names().length,1);
    assert.doesNotMatch(modal.contentEl.textContent,/不再加入/);
    f.click(q('.bui-search-body-controls button'));assert.equal(readers.length,4);
    query('归档'); readers.forEach(resolve=>resolve('短语'));await f.settle();
    assert.deepEqual(names(),['归档']);
    assert.ok(f.reads.every(path=>path.endsWith('.md')));
  } finally {f.close();}
});
