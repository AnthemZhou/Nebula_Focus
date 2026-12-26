const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {buildSync} = require('esbuild');
const code = buildSync({entryPoints:['src/mobile-sheet.ts'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
const sheet = {exports:{}};
new Function('module','exports',code)(sheet,sheet.exports);
const {sheetInsets,fieldOffset,fitMobileSheet} = sheet.exports;

test('visual viewport uses the remaining visible height including a panned keyboard', () => {
  assert.deepEqual(sheetInsets(844,{height:484,offsetTop:0}),{top:0,bottom:360});
  assert.deepEqual(sheetInsets(844,{height:484,offsetTop:60}),{top:60,bottom:300});
  assert.deepEqual(sheetInsets(844,{height:0,offsetTop:30}),{top:0,bottom:0});
  assert.deepEqual(sheetInsets(844,{height:844,offsetTop:-20}),{top:0,bottom:0});
  assert.deepEqual(sheetInsets(484,null),{top:0,bottom:0});
});

test('only scroll when needed and never jump between the ends of a tall editor', () => {
  assert.equal(fieldOffset(50,250,90,135),0);
  assert.equal(fieldOffset(50,250,220,265),29);
  assert.equal(fieldOffset(50,250,10,58),-54);
  assert.equal(fieldOffset(50,70,10,93),0);
  assert.equal(fieldOffset(50,70,90,140),40);
  assert.equal(fieldOffset(50,90,45,85),-5);
});

function harness(cls='is-phone',viewport=true) {
  const dom=new JSDOM('<body class="'+cls+'"><main><div class="modal-container"><div class="modal"><section><input><div class="modal-button-container" style="position:sticky"></div></section></div></div></main>');
  const win=dom.window,doc=win.document,layer=doc.querySelector('.modal-container'),content=doc.querySelector('section');
  const field=doc.querySelector('input'), actions=doc.querySelector('.modal-button-container');
  doc.querySelector('main').scrollTop=53;
  const sizes={height:812,bottom:744,fieldTop:655};
  win.innerHeight=812;
  Object.defineProperty(layer,'clientHeight',{get:()=>sizes.height});
  field.getBoundingClientRect=()=>({top:sizes.fieldTop-content.scrollTop,bottom:sizes.fieldTop+44-content.scrollTop});
  content.getBoundingClientRect=()=>({top:100,bottom:sizes.bottom});
  actions.getBoundingClientRect=()=>({top:sizes.bottom-64,bottom:sizes.bottom});
  const vp=Object.assign(new win.EventTarget(),{height:812,offsetTop:0});
  if(viewport) win.visualViewport=vp;
  const watching=new Set();
  let notify;
  win.ResizeObserver=class {
    constructor(callback){notify=callback;}
    observe(element){watching.add(element);}
    disconnect(){watching.clear();}
  };
  return {win,doc,field,layer,content,sizes,vp,watching,notify:()=>notify()};
}

test('focused fields stay above the action row without remounting an input or scrolling the page', () => {
  const f=harness();
  try {
    const stop=fitMobileSheet(f.content);
    f.field.value='输入草稿';f.field.focus();f.field.setSelectionRange(1,3);
    assert.equal(f.content.scrollTop,33);
    f.sizes.bottom=370;
    f.vp.height=440;f.vp.offsetTop=15;
    f.vp.dispatchEvent(new f.win.Event('resize'));
    assert.equal(f.layer.style.getPropertyValue('--bui-sheet-bottom'),'357px');
    assert.equal(f.layer.style.getPropertyValue('--bui-sheet-top'),'15px');
    assert.equal(f.field.getBoundingClientRect().bottom,292);
    f.notify();f.notify();
    assert.equal(f.content.scrollTop,407);
    assert.equal(f.doc.activeElement,f.field);
    assert.deepEqual([f.field.selectionStart,f.field.selectionEnd],[1,3]);
    assert.equal(f.doc.querySelector('main').scrollTop,53);
    stop();stop();
    assert.equal(f.watching.size,0);
    f.vp.dispatchEvent(new f.win.Event('scroll'));f.notify();
    assert.equal(f.layer.style.getPropertyValue('--bui-sheet-bottom'),'');
    assert.equal(f.layer.className,'modal-container');
  } finally {f.win.close();}
});

test('CSS-only keyboard, rotation and search do not reset the current list position', () => {
  const f=harness('is-mobile is-phone',false);
  try {
    const stop=fitMobileSheet(f.content,'search');
    f.field.focus();f.content.scrollTop=180;
    f.layer.style.paddingBottom='450px';f.notify();
    assert.ok(f.layer.classList.contains('bui-sheet-short'));
    f.layer.style.paddingBottom='620px';f.notify();
    assert.ok(f.layer.classList.contains('bui-sheet-landscape'));
    assert.equal(f.content.scrollTop,180);
    f.layer.style.paddingBottom='22px';f.win.dispatchEvent(new f.win.Event('resize'));
    assert.equal(f.layer.classList.contains('bui-sheet-short'),false);
    assert.equal(f.layer.classList.contains('bui-sheet-landscape'),false);
    stop();
  } finally {f.win.close();}
});

test('desktop forms stay native, and observers are optional on older mobile shells', () => {
  for(const cls of ['is-desktop','is-mobile']) {
    const f=harness(cls);
    try {
      f.win.ResizeObserver=undefined;
      const stop=fitMobileSheet(f.content);
      f.vp.height=390;f.vp.dispatchEvent(new f.win.Event('resize'));
      assert.equal(f.layer.classList.contains('bui-input-frame'),cls==='is-mobile');
      stop();
    } finally {f.win.close();}
  }
});
