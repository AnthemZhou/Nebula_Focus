const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {JSDOM}=require('jsdom');
const {buildSync}=require('esbuild');

test('formula links are local label text until rendered, with distinct activation and edit targets',()=>{
  const dom=new JSDOM('<main></main>'),doc=dom.window.document,proto=dom.window.HTMLElement.prototype;
  proto.createEl=function(tag,{text,cls,attr}={}){const el=doc.createElement(tag);if(cls)el.className=cls;
    for(const [key,value] of Object.entries(attr||{}))el.setAttribute(key,value);
    if(text)el.textContent=text;this.append(el);return el;};
  proto.createSpan=function(opts){return this.createEl('span',opts);};
  proto.setText=function(text){this.textContent=text;};
  proto.empty=function(){this.replaceChildren();};
  const m={exports:{}},code=buildSync({stdin:{contents:'export * from "./src/notion-formula";export * from "./src/notion-text-style";',
    loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,format:'cjs',platform:'node'}).outputFiles[0].text;
  new Function('module','exports',code)(m,m.exports);
  const {parseFormula,evaluateFormula,ruleTrigger,hasRuleLink}=m.exports;
  const make=(url,rich=true)=>evaluateFormula(parseFormula('style(link("<Go>",prop("Link")),"green") + "!"',true),()=>url,undefined,rich);
  const host=doc.querySelector('main');
  assert.equal(make('https://example.test',false),'<Go>!');
  for(const link of ['javascript:alert(1)','data:text/html,test','file:///doc','obsidian://open','https://user@server/',
    'mailto:x@example.test?body=secret','//example.test','https://example.test\na','tel:0*20#','about:blank']){
    assert.equal(hasRuleLink(make(link)),false);
  }
  for(const link of ['https://example.test/a','tel:+123456789','mailto:user@example.test']) {
    host.replaceChildren();
    const {element,button}=ruleTrigger(host,make(link),'Edit');
    const target=element.querySelector('a');
    assert.equal(target.getAttribute('href'),link);
    assert.equal(target.textContent,'<Go>');assert.equal(target.childElementCount,0);
    assert.ok(target.classList.contains('bui-notion-green'));assert.ok(target.relList.contains('noreferrer'));
    assert.equal(target.closest('button'),null);
    let edits=0,opened=0;button.onclick=()=>edits++;host.onclick=()=>opened++;
    target.addEventListener('click',e=>e.preventDefault());
    target.click();assert.equal(edits,0);assert.equal(opened,0);
    button.click();assert.equal(edits,1);
  }
  dom.window.close();
});

test('Bases calculates read-only cells from related notes when inputs change',async()=>{
  const dom=new JSDOM('<main></main>');
  const doc=dom.window.document;
  const proto=dom.window.HTMLElement.prototype;
  proto.createEl=function(tag,opts){const child=doc.createElement(tag);child.textContent=opts.text;this.append(child);return child;};
  proto.setText=function(text){this.textContent=text;};
  const events=new EventEmitter();
  const account={path:'Demo/A.md'}, payment={path:'Demo/P.md'}, rules={path:'Demo/nebula-notion-rules.json',name:'nebula-notion-rules.json'};
  const properties=new Map([[account,{nf_source_collection:'accounts',payments:['[[P]]'],total:999}],
    [payment,{nf_source_collection:'payments',amount:4}]]);
  const sources={accounts:{properties:{payments:{type:'relation',relation:{data_source_id:'payments'}},
    total:{type:'rollup',rollup:{function:'sum',relation_property_name:'payments',rollup_property_name:'amount'}}}},
    payments:{properties:{amount:{type:'number'}}}};
  const on=(name,fn)=>{events.on(name,fn);return ()=>events.off(name,fn);};
  const app={vault:{on,getFileByPath:path=>path===rules.path?rules:null,cachedRead:async()=>JSON.stringify({version:1,sources}),getMarkdownFiles:()=>[...properties.keys()]},
    metadataCache:{on,getFileCache:f=>({frontmatter:properties.get(f)}),getFirstLinkpathDest:()=>payment}};
  class BasesView {constructor(){this.app=app;this.cleanup=[];}register(f){this.cleanup.push(f);}registerEvent(f){this.register(f);}}
  const m={exports:{}};
  const code=buildSync({entryPoints:['src/notion-rule-table.ts'],bundle:true,write:false,format:'cjs',platform:'node',external:['obsidian']}).outputFiles[0].text;
  new Function('module','exports','require',code)(m,m.exports,()=>({BasesView,Modal:class {},debounce(fn){fn.cancel=()=>{};return fn;}}));
  let view;
  const host=doc.querySelector('main');
  m.exports.registerRuleTable({registerBasesView(_type,{factory}){view=factory({},host);}});
  assert.ok(host.textContent.length,'the inline embed must be visible before Bases will query it');
  const entry={file:account,getValue:()=>{throw Error('snapshot must not be used');}};
  const profile={titleColumn:'file.name', titleProperty:'Name', tags:{}, wrap:true,attachments:[],columnWrap:{'note.total':false}};
  view.config={get:key=>key==='nebulaTable'?profile:undefined,getDisplayName:()=> 'Total'};
  view.data={data:[entry],groupedData:[{entries:[entry],hasKey:()=>false}],properties:['note.total']};
  view.onload();view.onDataUpdated();await new Promise(setImmediate);
  assert.equal(host.querySelector('td').textContent,'4');
  assert.equal(host.querySelector('td').dataset.buiCellWrap,'false');
  properties.get(payment).amount=7;events.emit('changed',payment);await new Promise(setImmediate);
  assert.equal(host.querySelector('td').textContent,'7');
  assert.equal(properties.get(account).total,999);
  assert.equal(host.querySelector('input,[contenteditable]'),null);
  view.onunload();view.cleanup.forEach(f=>f());dom.window.close();
});
