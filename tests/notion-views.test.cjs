const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const {JSDOM}=require('jsdom');
const {parse,stringify}=require('yaml');

const code=buildSync({stdin:{contents:'export * from "./src/table-preview";export * from "./src/native-formula-cells";export * from "./src/notion-views";export * from "./src/notion-add-view";export * from "./src/notion-view-plan";export * from "./src/notion-templates";export * from "./src/notion-entry-target";export * from "./src/notion-quick-entry";export * from "./src/notion-new-base";export * from "./src/notion-view-model";export * from "./src/notion-card-actions";export {fitLegend} from "./src/notion-line-inspect";',
 resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'cjs',platform:'node',external:['obsidian']}).outputFiles[0].text;
function fixture(t,kind,values,layout={},opts={},mobile=false) {
 const dom=new JSDOM('<main></main>'),doc=dom.window.document,proto=dom.window.Element.prototype;
 t.after(()=>dom.window.close());
 proto.createEl=function(name,opt={}){
  const item=doc.createElement(name);this.append(item);
  if(opt.cls)item.className=opt.cls;
  if(opt.text!=null)item.textContent=opt.text;
  for(const [k,v] of Object.entries(opt.attr??{}))item.setAttribute(k,v);
  for(const k of ['type','value','placeholder'])if(k in opt)item[k]=opt[k];
  return item;
 };
 proto.createDiv=function(opt){return this.createEl('div',opt)};
 proto.createSvg=function(tag){const el=doc.createElementNS('http://www.w3.org/2000/svg',tag);this.append(el);return el;};
 proto.createSpan=function(opt){return this.createEl('span',opt)};
 dom.window.DocumentFragment.prototype.createSpan=function(opt){return proto.createEl.call(this,'span',opt);};
 proto.addClass=function(...names){this.classList.add(...names);};
 proto.removeClass=function(...names){this.classList.remove(...names);};
 proto.toggleClass=function(name,on){this.classList.toggle(name,on);};
 proto.setText=function(text){this.textContent=text;};
 proto.empty=function(){this.replaceChildren()};
 const host=doc.querySelector('main'),open=[],errors=[],menu=[],notices=[];
 const entries=values.map((props,i)=>({props:{nf_source_collection:'demo',...props},
  file:{path:'Examples/'+i+'.md',basename:'Name '+i,stat:{mtime:Date.now()}},getValue:()=>null}));
 const files=new Map(entries.map(e=>[e.file.path,e.file]));
 files.set('Image.jpg',{path:'Image.jpg'});
 const text=new Map(entries.map(e=>[e.file,'---\n'+stringify(e.props)+'---\n# Title\nLocal excerpt\n']));
 const listeners=new Set(),modals=[];
 const app={vault:{getName:()=>'Demo',getFileByPath:p=>files.get(p),getResourcePath:f=>'app://example/'+f.path,cachedRead:async f=>text.get(f),
  process:async(file,fn)=>text.set(file,fn(text.get(file)))},
  workspace:{containerEl:doc.body,getLeaf:()=>({openFile:async f=>open.push(f.path)})},
  metadataCache:{on:(_ev,cb)=>{listeners.add(cb);return cb;},offref:cb=>listeners.delete(cb),getFirstLinkpathDest:()=>null,getFileCache:f=>({frontmatter:entries.find(e=>e.file===f)?.props})}};
 class TFile {} class TFolder {}
 class BasesView {constructor(){this.app=app;}register(){}}
 class Modal {
  constructor(app){this.app=app;this.modalEl=doc.body.createDiv();this.titleEl=this.modalEl.createDiv();this.contentEl=this.modalEl.createDiv();this.keys={};this.scope={register:(_,k,fn)=>this.keys[k]=fn};}
  open(){modals.push(this);this.onOpen();}
  setTitle(s){this.titleEl.setText(s);}
  close(){this.onClose();this.modalEl.remove();}
 }
 class Menu {
  addItem(fn){let value={};this.setTitle=t=>{value.title=t;return this;};this.setIcon=()=>this;this.onClick=callback=>{value.callback=callback;return this;};fn(this);menu.push(value);}
  addSeparator(){}showAtMouseEvent(){}
 }
 const m={exports:{}};
 new Function('module','exports','require',code)(m,m.exports,k=>k==='obsidian'?{TFile,TFolder,BasesView,Modal,Menu,Platform:{isMobileApp:mobile},Notice:class{constructor(v){if (v?.nodeType===11) notices.push(v);else errors.push(v);}hide(){}},
  setIcon:(el,id)=>{el.dataset.icon=id;},getFrontMatterInfo:t=>({exists:true,frontmatter:t.split('---\n')[1],contentStart:t.indexOf('\n---\n')+5}),parseYaml:parse,stringifyYaml:stringify}:require(k));
 const settings={nebulaLayout:{kind,sourceView:'ref',...layout},nebulaTable:{titleProperty:'Name',titleColumn:'formula.Link'},
  nebulaRecords:{folder:'Examples',defaults:{nf_source_collection:'demo'},fields:{Stage:{type:'select',options:['Todo','Done','Later'],optionColors:{Todo:'blue',Done:'green'}},Name:{type:'text'}}},...opts};
 const reg={};
 const commands=[],events=new Set(),off=[];
 app.workspace.on=(name,fn)=>{const ref={name,fn};events.add(ref);return ref;};
 app.workspace.trigger=(name,...args)=>{for(const ref of [...events])if(ref.name===name)ref.fn(...args);};
 app.workspace.offref=ref=>events.delete(ref);
 app.vault.getAbstractFileByPath=p=>files.get(p);
 const options=new Map();
 const disable=()=>{for(const cb of off.splice(0).reverse())cb();};
 const enable=(read)=>m.exports.registerNotionViews({app,addCommand:c=>commands.push(c),registerEvent:ref=>off.push(()=>events.delete(ref)),register:cb=>off.push(cb),
  registerBasesView:(id,r)=>reg[id]=r},()=>({queueWrite:fn=>fn(),handle:payload=>app.handle(payload)}),read);
 const recolor=enable(key=>options.get(key));t.after(disable);
 assert.equal(Object.keys(reg).length,7);
 const View=reg['nebula-'+kind],view=View.factory({},host);
 view.config={name:'Local',get:k=>settings[k],set:(k,v)=>{settings[k]=v},getDisplayName:key=>key};
 view.data={data:entries,properties:['formula.Link','note.Stage','note.Cost']};
 view.onload();view.onDataUpdated();
 t.after(()=>view.onunload());
 assert.equal(host.querySelector('.nf-layout-error')?.textContent,undefined);
 return {host,open,errors,menu,notices,view,settings,entries,text,modals,listeners,app,files,commands,TFile,TFolder,f:m.exports,doc,View,options,recolor,events,enable,disable};
}
test('a retained Bases query adopts fresh code after re-enable and releases its dormant listener on close',t=>{
 const x=fixture(t,'board',[{Name:'Before',Stage:'Todo'}],{database:'Plan.base'});
 const tag=()=>x.host.querySelector('.nf-card-tag');
 assert.equal(tag().dataset.buiTone,'blue');
 x.disable();
 assert.equal(tag(),null);
 assert.equal(x.listeners.size,0);
 x.entries[0].props.Name='During';
 x.view.onDataUpdated();
 assert.doesNotMatch(x.host.textContent,/During/);
 x.enable(()=>({colors:{Todo:'purple'}}));
 assert.match(x.host.textContent,/During/);
 assert.equal(tag().dataset.buiTone,'purple');
 x.options.set(JSON.stringify(['Plan.base','Stage']),{colors:{Todo:'yellow'}});
 x.recolor();assert.equal(tag().dataset.buiTone,'purple');
 x.disable();x.enable(()=>({colors:{Todo:'green'}}));
 assert.equal(tag().dataset.buiTone,'green');
 x.disable();x.view.onunload();
 assert.equal(x.events.size,0);
 x.enable();assert.equal(tag(),null);
});
test('per-Base native tag preferences refresh the right layouts without mutating their shared schema',t=>{
 const x=fixture(t,'gallery',[{Name:'Test',Stage:'Done'}],{database:'Photos.base'});
 const tag=()=>x.host.querySelector('.nf-card-tag');
 const current=JSON.stringify(['Photos.base','Stage']),other=JSON.stringify(['Drafts.base','Stage']);
 assert.equal(tag().dataset.buiTone,'green');
 const first=tag();
 x.options.set(other,{colors:{Done:'orange'}});
 x.recolor(other);
 assert.equal(tag(),first);
 x.options.set(current,{colors:{Done:'purple'}});
 x.recolor(current);
 assert.equal(tag().dataset.buiTone,'purple');
 assert.equal(x.settings.nebulaRecords.fields.Stage.optionColors.Done,'green');
 x.options.set(current,{colors:{Done:'invalid'}});
 x.recolor();
 assert.equal(tag().dataset.buiTone,'green');
 x.view.config.query={file:{path:'Drafts.base'}};
 x.view.onDataUpdated();
 assert.equal(tag().dataset.buiTone,'orange');
 const last=tag();
 x.view.onunload();
 x.recolor();
 assert.equal(tag(),last);
});
test('gallery draws local covers and option colors, never fetches a remote URL, and keeps full titles',async t=>{
 const x=fixture(t,'gallery',[{Name:'An unusually long 中文 title',Stage:'Done',nf_cover:'[[Image.jpg]]',Cost:0},{Name:'Two',nf_cover:'https://example.test/remote.jpg'}],{cover:'page_cover',fit:'contain'});
 await new Promise(setImmediate);
 assert.equal(x.host.querySelectorAll('img').length,1);
 assert.equal(x.host.querySelector('img').getAttribute('src'),'app://example/Image.jpg');
 assert.equal(x.host.querySelector('.nf-card-tag').dataset.buiTone,'green');
 assert.equal(x.host.querySelector('.nf-card-value').textContent,'0');
 assert.match(x.host.querySelector('.is-excerpt').textContent,/Local excerpt/);
 const title=x.host.querySelector('.nf-card-title');assert.equal(title.textContent,'An unusually long 中文 title');
 title.click();assert.deepEqual(x.open,['Examples/0.md']);
 x.settings.nfPreview='none';x.view.onDataUpdated();assert.equal(x.host.querySelectorAll('img').length,0);
});
test('board preserves declared empty stages, supports menu moves and refuses overwriting stale changes',async t=>{
 const x=fixture(t,'board',[{Name:'Alpha',Stage:'Todo'},{Name:'Beta',Stage:'Done'}],{group:'Stage',hideEmpty:false});
 assert.equal(x.host.querySelectorAll('.nf-board-column').length,4);
 const first=x.host.querySelector('.nf-view-card');assert.ok(first.draggable);
 first.querySelector('.nf-card-more').click();
 await x.menu.find(i=>i.title==='移至 · Done').callback();
 const text=x.text.get(x.entries[0].file);assert.equal(parse(text.split('---\n')[1]).Stage,'Done');assert.match(text,/Local excerpt/);
 await x.menu.find(i=>i.title==='移至 · Later').callback();assert.equal(x.errors.length,1);assert.equal(x.text.get(x.entries[0].file),text);
 x.settings.nfEmptyColumns='hide';x.view.onDataUpdated();assert.equal(x.host.querySelectorAll('.nf-board-column').length,2);
});
test('read-only formulas and unknown targets never become writable through drag and drop',t=>{
 const x=fixture(t,'board',[{Stage:'Done'}],{group:'Stage'});
 const s=x.f.viewSettings(x.view.config,'board',[]);
 assert.throws(()=>x.f.movedValue(s,'Done','Done','Unknown'));
 s.fields.Stage.type='multi-select';
 assert.deepEqual(x.f.movedValue(s,['Done','Later'],'Done','Todo'),['Later','Todo']);
 s.fields.Stage.readOnly=true;
 assert.throws(()=>x.f.movedValue(s,['Done'],'Done','Todo'));
});
function phoneBoard(t,stage='Todo',many=false) {
 const options=['Todo','Done','In progress','待回复','Later','Ready','Review','测试',...(many?Array.from({length:80},(_,i)=>'Column '+i):[])];
 return fixture(t,'board',[{Name:'A',Stage:stage,Cost:5},{Name:'B',Stage:'Done'}],{database:'Example.base',group:'Stage',compact:true},
  {nebulaRecords:{folder:'Examples',defaults:{nf_source_collection:'demo'},fields:{
   Stage:{type:Array.isArray(stage)?'multi-select':'select',options,optionColors:{Done:'green'}},Cost:{type:'number'}
  }}},true);
}
test('mobile board sheet moves a card into a hidden empty column without starting an OS drag; undo restores the note',async t=>{
 const x=phoneBoard(t),first=x.entries[0].file,original=x.text.get(first);
 x.settings.nfEmptyColumns='hide';x.view.onDataUpdated();
 const card=x.host.querySelector('.nf-view-card');
 assert.equal(card.draggable,false);assert.equal(x.host.querySelector('.nf-board-column').ondrop,null);
 assert.equal(card.querySelector('.nf-card-tag'),null,'no repeated column label');
 assert.equal(card.querySelector('.nf-card-format').dataset.icon,'hash');
 card.querySelector('.nf-card-more').click();
 const el=x.modals[0].contentEl,input=el.querySelector('input');
 assert.equal(el.querySelector('[aria-current]').disabled,true);
 assert.equal(el.querySelector('[aria-label="移至 · Done"] .nf-card-tag').dataset.buiTone,'green');
 input.value='ｗｒｏｎｇ';input.oninput();assert.equal(el.querySelectorAll('.nf-group-option').length,0);
 input.value=' 待回 ';input.oninput();
 assert.equal(el.querySelectorAll('.nf-group-option').length,1);
 el.querySelector('.nf-group-option').click();await new Promise(setImmediate);
 assert.equal(parse(x.text.get(first).split('---\n')[1]).Stage,'待回复');
 assert.equal(x.open.length,0);assert.equal(x.errors.length,0);
 x.notices[0].querySelector('button').click();await new Promise(setImmediate);
 assert.equal(x.text.get(first),original);
});
test('jump shows only visible columns, preserves the surrounding note, and cannot write',async t=>{
 const x=phoneBoard(t),original=new Map(x.text);
 x.settings.nfEmptyColumns='hide';x.view.onDataUpdated();
 const columns=x.host.querySelectorAll('.nf-board-column');
 const root=x.host.querySelector('.nf-layout');
 root.scrollTop=320;x.host.scrollTop=44;
 Object.defineProperty(columns[1],'offsetLeft',{value:250});
 columns[0].querySelector('.nf-board-action').click();
 const el=x.modals[0].contentEl;
 assert.equal(el.querySelectorAll('.nf-group-option').length,2);
 assert.equal(el.querySelector('.nf-group-commands'),null);
 el.querySelector('[aria-label="切换到 · Done"]').click();
 assert.equal(root.scrollLeft,250);assert.equal(root.scrollTop,0);
 assert.equal(x.host.scrollTop,44);assert.equal(x.doc.activeElement,columns[1].querySelector('.nf-card-group'));
 assert.deepEqual(x.text,original);
});
test('large mobile lists page through candidates, normalize full-width searches and explicitly label a multi-tag clear',async t=>{
 const x=phoneBoard(t,['Todo','Review'],true),first=x.entries[0].file;
 const card=x.host.querySelector('.nf-view-card');
 assert.equal(card.querySelectorAll('.nf-card-tag').length,2,'other memberships remain visible');
 card.querySelector('.nf-card-more').click();
 const el=x.modals[0].contentEl,options=el.querySelector('.nf-group-options');
 assert.equal(options.querySelectorAll('.nf-group-option').length,60);
 options.lastChild.click();assert.equal(options.querySelectorAll('.nf-group-option').length,89);
 assert.ok(options.querySelector('[aria-label="清除全部分组 · 未分组"]'));
 const input=el.querySelector('input');
 input.value='ｃｏｌｕｍｎ ７９';input.oninput();
 assert.equal(options.querySelectorAll('.nf-group-option').length,1);
 options.firstChild.click();await new Promise(setImmediate);
 assert.deepEqual(parse(x.text.get(first).split('---\n')[1]).Stage,['Review','Column 79']);
});
test('mobile quick-add respects create permissions and never creates a row until the title is submitted',async t=>{
 const x=phoneBoard(t),calls=[];
 x.app.handle=async payload=>{calls.push(payload);return {ok:true,result:{}};};
 x.host.querySelector('[aria-label="在「Done」中新建条目"]').click();
 const el=x.modals[0].contentEl,field=el.querySelector('input');
 assert.equal(calls.length,0);
 field.value='Item';field.oninput();
 field.dispatchEvent(new x.doc.defaultView.KeyboardEvent('keydown',{key:'Enter',isComposing:true}));
 assert.equal(calls.length,0);
 el.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.equal(calls.length,1);assert.deepEqual(calls[0].properties,{Stage:'Done'});
 x.settings.nebulaAllowCreate=false;x.view.onDataUpdated();
 assert.equal(x.host.querySelector('[aria-label*="新建条目"]'),null);
});
test('unresolved original group leaves every row reachable, never invents properties',t=>{
 const x=fixture(t,'board',[{Name:'A'},{Name:'B'}],{originalGroupMissing:true});
 assert.equal(x.host.querySelectorAll('.nf-view-card').length,2);
 assert.equal(x.host.querySelector('.nf-view-card').draggable,false);
 assert.ok(x.host.querySelector('select[aria-label="按字段分组"]'));
});
test('independent mobile scroll offsets track named board columns after a redraw',t=>{
 const x=phoneBoard(t);
 const columns=()=>[...x.host.querySelectorAll('.nf-board-column')];
 const position=n=>x.host.querySelector('.nf-layout').scrollLeft=n;
 const proto=x.doc.defaultView.HTMLElement.prototype;
 Object.defineProperty(proto,'offsetLeft',{get(){return columns().indexOf(this)*250;}});
 columns()[0].scrollTop=421;columns()[1].scrollTop=14;position(248);
 x.settings.nebulaRecords.fields.Stage.options.unshift('New');
 x.view.onDataUpdated();
 assert.equal(columns()[1].scrollTop,421);assert.equal(columns()[2].scrollTop,14);
 assert.equal(x.host.querySelector('.nf-layout').scrollLeft,498);
});

function liveFixture(t,kind='gallery',initial={}) {
 const layout={database:'Sample.base',cover:'none',group:kind==='board'?'Label':undefined,x:'Name',y:'Total',series:'Label'};
 const x=fixture(t,kind,[{Name:'Series',Total:901,Label:'old',...initial},
  {Name:'A',nf_source_collection:'child',Parent:['[[Examples/0]]'],Unit:4,Selected:true},
  {Name:'B',nf_source_collection:'child',Parent:['[[Examples/0]]'],Unit:2}],layout);
 x.view.data.data=x.entries.slice(0,1);
 x.view.data.properties=['note.Total','note.Double','note.Label','note.Progress'];
 const owner={path:'nebula-notion-rules.json',name:'nebula-notion-rules.json'};
 x.files.set(owner.path,owner);x.app.vault.getMarkdownFiles=()=>x.entries.map(e=>e.file);
 const events={};
 x.app.vault.on=(type,fn)=>{const ref={type,fn};(events[type]??=new Set()).add(ref);return ref;};
 x.app.vault.offref=ref=>events[ref.type].delete(ref);
 const notify=(type,file)=>{for (const {fn} of events[type]??[]) fn(file);};
 const roll=(name,method)=>({type:'rollup',rollup:{function:method,relation_property_name:'Members',rollup_property_name:name}});
 const formula=expression=>({type:'formula',formula:{expression}});
 const sources={demo:{folder:'Examples',properties:{
  Name:{type:'title'},Members:{type:'relation',relation:{data_source_id:'child',dual_property:{synced_property_name:'Parent'}}},
  Total:roll('Unit','sum'),Progress:roll('Selected','percent_checked'),Double:formula('prop("Total") * 2'),
  Label:formula('style(if(prop("Double") > 10, "ready", "later"), "green")'),
 }},child:{folder:'Examples',properties:{Name:{type:'title'},Parent:{type:'relation',relation:{data_source_id:'demo'}},
  Unit:{type:'number'},Selected:{type:'checkbox'}}}};
 const update=()=>x.text.set(owner,JSON.stringify({version:1,autoRefresh:false,sources}));
 const refresh=async()=>{x.view.onDataUpdated();await new Promise(setImmediate);};
 update();
 return {...x,owner,sources,update,refresh,notify,events};
}
test('cards compute linked fields before display without writing through to snapshots, including a missing formula and percent',async t=>{
 const x=liveFixture(t);
 const before=[...x.text.entries()];
 await x.refresh();
 assert.deepEqual([...x.host.querySelectorAll('.nf-card-value')].map(el=>el.textContent),['6','12','ready','50%']);
 assert.equal(x.host.querySelector('.bui-notion-green').textContent,'ready');
 x.host.querySelector('.nf-card-title').click();await new Promise(setImmediate);
 const peek=x.modals[0].contentEl;
 assert.equal(peek.querySelector('[aria-label="编辑汇总 · Progress"]').textContent,'50%');
 assert.equal(peek.querySelector('[aria-label="编辑公式 · Double"]').textContent,'12');
 assert.deepEqual([...x.text.entries()],before);
 assert.equal(x.entries[0].props.Total,901);assert.equal(x.entries[0].props.Double,undefined);
});
test('a change outside the current query or to the rules refreshes groups and open previews with writeback off',async t=>{
 const x=liveFixture(t,'board');
 await x.refresh();
 const group=()=>x.host.querySelector('.nf-card-group .nf-card-tag').textContent;
 assert.equal(group(),'ready');
 x.host.querySelector('.nf-card-title').click();await new Promise(setImmediate);
 x.entries[1].props.Unit=0;
 for(const f of x.listeners) f(x.entries[1].file);
 await new Promise(r=>setTimeout(r,170));
 assert.equal(group(),'later');
 const peek=x.modals[0].contentEl;
 assert.equal(peek.querySelector('[aria-label="编辑汇总 · Total"]').textContent,'2');
 x.sources.demo.properties.Double.formula.expression='prop("Total") * 8';
 x.update();x.notify('modify',x.owner);await new Promise(r=>setTimeout(r,170));
 assert.equal(group(),'ready');
 assert.equal(peek.querySelector('[aria-label="编辑公式 · Double"]').textContent,'16');
 x.view.onunload();assert.equal(x.listeners.size,0);
 assert.ok(Object.values(x.events).every(set=>!set.size));
});
test('refreshing formula inputs respects IME composition, caret selection, unsaved drafts and conflicting schema edits',async t=>{
 const x=liveFixture(t);
 await x.refresh();x.host.querySelector('.nf-card-title').click();await new Promise(setImmediate);
 x.modals[0].contentEl.querySelector('[aria-label="编辑公式 · Double"]').click();await new Promise(setImmediate);
 const editor=x.modals[1],el=editor.contentEl,input=el.querySelector('textarea'),save=el.querySelector('.mod-cta');
 assert.equal(el.querySelector('output').value,'12');
 input.dispatchEvent(new x.doc.defaultView.CompositionEvent('compositionstart'));
 input.value='let(合, prop("Total"), 合 * 3)';input.oninput();input.setSelectionRange(4,5);
 assert.ok(save.disabled);assert.ok(el.querySelector('.is-composing'));
 x.entries[1].props.Unit=7;
 for (const fn of x.listeners) fn(x.entries[1].file);
 await new Promise(r=>setTimeout(r,165));
 assert.equal(el.querySelector('output').value,'12');
 input.dispatchEvent(new x.doc.defaultView.CompositionEvent('compositionend'));
 assert.equal(el.querySelector('output').value,'27');
 assert.equal(input.selectionStart,4);assert.equal(input.selectionEnd,5);assert.equal(save.disabled,false);
 x.sources.demo.properties.Double.formula.expression='0';x.update();x.notify('modify',x.owner);
 await new Promise(r=>setTimeout(r,165));
 assert.match(el.querySelector('output').value,/别处修改/);
 assert.equal(input.value,'let(合, prop("Total"), 合 * 3)');
 input.value='10';input.oninput();
 assert.ok(save.disabled);
 editor.close();x.view.onunload();assert.equal(x.listeners.size,0);
});
test('plot aggregates live numbers, never stale or partial rollups',async t=>{
 const x=liveFixture(t,'line');
 await x.refresh();
 assert.match(x.host.querySelector('.nf-plot-values').textContent,/ready 6/);
 x.entries[0].props.Members=['[[Missing]]'];
 await x.refresh();
 assert.ok(x.host.querySelector('.nf-view-caution'));
 assert.equal(x.host.querySelector('polyline'),null);
 assert.doesNotMatch(x.host.textContent,/901/);
});
function sampleRows(x,amount=1) {
 for(let i=0;i<amount;i++){
  const key=String(3000+i).padStart(32,'0'),file={path:'Examples/'+key+'.md',basename:key};
  x.files.set(file.path,file);
  if (!i) x.entries[2].props.Parent.push('[[Examples/'+key+']]');
  x.entries.push({file,props:{nf_source_collection:'demo',Name:i===1?'Series':('Other '+i),aliases:['Sample '+i],
   Members:i?[]:['[[Examples/2|B]]']}});
 }
}
test('switching a formula sample respects aliases and IME, preserves draft selection, never persists the preview row',async t=>{
 const x=liveFixture(t);
 sampleRows(x,84);
 const before=[...x.text];
 await x.refresh();x.host.querySelector('.nf-card-title').click();await new Promise(setImmediate);
 x.modals[0].contentEl.querySelector('[aria-label="编辑公式 · Double"]').click();await new Promise(setImmediate);
 const form=x.modals[1].contentEl,input=form.querySelector('textarea'),output=form.querySelector('output');
 input.value+=' + 3';input.oninput();input.setSelectionRange(3,5);
 assert.equal(output.textContent,'15');
 form.querySelector('.nf-preview-switch').click();
 const panel=x.modals[2].contentEl,search=panel.querySelector('input');
 const names=()=>[...panel.querySelectorAll('.nf-sample-row')].map(b=>b.textContent);
 assert.equal(names().length,40);
 assert.match(names()[0],/同名记录 1/);
 assert.match(names()[2],/同名记录 2/);
 assert.doesNotMatch(panel.textContent,/0000000000/);
 panel.querySelector('button:last-child').click();assert.equal(names().length,80);
 search.value='Ｓａｍｐｌｅ ０';search.oninput();
 assert.deepEqual(names(),['Other 0']);
 search.onkeydown({key:'Enter',isComposing:true});
 assert.ok(panel.isConnected);
 search.onkeydown({key:'Enter',isComposing:false,preventDefault(){}});
 assert.ok(!panel.isConnected);
 assert.equal(output.textContent,'7');
 assert.deepEqual([input.selectionStart,input.selectionEnd],[3,5]);
 assert.match(form.querySelector('.nf-preview-caption').textContent,/Other 0/);
 form.querySelector('.nf-preview-switch').click();
 const reopened=x.modals[3].contentEl;
 assert.equal(reopened.querySelector('[aria-current=true]').textContent,'Other 0');
 x.files.delete(x.entries[0].file.path);
 reopened.querySelectorAll('.nf-sample-row')[1].click();
 assert.match(reopened.textContent,/记录已改变/);
 assert.equal(output.textContent,'7');
 assert.deepEqual([...x.text],before);
});
async function inspectRollup(x,field='Total') {
 await x.refresh();
 x.host.querySelector('.nf-card-title').click();await new Promise(setImmediate);
 x.modals[0].contentEl.querySelector('[aria-label="编辑汇总 · '+field+'"]').click();
 await new Promise(setImmediate);
 const form=x.modals[1].contentEl;
 const detail=form.querySelector('details');
 assert.ok(detail,form.textContent);detail.open=true;detail.ontoggle();
 return form;
}
test('rollup sample changes keep method drafts, refresh the contributing rows and never show unrelated databases',async t=>{
 const x=liveFixture(t);
 sampleRows(x);
 const before=[...x.text];
 const form=await inspectRollup(x),method=form.querySelector('[aria-label="计算方式"]');
 method.value='average';method.onchange();
 assert.match(form.querySelector('output').textContent,/3/);
 form.querySelector('.nf-preview-switch').click();
 const panel=x.modals[2].contentEl;
 assert.equal(panel.querySelectorAll('.nf-sample-row').length,2);
 panel.querySelectorAll('.nf-sample-row')[1].click();
 assert.equal(method.value,'average');
 assert.equal(form.querySelector('output').textContent,'2');
 assert.equal(form.querySelector('.nf-source-count').textContent,'1 条');
 const detail=form.querySelector('details');detail.open=true;detail.ontoggle();
 assert.equal(form.querySelector('.nf-source-row').textContent,'B2');
 assert.deepEqual([...x.text],before);
});
test('rollup drill-down includes reverse-only links once, previews the right note and preserves the original editor',async t=>{
 const x=liveFixture(t,'gallery',{Members:['[[Examples/1|A]]','[[Examples/1|A]]']});
 const before=[...x.text.entries()];
 const form=await inspectRollup(x);
 assert.match(form.querySelector('output').textContent,/6/);
 assert.deepEqual([...form.querySelectorAll('.nf-source-row')].map(e=>e.textContent),['A4','B2']);
 const method=form.querySelector('[aria-label="计算方式"]');
 assert.equal([...method.options].filter(o=>o.textContent==='非空计数').length,1);
 form.querySelectorAll('.nf-source-row')[1].click();await new Promise(setImmediate);
 const target=x.modals[2];
 assert.equal(target.contentEl.querySelector('h2').textContent,'B');
 assert.equal(target.titleEl.querySelector('.nf-peek-position').textContent,'2 / 2');
 target.close();
 assert.ok(form.querySelector('details').open);
 method.value='average';method.onchange();
 assert.match(form.querySelector('output').textContent,/3/);
 assert.deepEqual([...x.text.entries()],before);
});
test('source peeks show actual inputs ahead of extra properties and keep hidden fields out of view',async t=>{
 const x=liveFixture(t);
 const alias='Example source';
 const first=x.entries[1];
 Object.assign(first.props,{Name:'a'.repeat(32),aliases:alias,Label:'Short',Secret:'Internal',Note:'More'});
 Object.assign(x.sources.child.properties,{Label:{type:'rich_text'},Secret:{type:'rich_text'},Note:{type:'rich_text'}});
 x.update();
 x.text.set(first.file,'---\n'+stringify(first.props)+'---\n');
 const layout={path:'nebula-record-layouts.json'};
 x.files.set(layout.path,layout);
 x.text.set(layout,JSON.stringify({version:1,profiles:{},propertyVisibility:{'collection:child':{Secret:'hidden',Note:'folded'}}}));
 const form=await inspectRollup(x);
 form.querySelector('.nf-source-row').click();await new Promise(setImmediate);
 const peek=x.modals[2].contentEl;
 assert.equal(peek.querySelector('h2').textContent,alias);
 assert.doesNotMatch(peek.textContent,/Internal|aaaaaa/);
 assert.equal(peek.querySelector('.nf-peek-key').textContent,'Unit');
 assert.match(peek.querySelector('.nf-peek-page > .nf-peek-props').textContent,/Short/);
 assert.match(peek.querySelector('.nf-peek-extra').textContent,/More/);
});
test('slow nested palette reads never block the card or recolor a later record',async t=>{
 const x=liveFixture(t);
 x.sources.child.properties.Phase={type:'select',optionColors:{Open:'gray'}};
 for(const entry of x.entries.slice(1)){
  entry.props.Phase='Open';
  x.text.set(entry.file,'---\n'+stringify(entry.props)+'---\n');
 }
 x.update();
 const base={path:'Examples.base'};
 x.files.set(base.path,base);
 const schema=tone=>stringify({views:['other','child'].map(id=>({nebulaRecords:{
  folder:'Examples',defaults:{nf_source_collection:id},fields:{Phase:{type:'select',optionColors:{Open:id==='child'?tone:'red'}}}
 }}))});
 const read=x.app.vault.cachedRead,pending=[];
 x.app.vault.cachedRead=file=>file===base?new Promise(resolve=>pending.push(resolve)):read(file);
 const form=await inspectRollup(x);
 form.querySelector('.nf-source-row').click();await new Promise(setImmediate);
 const peek=x.modals[2],tone=()=>peek.contentEl.querySelector('.nf-card-tag').dataset.buiTone;
 assert.equal(tone(),'gray');
 peek.keys.ArrowRight();await new Promise(setImmediate);
 assert.equal(pending.length,2);
 pending[1](schema('blue'));await new Promise(setImmediate);
 assert.equal(tone(),'blue');
 pending[0](schema('green'));await new Promise(setImmediate);
 assert.equal(tone(),'blue');
 x.options.set(JSON.stringify([base.path,'Phase']),{colors:{Open:'purple'}});
 peek.keys.ArrowLeft();await new Promise(setImmediate);
 pending[2](schema('green'));await new Promise(setImmediate);
 assert.equal(tone(),'purple');
});
test('rollup source search is bounded, never exposes path IDs, and handles a vanished note safely',async t=>{
 const x=liveFixture(t);
 for(let i=0;i<55;i++){
  const key=String(i+1).padStart(32,'0'),file={path:'Examples/'+key+'.md',basename:key};
  x.files.set(file.path,file);
  x.entries.push({file,props:{nf_source_collection:'child',Name:i?('Field '+i):'',Parent:['[[Examples/0]]'],Unit:i}});
 }
 const form=await inspectRollup(x);
 assert.equal(form.querySelectorAll('.nf-source-row').length,40);
 assert.ok(!form.textContent.includes('0000000000'));
 form.querySelector('.nf-source-more').click();
 assert.equal(form.querySelectorAll('.nf-source-row').length,57);
 const search=form.querySelector('input[type=search]');
 search.value='ＦｉＥＬＤ ４５';search.oninput();
 assert.equal(form.querySelectorAll('.nf-source-row').length,1);
 search.focus();
 x.entries[48].props.Unit=54;
 for (const fn of x.listeners) fn(x.entries[48].file);
 await new Promise(r=>setTimeout(r,165));
 assert.equal(form.querySelector('input[type=search]'),search);
 assert.equal(x.doc.activeElement,search);assert.equal(search.value,'ＦｉＥＬＤ ４５');
 assert.equal(form.querySelector('.nf-source-value').textContent,'54');
 assert.ok(form.querySelector('details').open);
 x.files.delete(x.entries[48].file.path);
 form.querySelector('.nf-source-row').click();await new Promise(setImmediate);
 assert.match(form.querySelector('.nf-source-status').textContent,/已移动或删除/);
 assert.equal(x.modals.length,2);
});
test('unavailable formulas never pass off previous values as a fresh calculation',async t=>{
 const x=liveFixture(t,'list',{Double:873});
 x.sources.demo.properties.Total.rollup.rollup_property_name='Unknown';
 x.update();await x.refresh();
 assert.ok(x.host.querySelector('.nf-field-unavailable'));
 assert.doesNotMatch(x.host.textContent,/873|901/);
 x.text.set(x.owner,'unavailable');
 await x.refresh();
 assert.match(x.host.querySelector('.nf-view-caution').textContent,/已保存/);
 assert.match(x.host.textContent,/873/);
});
test('late rule reads cannot repaint a newer query or a closed view',async t=>{
 const x=liveFixture(t,'gallery');
 const read=x.app.vault.cachedRead;
 let done;
 x.app.vault.cachedRead=f=>f===x.owner?new Promise(r=>{done=r;}):read(f);
 x.view.onDataUpdated();
 x.view.data.data=[];
 await x.refresh();
 done(x.text.get(x.owner));await new Promise(setImmediate);
 assert.equal(x.host.querySelector('.nf-view-card'),null);
 assert.equal(x.host.hasAttribute('aria-busy'),false);
 x.view.data.data=x.entries.slice(0,1);
 x.view.onDataUpdated();x.view.onunload();
 done(x.text.get(x.owner));await new Promise(setImmediate);
 assert.equal(x.host.querySelector('.nf-view-card'),null);
 assert.equal(x.listeners.size,0);
});
test('list groups collapse, remain collapsed on refresh, and respect filters',t=>{
 const x=fixture(t,'list',[{Name:'A',Stage:'Todo'},{Name:'B',Stage:'Done'}],{group:'Stage',hideEmpty:true});
 const header=x.host.querySelector('.nf-card-group');
 header.click();assert.equal(header.getAttribute('aria-expanded'),'false');
 x.view.data.data.splice(1);x.view.onDataUpdated();
 assert.equal(x.host.querySelectorAll('.nf-card-group').length,1);
 assert.equal(x.host.querySelector('.nf-card-group').getAttribute('aria-expanded'),'false');
});
test('feed is chronological and the first content preview strips metadata',async t=>{
 const x=fixture(t,'feed',[{Name:'A',Day:'2026-02-04'},{Name:'B',Day:'2026-02-06'}],{defaultDate:'Day'});
 await new Promise(setImmediate);
 assert.equal(x.host.querySelector('time').dateTime,'2026-02-06');
 assert.ok(x.host.querySelector('.nf-card-cover').textContent.includes('Local excerpt'));
 assert.ok(!x.host.textContent.includes('nf_source_collection'));
});
test('chart periods retain only contributing source records at week, month, quarter and year boundaries',t=>{
 const x=fixture(t,'line',[],{x:'Day',y:'Cost'});
 const rows=['2025-12-31','2026-01-01T00:12:00+12:00','2026-01-04','2026-01-05',
  '2026-02-29','2026-03-31','2026-04-01','2026-04-02'].map((Day,i)=>({values:{Day,Cost:i===7?'n/a':i}}));
 const data=period=>x.f.lineSeries(rows,{x:'Day',y:'Cost',period});
 const week=data('week'),first='2025-12-29';
 assert.equal(week.excluded,2);
 assert.equal(week.lines[0].points.get(first),3);
 assert.deepEqual(week.lines[0].records.get(first),rows.slice(0,3));
 assert.deepEqual(data('month').labels,['2025-12','2026-01','2026-03','2026-04']);
 assert.equal(data('quarter').lines[0].points.get('2026 Q1'),11);
 assert.equal(data('year').lines[0].points.get('2026'),17);
});
test('line chart groups by day, aggregates a series, excludes invalid values, responds to toggles and keyboard',t=>{
 const x=fixture(t,'line',[{Day:'2026-02-04T12:12:00Z',Cost:1,Stage:'Todo'},{Day:'2026-02-04',Cost:2,Stage:'Todo'},
  {Day:'2026-02-06',Cost:5,Stage:'Done'},{Day:'2026-02-06',Cost:'pending',Stage:'Todo'}],
  {x:'Day',y:'Cost',series:'Stage',aggregate:'max'});
 assert.equal(x.host.querySelectorAll('polyline').length,2);
 assert.match(x.host.querySelector('.nf-plot-values').textContent,/Done 5/);
 assert.match(x.host.querySelector('.nf-plot-caption').textContent,/1 条/);
 const area=x.host.querySelector('.nf-plot-frame');area.dispatchEvent(new x.doc.defaultView.KeyboardEvent('keydown',{key:'ArrowLeft'}));
 assert.match(area.getAttribute('aria-valuetext'),/Todo 2/);
 const toggle=x.host.querySelector('.nf-series');toggle.click();assert.equal(toggle.getAttribute('aria-pressed'),'false');
 assert.ok(!x.host.querySelector('.nf-plot-values').textContent.includes('Todo'));
});

test('record counts ignore blank measures, start at zero and show integer ticks with reversible time order',t=>{
 const x=fixture(t,'line',[{Day:'2026-01-01'},{Day:'2026-01-02'},{Day:'2026-02-15'},{}],
  {x:'Day',aggregate:'count',period:'month',xOrder:'descending'});
 assert.deepEqual([...x.host.querySelectorAll('.nf-plot-frame > svg > text')].map(el=>el.textContent),['0','1','2','2026-02','2026-01']);
 const details=()=>x.host.querySelector('.nf-plot-entry').getAttribute('aria-label');
 assert.equal(details(),'记录数 2 · 查看 2 条来源');
 x.settings.nfXOrder='ascending';x.view.onDataUpdated();
 assert.equal(details(),'记录数 1 · 查看 1 条来源');
 assert.match(x.host.querySelector('.nf-plot-caption').textContent,/1 条/);
});
test('narrow chart legends show whole buttons, keep hidden series preferences and preserve expansion on redraw',t=>{
 const x=fixture(t,'line',[{Day:'2026-02-12',Stage:'A'},{Day:'2026-02-12',Stage:'B'},{Day:'2026-02-12',Stage:'C'}],
  {x:'Day',series:'Stage',aggregate:'count'});
 const group=x.host.querySelector('.nf-plot-key'),legend=group.querySelector('.nf-plot-legend');
 const series=[...legend.querySelectorAll('button')];
 assert.equal(series.length,3);
 Object.defineProperty(group,'clientWidth',{value:283});
 Object.defineProperties(legend,{clientWidth:{value:239},scrollWidth:{value:310}});
 legend.getBoundingClientRect=()=>({left:8,right:247});
 series.forEach((item,i)=>item.getBoundingClientRect=()=>({left:10+i*100,right:105+i*100}));
 series[2].click();
 const state={hidden:new Set()};
 const fit=()=>x.f.fitLegend(legend,series,state);
 fit();
 const more=()=>group.querySelector('.nf-plot-expand');
 assert.equal(more().getAttribute('aria-expanded'),'false');
 assert.deepEqual(series.map(s=>s.hidden),[false,false,true]);
 more().click();
 assert.equal(more().getAttribute('aria-expanded'),'true');
 assert.equal(series[2].hidden,false);
 assert.equal(series[2].getAttribute('aria-pressed'),'false');
 more().remove();fit();
 assert.equal(more().getAttribute('aria-expanded'),'true');
 more().click();
 assert.equal(series[2].hidden,true);
});
test('chart swipe direction, source peek and legend state survive a refresh with earlier dates',async t=>{
 const x=fixture(t,'line',[{Day:'2026-02-12',Cost:2,Stage:'Todo',Name:'First'},{Day:'2026-02-14',Cost:5,Stage:'Todo',Name:'Next'},
  {Day:'2026-03-01',Cost:9,Stage:'Todo'},{Day:'2026-02-02',Cost:0,Stage:'Done'},
  {Day:'2026-04-01',Cost:20,Stage:'Todo'}],{x:'Day',y:'Cost',series:'Stage',aggregate:'sum',database:'Work.base'},{nfPeriod:'month'},true);
 const frame=x.host.querySelector('.nf-plot-frame'),location=()=>x.host.querySelector('.nf-plot-controls strong').textContent;
 const touch=(x,y)=>({clientX:x,clientY:y,pointerId:1,pointerType:'touch'});
 frame.querySelector('svg').getBoundingClientRect=()=>({left:0,width:300});
 frame.onpointerdown(touch(20,0));frame.onpointermove(touch(21,80));frame.onpointerup(touch(21,80));
 assert.equal(location(),'2026-04');
 frame.onpointerdown(touch(260,20));frame.onpointermove(touch(22,18));frame.onpointerup(touch(22,18));
 assert.equal(location(),'2026-02');
 const entry=()=>x.host.querySelector('.nf-plot-entry');
 assert.equal(entry().getAttribute('aria-label'),'Todo 7 · 查看 2 条来源');
 entry().click();await new Promise(setImmediate);
 const peek=x.modals[0];
 assert.equal(peek.contentEl.querySelector('h2').textContent,'First');
 peek.keys.ArrowRight();await new Promise(setImmediate);
 assert.equal(peek.contentEl.querySelector('h2').textContent,'Next');
 assert.equal(peek.titleEl.querySelector('.nf-peek-position').textContent,'2 / 2');
 peek.close();
 x.host.querySelectorAll('.nf-plot-legend button')[1].click();
 x.entries[4].props.Day='2026-01-01';x.view.onDataUpdated();
 assert.equal(location(),'2026-02');
 assert.equal(x.host.querySelectorAll('.nf-plot-entry').length,1);
 assert.equal(x.host.querySelector('.nf-plot-frame').getAttribute('aria-valuenow'),'2');
 x.host.querySelector('.nf-plot-controls button').click();
 assert.equal(location(),'2026-01');
 assert.match(entry().textContent,/20/);
});
test('undo a board move after refresh keeps the latest unrelated note edits, but refuses a second move',async t=>{
 for (const conflict of [false,true]){
  const x=fixture(t,'board',[{Name:'One',Stage:'Todo'}],{group:'Stage'});
  x.host.querySelector('.nf-card-more').click();
  await x.menu.find(i=>i.title==='移至 · Done').callback();
  const file=x.entries[0].file;
  x.view.onDataUpdated();
  x.text.set(file,x.text.get(file).replace('Stage: "Done"',conflict?'Stage: Later':'Stage: Done\nValue: 45')+'New paragraph');
  const undo=x.notices[0].querySelector('button');
  assert.equal(undo.textContent,'撤销');
  undo.click();undo.click();
  await new Promise(setImmediate);
  const current=parse(x.text.get(file).split('---\n')[1]);
  assert.equal(current.Stage,conflict?'Later':'Todo');
  if (!conflict) assert.equal(current.Value,45);
  assert.equal(x.errors.length,conflict?1:0);
  assert.match(x.text.get(file),/New paragraph/);
 }
});

test('card controls expose property labels, compact mode, sorting and explicit web links without auto-loading them',t=>{
 const x=fixture(t,'board',[{Name:'A',Stage:'Todo',Cost:'https://example.invalid/test'},{Name:'B',Stage:'Done'}],
   {group:'Stage',hideEmpty:true},{nfGroupSort:'ascending',nfCardDetails:'compact',nfPropertyLabels:'show'});
 assert.equal(x.host.querySelector('.nf-board-column .nf-card-title').textContent,'B');
 assert.ok(x.host.querySelector('.nf-layout.is-compact'));
 assert.equal(x.host.querySelector('.nf-card-label').textContent,'note.Stage');
 const ref=x.host.querySelector('.nf-card-url');
 assert.equal(ref.getAttribute('href'),'https://example.invalid/test');
 assert.equal(x.host.querySelectorAll('img').length,0);
 x.settings.nfCardDetails='list';x.settings.nfGroupSort='manual';x.view.onDataUpdated();
 assert.equal(x.host.querySelector('.nf-board-column .nf-card-title').textContent,'A');
 assert.equal(x.host.querySelectorAll('.is-compact').length,0);
});

test('a long feed labels and folds properties while leaving the source and its full precision accessible',t=>{
 const x=fixture(t,'feed',[{Name:'Update',Cost:1/3,Stage:'Done',Third:3,Fourth:4,More:'extra'}]);
 x.view.data.properties.push('note.Third','note.Fourth','note.More');
 x.view.onDataUpdated();
 assert.equal(x.host.querySelectorAll('.nf-card-label').length,5);
 const value=x.host.querySelector('.nf-card-value');assert.equal(value.textContent,'0.333333');
 assert.equal(value.title,String(1/3));
 const more=x.host.querySelector('details');assert.equal(more.open,false);
 assert.equal(more.querySelectorAll('.nf-card-field').length,2);
 more.querySelector('summary').click();assert.equal(more.open,true);assert.equal(x.open.length,0);
});
test('imported card peek navigates in grouped order, hides private metadata, resolves only local images, and returns in place',async t=>{
 const x=fixture(t,'board',[{Name:'One',Stage:'Done'},{Name:'Two',Stage:'Todo',Cost:4,Secret:'hidden value',Info:'folded value',nf_source_id:'opaque-id'}],
  {database:'Examples.base',group:'Stage'});
 const name='nebula-record-layouts.json';
 const rules={path:name};x.files.set(name,rules);x.text.set(rules,JSON.stringify({version:1,profiles:{},propertyVisibility:{'collection:demo':{Secret:'hidden',Info:'folded'}}}));
 const second=x.entries[1].file;
 x.text.set(second,x.text.get(second)+'\n**Strong**\n\n![[Image.jpg]]\n\n![External](https://example.test/a.png)\n\n<script>alert(1)</script>');
 const root=x.host.querySelector('.nf-layout');root.scrollLeft=67;
 x.host.querySelector('.nf-card-title').click();
 await new Promise(setImmediate);
 const m=x.modals[0],el=m.contentEl;
 assert.equal(x.listeners.size,1);
 assert.equal(el.querySelector('h2').textContent,'Two');
 assert.equal(el.querySelector('.nf-peek-extra .nf-card-field').textContent,'folded value');
 assert.equal(el.querySelector('strong').textContent,'Strong');
 assert.doesNotMatch(el.textContent,/opaque-id|hidden value|nf_source_collection/);
 assert.equal(el.querySelectorAll('img').length,1);
 assert.equal(el.querySelector('img').src,'app://example/Image.jpg');
 assert.equal(el.querySelector('script'),null);
 assert.equal(m.titleEl.querySelector('[aria-label="上一条"]').disabled,true);
 m.keys.ArrowRight();
 await new Promise(setImmediate);
 assert.equal(el.querySelector('h2').textContent,'One');
 assert.equal(m.titleEl.querySelector('[aria-label="下一条"]').disabled,true);
 m.close();
 assert.equal(x.listeners.size,0);assert.equal(x.open.length,0);assert.equal(root.scrollLeft,67);
});
test('jump within the current preview list by exact number or alias without committing an IME draft or following replaced files',async t=>{
 const x=fixture(t,'gallery',Array.from({length:105},(_,i)=>({Name:'Item '+(i+1),aliases:i===75?'Side door':[]})),{database:'Examples.base'});
 x.host.querySelector('.nf-card-title').click();await new Promise(setImmediate);
 const preview=x.modals[0],jump=preview.titleEl.querySelector('.nf-peek-jump');
 assert.equal(jump.hasAttribute('data-many'),true);
 jump.click();
 const picker=x.modals[1],list=picker.contentEl,input=list.querySelector('input');
 assert.equal(list.querySelectorAll('.nf-sample-row').length,40);
 const find=s=>{input.value=s;input.oninput();};
 const enter=composing=>input.dispatchEvent(new x.doc.defaultView.KeyboardEvent('keydown',{key:'Enter',isComposing:composing}));
 find('ＳＩＤＥ');
 assert.equal(list.querySelector('.nf-sample-row').textContent,'Item 76#76');
 enter(true);
 assert.equal(preview.contentEl.querySelector('h2').textContent,'Item 1');
 x.files.set(x.entries[75].file.path,{path:x.entries[75].file.path});
 enter(false);await new Promise(setImmediate);
 assert.match(list.textContent,/记录已改变/);
 assert.equal(preview.contentEl.querySelector('h2').textContent,'Item 1');
 find('＃１０');enter(false);await new Promise(setImmediate);
 assert.equal(preview.contentEl.querySelector('h2').textContent,'Item 10');
 assert.equal(jump.getAttribute('aria-description'),'10 / 105');
 assert.equal(list.isConnected,false);
 preview.contentEl.scrollTop=50;
 jump.click();
 const active=x.modals[2].contentEl.querySelector('.nf-sample-row');
 assert.equal(active.getAttribute('aria-current'),'true');
 active.click();await new Promise(setImmediate);
 assert.equal(preview.contentEl.scrollTop,50);
});
test('card peek discards stale loads, does not follow a removed file and supports opting out or opening another tab',async t=>{
 const x=fixture(t,'gallery',[{Name:'First'},{Name:'Second'}],{database:'Examples.base'});
 const old=x.app.vault.cachedRead;let release;
 x.app.vault.cachedRead=f=>f===x.entries[0].file?new Promise(r=>release=r):old(f);
 const card=x.host.querySelector('.nf-card-title');
 card.click();const m=x.modals[0];
 m.keys.ArrowRight();await new Promise(setImmediate);
 release(x.text.get(x.entries[0].file));await new Promise(setImmediate);
 assert.equal(m.contentEl.querySelector('h2').textContent,'Second');
 x.files.delete(x.entries[1].file.path);
 m.titleEl.querySelector('[aria-label="在当前页打开"]').click();
 assert.equal(x.open.length,0);assert.equal(x.errors.length,1);
 m.close();x.settings.nfCardOpen='page';card.click();
 assert.equal(x.open[0],'Examples/0.md');
 x.settings.nfCardOpen='peek';
 card.dispatchEvent(new x.doc.defaultView.MouseEvent('click',{metaKey:true,bubbles:true}));
 assert.equal(x.open.length,2);
});
test('peek shows the live calculated result and formula action, never the implementation keys',async t=>{
 const x=fixture(t,'gallery',[{Name:'First',Cost:7,Output:12}],{database:'Examples.base'});
 const path='nebula-notion-rules.json',rules={path};
 x.files.set(path,rules);
 x.app.vault.getMarkdownFiles=()=>x.entries.map(e=>e.file);
 x.text.set(rules,JSON.stringify({version:1,sources:{demo:{folder:'Examples',properties:{
  Cost:{type:'number'},Output:{type:'formula',formula:{expression:'prop("Cost") * 2'}}}}}}));
 x.host.querySelector('.nf-card-title').click();await new Promise(setImmediate);
 const m=x.modals[0];
 assert.equal(m.contentEl.querySelector('[aria-label="编辑公式 · Output"]').textContent,'14');
 x.view.onunload();assert.equal(x.listeners.size,0);
});

function editing(t,overrides={}) {
 const opts={nebulaRecords:{folder:'Examples',defaults:{nf_source_collection:'demo'},fields:{
  Stage:{type:'select',options:['Todo','Done']},Cost:{type:'number'},Checked:{type:'checkbox'},
  Description:{type:'text'},Choice:{type:'multi-select',options:['X','Y']},Parent:{type:'relation',targetCollection:'parent',targetFolder:'Examples'},
  Unavailable:{type:'number'},Total:{type:'number'},Start:{type:'date'},Name:{type:'text'},Frozen:{type:'text',readOnly:true}
 }}};
 const x=fixture(t,'gallery',[{Name:'First',Cost:7,Choice:['Y'],Stage:'Todo',Parent:['[[Examples/1|Original]]'],Total:14,Start:'2026-01-01',
  nf_date_ranges:{Start:{start:'2026-01-01',end:'2026-01-03'}},nf_unavailable_fields:['Unavailable'],...overrides},
  {Name:'Alpha',nf_source_collection:'parent'},{Name:'Beta',nf_source_collection:'parent'},{Name:'Alpha',nf_source_collection:'other'}],
  {database:'Examples.base'},opts);
 const path='nebula-notion-rules.json',rules={path};
 x.files.set(path,rules);x.app.vault.getMarkdownFiles=()=>x.entries.map(e=>e.file);
 x.text.set(rules,JSON.stringify({version:1,sources:{
  demo:{folder:'Examples',properties:{Name:{type:'title'},Description:{type:'rich_text'},Checked:{type:'checkbox'},Cost:{type:'number'},
  Total:{type:'formula',formula:{expression:'prop("Cost") * 2'}},Parent:{type:'relation',relation:{data_source_id:'parent'}}}},
  parent:{folder:'Examples',properties:{Name:{type:'title'}}}
 }}));
 const calls=[];
 x.app.handle=async p=>{calls.push(p);return {ok:true,result:{matchesView:true}};};
 x.host.querySelector('.nf-card-title').click();
 return {...x,calls,edit:key=>{x.modals[0].contentEl.querySelector('[aria-label="编辑属性 · '+key+'"]').click();return x.modals.at(-1).contentEl;}};
}
test('peek edits target only the selected field, guard against stale revisions and reject readonly values',async t=>{
 const x=editing(t);await new Promise(setImmediate);
 const m=x.modals[0].contentEl;
 for (const k of ['Name','Unavailable','Frozen','Total']) assert.equal(m.querySelector('[aria-label="编辑属性 · '+k+'"]'),null);
 const el=x.edit('Cost'),cost=el.querySelector('input');
 assert.equal(cost.value,'7');cost.value='0';
 const calls=[],done=new Promise(resolve=>{x.app.handle=async p=>{calls.push(p);resolve();return {ok:false,error:{message:'页面已改变'}};};});
 const save=el.querySelector('.mod-cta');
 save.click();save.click();await done;await new Promise(setImmediate);
 assert.match(el.textContent,/页面已改变/);
 assert.equal(calls.length,1);
 const expectedRevision=require('node:crypto').createHash('sha256').update(x.text.get(x.entries[0].file)).digest('hex');
 assert.deepEqual(calls[0],{action:'update',database:'Examples.base',view:'Local',path:'Examples/0.md',properties:{Cost:0},expectedRevision});
 assert.equal(save.disabled,false);
});
test('card calendar edits only the end of an imported period, checks ordering and preserves unchanged instants',async t=>{
 const start='2026-10-31T22:30:15.123456-04:00',end='2026-11-02T01:30:00.009+01:00';
 const x=editing(t,{Start:start,nf_date_ranges:{Start:{start,end,time_zone:null}}});
 await new Promise(setImmediate);
 const el=x.edit('Start'),[day,last]=el.querySelectorAll('input[type=date]'),[time,finish]=el.querySelectorAll('input[type=time]');
 assert.equal(day.hidden,false);assert.equal(time.hidden,false);assert.equal(finish.hidden,false);
 const save=el.querySelector('.mod-cta');
 last.value='2026-10-20';save.click();assert.equal(x.calls.length,0);assert.match(el.textContent,/不能早于/);
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p.properties);return {ok:true,result:{}};};});
 last.value='2026-12-12';finish.value='10:26';save.click();
 const result=await done;assert.equal(result.Start.start,start);
 assert.match(result.Start.end,/^2026-12-12T10:26[+-]\d\d:\d\d$/);
});
test('card calendar keeps ranges until explicitly cleared or converted to single days',async t=>{
 const x=editing(t);await new Promise(setImmediate);
 const first=x.edit('Start');first.querySelector('.mod-cta').click();
 assert.equal(x.calls.length,0);
 const el=x.edit('Start'),[day,last]=el.querySelectorAll('input[type=date]');
 assert.equal(day.value,'2026-01-01');assert.equal(last.value,'2026-01-03');
 el.querySelectorAll('.nf-calendar-shortcuts button')[1].click();
 assert.equal(last.valueAsNumber-day.valueAsNumber,172800000);
 el.querySelector('[aria-label="结束日期"]').click();
 assert.equal(last.parentElement.hidden,true);
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p.properties);return {ok:true,result:{}};};});
 el.querySelector('.mod-cta').click();assert.deepEqual(await done,{Start:{start:day.value,end:null}});
});
test('card calendar can add a period to an empty date and toggle between time and day precision',async t=>{
 const x=editing(t,{Start:null,nf_date_ranges:null});await new Promise(setImmediate);
 const el=x.edit('Start'),[day,last]=el.querySelectorAll('input[type=date]');
 assert.equal(last.parentElement.hidden,true);day.value='2028-02-29';
 el.querySelector('[aria-label="结束日期"]').click();
 assert.equal(last.value,day.value);last.value='2028-03-07';
 {
  const clock=el.querySelector('[aria-label="包含时间"]');
  clock.click();assert.equal(el.querySelector('input[type=time]').value,'09:00');clock.click();
 }
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p.properties);return {ok:true,result:{}};};});
 el.querySelector('.mod-cta').click();assert.deepEqual(await done,{Start:{start:'2028-02-29',end:'2028-03-07'}});
});
test('card calendar explicitly clears the active interval',async t=>{
 const x=editing(t);await new Promise(setImmediate);
 const el=x.edit('Start');
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p.properties);return {ok:true,result:{}};};});
 el.querySelector('.nf-calendar-shortcuts button:last-child').click();el.querySelector('.mod-cta').click();
 assert.deepEqual(await done,{Start:null});
});
test('card calendar unavailable for stale data',async t=>{
 const x=editing(t,{Start:'2026-02-02'});await new Promise(setImmediate);
 assert.equal(x.modals[0].contentEl.querySelector('[aria-label="编辑属性 · Start"]'),null);
});
test('relation search keeps previous links and aliases and excludes unrelated sources',async t=>{
 const x=editing(t);await new Promise(setImmediate);
 const el=x.edit('Parent'),search=el.querySelector('input[type=search]');
 assert.equal(el.querySelectorAll('label').length,2);
 assert.equal(el.querySelector('label input').checked,true);
 search.value='bet';search.oninput();
 assert.equal(el.querySelectorAll('label').length,1);
 el.querySelector('label input').click();
 assert.match(el.textContent,/已选 2/);
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p.properties);return {ok:true,result:{}};};});
 el.querySelector('.mod-cta').click();
 assert.deepEqual(await done,{Parent:['[[Examples/1|Original]]','[[Examples/2|Beta]]']});
});
test('peek will not silently drop missing relations and preserves multi-select order',async t=>{
 const x=editing(t,{Parent:['[[Examples/1]]','[[Examples/missing]]']});await new Promise(setImmediate);
 const el=x.edit('Parent');
 assert.match(el.textContent,/已保留原值/);assert.equal(el.querySelector('.mod-cta'),null);
 x.modals.at(-1).close();
 const values=x.edit('Choice');
 assert.equal(values.querySelector('input').checked,true);
 values.querySelectorAll('input')[1].click();
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p.properties);return {ok:true,result:{}};};});
 values.querySelector('.mod-cta').click();assert.deepEqual(await done,{Choice:['Y','X']});
});
test('relation picker disambiguates duplicates without UUID paths and preview never changes the selection',async t=>{
 const x=editing(t);
 x.doc.body.classList.add('is-mobile');
 x.entries[2].props.Name='Alpha';
 const secret='f'.repeat(32);
 for(let i=0;i<8;i++){
  const basename=String(i).padStart(32,'a'),f={path:'Examples/'+basename+'.md',basename,stat:{mtime:0}};
  const props={nf_source_collection:'parent',nf_source_id:secret,Name:i===0?'Alpha':i===1?secret:'Match '+i};
  x.entries.push({file:f,props});x.files.set(f.path,f);x.text.set(f,'---\n'+stringify(props)+'---\n');
 }
 await new Promise(setImmediate);
 const form=x.edit('Parent');
 assert.doesNotMatch(form.textContent,/Examples\/|a{29}|f{29}/);
 assert.equal(form.querySelectorAll('small').length,3);
 assert.match(form.textContent,/同名记录 1 \/ 3/);
 const search=form.querySelector('[type="search"]');
 assert.notEqual(search,x.doc.activeElement);
 search.value='ＡＬＰＨＡ';search.oninput();
 assert.equal(form.querySelectorAll('label').length,3);
 form.querySelectorAll('.nf-choice-preview')[1].click();await new Promise(setImmediate);
 assert.equal(x.modals.length,3);
 assert.equal(x.modals[2].contentEl.querySelector('.nf-peek-viewer').dataset.file,'Examples/2.md');
 x.modals[2].close();assert.equal(search.value,'ＡＬＰＨＡ');
 assert.equal(form.querySelectorAll('input:checked').length,1);
 form.querySelector('.nf-choice-toggle').click();assert.equal(form.querySelectorAll('label').length,1);
 form.querySelector('.nf-choice-toggle').click();assert.equal(form.querySelectorAll('label').length,3);
 form.querySelectorAll('label input')[1].click();
 const moved=x.entries[2].file;x.files.delete(moved.path);moved.path='Other/2.md';x.files.set(moved.path,moved);
 form.querySelectorAll('.nf-choice-preview')[1].click();await new Promise(setImmediate);
 assert.match(form.textContent,/来源已移动/);
 form.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.match(form.querySelector('.nf-layout-error').textContent,/已移动/);
 assert.equal(x.calls.length,0);
});
test('reverse-only members are visible in cards and peek, and saving an unchanged selection writes nothing',async t=>{
 const x=liveFixture(t);
 const actions=[];
 const submitted=new Promise(resolve=>{x.app.handle=async data=>{
  actions.push(data);resolve();return {ok:true,result:{}};
 };});
 x.settings.nebulaRecords.fields.Members={type:'relation',targetCollection:'child',targetFolder:'Examples',inverseProperty:'Parent'};
 x.view.data.properties.push('note.Members');
 await x.refresh();
 const refs=el=>[...el.querySelectorAll('button.nf-card-ref')].map(b=>b.textContent);
 assert.deepEqual(refs(x.host),['A','B']);
 x.host.querySelector('.nf-card-title').click();await new Promise(setImmediate);
 const peek=x.modals[0].contentEl;
 assert.deepEqual(refs(peek),['A','B']);
 const edit=()=>peek.querySelector('[aria-label="编辑属性 · Members"]').click();
 edit();
 const form=x.modals[1].contentEl;
 assert.equal(form.querySelectorAll('input:checked').length,2);
 form.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.equal(form.childElementCount,0);
 assert.deepEqual(actions,[]);
 assert.equal(x.entries[0].props.Members,undefined);
 edit();x.modals[2].contentEl.querySelector('label input').click();
 // Record updates wait for the revision digest, which need not complete in one event loop turn.
 x.modals[2].contentEl.querySelector('.mod-cta').click();await submitted;
 assert.equal(actions.length,1);
 assert.deepEqual(actions[0].properties.Members,['[[Examples/2|B]]']);
});
test('long relation arrays are paged on demand and clicking more never opens a card',t=>{
 const links=Array.from({length:64},(_,i)=>'[[Items/'+i+'|Item '+i+']]');
 const x=fixture(t,'gallery',[{Name:'Trip',Members:links}],{database:'Trips.base'});
 x.view.data.properties.push('note.Members');x.view.onDataUpdated();
 const count=()=>x.host.querySelectorAll('.nf-card-ref').length;
 const more=()=>x.host.querySelector('.nf-links-more:not([hidden])');
 assert.equal(count(),3);assert.equal(more().textContent,'另 61 条');
 more().click();assert.equal(count(),33);more().click();assert.equal(count(),63);more().click();
 assert.equal(count(),64);assert.equal(more().textContent,'收起');
 more().click();assert.equal(count(),3);assert.equal(x.modals.length,0);assert.equal(x.open.length,0);
});
function templateFixture(t) {
 const x=fixture(t,'board',[{Name:'Task',Stage:'Todo'}],{database:'Examples.base',group:'Stage'});
 const dir=Object.assign(new x.TFolder(),{children:[],name:'模板',path:'Examples/模板'});
 x.files.set(dir.path,dir);
 const earlier=x.app.metadataCache.getFileCache,meta=new Map();
 x.app.metadataCache.getFileCache=file=>meta.has(file)?{frontmatter:meta.get(file)}:earlier(file);
 for(const [name,id] of [['One','demo'],['Two','different']]) {
  const file=Object.assign(new x.TFile(),{path:dir.path+'/'+name+'.md',basename:name,extension:'md',parent:dir});
  const props={nf_template_for:id,nf_source_id:'private',Name:'Template title',Stage:'Todo',Link:['[[other]]'],aliases:[name]};
  meta.set(file,props);dir.children.push(file);x.files.set(file.path,file);
  x.text.set(file,'---\n'+stringify(props)+'---\n# Template markdown\n\n- [ ] Steps\n');
 }
 x.app.vault.read=x.app.vault.cachedRead;
 const base={path:'Examples.base',extension:'base'};
 x.files.set(base.path,base);
 x.text.set(base,stringify({views:[{type:'table',name:'全部记录',...x.settings}]}));
 x.app.workspace.getActiveFile=()=>base;
 return {...x,dir,base};
}
test('template selection is scoped, preserves markdown, drops imported ids and lets the board column take precedence',async t=>{
 const x=templateFixture(t);
 x.host.querySelector('[aria-label="新建条目 · Done"]').click();
 const el=x.modals[0].contentEl,pick=el.querySelector('select');
 assert.deepEqual([...pick.options].map(o=>o.textContent),['空白记录','One']);
 pick.selectedIndex=1;pick.onchange();await new Promise(setImmediate);
 assert.match(el.textContent,/填入 Stage/);
 const title=el.querySelector('input');title.value='New';title.oninput();
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p);return {ok:true,result:{}};};});
 el.querySelector('.mod-cta').click();
 const request=await done;
 assert.equal(request.title,'New');
 assert.deepEqual(request.properties,{Stage:'Done'});
 assert.equal(request.body,'# Template markdown\n\n- [ ] Steps\n');
 assert.equal(request.database,'Examples.base');assert.equal(request.view,'Local');
});
test('template command uses the unfiltered table and rejects edits during preview',async t=>{
 const x=templateFixture(t),cmd=x.commands.find(c=>c.id==='use-local-record-template');
 assert.ok(cmd.checkCallback(true));cmd.checkCallback(false);await new Promise(setImmediate);
 const el=x.modals[0].contentEl;
 assert.equal(el.querySelector('select').selectedIndex,1);
 const title=el.querySelector('input');title.value='New';title.oninput();
 const f=x.dir.children[0];x.text.set(f,x.text.get(f)+'Edited\n');
 let created=false;x.app.handle=async()=>{created=true;return {ok:true,result:{}};};
 el.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.equal(created,false);assert.match(el.textContent,/模板已经更改/);
 assert.equal(x.f.templateTarget(x.text.get(x.base),x.base.path).view,'全部记录');
 assert.throws(()=>x.f.templateTarget(x.text.get(x.base),'Other.base'),/主数据库/);
});
test('saving a template never recycles a record identifier, title, relation, stored formula or read-only value',t=>{
 const x=templateFixture(t);
 const props={nf_source_id:'old',nf_source_collection:'demo',nf_snapshot_fields:['Sum'],nf_unavailable_fields:['Unresolved'],
  Name:'Source',aliases:['Public'],Stage:'Todo',Count:0,Checked:false,Tags:['A'],Due:'2030-01-01',
  Blocked:'no',Target:['[[Other]]'],Sum:6,Unresolved:1,HiddenResult:15};
 const {settings}=x.f.templateTarget(x.text.get(x.base),x.base.path);
 Object.assign(settings.fields,{Count:{type:'number'},Checked:{type:'checkbox'},Tags:{type:'multi-select',options:['A','B']},
  Due:{type:'date'},Blocked:{type:'text',readOnly:true},Target:{type:'relation'},Sum:{type:'number'},Unresolved:{type:'number'},HiddenResult:{type:'number'}});
 const text='---\n'+stringify(props)+'---\nBody';
 const saved=x.f.templateData(text,settings,new Set(['HiddenResult']),true);
 assert.deepEqual(saved.properties,{Stage:'Todo',Count:0,Checked:false,Tags:['A'],Due:'2030-01-01'});
 assert.equal(saved.body,'Body');
 assert.throws(()=>x.f.templateData(text,settings),/不属于/);
});
test('saving a local template puts it outside the record collection and protects same-name files',async t=>{
 const x=templateFixture(t),entry=x.entries[0],file=entry.file;
 file.parent={name:'Examples',path:'Examples'};file.extension='md';
 x.app.workspace.getActiveFile=()=>file;
 x.files.set('nebula-notion-rules.json',{path:'nebula-notion-rules.json'});
 x.text.set(x.files.get('nebula-notion-rules.json'),JSON.stringify({version:1,sources:{demo:{folder:'Examples',properties:{Name:{type:'title'},Stage:{type:'select'}}}}}));
 const writes=[];
 x.app.vault.create=async(path,value)=>writes.push({path,value});
 const cmd=x.commands.find(c=>c.id==='save-local-record-template');
 assert.ok(cmd.checkCallback(true));cmd.checkCallback(false);await new Promise(setImmediate);
 const el=x.modals[0].contentEl,title=el.querySelector('input');title.value='One';title.oninput();
 el.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.equal(writes.length,0);assert.match(el.textContent,/已有同名模板/);
 title.value='Generic';title.oninput();
 el.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.equal(writes.length,1);assert.equal(writes[0].path,'Examples/模板/Generic.md');
 const [,yaml,body]=writes[0].value.split('---\n');
 assert.deepEqual(parse(yaml),{nf_template_for:'demo',Stage:'Todo'});
 assert.equal(body,'# Title\nLocal excerpt\n');
});

