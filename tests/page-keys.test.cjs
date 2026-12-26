const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./page-sidebar-fixture.cjs');

test('initial letters cycle, refine and wrap without changing the editor or intercepting shortcuts and composition',async()=>{
  const f=fixture();
  try {
    const File=f.find('Alpha.md').constructor;
    f.root.children.push(new File('Astra.md'),new File('【Project】工作.md'),new File('手册.md'));
    await f.view.onOpen();
    const focus=(id)=>f.row(id).focus();
    const press=(key,opts)=>f.key(f.doc.activeElement,key,opts);
    const current=()=>f.doc.activeElement.dataset.id;
    focus('Alpha.md');
    press('a');assert.equal(current(),'Astra.md');
    press('A');assert.equal(current(),'Alpha.md');
    press('s');assert.equal(current(),'Astra.md');
    press('手');assert.equal(current(),'手册.md');
    press('Ｐ');assert.equal(current(),'【Project】工作.md');
    press('a',{metaKey:true});press('z',{ctrlKey:true});press('a',{isComposing:true});
    assert.equal(current(),'【Project】工作.md');
    press('/',{isComposing:true});assert.equal(f.modals.length,0);
    press('/');assert.equal(f.modals.length,1);
    assert.equal(f.doc.activeElement.className,'bui-sidebar-search-input');
    assert.deepEqual(f.opens,[]);assert.deepEqual(f.writes,[]);
  }finally{f.close();}
});

test('page keys and typeahead reach unmounted rows and leave one keyboard tab stop',async()=>{
  const f=fixture({expanded:['Home']});
  try {
    const File=f.find('Alpha.md').constructor;
    const folder=f.find('Home');
    for(let i=1;i<=150;i++) folder.children.push(new File('Home/Example '+i+'.md'));
    folder.children.push(new File('Home/项目信息.md'));
    await f.view.onOpen();
    const scroll=f.doc.querySelector('.bui-pages-scroll');
    Object.defineProperty(scroll,'clientHeight',{value:360});
    const target=f.row('Home/Example 1.md');
    Object.defineProperty(target,'offsetHeight',{value:36});
    f.key(target,'PageDown');assert.equal(f.doc.activeElement.dataset.id,'Home/Example 10.md');
    f.key(f.doc.activeElement,'项');
    assert.equal(f.doc.activeElement.dataset.id,'Home/项目信息.md');
    assert.equal(f.doc.querySelectorAll('.bui-page-row[tabindex="0"]').length,1);
    assert.equal(f.doc.activeElement.getAttribute('aria-description'),'页面，Home');
    f.key(f.doc.activeElement,'Home');f.key(f.doc.activeElement,'PageUp');
    assert.equal(f.doc.activeElement.dataset.id,'Home');
    assert.deepEqual(f.opens,[]);assert.deepEqual(f.writes,[]);
  }finally{f.close();}
});
