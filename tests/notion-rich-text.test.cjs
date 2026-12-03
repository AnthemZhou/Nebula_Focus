const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {buildSync} = require('esbuild');
const compiled = buildSync({entryPoints:['src/notion-rich-text.ts'],bundle:true,write:false,platform:'node',format:'cjs'});
const mod = {exports:{}};
new Function('module','exports',compiled.outputFiles[0].text)(mod,mod.exports);
const {completedTextSlices, NativeRichText} = mod.exports;
const sample = {还缺什么:'已验票，等待付款',已办说明:'已验票',nf_rich_text:{
  还缺什么:[{text:'已验',color:'gray'},{text:'票',color:'gray'},{text:'，等待付款',color:'default'}],
}};

test('completed text matches source runs and locally edited helper exactly',()=>{
  const slices = overrides => completedTextSlices({...sample,...overrides},'还缺什么');
  assert.deepEqual(slices({}),[{start:0,end:3}]);
  assert.deepEqual(slices({已办说明:'验票'}),[]);
  assert.deepEqual(slices({已办说明:'已验票 '}),[]);
  assert.deepEqual(slices({还缺什么:'等待付款，已验票'}),[{start:5,end:8}]);
  assert.deepEqual(slices({还缺什么:'已验票，已验票'}),[]);
  assert.deepEqual(slices({已办说明:''}),[]);
  assert.deepEqual(slices({nf_rich_text:undefined,还缺什么:'附件齐全；待回签',已办说明:'附件齐全'}),[{start:0,end:4}]);
  const props={处理摘要:'第一段与第二段',nf_rich_text:{处理摘要:[
    {text:'第一段',color:'gray'},{text:'与',color:'default'},{text:'第二段',color:'gray'}]}};
  assert.deepEqual(completedTextSlices(props,'处理摘要'),[{start:0,end:3},{start:4,end:7}]);
  assert.deepEqual(completedTextSlices({...props,处理摘要:'已办结'},'处理摘要'),[]);
});

test('native editable DOM is preserved and highlights are removed when rows change or editing starts',()=>{
  const dom=new JSDOM('<div class="bases-table-cell"><div class="metadata-input-longtext" contenteditable="true">已验<span>票</span>，等待付款</div></div>');
  const {window:win}=dom, inner=win.document.querySelector('.bases-table-cell'), editor=inner.firstElementChild;
  win.CSS={highlights:new Map()};win.Highlight=Set;
  const mark=new NativeRichText(), key='nebula-focus-completed';
  const ranges=()=>[...win.CSS.highlights.get(key)??[]].map(r=>r.toString()).join('');
  const original=editor.innerHTML;
  try {
    mark.refresh(inner,sample,'还缺什么');mark.refresh(inner,sample,'还缺什么');
    assert.equal(ranges(),'已验票');assert.equal(editor.innerHTML,original);
    assert.equal(editor.getAttribute('contenteditable'),'true');
    editor.dispatchEvent(new win.Event('beforeinput',{bubbles:true}));assert.equal(ranges(),'');
    editor.textContent='等待付款，已验票';
    mark.refresh(inner,{...sample,还缺什么:editor.textContent},'还缺什么');assert.equal(ranges(),'已验票');
    mark.refresh(inner,{...sample,已办说明:'未确认',还缺什么:editor.textContent},'还缺什么');assert.equal(ranges(),'');
    mark.refresh(inner,{...sample,还缺什么:editor.textContent},'还缺什么');const replacement=editor.cloneNode(true);editor.replaceWith(replacement);
    mark.prune();assert.equal(ranges(),'');
    mark.refresh(inner,{...sample,还缺什么:replacement.textContent},'还缺什么');assert.equal(ranges(),'已验票');
    mark.clear();assert.equal(win.CSS.highlights.size,0);
  } finally {mark.clear();win.close();}
});