test('native preview navigates all filtered groups, including virtual rows, and writes only through the actual view', async t=>{
 const x=editing(t);await new Promise(setImmediate);
 const [a,b,c]=x.entries;for(const entry of x.entries) entry.file.extension='md';
 const view={config:{...x.view.config,query:{file:{path:'Opened.base'}}},data:{properties:['note.Start','note.Cost'],
   groupedData:[{entries:[c,a]},{entries:[a,b,{file:{...b.file}}]}]},rows:[{entry:a}]};
 assert.deepEqual(x.f.tablePages(x.app,view,a.file),[c.file,a.file,b.file]);
 const preview=new x.f.TablePreview(x.app,()=>({handle:p=>x.app.handle(p)}));
 x.modals[0].close();preview.open(view,a.file);await new Promise(setImmediate);
 const peek=x.modals.at(-1);
 assert.match(peek.titleEl.textContent,/2\s*\/\s*3/);
 assert.match(peek.contentEl.textContent,/First/);
 peek.contentEl.querySelector('[aria-label="编辑属性 · Start"]').click();
 const edit=x.modals.at(-1).contentEl;
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p);return {ok:true,result:{}};};});
 edit.querySelectorAll('input[type=date]')[1].value='2026-01-10';
 edit.querySelector('button.mod-cta').click();const p=await done;
 assert.equal(p.database,'Opened.base');assert.equal(p.path,a.file.path);assert.equal(p.view,'Local');
 assert.deepEqual(p.properties,{Start:{start:'2026-01-01',end:'2026-01-10'}});
 peek.keys.ArrowRight();await new Promise(setImmediate);
 assert.match(peek.contentEl.textContent,/Alpha/);
 preview.close();assert.equal(peek.modalEl.isConnected,false);
});
test('native calendar button rechecks row identity, view, period and write access after async reads', async t=>{
 const x=editing(t);await new Promise(setImmediate);
 const [entry,other]=x.entries,config={...x.view.config,query:{file:'Opened.base'}};
 entry.file.extension='md';entry.getRawProperty=k=>entry.props[k];
 const grid=x.doc.body.createDiv();
 const cell=grid.createDiv({cls:'bases-td'});
 cell.dataset.property='note.Start';
 const inner=cell.createDiv({cls:'bases-table-cell'});
 inner.createEl('input',{type:'date',value:'2026-01-01'});
 const view={type:'table',config,rows:[{entry,cells:[{el:cell,prop:'note.Start'}]}],updateProperty(){throw Error('Native scalar update');}};
 const rules=x.files.get('nebula-notion-rules.json');
 const source=JSON.parse(x.text.get(rules));source.sources.demo.properties.Start={type:'date'};x.text.set(rules,JSON.stringify(source));
 const preview=new x.f.TablePreview(x.app,()=>({handle:p=>x.app.handle(p)}));
 let ready;const done=new Promise(resolve=>{ready=resolve;});
 const controls=new x.f.NativeFormulaCells(x.app,ready,preview);
 controls.refresh(view,grid);await done;controls.refresh(view,grid);
 const button=inner.querySelector('button.bui-calendar-period');
 assert.match(button.textContent,/2026\/01\/01.*→ 2026\/01\/03/);
 controls.refresh(view,grid);assert.equal(inner.querySelector('button'),button);
 x.app.vault.read=x.app.vault.cachedRead;
 const count=x.modals.length;
 button.click();view.rows[0].entry=other;await new Promise(setImmediate);
 assert.equal(x.modals.length,count);
 view.rows[0].entry=entry;button.click();view.isReadOnly=true;await new Promise(setImmediate);
 assert.equal(x.modals.length,count);
 view.isReadOnly=false;x.app.vault.read=async f=>x.text.get(f).replace('2026-01-03','2026-02-01');
 button.click();await new Promise(setImmediate);assert.equal(x.modals.length,count);
 x.app.vault.read=x.app.vault.cachedRead;button.click();await new Promise(setImmediate);
 assert.equal(x.modals.at(-1).contentEl.querySelectorAll('input[type=date]').length,2);
 controls.clear();assert.equal(inner.querySelector('.bui-calendar-period'),null);
 assert.equal(inner.querySelector('input').value,'2026-01-01');
});

