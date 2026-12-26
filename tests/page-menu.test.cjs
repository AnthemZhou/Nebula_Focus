const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./page-sidebar-fixture.cjs');

async function phone(initial={}) {
  const f=fixture(initial,true,{mobile:true});
  f.doc.body.className='is-phone is-mobile';
  await f.view.onOpen();
  f.openActions=id=>{
    const tap=id?f.row(id).querySelector('.bui-page-more'):f.doc.querySelector('.bui-pages-options');
    assert.equal(tap.getAttribute('aria-haspopup'),'dialog');
    f.click(tap);
    return f.modals.at(-1);
  };
  return f;
}

test('phone actions display the source, quick actions and checks and opening one never opens a note',async()=>{
  const f=await phone({favorites:['Home/Child.md'],expanded:['Home'],sort:'manual'});
  try {
    const sheet=f.openActions('Home/Child.md');
    assert.equal(sheet.title,'Child');
    assert.equal(sheet.contentEl.querySelector('.bui-action-detail').textContent,'页面 · Home');
    assert.deepEqual([...sheet.contentEl.querySelectorAll('.is-quick button')].map(b=>b.textContent),['取消置顶','复制链接']);
    await f.menuAction('取消置顶');
    assert.deepEqual(f.sidebar.settings.favorites,[]);
    const options=f.openActions();
    assert.equal(options.contentEl.querySelector('[aria-pressed=true]').textContent,'手动排序');
    await f.menuAction('按最近更新排序');
    assert.equal(f.sidebar.sort,'modified');
    assert.equal(f.openActions().contentEl.querySelector('[aria-pressed=true]').textContent,'按最近更新排序');
    await f.menuAction('新建文件夹');
    assert.equal(f.modals.at(-1).title,'新建文件夹');
    assert.deepEqual(f.opens,[]);assert.deepEqual(f.created,[]);
    assert.deepEqual(f.menus,[]);
  } finally {f.close();}
});

