const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {buildSync} = require('esbuild');

const code = buildSync({entryPoints: ['src/assistant-settings-viewport.ts'], bundle: true,
  write: false, platform: 'node', format: 'cjs'}).outputFiles[0].text;
const mod = {exports: {}};
new Function('module', 'exports', code)(mod, mod.exports);

function fixture(useViewport) {
  const dom = new JSDOM('<body class="is-phone"><div class="modal-container"><div class="modal bui-ai-settings"><div class="modal-content"><input type="text"><input type="password"><button class="mod-cta">保存</button></div></div></div>');
  const win = dom.window, doc = win.document;
  const [model,key] = doc.querySelectorAll('input');
  const layer = doc.querySelector('.modal-container'), content = doc.querySelector('.modal-content');
  const viewport = new win.EventTarget();
  if (useViewport) win.visualViewport = viewport;
  let observer, height = 800;
  win.innerHeight = 956;
  win.ResizeObserver = class {
    constructor(fn) {observer = fn;}
    observe(el) {assert.equal(el, content);}
    disconnect() {observer = undefined;}
  };
  const rect = (top,size) => ({top, bottom:top+size, height:size});
  content.getBoundingClientRect = () => rect(110,height);
  key.getBoundingClientRect = () => rect(740-content.scrollTop,44);
  model.getBoundingClientRect = () => rect(275-content.scrollTop,44);
  doc.querySelector('button').getBoundingClientRect = () => rect(824-content.scrollTop,44);
  const cleanup = mod.exports.fitAssistantSettings(content);
  return {win,doc,model,key,layer,content,viewport,cleanup,
    resize(h) {height=h; observer();},
    pending() {return !!observer;}};
}

test('phone settings follow a CSS-only keyboard resize and leave native selection and scrolling alone',()=>{
  const f=fixture(false);
  try {
    const {key,content,doc,model}=f;
    key.focus(); key.value='example'; key.setSelectionRange(1,4);
    assert.equal(content.scrollTop,0);
    f.resize(480);
    assert.equal(key.getBoundingClientRect().bottom,110+480-96);
    assert.equal(doc.activeElement,key);
    assert.deepEqual([key.selectionStart,key.selectionEnd],[1,4]);
    assert.equal(key.getAttribute('autocorrect'),'off');
    assert.equal(doc.documentElement.scrollTop,0);
    const top = content.scrollTop;
    f.resize(480); assert.equal(content.scrollTop,top);
    content.scrollTop-=10;
    content.dispatchEvent(new f.win.Event('scroll'));
    assert.equal(content.scrollTop,top-10);
    model.focus();
    assert.equal(model.getBoundingClientRect().top,110+72);
    f.resize(112); key.focus();
    assert.ok(key.getBoundingClientRect().top>=110 && key.getBoundingClientRect().bottom<=222);
  } finally {f.cleanup(); f.win.close();}
});

test('visual keyboard inset accounts for viewport panning, clears on dismiss and stops on close',()=>{
  const f=fixture(true);
  try {
    const {viewport,win,layer,key}=f;
    const inset = side => layer.style.getPropertyValue('--bui-settings-'+side);
    key.focus();
    Object.assign(viewport,{height:596,offsetTop:30});
    viewport.dispatchEvent(new win.Event('resize'));
    assert.equal(inset('top'),'30px');
    assert.equal(inset('bottom'),'330px');
    viewport.offsetTop=60; viewport.dispatchEvent(new win.Event('scroll'));
    assert.equal(inset('bottom'),'300px');
    Object.assign(viewport,{height:956,offsetTop:0});
    win.dispatchEvent(new win.Event('resize'));
    assert.equal(inset('bottom'),'0px');
    f.cleanup();
    viewport.dispatchEvent(new win.Event('resize'));
    win.dispatchEvent(new win.Event('resize'));
    f.content.scrollTop = 500;
    f.model.focus();
    assert.equal(f.content.scrollTop,500);
    assert.equal(inset('bottom'),'');
    assert.equal(inset('top'),'');
    assert.equal(f.pending(),false);
  } finally {f.win.close();}
});