test('select picker shows colors and commits a single scalar even after clearing an option',async t=>{
 const x=editing(t);await new Promise(setImmediate);
 const el=x.edit('Stage'),radios=el.querySelectorAll('input[type=radio]'),clear=el.querySelector('button.nf-choice-toggle');
 assert.equal(radios[0].checked,true);assert.equal(el.querySelector('.nf-choice-summary .nf-card-tag').textContent,'Todo');
 assert.equal(el.querySelectorAll('.nf-choice-list .nf-card-tag').length,2);
 radios[1].click();assert.equal(radios[0].checked,false);
 assert.equal(el.querySelector('.nf-choice-summary .nf-card-tag').textContent,'Done');
 clear.click();assert.equal(el.querySelector('input:checked'),null);assert.equal(clear.disabled,true);
 radios[1].click();
 const done=new Promise(resolve=>{x.app.handle=async p=>{resolve(p.properties);return {ok:true,result:{}};};});
 el.querySelector('.mod-cta').click();assert.deepEqual(await done,{Stage:'Done'});
});
test('an empty single select can be opened without creating an unnecessary revision',async t=>{
 const x=editing(t,{Stage:''});await new Promise(setImmediate);
 const el=x.edit('Stage');assert.equal(el.querySelector('input:checked'),null);
 el.querySelector('.mod-cta').click();assert.equal(el.isConnected,false);assert.equal(x.calls.length,0);
});

