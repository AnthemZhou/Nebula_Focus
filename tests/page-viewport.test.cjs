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

test('activity preserves the visible record after offscreen titles wrap or a leading result disappears',async()=>{
  for(const mobile of [false,true]){
    const f=fixture({expanded:['Home'],favorites:[path(902)]},true,{mobile});
    try{
      library(f);watch(f);
      await f.view.onOpen();
      f.view.mounted(path(902));
      const scroll=f.doc.querySelector('.bui-pages-scroll'),toggle=f.doc.querySelector('.bui-pages-activity-button');
      const box=(top,height)=>({top,height,bottom:top+height});
      let shifted=0;
      scroll.getBoundingClientRect=()=>box(40,200);
      const getBox=f.win.HTMLElement.prototype.getBoundingClientRect;
      f.win.HTMLElement.prototype.getBoundingClientRect=function(){
        if(this.classList.contains('bui-page-row')){
          const i=[901,902,903].findIndex(n=>this.dataset.id===path(n));
          if(i>=0) return box(40+36040+shifted+i*40-scroll.scrollTop,40);
        }
        if(this.classList.contains('bui-page-favorite'))return box(70-scroll.scrollTop,40);
        return getBox.call(this);
      };
      scroll.scrollTop=36058;f.click(toggle);await f.settle();
      assert.equal(scroll.scrollTop,0);
      scroll.scrollTop=430;
      const home=f.find('Home');
      home.children=home.children.filter(n=>n.path!==path(901));
      shifted=340;
      f.click(toggle);await f.settle();
      assert.equal(scroll.scrollTop,36398);
      assert.equal(f.row(path(902)).getBoundingClientRect().top,62,'the intact neighbor stays at the same on-screen position');
      f.click(toggle);await f.settle();
      assert.equal(scroll.scrollTop,430);
      f.failSave();f.click(toggle);await f.settle();
      assert.equal(scroll.scrollTop,430,'a rolled back sort restores its location too');
    }finally{f.close();}
  }
});

test('expanding a branch near the bottom shows children without scrolling the parent out of reach',async()=>{
  const f=fixture(undefined,true,{mobile:true});
  try {
    library(f,4);await f.view.onOpen();
    const scroll=f.doc.querySelector('.bui-pages-scroll');
    const box=(top,height)=>({top,height,bottom:top+height});
    scroll.getBoundingClientRect=()=>box(100,280);
    const getBox=f.win.HTMLElement.prototype.getBoundingClientRect;
    let start=340,height=36;
    f.win.HTMLElement.prototype.getBoundingClientRect=function(){
      if(this.classList.contains('bui-page-row')){
        const top=start-scroll.scrollTop;
        if(this.dataset.id==='Home')return box(top,36);
        const i=[1,2,3,4].findIndex(n=>this.dataset.id===path(n));
        if(i!==-1) return box(top+36+i*height,height);
      }
      return getBox.call(this);
    };
    const toggle=()=>f.click(f.row('Home').querySelector('.bui-page-disclosure'));
    toggle();assert.equal(scroll.scrollTop,74);assert.equal(f.row(path(2)).getBoundingClientRect().bottom,374);
    toggle();scroll.scrollTop=0;start=128;height=360;
    toggle();assert.equal(f.row('Home').getBoundingClientRect().top,104);
    toggle();scroll.scrollTop=0;start=200;height=34;
    toggle();assert.equal(scroll.scrollTop,0,'opening a folder with enough space never moves it');
    await f.settle();
    assert.deepEqual(f.opens,[]);
  }finally{f.close();}
});

test('mark the active ancestry without selecting its parents or retaining old branches',async()=>{
  const f=fixture();
  try {
    f.setActive('Home/Child.md');await f.view.onOpen();
    const parent=()=>f.row('Home').classList.contains('has-active-child');
    assert.ok(parent());
    f.click(f.row('Home').querySelector('.bui-page-disclosure'));await f.settle();
    assert.ok(parent());
    assert.equal(f.row('Home').getAttribute('aria-selected'),'false');
    f.setActive('Alpha.md');f.view.syncActivePage();
    assert.equal(parent(),false);
    f.setActive('Home/Child.md');f.view.syncActivePage();
    assert.ok(parent());assert.ok(f.row('Home/Child.md'));
    await f.sidebar.setSort('modified');await f.sidebar.groupActivity(true);
    assert.equal(parent(),false);
    await f.sidebar.groupActivity(false);assert.ok(parent());
  }finally{f.close();}
});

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

