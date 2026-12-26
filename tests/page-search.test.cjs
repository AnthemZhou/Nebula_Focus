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

test('the search sheet reuses import names and follows alias-only edits, title changes and hidden pages',async()=>{
  for (const hidden of [false,true]) {
    const f=fixture({hiddenPaths:hidden?['Zebra.md']:[]},true,{mobile:true});
    try {
      let example;
      for (let i=0;i<200;i++){
        const id=String(i+1).padStart(32,'0');
        example=newFile(f,'Home/'+id+'.md');
        f.metadata.set(example.path,{frontmatter:{nf_source_id:id,title:'文档 '+i,aliases:['键名 '+i]}});
      }
      f.sidebar.onload();await f.view.onOpen();
      const cache=f.app.metadataCache,get=cache.getFileCache;
      let visited=0;
      cache.getFileCache=file=>{
        if (/\d{32}/.test(file.path)) visited++;
        return get(file);
      };
      f.click(f.doc.querySelector('.bui-pages-search-button'));
      const {query,names}=searchUi(f);
      query('键名 199');assert.deepEqual(names(),['文档 199']);
      query('Zebra');assert.deepEqual(names(),['Zebra']);
      assert.equal(visited,0);
      const previous=f.sidebar.tree();
      const front=f.metadata.get(example.path).frontmatter;
      front.aliases='新别称';cache.trigger('changed',example);
      query('新别称');assert.deepEqual(names(),['文档 199']);
      query('键名 199');assert.deepEqual(names(),[]);
      assert.equal(f.sidebar.tree(),previous);
      assert.ok(visited<3);
      front.title='新标题';cache.trigger('changed',example);
      query('新别称');assert.deepEqual(names(),['新标题']);
      assert.deepEqual(f.reads,[]);
    }finally{f.close();}
  }
});

test('short search shares the active mode, preserves composition and lets rotation or Escape dismiss just the picker',async()=>{
  const f=fixture(undefined,true,{mobile:true});
  try {
    const observers=[];
    f.win.ResizeObserver=class {
      constructor(change){this.change=change;}
      observe(element){this.element=element;observers.push(this);}
      disconnect(){this.closed=true;}
    };
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {input,modal,query,q,names}=searchUi(f);
    const selector=q('.bui-search-picker');
    query('Child');assert.deepEqual(names(),['Child']);
    const opened=()=>selector.getAttribute('aria-expanded')==='true';
    const toggle=()=>{f.click(selector);return observers.at(-1);};
    const first=toggle();
    assert.equal(first.element,selector);
    assert.ok(opened());
    input.dispatchEvent(new f.win.Event('compositionstart'));
    f.key(input,'Enter');
    assert.deepEqual(f.opens,[]);
    input.dispatchEvent(new f.win.Event('compositionend'));
    f.key(input,'Escape');
    assert.equal(opened(),false);assert.ok(first.closed);
    assert.ok(!modal.closed);assert.equal(f.doc.activeElement,input);
    const second=toggle();
    first.change([{contentRect:{width:0}}]);assert.ok(opened());
    second.change([{contentRect:{width:60}}]);assert.ok(opened());
    second.change([{contentRect:{width:0}}]);assert.ok(!opened());
    assert.equal(input.value,'Child');
    toggle();f.key(input,'ArrowDown');
    assert.equal(f.doc.activeElement.textContent,'直接搜索');
    f.click([...q('.bui-sidebar-search-modes').children].find(b=>b.textContent==='标签'));
    assert.equal(f.doc.activeElement,selector);
    assert.equal(opened(),false);assert.match(selector.getAttribute('aria-label'),/标签/);
    const last=toggle();modal.close();
    assert.ok(last.closed);assert.deepEqual(f.opens,[]);
  }finally{f.close();}
});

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

test('edits arriving during a large body search replace stale progress with an explicit single retry',async()=>{
  const f=fixture(undefined,true,{mobile:true});
  try {
    for (let i=0;i<130;i++) newFile(f,'Home/Document '+i+'.md');
    const readers=[];
    f.setReadBody(()=>new Promise(resolve=>readers.push(resolve)));
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {q,query,names,modal}=searchUi(f);
    query('海边');f.click(q('.bui-search-body-controls button'));
    assert.equal(readers.length,4);
    f.app.vault.trigger('modify',f.find('Alpha.md'));
    f.app.metadataCache.trigger('changed',f.find('Alpha.md'));
    readers.splice(0).forEach(resolve=>resolve('旧的海边'));await f.settle();
    assert.doesNotMatch(modal.contentEl.textContent,/正在查找正文/);
    assert.deepEqual(names(),[]);
    assert.equal(f.reads.length,4,'sync never starts a second scan by itself');
    const retry=q('.bui-search-refresh');
    assert.match(retry.textContent,/重新查找正文/);
    f.setReadBody(file=>file.path==='Alpha.md'?'新的海边':'');
    f.click(retry);await new Promise(resolve=>setTimeout(resolve,80));
    assert.deepEqual(names(),['Alpha']);
    assert.match(q('.is-body-match').textContent,/新的海边/);
    assert.equal(f.reads.length,138);
  }finally{f.close();}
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
    assert.equal(q('.is-body-match .bui-search-origin').textContent,'第 5 行· Home');
    assert.equal(q('.is-body-match .bui-search-branches').getAttribute('aria-hidden'),'true');
    assert.equal(q('.is-body-match mark').textContent,'集中整理');
    f.click(q('.is-body-match'));await f.settle();
    assert.deepEqual(f.opens,[{path:'Home/Child.md',mode:false,state:{eState:{line:4}}}]);
  }finally {f.close();}
});