function scheduleUI(t,kind='calendar',mobile=false,layout={},values) {
 return fixture(t,kind,values??[
  {Name:'Range',Stage:'Done',Start:'2026-11-03',nf_date_ranges:{Start:{start:'2026-11-03',end:'2026-11-05',time_zone:null}}},
  {Name:'Spot',Stage:'Later',Start:'2026-11-04'},{Name:'Later',Stage:'Later'}],
  {database:'Gallery.base',defaultDate:'Start',centerTimestamp:+new Date(2026,10,4,12),...layout},
  {nebulaRecords:{folder:'Examples',defaults:{nf_source_collection:'demo'},
   fields:{Name:{type:'text'},Stage:{type:'select'},Start:{type:'date'},End:{type:'date'}}}},mobile);
}
test('calendar grid keeps its selection on refresh and keyboard navigation skips hidden weekends',async t=>{
 const x=scheduleUI(t,'calendar',false,{weekends:false});
 const selected=()=>x.host.querySelector('.nf-day-number[aria-pressed=true]');
 assert.equal(selected().dataset.iso,'2026-11-04');
 assert.equal(x.host.querySelectorAll('.nf-agenda-open').length,2);
 assert.equal(x.host.querySelectorAll('.nf-week-labels span').length,5);
 const cells=()=>x.host.querySelectorAll('.nf-day-number[tabindex="0"]');
 assert.equal(cells().length,1);
 x.host.querySelector('[data-iso="2026-11-06"]').click();
 selected().dispatchEvent(new x.doc.defaultView.KeyboardEvent('keydown',{key:'ArrowRight'}));
 assert.equal(selected().dataset.iso,'2026-11-09');assert.equal(x.doc.activeElement,selected());
 x.view.onDataUpdated();assert.equal(selected().dataset.iso,'2026-11-09');
 x.host.querySelector('[aria-label="下个月"]').click();
 assert.equal(selected().dataset.iso,'2026-12-09');
 const period=x.host.querySelector('[aria-label="显示范围"]');
 period.value='week';period.onchange();x.view.onDataUpdated();
 assert.equal(x.host.querySelectorAll('.nf-week').length,1);
 const date=x.host.querySelector('[aria-label="跳转到日期"]');
 date.value='2026-11-04';date.onchange();
 assert.equal(x.host.querySelectorAll('.nf-agenda-open').length,2);
 x.host.querySelector('.nf-month-entry').click();
 await new Promise(setImmediate);assert.equal(x.modals.length,1);assert.match(x.modals[0].modalEl.textContent,/Range/);
});
test('mobile date action edits the actual interval without dragging, retains text and restores exact source on undo',async t=>{
 const x=scheduleUI(t,'calendar',true);
 const file=x.entries[0].file,before=x.text.get(file);
 assert.equal(x.host.querySelector('.nf-month-entry').draggable,false);
 x.host.querySelector('[aria-label="改期 · Range"]').click();
 const dialog=x.modals.at(-1),input=dialog.contentEl.querySelector('[type=date]');
 assert.equal(input.value,'2026-11-03');
 input.value='2026-11-06';input.oninput();dialog.contentEl.querySelector('.mod-cta').click();
 await new Promise(setImmediate);
 assert.deepEqual(x.errors,[]);assert.equal(x.notices.length,1);
 const values=parse(x.text.get(file).split('---\n')[1]);
 assert.equal(values.Start,'2026-11-06');assert.equal(values.nf_date_ranges.Start.end,'2026-11-08');
 x.notices[0].querySelector('button').click();await new Promise(setImmediate);
 assert.equal(x.text.get(file),before);
});
test('desktop calendar drag and drop only accepts a record dragged within the same view',async t=>{
 const x=scheduleUI(t);
 const drag=x.host.querySelector('.nf-month-entry'),target=x.host.querySelector('[data-iso="2026-11-05"]').parentElement;
 const e={stopPropagation(){},preventDefault(){},dataTransfer:{setData(){}}};
 assert.equal(drag.draggable,true);
 target.ondrop(e);assert.equal(x.notices.length,0);
 drag.ondragstart(e);target.ondragover(e);assert.ok(target.classList.contains('is-drop'));
 target.ondrop(e);await new Promise(setImmediate);
 assert.equal(x.notices.length,1);assert.equal(target.classList.contains('is-drop'),false);
 assert.equal(parse(x.text.get(x.entries[0].file).split('---\n')[1]).Start,'2026-11-05');
});
test('unscheduled rows stay accessible, duplicate assignments and creation stay guarded on mobile',async t=>{
 const x=scheduleUI(t,'calendar',true),calls=[];
 x.app.handle=async payload=>{calls.push(payload);return {ok:true,result:{}};};
 x.host.querySelector('.nf-agenda-heading button').click();
 const modal=x.modals.at(-1).contentEl;
 const input=modal.querySelector('input');input.value='New';input.oninput();modal.querySelector('.mod-cta').click();
 await new Promise(setImmediate);assert.equal(calls.length,1);assert.deepEqual(calls[0].properties,{Start:'2026-11-04'});
 x.host.querySelector('[aria-label="未安排 1"]').click();
 assert.match(x.host.textContent,/Later/);assert.equal(x.host.querySelector('.nf-month'),null);
 x.host.querySelector('[aria-label="安排日期 · Later"]').click();
 const change=x.modals.at(-1).contentEl;
 assert.equal(change.querySelector('[type=date]').value,'2026-11-04');
 const save=change.querySelector('button.mod-cta');save.click();save.click();
 await new Promise(setImmediate);
 assert.equal(x.notices.length,1);
 assert.equal(parse(x.text.get(x.entries[2].file).split('---\n')[1]).Start,'2026-11-04');
});
test('timeline groups share the calendar source and keep folding and header configuration on refresh',t=>{
 const x=scheduleUI(t,'timeline',true,{group:'Stage'});
 const bars=()=>x.host.querySelectorAll('.nf-time-bar');
 assert.equal(bars().length,2);assert.equal(x.host.querySelectorAll('.nf-time-tick').length,30);
 assert.equal(x.host.querySelectorAll('.nf-time-group').length,2);
 x.host.querySelector('.nf-time-group button').click();
 assert.equal(bars().length,1);
 x.settings.nfRange='quarter';x.settings.nfShowTable='hide';
 x.view.onDataUpdated();
 assert.equal(x.host.querySelectorAll('.nf-time-tick').length,3);
 assert.equal(bars().length,1);assert.equal(x.host.querySelector('.nf-time-key'),null);
 bars()[0].click();assert.equal(x.modals.length,1);
});
test('read-only timeline uses two columns, includes file timestamps and never exposes a date action',t=>{
 const x=scheduleUI(t,'timeline',false,{database:undefined,endDate:'End',zoom:'week'},[
  {Name:'Two',Stage:'Done',Start:'2026-11-02',End:'2026-11-09'}]);
 const chip=x.host.querySelector('.nf-time-bar');
 assert.equal(chip.draggable,false);assert.ok(chip.classList.contains('is-after'));chip.click();
 assert.deepEqual(x.open,['Examples/0.md']);
 assert.equal(x.host.querySelector('.nf-agenda-edit'),null);
 assert.equal(x.host.querySelector('.nf-agenda-heading button'),null);
 const field=x.host.querySelector('select[aria-label="日期字段"]');
 field.value='file.mtime';field.onchange();assert.equal(x.settings.nfDate,'file.mtime');
});

