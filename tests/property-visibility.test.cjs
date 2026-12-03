const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const {JSDOM} = require('jsdom');
const yaml = require('yaml');
const {readFileSync} = require('node:fs');
const code = buildSync({entryPoints:['src/property-visibility.ts'],bundle:true,platform:'node',format:'cjs',external:['obsidian'],write:false}).outputFiles[0].text;
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(){
  const dom=new JSDOM('<!doctype html><body>'),doc=dom.window.document,menus=[],notices=[];
  dom.window.HTMLElement.prototype.createEl=function(tag){const node=this.ownerDocument.createElement(tag);this.append(node);return node;};
  dom.window.HTMLElement.prototype.createDiv=function({cls}){const node=this.createEl('div');node.className=cls;return node;};
  class Menu {
    items=[];
    addItem(fn){const item={setTitle(title){this.title=title;return this;},setSection(){return this;},setIcon(){return this;},setChecked(v){this.checked=v;return this;},onClick(cb){this.click=cb;return this;},setSubmenu(){this.sub=new Menu();return this.sub;}};fn(item);this.items.push(item);return this;}
    showAtMouseEvent(){menus.push(this);return this;}showAtPosition(){menus.push(this);return this;}
  }
  const mod={exports:{}};new Function('require','module','exports',code)(name=>name==='obsidian'?{Menu,Notice:class{constructor(t){notices.push(t);}},parseYaml:yaml.parse}:require(name),mod,mod.exports);
  const files=new Map(),notes=new Map(),writes=[];
  function file(path,text='',fm={}){const f={path,extension:path.split('.').at(-1),text};files.set(path,f);notes.set(f,fm);return f;}
  const app={vault:{getFiles:()=>[...files.values()],getFileByPath:path=>files.get(path)||null,cachedRead:async f=>f.text,create:async(path,text)=>{assert(!files.has(path));writes.push(path);return file(path,text);},process:async(f,fn)=>{f.text=fn(f.text);writes.push(f.path);}},metadataCache:{getFileCache:f=>({frontmatter:notes.get(f)})},fileManager:{processFrontMatter:async(f,fn)=>{fn(notes.get(f));writes.push(f.path);}}};
  return {Menu,...mod.exports,app,doc,dom,menus,notices,file,files,notes,writes};
}
test('imported collection rules are shared; unrelated collections, inspector layouts and source records are preserved',async()=>{
  const f=fixture(),store=new f.VisibilityStore(f.app),a=f.file('Demo/Records/A/one.md','正文',{nf_source_collection:'A',金额:20}),b=f.file('Demo/Records/A/two.md','正文',{nf_source_collection:'A'}),c=f.file('Demo/Records/B/three.md','正文',{nf_source_collection:'B'});
  const existing={version:1,profiles:{A:{metrics:[{property:'Amount'}],tabs:[]}}};const config=f.file('Demo/nebula-record-layouts.json',JSON.stringify(existing));
  await Promise.all([store.save(a,'Amount','folded'),store.save(b,'Notes','hidden')]);assert.deepEqual((await store.scope(b)).values,{Amount:'folded',Notes:'hidden'});assert.deepEqual((await new f.VisibilityStore(f.app).scope(a)).values,{Amount:'folded',Notes:'hidden'});
  assert.deepEqual((await store.scope(c)).values,{});assert.deepEqual(JSON.parse(config.text).profiles,existing.profiles);assert.deepEqual(f.notes.get(a),{nf_source_collection:'A',金额:20});assert.equal(a.text,'正文');assert.deepEqual(f.writes,[config.path,config.path]);
  config.text='{invalid';store.invalidate(config.path);await assert.rejects(store.save(a,'Amount','hidden'),/布局配置无效/);assert.equal(config.text,'{invalid');
});
test('native Bases record folders share layout while standalone pages retain independent frontmatter and metrics',async()=>{
  const f=fixture(),store=new f.VisibilityStore(f.app);f.file('Bases/Tasks.base',JSON.stringify({filters:{and:['file.inFolder("Tasks")','file.ext == "md"']},views:[{name:'任务'}]}));
  const a=f.file('Tasks/one.md'),b=f.file('Tasks/sub/two.md'),solo=f.file('Notes/one.md','原文',{custom:0,nf_record_layout:{metrics:[{property:'A'}],tabs:[]}}),other=f.file('Notes/two.md');
  await store.save(a,'地点','hidden');assert.deepEqual((await store.scope(b)).values,{地点:'hidden'});assert(f.files.has('Tasks/nebula-record-layouts.json'));
  await store.save(solo,'A','folded');assert.deepEqual((await store.scope(solo)).values,{A:'folded'});assert.deepEqual((await store.scope(other)).values,{});assert.deepEqual(f.notes.get(solo),{custom:0,nf_record_layout:{metrics:[{property:'A'}],tabs:[],propertyVisibility:{A:'folded'}}});assert.equal(solo.text,'原文');
});
test('right click on a property name keeps the native menu, all three modes work, and hidden fields are recoverable',async()=>{
  const f=fixture(),file=f.file('note.md','正文',{Title:'测试',Amount:8});const style=f.doc.createElement('style');
  style.textContent=readFileSync('styles.css','utf8').split('\n').filter((_,i,lines)=>i>=lines.findIndex(l=>l.includes('data-bui-property-visibility'))).join('\n');f.doc.head.append(style);f.doc.body.className='bui-enabled';
  const node=f.doc.createElement('div');node.className='metadata-container';f.doc.body.append(node);
  node.innerHTML=['Title','Amount'].map(k=>`<div class="metadata-property" data-property-key="${k.toLowerCase()}"><div class="metadata-property-key"><span class="metadata-property-icon"></span><input class="metadata-property-key-input" value="${k}"></div><div class="metadata-property-value">value</div></div>`).join('');
  const controller=new f.PropertyVisibility(f.app,()=>controller.decorate(node,file));const uninstall=controller.installMenu();controller.decorate(node,file);await tick();
  const row=node.querySelector('[data-property-key="amount"]'),icon=row.querySelector('.metadata-property-icon');
  const nativeMenu=event=>{event.preventDefault();new f.Menu().addItem(x=>x.setTitle('属性类型')).showAtMouseEvent(event);};icon.addEventListener('contextmenu',nativeMenu);icon.addEventListener('click',nativeMenu);
  const clickMode=async(name)=>{row.querySelector('input').dispatchEvent(new f.dom.window.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));const menu=f.menus.at(-1);assert.deepEqual(menu.items.map(x=>x.title),['属性类型','属性是否可见']);const items=menu.items[1].sub.items;assert.deepEqual(items.map(x=>x.title),['始终显示','折叠时隐藏','始终隐藏']);items.find(x=>x.title===name).click();await tick();};
  await clickMode('折叠时隐藏');assert.equal(row.dataset.buiPropertyVisibility,'folded');assert.equal(f.dom.window.getComputedStyle(row).display,'none');
  const raw=f.doc.createElement('div');raw.className='metadata-property';raw.dataset.propertyKey='nf_record_layout';node.append(raw);assert.equal(f.dom.window.getComputedStyle(raw).display,'none');
  const toggle=node.querySelector('.bui-visibility-controls button');assert.equal(toggle.textContent,'其他 1 个属性');toggle.click();assert(node.classList.contains('bui-properties-expanded'));assert.notEqual(f.dom.window.getComputedStyle(row).display,'none');assert.equal(toggle.getAttribute('aria-expanded'),'true');
  await clickMode('始终隐藏');assert.equal(row.dataset.buiPropertyVisibility,'hidden');assert.equal(f.dom.window.getComputedStyle(row).display,'none');assert(toggle.hidden);const manager=[...node.querySelectorAll('button')].find(x=>x.textContent==='管理隐藏属性（1）');manager.click();f.menus.at(-1).items[0].click();f.menus.at(-1).items[0].click();await tick();assert.equal(row.dataset.buiPropertyVisibility,'shown');assert(manager.hidden);
  icon.dispatchEvent(new f.dom.window.MouseEvent('click',{bubbles:true,cancelable:true}));assert.equal(f.menus.at(-1).items[1].title,'属性是否可见');assert.equal(f.notes.get(file).Amount,8);uninstall();controller.clear();assert.equal(row.dataset.buiPropertyVisibility,undefined);assert(!node.querySelector('.bui-visibility-controls'));f.dom.window.close();
});