test('a readable body excerpt keeps original case and label and passes line zero to a new tab',async()=>{
  const f=fixture(undefined,true,{mobile:true});
  try {
    const key='12345678-1234-4567-abcd-123456789abc';
    f.contents.set('Alpha.md','# **Ａrchive** · [[Notes/'+key+'.md|资料]] 和 [文档](https://example.org/%E4%B8%AD)');
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {q,query}=searchUi(f);
    query('archive');
    await new Promise(resolve=>setTimeout(resolve,180));await f.settle();
    const hit=q('.is-body-match');
    assert.equal(hit.querySelector('.bui-sidebar-search-path').textContent,'Ａrchive · 资料 和 文档');
    assert.equal(hit.querySelector('.bui-search-origin').textContent,'第 1 行· 顶层页面');
    assert.equal(hit.querySelector('mark').textContent,'Ａrchive');
    f.key(hit,'Enter',{metaKey:true});await f.settle();
    assert.deepEqual(f.opens,[{path:'Alpha.md',mode:'tab',state:{eState:{line:0}}}]);
    assert.equal(f.collapsed(),1);
  }finally{f.close();}
});

test('bookmark reads interrupted by a vault event can be refreshed without switching tabs',async()=>{
  const f=fixture();
  try{
    let finish;
    const adapter=f.app.vault.adapter;
    const read=adapter.read;
    adapter.read=()=>new Promise(resolve=>{finish=resolve;});
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {q,modal}=searchUi(f);
    f.click([...modal.contentEl.querySelectorAll('.bui-sidebar-search-modes button')].find(item=>item.textContent==='书签'));
    assert.ok(modal.contentEl.textContent.includes('正在读取书签'));
    f.app.vault.trigger('create',newFile(f,'More.md'));
    assert.ok(q('.bui-search-refresh'));
    adapter.read=read;
    f.click(q('.bui-search-refresh'));await f.settle();
    finish('{}');await f.settle();
    assert.match(modal.contentEl.textContent,/还没有保存的书签/);
    assert.doesNotMatch(modal.contentEl.textContent,/正在读取/);
  }finally{f.close();}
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
    f.menuAction('在此处搜索');
    const {q,input,query,names,modal} = searchUi(f);
    assert.equal(input.value,'');
    assert.equal(q('.bui-search-filter').textContent,'Home');
    assert.deepEqual(names(),['Child']);
    query('周计划'); assert.deepEqual(names(),['Child']);assert.equal(q('.bui-sidebar-search-path').textContent,'Home');
    assert.equal(q('.bui-search-alias mark').textContent,'周计划');
    query('Ｃｈｉｌｄ 周计');assert.equal(q('.bui-sidebar-search-title mark').textContent,'Child');
    assert.equal(q('.bui-search-alias mark').textContent,'周计');
    query('Alpha'); assert.deepEqual(names(),[]);
    f.click(q('.bui-search-filter'));assert.deepEqual(names(),['Alpha']);
    query('Zeb');modal.close();
    f.click(f.doc.querySelector('.bui-pages-search-button'));
    assert.equal(searchUi(f).input.value,'Alpha');
    assert.deepEqual(f.writes,[]);
    assert.equal(f.row('Home/Child.md'),undefined);
  } finally {f.close();}
});

test('the magnifier enters visible folders directly and rechecks stale and hidden locations',async()=>{
  for(const mobile of [true,false]){
    const f=fixture({hiddenPaths:['Hidden']},true,{mobile});
    try {
      const Folder=f.root.constructor,File=f.find('Alpha.md').constructor;
      const make=path=>{
        const dir=new Folder(path,[new File(path+'/Note.md')]);dir.parent=f.root;f.root.children.push(dir);return dir;
      };
      make('Hidden');const removed=make('Lost');make('Archive');
      await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
      const {query,names,q,buttons,modal}=searchUi(f);
      query('Hidden');assert.deepEqual(names(),[]);
      query('Lost');assert.deepEqual(names(),['Lost']);
      f.root.children.splice(f.root.children.indexOf(removed),1);f.click(buttons()[0]);
      assert.ok(!modal.closed);assert.deepEqual(names(),[]);
      query('Archive');assert.deepEqual(names(),['Archive']);
      assert.equal(q('.bui-sidebar-search-kind').dataset.icon,'folder');
      assert.match(q('.bui-sidebar-search-path').textContent,/进入目录/);
      f.click(buttons()[0]);await f.settle();
      assert.equal(f.doc.querySelector('.bui-pages-branch').textContent,'Archive');
      assert.ok(f.row('Archive/Note.md'));
      assert.ok(modal.closed);assert.equal(f.collapsed(),0);
      assert.deepEqual(f.opens,[]);assert.deepEqual(f.writes,[]);
    }finally {f.close();}
  }
});