function viewCreationFixture(t) {
 const x=fixture(t,'gallery',[{Name:'A'}],{}, {},true);
 const file={basename:'Examples',path:'Examples.base',extension:'base'};
 const initial={...x.settings,name:'Original',type:'table',order:['note.Name','note.Stage','note.Due'],filters:{and:['note.Stage != "Done"']},
  sort:[{property:'note.Due',direction:'DESC'}],limit:40,nebulaAllowCreate:false};
 initial.nebulaRecords.fields.Due={type:'date'};
 delete initial.nebulaLayout;
 const raw='# Notes stay here\n'+stringify({filters:{and:['file.ext == "md"']},views:[initial,{name:'Gallery',type:'list'}]});
 x.files.set(file.path,file);x.text.set(file,raw);
 x.app.vault.read=x.app.vault.cachedRead;
 x.app.workspace.getActiveFile=()=>file;
 const open=x.f.registerAddView({app:x.app,addCommand:c=>x.commands.push(c),registerEvent(){}},()=>({queueWrite:fn=>fn()}));
 return {...x,file,raw,open,sources:x.f.viewSources(raw)};
}
test('add-view palette preserves the original scope, creates a single view, and supports undo',async t=>{
 const x=viewCreationFixture(t),path=x.file.path;
 assert.ok(x.commands.some(c=>c.id==='add-database-view'&&c.checkCallback(true)));
 await x.open(path);
 const el=x.modals.at(-1).contentEl,btn=label=>el.querySelector('[aria-label="'+label+'"]');
 assert.equal(el.querySelectorAll('.nf-view-types button').length,8);
 assert.equal(btn('画廊').getAttribute('aria-pressed'),'true');
 btn('看板').click();
 assert.equal(btn('分组依据').value,'Stage');assert.equal(btn('视图名称').value,'看板');
 const name=btn('视图名称');name.value='我的日程';name.oninput();
 btn('日历').click();
 assert.equal(btn('看板').getAttribute('aria-pressed'),'false');assert.equal(btn('日历').getAttribute('aria-pressed'),'true');
 assert.equal(btn('日期字段').value,'Due');assert.equal(btn('视图名称').value,'我的日程');
 const save=el.querySelector('.mod-cta');save.click();save.click();await new Promise(setImmediate);
 assert.equal(x.notices.length,1,el.textContent);
 const raw=x.text.get(x.file);
 assert.ok(raw.startsWith(x.raw));
 const {views}=parse(raw);assert.equal(views.length,3);
 assert.equal(views[2].type,'nebula-calendar');assert.equal(views[2].name,'我的日程');
 assert.equal(views[2].nebulaLayout.database,path);assert.equal(views[2].nebulaLayout.defaultDate,'Due');
 for (const k of ['sort','filters','nebulaAllowCreate','order','limit','nebulaRecords']) assert.deepEqual(views[2][k],views[0][k]);
 x.notices[0].querySelector('button').click();await new Promise(setImmediate);
 assert.equal(x.text.get(x.file),x.raw);
});
test('adding a view can never retarget across active file changes or overwrite a newer database',async t=>{
 const x=viewCreationFixture(t);
 await x.open(x.file.path);
 const el=x.modals.at(-1).contentEl;
 const newer=x.raw+'# user layout edit';
 x.text.set(x.file,newer);
 el.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.match(el.textContent,/视图已变化/);assert.equal(x.text.get(x.file),newer);
 x.text.set(x.file,x.raw);
 el.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.equal(x.notices.length,1);
 const after=x.text.get(x.file)+'# later edit\n';
 x.text.set(x.file,after);
 x.notices[0].querySelector('button').click();await new Promise(setImmediate);
 assert.match(x.errors[0],/视图已变化/);assert.equal(x.text.get(x.file),after);
});
test('new layout definitions do not carry incompatible card options, unsafe metadata, or edited groupings',t=>{
 const {f,file,raw,sources}=viewCreationFixture(t);
 const create=(kind,key,second,extra={})=>parse(f.planView(raw,file.path,sources,{name:'New',index:0,kind,key,second,...extra})).views.at(-1);
 assert.equal(create('line','Stage').nebulaLayout.aggregate,'count');
 assert.equal(create('line','Due','Name').nebulaLayout.aggregate,'sum');
 assert.equal(create('line','Stage').groupBy,undefined);
 assert.equal(create('table').nebulaLayout,undefined);
 assert.equal(create('gallery','Stage','Name',{cover:'property'}).nebulaLayout.coverProperty,'Name');
 assert.equal(create('board','Stage').groupBy.property,'note.Stage');
 assert.equal(create('list').nebulaLayout.group,undefined);
 assert.equal(create('timeline','Due','file.mtime').nebulaLayout.endDate,'file.mtime');
 assert.equal(create('feed','Due').nebulaLayout.defaultDate,'Due');
 assert.throws(()=>create('gallery',undefined,undefined,{cover:'property'}),/封面/);
 assert.throws(()=>create('calendar'),/日期/);
 assert.throws(()=>create('timeline','Due','Due'),/同一个/);
 assert.throws(()=>create('calendar','Unknown'),/原视图/);
 assert.throws(()=>create('table',undefined,undefined,{name:' ＧＡＬＬＥＲＹ '}),/同名/);
 assert.throws(()=>create('table',undefined,undefined,{name:'[[New]]'}),/链接/);
 assert.throws(()=>create('table',undefined,undefined,{index:-1}),/原视图/);
 assert.equal(create('gallery',undefined,undefined,{index:1}).nebulaLayout.database,undefined);
});
test('append to JSON, flow and CRLF bases leaves unrelated comments and source layouts intact',t=>{
 const {f}=viewCreationFixture(t);
 const json=JSON.stringify({views:[{type:'table',name:'画廊'}],formulas:{test:'2 + 2'}});
 for (const text of [json,'views: [{type: table, name: 画廊},] # note\nother: 3\n',
      '# test\r\nviews:\r\n    - name: 画廊\r\n      type: table # ok\r\n# footer\r\nother: 3\r\n','views:\n- name: 画廊\n  type: table']){
  const sources=f.viewSources(text),name=f.availableName(sources,'gallery');assert.equal(name,'画廊 2');
  const output=f.planView(text,'Example.base',sources,{index:0,kind:'gallery',name});
  const data=parse(output);
  assert.equal(data.views.length,2);data.views.pop();assert.deepEqual(data,parse(text));
  if (text===json) assert.equal(JSON.parse(output).views.length,2);
  if (text.includes('\r\n')) {assert.doesNotMatch(output,/(?<!\r)\n/);assert.match(output,/# ok/);assert.match(output,/# footer/);}
 }
});

function childBase(x,config={}) {
 const file={path:'Examples.base'};
 const view={type:'table',name:'Inputs',nebulaRecords:{folder:'Examples',defaults:{nf_source_collection:'child'},
   fields:{Unit:{type:'number'},Selected:{type:'checkbox',readOnly:true}}}};
 const data={filters:'file.folder == "Examples"',views:[view]};
 config.change?.(data,view);
 x.files.set(file.path,file);x.text.set(file,stringify(data));
 return file;
}
test('edit a rollup input in its own managed source without changing the parent draft',async t=>{
 const x=liveFixture(t);
 const base=childBase(x),form=await inspectRollup(x);
 const method=form.querySelector('[aria-label="计算方式"]');
 method.value='average';method.onchange();
 form.querySelector('.nf-source-row').click();await new Promise(setImmediate);
 const peek=x.modals[2].contentEl;
 assert.equal(peek.querySelectorAll('.nf-peek-edit').length,1);
 const key=peek.querySelector('[aria-label="编辑属性 · Unit"]');
 assert.ok(key);
 key.closest('.nf-peek-row').querySelector('.nf-card-value').click();
 const edit=x.modals.at(-1).contentEl;
 assert.equal(edit.querySelector('input').value,'4');
 edit.querySelector('input').value='9';
 const called=new Promise(resolve=>{x.app.handle=async payload=>{resolve(payload);return {ok:true,result:{}};};});
 edit.querySelector('.mod-cta').click();
 const payload=await called;
 const hash=f=>require('node:crypto').createHash('sha256').update(x.text.get(f)).digest('hex');
 assert.deepEqual(payload,{action:'update',database:'Examples.base',view:'Inputs',path:'Examples/1.md',
  expectedSchemaRevision:hash(base),expectedRevision:hash(x.entries[1].file),properties:{Unit:9}});
 assert.equal(method.value,'average');
 assert.ok(form.querySelector('details').open);
});
test('a linked preview never guesses an edit scope from matching titles or a broad folder',async t=>{
 const x=liveFixture(t);
 const form=await inspectRollup(x);
 for(const change of [
   db=>delete db.filters,
   (db,v)=>{v.nebulaRecords.defaults.nf_source_collection='demo';},
   (db,v)=>{v.filters='note.Unit > 10';},
   (db,v)=>{v.filters='unsupported()';},
   (db,v)=>{db.views.push(v);},
   (db,v)=>{v.nebulaRecords.fields.Unit.readOnly=true;},
   (db,v)=>{v.nebulaRecords.folder='Other';},
 ]){
  childBase(x,{change});
  form.querySelector('.nf-source-row').click();await new Promise(setImmediate);
  const peek=x.modals.at(-1);
  assert.equal(peek.contentEl.querySelector('.nf-peek-edit'),null);
  assert.equal(peek.contentEl.querySelector('h2').textContent,'A');
  peek.close();
 }
});

test('date modal survives a formula-only redraw and undo returns to the original day unless the user moved on',async t=>{
 for(const navigate of [true,false]) {
  const x=scheduleUI(t,'calendar',true);
  assert.ok(Array.from(x.host.querySelectorAll('.nf-day-add')).every(btn=>btn.tabIndex===-1));
  const chosen=()=>x.host.querySelector('.nf-day-number[aria-pressed=true]').dataset.iso;
  x.host.querySelector('[aria-label="改期 · Range"]').click();
  const modal=x.modals.at(-1).contentEl,input=modal.querySelector('input');
  input.value='2026-12-30';input.oninput();
  assert.match(modal.querySelector('.nf-change-period').textContent,/2027年1月1日/);
  x.view.onDataUpdated();
  assert.ok(input.isConnected);
  modal.querySelector('.mod-cta').click();
  await new Promise(setImmediate);
  x.view.onDataUpdated();assert.equal(chosen(),'2026-12-30');
  if(navigate)x.host.querySelector('[data-iso="2026-12-29"]').click();
  x.notices[0].querySelector('button').click();
  await new Promise(setImmediate);
  x.view.onDataUpdated();assert.equal(chosen(),navigate?'2026-12-29':'2026-11-04');
 }
});
test('source changes invalidate a date dialog and never save it to a different field',async t=>{
 const x=scheduleUI(t);
 x.host.querySelector('[aria-label="改期 · Range"]').click();
 const modal=x.modals.at(-1).contentEl,input=modal.querySelector('input');
 input.value='2026-11-14';input.oninput();
 const confirm=modal.querySelector('.mod-cta');
 const before=[...x.text];
 x.settings.nfDate='note.End';x.view.onDataUpdated();
 assert.equal(input.isConnected,false);
 confirm.click();await new Promise(setImmediate);assert.deepEqual([...x.text],before);
});
test('hour ticks provide one keyboard entry, reflect overlaps, respect exclusive end times and clear',t=>{
 const x=scheduleUI(t,'timeline',true,{zoom:'hours'},[
  {Name:'Morning',Start:'2026-11-04T09:00',nf_date_ranges:{Start:{start:'2026-11-04T09:00',end:'2026-11-04T10:00'}}},
  {Name:'Break',Start:'2026-11-04T10:05'},
  {Name:'All day',Start:'2026-11-04'}]);
 const ticks=()=>Array.from(x.host.querySelectorAll('.nf-time-tick'));
 const names=()=>Array.from(x.host.querySelectorAll('.nf-agenda-open span')).map(e=>e.textContent);
 assert.equal(ticks().length,24);
 assert.equal(ticks().filter(t=>t.tabIndex===0).length,1);
 assert.equal(ticks().filter(t=>t.getAttribute('aria-pressed')==='true').length,0);
 ticks()[9].dispatchEvent(new x.doc.defaultView.KeyboardEvent('keydown',{key:'ArrowRight'}));
 assert.equal(x.doc.activeElement,ticks()[10]);
 ticks()[10].click();
 assert.equal(ticks()[10].getAttribute('aria-pressed'),'true');
 assert.deepEqual(names(),['All day','Break']);
 assert.match(x.host.querySelector('.nf-agenda-heading').textContent,/10:00 – 11:00/);
 x.view.onDataUpdated();assert.deepEqual(names(),['All day','Break']);
 x.host.querySelector('[aria-label="退出时段筛选"]').click();
 assert.equal(names().length,3);
 ticks()[9].click();assert.deepEqual(names(),['All day','Morning']);
});
test('year timeline uses an entire month for its agenda and keeps both scroll axes on background updates',t=>{
 const x=scheduleUI(t,'timeline',false,{zoom:'year'});
 const get=()=>x.host.querySelector('.nf-timeline');
 get().scrollLeft=280;get().scrollTop=63;
 x.view.onDataUpdated();
 assert.equal(get().scrollLeft,280);assert.equal(get().scrollTop,63);
 const tick=x.host.querySelectorAll('.nf-time-tick')[10];tick.click();
 assert.equal(x.host.querySelectorAll('.nf-agenda-open').length,2);
 assert.match(x.host.querySelector('.nf-agenda-heading').textContent,/11月1日 – 11月30日/);
});

test('entry planning coalesces equivalent layouts and requires an explicit safe creation target',t=>{
 const {localDatabase,entryTargets}=templateFixture(t).f;
 const {text}=localDatabase('Examples','demo'),path='Examples.base';
 assert.deepEqual(entryTargets(text,path).map(x=>x.view),['表格']);
 const doc=parse(text);
 const table=doc.views[0];
 doc.views.unshift({...table,name:'待看',filters:{and:['note["状态"] == "未开始"']}});
 assert.deepEqual(entryTargets(stringify(doc),path).map(x=>x.view),['表格','待看']);
 const plain={type:'table',name:'Local',order:['file.name'],nebulaRecords:{folder:'Examples'}};
 const collect=(views,filters={and:['file.folder == "Examples"']})=>entryTargets(stringify({filters,views}),path);
 assert.equal(collect([plain]).length,1);
 assert.equal(collect([plain,plain]).length,0);
 assert.equal(collect([{...plain,nebulaAllowCreate:false}]).length,0);
 assert.equal(collect([plain],{}).length,0);
 assert.equal(collect([plain],{and:['file.folder == "Other"']}).length,0);
 assert.equal(collect([table],{and:['file.folder == "Examples"','note["nf_source_collection"] == "different"']}).length,0);
 assert.equal(collect([{...plain,filters:'file.path == "Examples/X.md"'}]).length,0);
});
test('sidebar capture uses a bound schema, retains the title when changing view and opens only on demand',async t=>{
 const x=templateFixture(t),calls=[],release=[],cmd=[];
 const doc=parse(x.f.localDatabase('Examples','demo').text);
 doc.views.push({...doc.views[0],name:'草稿',filters:{and:['note["状态"] == "未开始"']}});
 x.base.basename='Examples';x.text.set(x.base,stringify(doc));
 const file={path:'Examples/Added.md'};
 const start=x.f.registerQuickEntry({app:x.app,addCommand:c=>cmd.push(c),register:f=>release.push(f)},()=>({
  async handle(payload){calls.push(payload);x.files.set(file.path,file);return {ok:true,result:{path:file.path}};}
 }));
 assert.equal(cmd[0].checkCallback(true),true);
 assert.equal(await start(x.base.path),true);
 const modal=x.modals.at(-1),el=modal.contentEl,input=el.querySelector('input');
 assert.ok(modal.modalEl.classList.contains('nf-entry-modal'));
 assert.equal(input.getAttribute('enterkeyhint'),'done');
 input.value='Added';input.oninput();
 for(const event of [{isComposing:true},{keyCode:229},{repeat:true}]) input.onkeydown({key:'Enter',...event});
 await new Promise(setImmediate);assert.equal(calls.length,0);
 const select=el.querySelector('.nf-entry-scope');select.value='草稿';select.onchange();
 assert.match(el.textContent,/状态 · 未开始/);assert.equal(input.value,'Added');
 assert.ok(el.querySelector('.nf-template-select'));
 assert.equal(calls.length,0);
 el.querySelector('.mod-cta').click();await new Promise(setImmediate);
 assert.equal(calls.length,1);assert.equal(calls[0].view,'草稿');
 assert.equal(calls[0].database,'Examples.base');assert.equal(calls[0].expectedSchemaRevision.length,64);
 assert.deepEqual(x.open,[]);
 x.notices.at(-1).querySelector('button').click();assert.deepEqual(x.open,[file.path]);
 release.forEach(f=>f());
});
test('a cancelled pending quick entry cannot open a modal after plugin unload',async t=>{
 const x=templateFixture(t),release=[];let finish;
 const start=x.f.registerQuickEntry({app:x.app,addCommand(){},register:f=>release.push(f)},()=>assert.fail('unloaded'));
 x.app.vault.read=()=>new Promise(r=>finish=r);
 const opening=start(x.base.path);release.forEach(f=>f());
 finish(x.f.localDatabase('Examples','demo').text);
 assert.equal(await opening,true);
 assert.equal(x.modals.length,0);
});