test('copying a folder note uses Obsidian link preferences, and the helper never reads or modifies notes',async()=>{
  for(const mobile of [true,false]) {
    const f=fixture(undefined,true,{mobile});
    try {
      const calls=[],copied=[];
      Object.defineProperty(f.win.navigator,'clipboard',{value:{writeText:text=>copied.push(text)}});
      f.app.fileManager={generateMarkdownLink(file,source,part,title){
        calls.push([file.path,source,part,title]);
        return '[Home](Home.md)';
      }};
      await f.view.onOpen();
      f.row('Home').dispatchEvent(new f.win.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
      await f.menuAction('复制内部链接');await f.settle();
      assert.deepEqual(copied,['[Home](Home.md)']);
      assert.deepEqual(calls,[['Home.md','',undefined,undefined]]);
      assert.equal(f.notices.at(-1),'已复制内部链接');
      assert.deepEqual(f.opens,[]);assert.deepEqual(f.reads,[]);assert.deepEqual(f.writes,[]);
    } finally{f.close();}
  }
});

test('a dragged press, removed target, or action kept after close cannot execute',async()=>{
  const f=await phone();
  try {
    const sheet=f.openActions('Alpha.md');
    const pin=sheet.contentEl.querySelector('[aria-label="置顶"]');
    const press=(type,y)=>pin.dispatchEvent(Object.assign(new f.win.MouseEvent(type,{bubbles:true,clientY:y}),{pointerId:1,pointerType:'touch'}));
    press('pointerdown',100);press('pointermove',50);press('pointerup',51);
    f.click(pin);await f.settle();
    assert.equal(sheet.closed,false);assert.deepEqual(f.writes,[]);
    f.root.children=f.root.children.filter(node=>node.path!=='Alpha.md');
    f.click(pin);await f.settle();
    assert.equal(sheet.closed,true);assert.match(f.notices.at(-1),/目标已变化/);
    const other=f.openActions('Zebra.md');
    const gone=other.contentEl.querySelector('[aria-label="置顶"]');
    await f.view.onClose();
    assert.equal(other.closed,true);
    f.click(gone);await f.settle();
    assert.deepEqual(f.writes,[]);assert.deepEqual(f.created,[]);
  }finally{f.close();}
});

test('touch scrolling across the disclosure and the row never activates either, but the next tap does',async()=>{
  const f=await phone();
  try {
    for(const hit of [f.row('Home'),f.row('Home').querySelector('.bui-page-disclosure'),f.row('Home').querySelector('.bui-page-more')]){
      const press=(type,y)=>hit.dispatchEvent(Object.assign(new f.win.MouseEvent(type,{bubbles:true,clientY:y}),{pointerId:3,pointerType:'touch'}));
      press('pointerdown',150);press('pointermove',40);press('pointercancel',40);f.click(hit);
    }
    await f.settle();
    assert.deepEqual(f.opens,[]);assert.deepEqual(f.writes,[]);assert.deepEqual(f.modals,[]);
    f.click(f.row('Home').querySelector('.bui-page-disclosure'));
    assert.ok(f.row('Home/Child.md'));
  }finally{f.close();}
});

test('the WKWebView clipboard fallback cleans up after both success and a refused copy',async()=>{
  const f=await phone();
  try {
    f.app.fileManager={generateMarkdownLink:()=> '[[Alpha]]'};
    for(const ok of [true,false]){
      let copy;
      f.doc.execCommand=action=>{
        copy=[action,f.doc.activeElement.value,f.doc.activeElement.readOnly];return ok;
      };
      const original=f.row('Alpha.md');
      original.focus();
      f.openActions('Alpha.md');await f.menuAction('复制内部链接');
      assert.deepEqual(copy,['copy','[[Alpha]]',true]);
      assert.equal(f.doc.querySelector('.bui-copy-buffer'),null);
      assert.equal(f.doc.activeElement,original);
      assert.match(f.notices.at(-1),ok?/已复制/:/未能复制/);
    }
  }finally{f.close();}
});

async function longOrder(){
  const f=fixture({sort:'name',order:{'/':['offline.md','Alpha.md','Home.md','Zebra.md']}},true,{mobile:true});
  const File=f.find('Alpha.md').constructor;
  for(let i=1;i<=110;i++){
    const file=new File('Slot '+String(i).padStart(3,'0')+'.md');
    file.parent=f.root;f.root.children.push(file);
  }
  f.doc.body.className='is-phone is-mobile';await f.view.onOpen();
  f.click(f.row('Alpha.md').querySelector('.bui-page-more'));
  await f.menuAction('指定位置…');
  const modal=f.modals.at(-1),host=modal.contentEl,input=host.querySelector('input');
  const search=text=>{input.value=text;input.dispatchEvent(new f.win.Event('input',{bubbles:true}));};
  return {f,modal,host,input,search};
}

test('phone order picker pages and finds final ranks while retaining other groups, hidden ranks and sort on undo',async()=>{
 const {f,modal,host,input,search}=await longOrder();
 try {
  assert.match(modal.title,/调整顺序.*Alpha/);
  assert.equal(host.querySelectorAll('.bui-view-option').length,48);
  f.click(host.querySelector('.bui-order-positions > button'));
  assert.equal(host.querySelectorAll('.bui-view-option').length,96);
  search('sLoT 109');assert.equal(host.querySelectorAll('.bui-view-option').length,1);
  search('＃１００');assert.match(host.querySelector('.bui-view-option button').getAttribute('aria-label'),/移到第 100 位/);
  f.key(input,'Enter',{isComposing:true});assert.equal(f.writes.length,0);assert.equal(modal.closed,false);
  f.key(input,'Enter');await f.settle();
  assert.equal(f.writes.length,1);assert.equal(f.sidebar.sort,'manual');
  assert.equal(f.writes[0].order['/'][0],'offline.md');assert.equal(f.writes[0].order['/'][2],'Home');
  const visible=f.writes[0].order['/'].filter(id=>!['Home','offline.md'].includes(id));
  assert.equal(visible.indexOf('Alpha.md'),99);
  assert.equal(new Set(visible).size,112);
  const undo=f.notices.at(-1).querySelector('button');
  await f.sidebar.update(s=>({...s,favorites:['Zebra.md']}));
  f.click(undo);await f.settle();
  assert.equal(f.sidebar.sort,'name');
  assert.deepEqual(f.sidebar.settings.order['/'],['offline.md','Alpha.md','Home.md','Zebra.md']);
  assert.equal(f.doc.querySelector('.bui-pages-live').textContent,'已恢复「Alpha」的顺序');
  assert.deepEqual(f.sidebar.settings.favorites,['Zebra.md']);
  assert.deepEqual(f.created,[]);assert.deepEqual(f.opens,[]);
 }finally{f.close();}
});

test('an outdated target order or outdated undo never overrides a newer action',async()=>{
 const {f,host}=await longOrder();
 try {
  const end=host.querySelector('.bui-order-ends button:last-child');
  await f.sidebar.update(s=>({...s,hiddenPaths:['Zebra.md']}));
  f.click(end);await f.settle();assert.equal(f.writes.length,1);
  assert.match(f.notices.at(-1),/列表已变化/);
  f.click(f.row('Alpha.md').querySelector('.bui-page-more'));await f.menuAction('指定位置…');
  f.click(f.modals.at(-1).contentEl.querySelector('.bui-order-ends button:last-child'));await f.settle();
  assert.equal(f.sidebar.settings.order['/'].at(-1),'Alpha.md');
  const undo=f.notices.at(-1).querySelector('button');
  await f.sidebar.update(s=>({...s,order:{...s.order,'/':['Home','Slot 099.md']}}));
  f.click(undo);await f.settle();
  assert.deepEqual(f.sidebar.settings.order['/'],['Home','Slot 099.md']);assert.match(f.notices.at(-1),/最新顺序/);
 }finally{f.close();}
});

test('phone pinned order picker only changes pin order, even between different folders',async()=>{
 const pins=['Zebra.md','Home/Child.md','Home','Alpha.md'];
 const f=await phone({favorites:pins,sort:'name'});
 try{
  f.click(f.doc.querySelector('.bui-page-favorite[data-id="Alpha.md"] .bui-page-more'));
  await f.menuAction('指定位置…');
  const sheet=f.modals.at(-1).contentEl;
  f.click(sheet.querySelector('.bui-order-ends button:first-child'));await f.settle();
  assert.deepEqual(f.sidebar.settings.favorites,['Alpha.md',...pins.slice(0,-1)]);
  assert.deepEqual(f.sidebar.settings.order,{});assert.equal(f.sidebar.sort,'name');
  f.click(f.notices.at(-1).querySelector('button'));await f.settle();
  assert.deepEqual(f.sidebar.settings.favorites,pins);
  assert.deepEqual(f.opens,[]);assert.deepEqual(f.created,[]);
 }finally{f.close();}
});