test('jumping to the second wrapped title of a distant block keeps it visible when the previous spacer crosses the viewport edge',async()=>{
  const f=fixture({expanded:['Home']},true,{mobile:true});
  try {
    library(f,1200); const observers=watch(f);await f.view.onOpen();
    const io=observers.at(-1),scroller=io.options.root;
    scroller.getBoundingClientRect=()=>({top:174,bottom:459,height:285});
    f.setActive(path(1122));f.view.syncActivePage();
    const target=f.row(path(1122));
    let y=247;
    target.getBoundingClientRect=()=>({top:y,height:65,bottom:y+65});
    const previous=io.targets[34];
    previous.getBoundingClientRect=()=>({bottom:182,height:previous.classList.contains('is-spacer')?1120:2080});
    scroller.scrollTop=40560;
    f.view.viewport.reveal(target);
    io.update([34,true],[35,true]);
    assert.equal(scroller.scrollTop,41520);
    // An unrelated manual scroll must not snap back to the prior target.
    y=1450;
    scroller.scrollTop=11000;
    const other=io.targets[9];
    other.getBoundingClientRect=()=>({bottom:182,height:other.classList.contains('is-spacer')?1120:2080});
    io.update([9,true]);
    assert.equal(scroller.scrollTop,11000);
  }finally {f.close();}
});
test('resize follows a visible jump through scroll clamping, releases on manual scroll and disconnects on close',async()=>{
  const f=fixture({expanded:['Home']},true,{mobile:true});
  try {
    let resize,closed=0;
    f.win.ResizeObserver=class {
      constructor(fn){resize=fn;}
      observe(){}
      disconnect(){closed++;}
    };
    library(f,160); const observers=watch(f);await f.view.onOpen();
    const scroller=observers.at(-1).options.root,target=f.row(path(4));
    let width=320,absolute=4075,content=4550;
    scroller.getBoundingClientRect=()=>({top:100,bottom:400,height:300,width});
    Object.defineProperty(scroller,'scrollHeight',{get:()=>content});
    target.getBoundingClientRect=()=>({top:100+absolute-scroller.scrollTop,bottom:155+absolute-scroller.scrollTop,height:55});
    scroller.scrollTop=4000;
    f.view.viewport.reveal(target);
    assert.equal(closed,1,'a new target releases the pending initial drawer selection');
    const scroll=y=>{scroller.scrollTop=y;scroller.dispatchEvent(new f.win.Event('scroll'));};
    width=480;absolute=3060;content=3600;scroll(3300);resize();
    assert.equal(scroller.scrollTop,2985);
    absolute=3985;content=4500;resize();
    assert.equal(scroller.scrollTop,3910);
    scroll(3860);absolute=4160;resize();
    assert.equal(scroller.scrollTop,4035);
    scroll(3000);width=350;resize();
    assert.equal(scroller.scrollTop,3000);
    assert.equal(closed,2,'manual scroll releases the revealed row');
    scroll(4000);f.view.viewport.reveal(target);
    await f.view.onClose();
    assert.equal(closed,4,'all three reveal observers and the pane sizing observer are disconnected');
    resize();assert.equal(scroller.scrollTop,4000);
  }finally{f.close();}
});
test('short drawer and desktop split move the original buttons without losing focus, activity selection or the reading position',async()=>{
  for(const mobile of [true,false]){
    const f=fixture({sort:'modified'},true,{mobile});
    try {
      let change,closed=false,calls=0;
      const q=s=>f.doc.querySelector(s);
      f.win.ResizeObserver=class {
        constructor(fn){this.fn=fn;}
        observe(root){if(root===f.view.contentEl) change=this.fn;}
        disconnect(){if(this.fn===change) closed=true;}
      };
      f.sidebar.openReminders=async()=>{calls++;};
      await f.view.onOpen();
      const reminders=q('.bui-pages-reminders'),header=q('.bui-pages-toolbar');
      const root=f.view.contentEl, list=q('.bui-pages-scroll'), groups=q('.bui-activity-layout');
      const height=h=>change([{target:root,contentRect:{height:h}}]);
      reminders.focus();
      q('.bui-pages-tree').getBoundingClientRect=()=>({top:(list.contains(groups)?60:10)-list.scrollTop});
      list.scrollTop=320;
      height(mobile?370:190);
      assert.equal(f.doc.activeElement,reminders);
      assert.equal(reminders.closest(mobile?'.bui-pages-mobile-footer':'.bui-pages-scroll')!==null,true);
      height(mobile?271:185);
      assert.equal(list.contains(groups),true);
      assert.equal(list.scrollTop,370);
      const dateButton=groups.lastElementChild;
      dateButton.focus();height(130);
      const more=q('.bui-pages-options');
      assert.equal(f.doc.activeElement,more);
      assert.equal(header.contains(more),true);
      f.click(more);await f.menuAction('按日期');await f.settle();
      assert.ok(f.sidebar.byDate);
      assert.equal(dateButton.getAttribute('aria-pressed'),'true');
      height(0);assert.equal(list.contains(groups),true);
      height(750);
      assert.ok(header.nextElementSibling.contains(reminders));
      assert.equal(list.contains(more),false);
      assert.ok(q('.bui-pages-navigator').contains(more));
      assert.equal(list.contains(groups),false);
      assert.equal(f.doc.querySelectorAll('.bui-pages-create').length,1);
      f.click(reminders);await f.settle();
      assert.equal(calls,1);
      await f.view.onClose();assert.ok(closed);
      height(100);assert.equal(root.children.length,0);
    }finally{f.close();}
  }
});

