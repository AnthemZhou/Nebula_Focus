const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./page-sidebar-fixture.cjs');

async function list() {
  const f = fixture();
  await f.view.onOpen();
  const scroll = f.doc.querySelector('.bui-pages-scroll'), row = f.row('Zebra.md');
  scroll.getBoundingClientRect = () => ({left:15,right:255,top:30,bottom:250,height:220});
  let y = 0, serial = 0, time = 0;
  const frames = new Map();
  Object.defineProperty(scroll,'scrollTop',{get:()=>y,set:v=>{y=Math.min(60,Math.max(0,v));}});
  f.win.requestAnimationFrame = cb => {frames.set(++serial,cb); return serial;};
  f.win.cancelAnimationFrame = id => frames.delete(id);
  const tick = () => {
    time += 16;
    for (const [id,cb] of [...frames]) {frames.delete(id); cb(time);}
  };
  const pointer = (type,top,x=50,id=3,kind='mouse') => {
    const event = new f.win.MouseEvent(type,{bubbles:true,cancelable:true,button:0,clientX:x,clientY:top});
    Object.defineProperties(event,{pointerId:{value:id},pointerType:{value:kind}});
    row.dispatchEvent(event); return event;
  };
  const end = f.row('Alpha.md');
  end.getBoundingClientRect = () => ({top:245,height:30});
  f.doc.elementFromPoint = () => y >= 40 ? end : f.doc.querySelector('.bui-pages-group');
  return {...f,scroll,source:row,tick,frames,pointer,end};
}

test('a held edge scrolls across headings, retargets and stops at the end without pointer events', async () => {
  const f = await list();
  try {
    f.pointer('pointerdown',110);
    for (let i=0; i<12; i++) f.pointer('pointermove',249);
    assert.equal(f.frames.size,1);
    f.tick(); const first = f.scroll.scrollTop;
    f.tick(); assert.ok(f.scroll.scrollTop > first && first > 0);
    for (let i=0; i<8; i++) f.tick();
    assert.equal(f.frames.size,0);
    assert.ok(f.end.classList.contains('drop-before'));
    f.pointer('pointerup',249); f.click(f.source); await f.settle();
    assert.deepEqual(f.writes.map(s=>s.order['/']),[['Zebra.md','Home','Alpha.md']]);
    assert.deepEqual(f.opens,[]);
    assert.equal(f.doc.querySelector('.drop-before,.is-dragging'),null);
  } finally {f.close();}
});

test('edge scrolling slows down towards the center and stops when leaving the sidebar', async () => {
  const f = await list();
  try {
    f.pointer('pointerdown',100); f.pointer('pointermove',249); f.tick();
    const fast = f.scroll.scrollTop;
    f.pointer('pointermove',216); f.tick();
    const slow = f.scroll.scrollTop - fast;
    assert.ok(0 < slow && slow < fast);
    f.pointer('pointermove',249,260); f.tick();
    assert.equal(f.frames.size,0);
    f.pointer('pointermove',31); f.tick();
    assert.ok(f.scroll.scrollTop < fast);
    f.pointer('pointermove',140); f.tick();
    assert.equal(f.frames.size,0);
  } finally {f.close();}
});

test('touch and unrelated pointers never hijack a scroll or a mouse drag, and all exits cancel animation', async () => {
  for (const exit of ['close','escape','blur','pointercancel','lostpointercapture']) {
    const f = await list();
    try {
      f.pointer('pointerdown',110,55,8,'touch');
      assert.equal(f.pointer('pointermove',249,55,8,'touch').defaultPrevented,false);
      assert.equal(f.frames.size,0);
      f.pointer('pointerdown',110); f.pointer('pointermove',249);
      f.pointer('pointercancel',249,55,20,'pen');
      assert.equal(f.frames.size,1);
      if (exit==='close') await f.view.onClose();
      else if (exit==='escape') f.key(f.source,'Escape');
      else if (exit==='blur') f.win.dispatchEvent(new f.win.Event('blur'));
      else f.pointer(exit,249);
      assert.equal(f.frames.size,0,exit);
      f.pointer('pointerup',249);
      assert.deepEqual(f.writes,[]);
    } finally {f.close();}
  }
});

test('reusing a closed sidebar only opens one menu per context click', async () => {
  const f = fixture();
  try {
    await f.view.onOpen(); await f.view.onClose(); await f.view.onOpen();
    f.view.contentEl.dispatchEvent(new f.win.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    assert.equal(f.menus.length,1);
  } finally {f.close();}
});