test('a search location keeps the active page, expands only its directory, and never restores a hidden page',async()=>{
 for (const mobile of [false,true]) {
  const f=fixture({hiddenPaths:['Zebra.md']},true,{mobile});
  try {
   f.setActive('Alpha.md');await f.view.onOpen();
   f.click(f.doc.querySelector('.bui-pages-search-button'));
   const {input,query,q,modal}=searchUi(f);
   query('Zebra');assert.ok(q('.bui-sidebar-search-result'));assert.equal(q('.bui-search-locate'),null);
   query('Child');
   const locate=q('.bui-search-locate');
   assert.equal(locate.getAttribute('aria-label'),'在目录中定位 · Child');
   assert.equal(locate.getAttribute('aria-description'),'Home');
   assert.equal(f.row('Home/Child.md'),undefined);
   if (mobile) {
    const point=type=>{
     const ev=new f.win.MouseEvent(type,{bubbles:true,cancelable:true,clientX:20,clientY:40,button:0});
     Object.defineProperties(ev,{pointerType:{value:'touch'},pointerId:{value:4},isPrimary:{value:true}});
     locate.dispatchEvent(ev);
    };
    point('pointerdown');
    q('.bui-sidebar-search-results').dispatchEvent(new f.win.Event('scroll'));
    point('pointerup');f.click(locate);assert.equal(modal.closed,false);
    point('pointerdown');point('pointerup');f.click(locate);
   } else {
    f.key(input,'Enter',{altKey:true,isComposing:true});assert.equal(modal.closed,false);
    f.key(input,'Enter',{altKey:true});
   }
   await f.settle();
   assert.ok(modal.closed);assert.equal(f.collapsed(),0);
   assert.equal(f.doc.activeElement,f.row('Home/Child.md'));
   assert.ok(f.row('Home/Child.md').classList.contains('is-located'));
   assert.ok(f.row('Alpha.md').classList.contains('is-active'));
   f.row('Alpha.md').focus();assert.ok(!f.row('Home/Child.md').classList.contains('is-located'));
   assert.deepEqual(f.opens,[]);assert.deepEqual(f.writes,[]);
   assert.deepEqual(f.sidebar.settings.hiddenPaths,['Zebra.md']);
   assert.deepEqual(f.reads,[]);
  }finally{f.close();}
 }
});
test('search action keys keep the original file and open a new tab only on explicit command',async()=>{
 for (const method of ['ctrl','cmd','click']) {
  const f=fixture();
  try {
   await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
   const {input,query,q,modal}=searchUi(f);query('Child');
   const row=q('.bui-sidebar-search-result'),locate=q('.bui-search-locate');
   f.key(input,'ArrowDown');f.key(row,'ArrowRight');assert.equal(f.doc.activeElement,locate);
   f.key(locate,'ArrowLeft');assert.equal(f.doc.activeElement,row);
   if(method==='click') row.dispatchEvent(new f.win.MouseEvent('click',{ctrlKey:true,bubbles:true}));
   if(method==='ctrl') f.key(row,'Enter',{ctrlKey:true});
   if(method==='cmd') {input.focus();f.key(input,'Enter',{metaKey:true});}
   await f.settle();
   assert.ok(modal.closed);assert.deepEqual(f.opens,[{path:'Home/Child.md',mode:'tab'}]);
  }finally{f.close();}
 }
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

test('phone body matches preserve ligatures, combining marks and joined emoji with a distinct source label for namesakes',async()=>{
  const f=fixture(undefined,true,{mobile:true});
  try {
    newFile(f,'Child.md');
    f.contents.set('Child.md','# Entry\n\nOffice notes');
    f.contents.set('Home/Child.md','# Entry\r\nOﬃce · Cafe\u0301 · 👩‍💻');
    await f.view.onOpen();f.click(f.doc.querySelector('.bui-pages-search-button'));
    const {modal,query}=searchUi(f);
    const results=()=>[...modal.contentEl.querySelectorAll('.is-body-match')];
    const origin=el=>el.querySelector('.bui-search-origin').textContent;
    for (const [needle,expected] of [['office','Oﬃce'],['café','Cafe\u0301'],['👩','👩‍💻']]) {
      query(needle);
      await new Promise(resolve=>setTimeout(resolve,185));await f.settle();
      if (needle==='office') assert.deepEqual(results().map(origin).sort(),['第 2 行· Home','第 3 行· 顶层页面']);
      const nested=results().find(el=>origin(el)==='第 2 行· Home');
      assert.ok(nested);
      assert.equal(nested.querySelector('.bui-sidebar-search-path mark').textContent,expected);
      assert.equal(nested.querySelector('.bui-sidebar-search-title').textContent,'Child');
    }
    assert.deepEqual(f.opens,[]);
  } finally {f.close();}
});
