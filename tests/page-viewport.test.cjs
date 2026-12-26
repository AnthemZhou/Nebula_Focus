const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./page-sidebar-fixture.cjs');

const path = n => 'Home/Note ' + String(n).padStart(4,'0') + '.md';
function library(f,count=1122) {
  const File = f.find('Alpha.md').constructor, folder = f.find('Home');
  folder.children = Array.from({length:count},(_,i)=>{
    const file = new File(path(i+1)); file.parent = folder; return file;
  });
}
function watch(f) {
  const observers=[];
  f.win.IntersectionObserver = class {
    constructor(notify,options) {this.options = options; this.notify = notify; this.targets = []; observers.push(this);}
    observe(element) {this.targets.push(element);}
    disconnect() {this.stopped = true;}
    update(...states) {
      this.notify(states.map(([index,enter])=>({target:this.targets[index],isIntersecting:enter})));
    }
  };
  return observers;
}

test('an active record near the end of a long branch loads immediately without writing or drawing its siblings',async()=>{
  for (const mobile of [true,false]){
    const f=fixture(undefined,true,{mobile});
    try{
      library(f);
      const observers = watch(f);
      f.setActive(path(1122));
      await f.view.onOpen();
      const observer = observers.at(-1);
      assert.equal(observer.options.root, f.doc.querySelector('.bui-pages-scroll'));
      assert.equal(f.row('Home').getAttribute('aria-expanded'),'true');
      const row = f.row(path(1122));
      assert.equal(row.getAttribute('aria-selected'),'true');
      assert.equal(row.getAttribute('aria-posinset'),'1122');
      assert.equal(row.getAttribute('aria-setsize'),'1122');
      assert.equal(row.tabIndex,0);
      assert.equal(f.row(path(400)),undefined);
      assert.ok(f.doc.querySelectorAll('.bui-page-row').length<75);
      observer.update([0,false],[34,true],[35,true]);
      assert.equal(f.row(path(1)),undefined);
      assert.ok(f.row(path(1120)));
      const previous=observers.length;
      f.setActive(path(345));
      f.view.syncActivePage();
      assert.ok(f.row(path(345)).classList.contains('is-active'));
      assert.equal(row.getAttribute('aria-selected'),'false');
      assert.equal(f.doc.querySelectorAll('.bui-page-row[tabindex="0"]').length,1);
      assert.equal(observers.length,previous,'navigation within the same directory reuses its tree');
      assert.deepEqual(f.writes,[]);assert.deepEqual(f.reads,[]);
    }finally {f.close();}
  }
});

test('keyboard navigation mounts a missing range, retains focus and restores icons after scrolling',async()=>{
  const f=fixture({expanded:['Home'],favorites:[path(96)]});
  try{
    library(f,160);
    const observers=watch(f);await f.view.onOpen();
    const watcher=observers.at(-1);
    const next=n=>f.key(f.row(path(n)),'ArrowDown');
    f.row(path(32)).focus();next(32);
    assert.equal(f.doc.activeElement,f.row(path(33)));
    watcher.update([1,false],[2,true]);
    assert.equal(f.doc.activeElement,f.row(path(33)));
    assert.equal(f.view.pageIcons.get(path(96)).length,2);
    watcher.update([2,false]);
    assert.equal(f.view.pageIcons.get(path(96)).length,1);
    watcher.update([2,true]);
    assert.equal(f.view.pageIcons.get(path(96)).length,2);
    f.key(f.row(path(33)),'ArrowLeft');assert.equal(f.doc.activeElement,f.row('Home'));
    f.key(f.row('Home'),'End');
    assert.equal(f.doc.activeElement,f.row('Zebra.md'));
    f.key(f.doc.activeElement,'ArrowUp');f.key(f.doc.activeElement,'ArrowUp');
    assert.equal(f.doc.activeElement,f.row(path(160)));
    f.key(f.doc.activeElement,'Home');assert.equal(f.doc.activeElement,f.row('Home'));
    f.key(f.row('Home'),'ArrowLeft');await f.settle();
    assert.equal(watcher.stopped,true);
    watcher.update([2,true],[3,true]);
    assert.equal(f.row(path(96)),undefined);
    assert.equal(f.view.pageIcons.get(path(96)).length,1);
    assert.equal(f.doc.querySelectorAll('.bui-pages-block').length,0);
  }finally {f.close();}
});

test('changing the size of a loaded block above the reader preserves scroll and handles delayed observer deliveries',async()=>{
  const f=fixture({expanded:['Home']});
  try {
    library(f,128);
    const observers=watch(f);await f.view.onOpen();
    const watcher=observers.at(-1);
    const scroller=watcher.options.root;
    scroller.getBoundingClientRect=()=>({top:80,height:420,bottom:500});
    scroller.scrollTop = 3000;
    const block=watcher.targets[1];
    block.getBoundingClientRect=()=>({bottom:60,height:block.classList.contains('is-spacer')?960:1088});
    watcher.update([1,true]);
    assert.equal(scroller.scrollTop,3128);
    watcher.update([1,false]);
    assert.equal(block.style.getPropertyValue('--bui-pages-size'),'1088px');
    watcher.update([1,true],[1,false]);
    assert.equal(block.querySelector('.bui-page-row'),null);
    watcher.update([1,true]);
    assert.equal(block.querySelectorAll('.bui-page-row').length,32);
    await f.view.onClose();
    watcher.update([2,true]);
    assert.ok(watcher.stopped);assert.equal(f.doc.querySelector('.bui-page-row'),null);
    await f.view.onOpen();assert.ok(f.row('Home'));assert.ok(f.row(path(1)));
  }finally {f.close();}
});

test('with no visibility observer explicit controls can reach all blocks and do not open files unexpectedly',async()=>{
  const f=fixture({expanded:['Home']});
  try {
    library(f,180);await f.view.onOpen();
    assert.equal(f.row(path(170)),undefined);
    f.click([...f.doc.querySelectorAll('.bui-pages-show-block')].at(-1));
    assert.ok(f.row(path(170)));
    assert.equal(f.doc.activeElement,f.row(path(161)));
    assert.deepEqual(f.opens,[]);
    f.key(f.row(path(170)),'Enter');await f.settle();
    assert.deepEqual(f.opens,[{path:path(170),mode:false}]);
  }finally {f.close();}
});