test('leaving a protected block releases it even if the observer never reports that range again',async()=>{
  const f=fixture({expanded:['Home']});
  try {
    library(f,1122);
    const observers=watch(f);f.setActive(path(75));
    await f.view.onOpen();
    const io=observers.at(-1);
    io.update([0,true],[2,false]);await f.settle();
    const original=f.row(path(75));
    original.focus();
    f.setActive(path(225));f.view.syncActivePage();await f.settle();
    assert.equal(original.isConnected,true,'keyboard focus is still protected');
    f.row(path(225)).focus();await f.settle();
    assert.equal(original.isConnected,false);
    assert.equal(f.view.pageIcons.has(path(75)),false);
    assert.equal(f.doc.activeElement,f.row(path(225)));
    f.doc.activeElement.blur();
    for (let i=260;i<1100;i+=35) {
      f.setActive(path(i));f.view.syncActivePage();await f.settle();
      assert.ok(f.row(path(i)));
      assert.ok(f.doc.querySelectorAll('.bui-page-row').length<75);
    }
    io.update([2,true]);
    assert.ok(f.row(path(75)));
    assert.equal(f.view.pageIcons.get(path(75)).length,1);
    f.view.render();await f.settle();
    assert.equal(io.stopped,true);
    assert.equal(f.doc.querySelectorAll('.bui-page-row.is-active').length,1);
  } finally {f.close();}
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

test('locating a row stops at a complete neighbor, with room for a wrapped parent and the mobile footer',async()=>{
  const f=fixture({expanded:['Home']},true,{mobile:true});
  try {
    library(f,7);
    await f.view.onOpen();
    const scroll=f.doc.querySelector('.bui-pages-scroll'),target=f.row(path(3));
    const box=(top,height)=>({top,height,bottom:top+height});
    scroll.getBoundingClientRect=()=>box(70,300);
    const place=(row,y,h)=>{row.getBoundingClientRect=()=>box(70+y-scroll.scrollTop,h);};
    place(target,580,36);place(f.row(path(2)),544,36);place(f.row(path(1)),508,36);place(f.row('Home'),440,68);
    f.view.viewport.show(target);
    assert.equal(scroll.scrollTop,508);
    assert.equal(f.row(path(1)).getBoundingClientRect().top,70);
    scroll.scrollTop=459;f.view.viewport.show(target);
    assert.equal(scroll.scrollTop,459,'no snap while the target is already visible');
    scroll.scrollTop=0;f.view.viewport.show(target,70+140);
    assert.equal(scroll.scrollTop,544,'only one row fits comfortably above the destination');
    scroll.scrollTop=0;f.view.viewport.show(f.row(path(1)),70+120);
    assert.equal(scroll.scrollTop,440,'keep the complete multi-line parent where possible');
    scroll.scrollTop=0;f.view.viewport.show(f.row(path(1)),70+80);
    assert.equal(scroll.scrollTop,508,'never hide a destination to show a partial parent');
  }finally{f.close();}
});

test('a file opened with a hidden mobile drawer is revealed once when measurable, using only the latest selection',async()=>{
 const f=fixture({expanded:['Home']},true,{mobile:true});
 try {
  const callbacks=[];
  f.win.ResizeObserver=class {constructor(cb){callbacks.push(cb);}observe(){}disconnect(){}};
  library(f,160);const observers=watch(f);await f.view.onOpen();
  const list=observers.at(-1).options.root,target=f.row(path(7));
  let height=0;
  list.getBoundingClientRect=()=>({top:80,bottom:80+height,height,width:320});
  target.getBoundingClientRect=()=>({top:80+920-list.scrollTop,bottom:80+960-list.scrollTop,height:height?40:0});
  f.view.viewport.show(f.row(path(1)));
  const old=callbacks.at(-1);
  f.view.viewport.show(target);
  const current=callbacks.at(-1);
  assert.notEqual(old,current);assert.equal(f.view.viewport.revealed,target);
  current();assert.equal(list.scrollTop,0);
  height=300;old();assert.equal(list.scrollTop,0);
  current();assert.equal(list.scrollTop,920);
  list.scrollTop=100;list.dispatchEvent(new f.win.Event('scroll'));current();
  assert.equal(list.scrollTop,100,'honours a later manual scroll');
  height=0;f.view.viewport.show(target);
  const delayed=callbacks.at(-1);
  await f.view.onClose();height=300;delayed();assert.equal(list.scrollTop,100);
 }finally{f.close();}
});
