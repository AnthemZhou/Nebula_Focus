const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const {JSDOM}=require('jsdom');
const {parse,stringify}=require('yaml');

const code=buildSync({stdin:{contents:'export * from "./src/notion-views";export * from "./src/notion-templates";export * from "./src/notion-view-model";export * from "./src/notion-card-actions";',
 resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'cjs',platform:'node',external:['obsidian']}).outputFiles[0].text;
function fixture(t,kind,values,layout={},opts={}) {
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
  workspace:{getLeaf:()=>({openFile:f=>open.push(f.path)})},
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
 new Function('module','exports','require',code)(m,m.exports,k=>k==='obsidian'?{TFile,TFolder,BasesView,Modal,Menu,Notice:class{constructor(v){if (v?.nodeType===11) notices.push(v);else errors.push(v);}hide(){}},
  setIcon:(el,id)=>{el.dataset.icon=id;},getFrontMatterInfo:t=>({exists:true,frontmatter:t.split('---\n')[1],contentStart:t.indexOf('\n---\n')+5}),parseYaml:parse,stringifyYaml:stringify}:require(k));
 const settings={nebulaLayout:{kind,sourceView:'ref',...layout},nebulaTable:{titleProperty:'Name',titleColumn:'formula.Link'},
  nebulaRecords:{folder:'Examples',defaults:{nf_source_collection:'demo'},fields:{Stage:{type:'select',options:['Todo','Done','Later'],optionColors:{Todo:'blue',Done:'green'}},Name:{type:'text'}}},...opts};
 const reg={};
 const commands=[];app.workspace.on=()=>({});app.vault.getAbstractFileByPath=p=>files.get(p);
 m.exports.registerNotionViews({app,addCommand:c=>commands.push(c),registerEvent(){},registerBasesView:(id,r)=>reg[id]=r},()=>({queueWrite:fn=>fn(),handle:payload=>app.handle(payload)}));
 assert.equal(Object.keys(reg).length,5);
 const View=reg['nebula-'+kind],view=View.factory({},host);
 view.config={name:'Local',get:k=>settings[k],set:(k,v)=>{settings[k]=v},getDisplayName:key=>key};
 view.data={data:entries,properties:['formula.Link','note.Stage','note.Cost']};
 view.onload();view.onDataUpdated();
 t.after(()=>view.onunload());
 assert.equal(host.querySelector('.nf-layout-error')?.textContent,undefined);
 return {host,open,errors,menu,notices,view,settings,entries,text,modals,listeners,app,files,commands,TFile,TFolder,f:m.exports,doc,View};
}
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
test('unresolved original group leaves every row reachable, never invents properties',t=>{
 const x=fixture(t,'board',[{Name:'A'},{Name:'B'}],{originalGroupMissing:true});
 assert.equal(x.host.querySelectorAll('.nf-view-card').length,2);
 assert.equal(x.host.querySelector('.nf-view-card').draggable,false);
 assert.ok(x.host.querySelector('select[aria-label="按字段分组"]'));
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
 for (const k of ['Name','Start','Unavailable','Frozen','Total']) assert.equal(m.querySelector('[aria-label="编辑属性 · '+k+'"]'),null);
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
