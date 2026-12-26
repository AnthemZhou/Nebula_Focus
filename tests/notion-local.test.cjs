const test=require('node:test');
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const {parse,stringify}=require('yaml');
const {EventEmitter}=require('node:events');
const {strToU8,zipSync,unzipSync}=require('fflate');
const modules=['notion-rule-clock','notion-new-base','notion-base-fields','notion-rule-workspace','notion-rule-refresh','notion-formula','notion-aggregate','notion-live','notion-formula-editor','notion-field-manager','notion-board-setup','notion-restore','notion-import-layout','record-rules'];
const code=buildSync({stdin:{contents:modules.map(k=>'export * from "./src/'+k+'";').join('\n'),loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,format:'cjs',platform:'node',external:['obsidian']}).outputFiles[0].text;
const notices=[], fm=text=>/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
const m={exports:{}};
new Function('module','exports','require','window',code)(m,m.exports,k=>k==='obsidian'?{
  getFrontMatterInfo:text=>({exists:!!fm(text),frontmatter:fm(text)}),parseYaml:parse,Modal:class{},Notice:class{constructor(msg){notices.push(msg);}}
}:require(k),global);
const f=m.exports;

test('common expression functions, Chinese variables, short-circuiting, aliases and precision',()=>{
 const ev=s=>f.evaluateFormula(f.parseFormula(s,true),()=>null);
 assert.equal(ev('let(总数, sum([3, 4, 7]), round(总数 / 3, 2))'),4.67);
 assert.equal(ev('if(false, 1 / 0, [2, 2, 3].unique().reverse().first())'),3);
 assert.equal(ev('mean(2, 4, 6) + median([10, 11, 7, 100])'),14.5);
 assert.equal(ev('min(-3, 8) + max(3, 6) + mod(10, 3) + 6 % 4'),6);
 assert.equal(ev('formatDate("2025-02-10T03:04:00Z", "YYYY/MM/DD HH:mm")'),'2025/02/10 03:04');
 assert.equal(ev('[2,4].every(current % 2 == 0)'),true);
 assert.equal(ev('concat(["A"], ["b"]).join(" ").lower()'),'a b');
 assert.throws(()=>ev('round(1,99)'));
 assert.throws(()=>ev('prop("x").constructor()'));
});
test('aggregation distinguishes missing, zero and false, and handles dates and empty sets',()=>{
 const a=f.summarize;
 assert.equal(a('count',[0,null,2]),3);assert.equal(a('not_empty',[0,null,2]),2);
 assert.equal(a('sum',[]),0);assert.equal(a('average',[]),null);assert.equal(a('average',[0,null,8]),4);
 assert.equal(a('median',[8,3,1,4]),3.5);assert.equal(a('range',[8,3,1,4]),7);
 assert.deepEqual(a('show_unique',[0,0,1,1]),[0,1]);assert.equal(a('unique',[false,true,false]),2);
 assert.equal(a('percent_unchecked',[true,false,true,false]),0.5);
 assert.equal(a('earliest_date',['2026-04-05','2025-04-06']),'2025-04-06');
 assert.equal(a('date_range',['2026-04-01','2026-04-10']),9);
 assert.throws(()=>a('sum',[1,'two']));assert.throws(()=>a('__proto__',[1,2]));
});
test('multi-option, literal and date filters keep the same record boundary as Bases',()=>{
 const query=f.recordFilter([{and:['list(note["Type"]).contains("W")','note["Date"] >= date("2026-04-01")','note["Date"] <= date("2026-05-01")']}]);
 const check=(Type,Date)=>query.test({path:'Example.md',properties:{Type,Date}});
 assert.deepEqual(query.unsupported,[]);assert.ok(check(['A','W'],'2026-04-01'));
 assert.ok(check('W','2026-04-17T12:10:00+08:00'));
 assert.ok(!check(['W'],'2026-03-31'));assert.ok(!check('WW','2026-04-15'));assert.ok(!check('W',null));
 assert.equal(f.recordFilter(['note.Date >= date("2026-02-31")']).unsupported.length,1);
 assert.equal(f.recordFilter(['list(note.Type).contains(other)']).unsupported.length,1);
});
function environment() {
 const files=new Map(),contents=new Map(),metadata=new Map(), events=new EventEmitter(), writes=[],cleanups=[];
 const add=(path,text)=>{
  const file={name:path.split('/').pop(),path,extension:path.split('.').pop()};
  files.set(path,file);contents.set(path,text);
  if(file.extension==='md') metadata.set(file,{frontmatter:parse(fm(text))});
  return file;
 };
 const read=file=>contents.get(file.path);
 const update=(file,text)=>{
  contents.set(file.path,text);events.emit('modify',file);
  if(file.extension==='md'){
   metadata.set(file,{frontmatter:parse(fm(text))});events.emit('changed',file,text,metadata.get(file));
  }
 };
 const on=(key,fn)=>{events.on(key,fn);return()=>events.off(key,fn);};
 const app={workspace:{onLayoutReady:fn=>fn()},vault:{
  getAbstractFileByPath:path=>files.get(path),getFileByPath:path=>files.get(path),getFiles:()=>[...files.values()],
  getMarkdownFiles:()=>[...files.values()].filter(x=>x.extension==='md'),read,cachedRead:read,on,
  create:add,process:async(file,fn)=>{const result=fn(read(file));writes.push(file.path);update(file,result);},
  adapter:{exists:p=>contents.has(p),stat:p=>({size:contents.get(p)?.length}),writeBinary:(p,t)=>contents.set(p,t),readBinary:p=>contents.get(p)}
 },metadataCache:{on,getFileCache:file=>metadata.get(file),getFirstLinkpathDest:()=>undefined}};
 const plugin={register:fn=>cleanups.push(fn),registerEvent:fn=>cleanups.push(fn)};
 const dispose=()=>cleanups.forEach(fn=>fn());
 return {add,read,update,app,writes,metadata,contents,events,plugin,dispose};
}
function fixture(){
 const x=environment(), {add}=x;
 const rollup={relation_property_name:'Rows',rollup_property_name:'Subtotal',function:'sum'};
 const schema={version:1,autoRefresh:true,sources:{
  master:{folder:'Data/Projects',properties:{Rows:{type:'relation',relation:{data_source_id:'items',dual_property:{synced_property_name:'Parent'}}},
    Result:{type:'rollup',rollup},Rounded:{type:'formula',formula:{expression:'round(prop("Result"), 2)'}}}},
  items:{folder:'Data/Deliveries',properties:{Parent:{type:'relation',relation:{data_source_id:'master'}},Quantity:{type:'number'},Unit:{type:'number'},
    Subtotal:{type:'formula',formula:{expression:'prop("Unit") * prop("Quantity")'}}}}}};
 const rules=add(f.RULES_FILE,JSON.stringify(schema));
 const a=add('Data/Projects/P.md','---\nnf_source_collection: master\nRows: ["[[Data/Deliveries/D]]"]\nResult: 0 # intact\nRounded: 0\n---\nDo not rewrite me.');
 const b=add('Data/Deliveries/D.md','---\nnf_source_collection: items\nParent: ["[[Data/Projects/P]]"]\nUnit: 4.6\nQuantity: 2\nSubtotal: 0\n---\n');
 const run=()=>f.updateLocalCalculations(x.app,rules,()=>true,()=>{});
 return {...x,schema,rules,a,b,run,rollup};
}
test('simultaneous embeds share a single rules read and index, but never reuse results on the next event',async()=>{
 const x=fixture();
 const vault=x.app.vault,all=vault.getMarkdownFiles.bind(vault),read=vault.cachedRead.bind(vault);
 let indexes=0,reads=0;
 vault.getMarkdownFiles=()=>{indexes++;return all();};
 vault.cachedRead=async file=>{reads++;return read(file);};
 const open=()=>f.loadRuleWorkspace(x.app,x.rules);
 const [a,b]=await Promise.all([open(),open(),open()]);
 assert.equal(indexes,1);assert.equal(reads,1);
 assert.notEqual(a,b);assert.equal(a.model,b.model);
 a.sources={};assert.ok(b.sources.items);
 assert.equal(b.model.get(b.rows.get(x.a.path),'Result'),9.2);
 x.update(x.b,x.read(x.b).replace('Quantity: 2','Quantity: 3'));
 const fresh=await open();
 assert.equal(indexes,2);assert.equal(reads,2);
 assert.equal(fresh.model.get(fresh.rows.get(x.a.path),'Rounded'),13.8);
 assert.equal(x.writes.length,0);
});
test('index pass refreshes both ends of a relation, preserves source and stops after one write per changed note',async()=>{
 const x=fixture();
 const foreign=x.add('Tests/NotAMember.md','---\nnf_source_collection: items\nQuantity: 8\nUnit: 5\n---\n');
 const report=await x.run();assert.deepEqual(report,{written:2,evaluated:3,errors:0,waiting:false});
 assert.match(x.read(x.a),/Result: 9.2 # intact/);assert.match(x.read(x.a),/Do not rewrite me\.$/);
 assert.equal(parse(fm(x.read(x.b))).Subtotal,9.2);
 assert.equal((await x.run()).written,0);
 x.update(x.b,x.read(x.b).replace('Quantity: 2','Quantity: 5'));
 assert.equal((await x.run()).written,2);assert.equal(parse(fm(x.read(x.a))).Rounded,23);
 assert.equal(x.writes.includes(foreign.path),false);
});
test('missing metadata, conflicts, unavailable links, nested ownership and disabled mode cannot overwrite totals',async()=>{
 const x=fixture();const saved=x.metadata.get(x.b);
 x.metadata.delete(x.b);assert.equal((await x.run()).waiting,true);assert.deepEqual(x.writes,[]);
 x.metadata.set(x.b,saved);
 const before=x.read(x.b);x.contents.set(x.b.path,before.replace('Quantity: 2','Quantity: 9'));
 const r=await x.run();assert.ok(r.errors);assert.deepEqual(x.writes,[]);assert.equal(x.read(x.b).includes('Subtotal: 0'),true);
 x.update(x.b,before);x.update(x.a,x.read(x.a).replace('Deliveries/D','Deliveries/Absent'));
 assert.equal((await x.run()).errors,2);assert.match(x.read(x.a),/Result: 0/);
 x.add('Data/Deliveries/'+f.RULES_FILE,JSON.stringify(x.schema));
 assert.equal((await x.run()).errors,2);
 x.update(x.rules,JSON.stringify({...x.schema,autoRefresh:false}));assert.equal((await x.run()).evaluated,0);
});
test('edit scheduler batches metadata events, ignores its own patches, and stops after unloading',async()=>{
 const x=fixture(), delay=ms=>new Promise(r=>setTimeout(r,ms));
 new f.LocalCalculations(x.app,()=>({queueWrite:fn=>fn()})).register(x.plugin);
 for(const n of [6,7,8])x.update(x.b,x.read(x.b).replace(/Quantity: \d+/,'Quantity: '+n));
 await delay(590);
 assert.equal(parse(fm(x.read(x.a))).Result,36.8);assert.equal(x.writes.length,2);
 await delay(400);assert.equal(x.writes.length,2);
 x.dispose();x.update(x.b,x.read(x.b).replace('Quantity: 8','Quantity: 0'));await delay(370);
 assert.equal(x.writes.length,2);
});
test('rollup editor saves with conflict and cycle checks, preserving unrelated fields',async()=>{
 const x=fixture(), draft={...x.rollup,function:'average'};
 await f.saveRollup(x.app,x.rules,'master','Result',x.rollup,draft);
 assert.equal(JSON.parse(x.read(x.rules)).sources.master.properties.Result.rollup.function,'average');
 await assert.rejects(async()=>f.saveRollup(x.app,x.rules,'master','Result',x.rollup,draft),/已在别处/);
 const properties=x.schema.sources.items.properties;
 properties.Subtotal.formula.expression='prop("Parent").map(current.prop("Result")).sum()';
 assert.throws(()=>f.withRollup(x.schema.sources,'master','Result',draft),/循环/);
 assert.throws(()=>f.withRollup(x.schema.sources,'master','Result',{...draft,rollup_property_name:'Missing'}));
});
const id=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0'),db=id(1),sid=id(2),view=id(3),ghost=id(4);
function snapshot() {
 const all='All', name='Pictures', base='Work/Photos.base';
 const manifest={databaseSources:{[db]:sid},views:{[db]:[view,ghost]},pagesAndDatabases:{[sid]:base},
  converted:{[view]:{db,sid,name},['all:'+sid]:{db,sid,name:all}},layoutDifferences:{[ghost]:{name:'Dynamic',reason:['未取得 feed 设置']}}};
 const schema={id:sid,properties:{Image:{id:'%3D',type:'files'},Stage:{id:'S',type:'status'},N:{type:'number'},Twice:{type:'formula',formula:{expression:'prop("N") * 2'}}}};
 const data={manifest,['datasource/'+sid]:schema,['view/'+view]:{id:view,data_source_id:sid,type:'gallery',configuration:{cover:{type:'property',property_id:'='},cover_size:'large'},quick_filters:{S:{status:{equals:['First','Second']}}}}};
 const baseText=stringify({views:[name,all].map((n,i)=>({name:n,type:'table',sort:[{property:'note.N',direction:'DESC'}],filters:i?{}:{and:['note["Stage"] == ["First", "Second"]']},nebulaRecords:{defaults:{nf_source_collection:sid}}}))});
 return {base,baseText,data,zip:()=>zipSync(Object.fromEntries(Object.entries(data).map(([k,o])=>[k+'.json',strToU8(JSON.stringify(o))])))};
}
test('source-only migration keeps customized Bases settings and formulas, repairs option filters and adds just one feed',async()=>{
 const s=snapshot(),x=environment();
 x.contents.set('.notion-backup/Notion-source.zip',s.zip());const file=x.add(s.base,s.baseText);
 const u=await f.prepareLocalUpgrade(x.app);assert.equal(u.layouts,2);assert.equal(u.filters,1);
 const zip=await f.applyLocalUpgrade(x.app,u);
 assert.equal(new TextDecoder().decode(unzipSync(new Uint8Array(x.contents.get(zip)))[s.base]),s.baseText);
 const views=parse(x.read(file)).views;
 assert.deepEqual(views.map(e=>e.type),['nebula-gallery','nebula-feed','table']);
 assert.equal(views[0].nebulaLayout.coverProperty,'Image');assert.equal(views[0].sort[0].direction,'DESC');
 assert.equal(views[0].filters.and[0].or.length,2);
 const original=JSON.parse(x.contents.get(f.RULES_FILE));original.sources[sid].properties.Twice.formula.expression='prop("N") * 3';
 x.contents.set(f.RULES_FILE,JSON.stringify(original));
 assert.equal((await f.prepareLocalUpgrade(x.app)).edits.length,0);
});
test('restore a descending chart that counts documents without a numerical measure',()=>{
 const s=snapshot(),raw=s.data['view/'+view];
 raw.type='chart';
 raw.configuration={chart_type:'line',x_axis:{property_id:'S',group_by:{group_by:'month'}},y_axis:{aggregator:'count'},sort:'x_descending'};
 const first=f.readNotionBackup(s.zip()).files.get(s.base)[0].layout;
 assert.equal(first.aggregate,'count');assert.equal(first.xOrder,'descending');assert.equal(first.period,'month');
 assert.equal(first.x,'Stage');assert.equal(first.y,undefined);
 raw.configuration.y_axis.aggregator='average';
 assert.throws(()=>f.readNotionBackup(s.zip()),/纵轴/);
});
test('unsafe paths and changes between preview and save are rejected',async()=>{
 const s=snapshot(),x=environment();x.contents.set('.notion-backup/Notion-source.zip',s.zip());
 const file=x.add(s.base,s.baseText),u=await f.prepareLocalUpgrade(x.app);x.update(file,'changed');
 await assert.rejects(f.applyLocalUpgrade(x.app,u),/预览后/);assert.equal(x.read(file),'changed');
 s.data.manifest.pagesAndDatabases[sid]='../bad.base';
 assert.throws(()=>f.readNotionBackup(s.zip()),/路径/);
});

function calculationSetup() {
 const x=fixture();
 const opts={defaults:{nf_source_collection:'master'}};
 const data={views:[{type:'table',name:'View',order:['file.name','note.Result'],nebulaRecords:opts},
  {type:'nebula-gallery',name:'Gallery',nebulaRecords:{...opts}}]};
 const text='# keep\n'+stringify(data,{aliasDuplicateObjects:false});
 const base=x.add('Data/Demo.base',text);
 const targets=f.calculationTargets(base,text,x.schema.sources);
 return {...x,targets,text,base};
}
test('new computed fields save only after validation and publish into just the selected table',async()=>{
 const x=calculationSetup();
 const add=(name,p)=>f.addCalculation(x.app,x.rules,x.targets[0],name,p);
 const formula=e=>({type:'formula',formula:{expression:e}});
 await assert.rejects(add('nf_id',formula('1')),/保留/);
 await assert.rejects(add('Result',formula('1')),/已存在/);
 await assert.rejects(add('Duplicated',formula('prop("Duplicated")')),/循环/);
 await assert.rejects(add('NotDefined',formula('prop("Missing")')),/找不到/);
 x.update(x.a,x.read(x.a).replace('Result: 0','Private: 10\nResult: 0'));
 await assert.rejects(add('Private',formula('0')),/同名/);
 assert.equal(x.text,x.read(x.base));
 await add('Double',formula('prop("Result") * 2'));
 assert.match(x.read(x.base),/^# keep\n/);
 assert.deepEqual(parse(x.read(x.base)).views[0].order,['file.name','note.Result','note.Double']);
 assert.equal(parse(x.read(x.base)).views[1].order,undefined);
 assert.equal((await x.run()).errors,0);
 assert.equal(parse(fm(x.read(x.a))).Double,18.4);
 await f.addCalculation(x.app,x.rules,x.targets[1],'RelatedCount',{type:'rollup',rollup:{...x.rollup,function:'count'}});
 await x.run();assert.equal(parse(fm(x.read(x.a))).RelatedCount,1);
});
test('new column rolls back when the rule file changes or its write fails',async()=>{
 const x=calculationSetup(),proc=x.app.vault.process,old=x.read(x.rules);
 x.app.vault.process=async(file,fn)=>{if(file===x.rules)throw Error('locked');return proc(file,fn);};
 await assert.rejects(f.addCalculation(x.app,x.rules,x.targets[0],'Tax',{type:'formula',formula:{expression:'1'}}),/locked/);
 assert.equal(x.read(x.base),x.text);assert.equal(x.read(x.rules),old);
 x.update(x.base,x.text+'# changed');
 await assert.rejects(f.addCalculation(x.app,x.rules,x.targets[0],'Tax',{type:'formula',formula:{expression:'1'}}),/视图已变化/);
 assert.equal(x.read(x.base),x.text+'# changed');assert.equal(x.read(x.rules),old);
});
test('board setup creates only declared choices, leaves unrelated views and existing notes untouched',async()=>{
 const x=fixture(),layout={sourceView:'B',originalGroupMissing:true};
 const records=()=>({folder:'Data/Projects',defaults:{nf_source_collection:'master'},fields:{}});
 const cfg={views:[{name:'Board',type:'nebula-board',nebulaLayout:layout,nebulaRecords:records()},
  {name:'Details',type:'table',nebulaTable:{tags:{}},nebulaRecords:records()},{name:'Unrelated',type:'table'}]};
 const settings={layout,folder:'Data/Projects',collection:'master'},text=stringify(cfg);
 const file=x.add('Data/Example.base',text),rule=x.read(x.rules),a=x.read(x.a),b=x.read(x.b);
 const next=()=>f.boardFieldPlan(text,settings,'Board','State',['Open','Done']);
 await f.addLocalProperty(x.app,x.rules,'master','State',{type:'select'},{file,text,next});
 const result=parse(x.read(file));
 assert.equal(result.views[0].groupBy.property,'note.State');assert.equal(result.views[0].nebulaLayout.originalGroupMissing,undefined);
 assert.equal(result.views[1].nebulaTable.tags.State,'single');
 assert.deepEqual(result.views[1].nebulaRecords.fields.State.options,['Open','Done']);
 assert.deepEqual(result.views[2],cfg.views[2]);assert.equal(x.read(x.a),a);assert.equal(x.read(x.b),b);
 assert.notEqual(x.read(x.rules),rule);
 assert.throws(()=>f.boardFieldPlan(text,settings,'Board','State',['Same','Same']));
 assert.throws(()=>f.boardFieldPlan(x.read(file),settings,'Board','Other',['Next']));
});

test('dependency index re-evaluates the edited chain, then rebuilds on membership, rule or relation changes',async()=>{
 const x=fixture(), index=new f.CalculationIndex();
 const c=x.add('Data/Deliveries/C.md','---\nnf_source_collection: items\nUnit: 1\nQuantity: 5\nSubtotal: 5\n---\n');
 const run=()=>f.updateLocalCalculations(x.app,x.rules,()=>true,()=>{},index);
 assert.equal((await run()).evaluated,4);
 assert.equal((await run()).evaluated,0);
 x.update(c,x.read(c).replace('Quantity: 5','Quantity: 6'));index.mark(c.path);
 assert.equal((await run()).evaluated,1);
 assert.equal(parse(fm(x.read(c))).Subtotal,6);
 x.update(x.b,x.read(x.b).replace('Quantity: 2','Quantity: 5'));index.mark(x.b.path);
 const changed=await run();assert.equal(changed.evaluated,3);assert.equal(changed.written,2);
 assert.equal(parse(fm(x.read(x.a))).Rounded,23);
 x.update(c,x.read(c).replace('Quantity: 6','Quantity: 6\nParent: ["[[Data/Projects/P]]"]'));index.mark(c.path);
 assert.equal((await run()).evaluated,4);assert.equal(parse(fm(x.read(x.a))).Rounded,29);
 x.schema.sources.master.properties.Rounded.formula.expression='prop("Result") * 2';
 x.update(x.rules,JSON.stringify(x.schema));
 assert.equal((await run()).evaluated,4);assert.equal(parse(fm(x.read(x.a))).Rounded,58);
 x.update(c,x.read(c).replace('Quantity: 6','Quantity: 0'));index.mark(c.path);
 await f.updateLocalCalculations(x.app,x.rules,()=>false,()=>{},index);
 assert.equal((await run()).evaluated,4);assert.equal(parse(fm(x.read(x.a))).Rounded,46);
});
test('branch changes discover new consumers of child values and unstable references never replace the last total',async()=>{
 const x=fixture(), index=new f.CalculationIndex();
 x.schema.sources.master.properties.Result={type:'formula',formula:{expression:'prop("Rows").filter(current.prop("Quantity") > 2).map(current.prop("Subtotal")).sum()'}};
 x.update(x.rules,JSON.stringify(x.schema));
 const run=()=>f.updateLocalCalculations(x.app,x.rules,()=>true,()=>{},index);
 await run();assert.equal(parse(fm(x.read(x.a))).Rounded,0);
 x.update(x.b,x.read(x.b).replace('Quantity: 2','Quantity: 5'));index.mark(x.b.path);
 await run();assert.equal(parse(fm(x.read(x.a))).Rounded,23);
 x.update(x.a,x.read(x.a).replace('Deliveries/D','Deliveries/Missing'));index.mark(x.a.path);
 assert.equal((await run()).errors,2);assert.equal(parse(fm(x.read(x.a))).Rounded,23);
});

test('a scope never treats a copied record as a second member or sums a partial relation',async()=>{
 const x=fixture();
 const extra=x.add('Projects copy/D.md',x.read(x.b));
 assert.equal((await f.loadRuleWorkspace(x.app,x.rules)).rows.has(extra.path),false);
 assert.equal(f.belongsToSource(x.rules,x.schema.sources,'items','Data/Deliveries copy/D.md'),false);
 delete x.schema.sources.items.folder;
 assert.equal(f.belongsToSource(x.rules,x.schema.sources,'items','OldFolder/D.md'),true);
 x.update(x.a,x.read(x.a).replace('Rows:', 'nf_unavailable_fields: [Rows]\nRows:'));
 const report=await x.run();
 assert.equal(report.errors,2);assert.match(report.firstError,/尚未完整导入/);
 assert.equal(parse(fm(x.read(x.a))).Result,0);
 x.update(x.a,x.read(x.a).replace('nf_unavailable_fields: [Rows]\n',''));
 assert.equal((await x.run()).errors,0);assert.equal(parse(fm(x.read(x.a))).Result,9.2);
});
test('a non-finite element in a computed list never gets serialized as null',async()=>{
 const x=fixture();
 x.schema.sources.items.properties.Subtotal.formula.expression='[2, sqrt(-1)]';
 x.update(x.rules,JSON.stringify(x.schema));
 const result=await x.run();assert.ok(result.errors);
 assert.equal(x.writes.length,0);
});
test('an unrelated touch without a cache event or a broken sibling scope cannot stall the next calculation',async()=>{
 const x=fixture();
 const file=x.add('Other/General.md','---\ntitle: Plain\n---\n');
 x.add('Other/'+f.RULES_FILE,'{"version":1}');
 new f.LocalCalculations(x.app,()=>({queueWrite:fn=>fn()})).register(x.plugin);
 x.events.emit('modify',file);
 x.events.emit('modify',x.a);
 x.update(x.b,x.read(x.b).replace('Quantity: 2','Quantity: 5'));
 await new Promise(r=>setTimeout(r,600));
 assert.equal(parse(fm(x.read(x.a))).Rounded,23);
 x.contents.set(x.b.path,x.read(x.b).replace('Quantity: 5','Quantity: 9'));
 x.events.emit('modify',x.b);
 await new Promise(r=>setTimeout(r,650));
 assert.equal(parse(fm(x.read(x.a))).Rounded,23);
 x.metadata.set(x.b,{frontmatter:parse(fm(x.read(x.b)))});
 x.events.emit('resolved');
 await new Promise(r=>setTimeout(r,570));
 assert.equal(parse(fm(x.read(x.a))).Rounded,41.4);
 x.dispose();
});

test('date formulas respect source calendars, offset timestamps, ISO weeks, month ends and ranges',()=>{
 const frozen=new Date(2026,3,9,23,19,48);
 const ev=expr=>f.evaluateFormula(f.parseFormula(expr,true),()=>null,undefined,false,undefined,frozen);
 assert.equal(ev('today()'),'2026-04-09');
 assert.equal(ev('now().formatDate("YYYY-MM-DD hh:mm A")'),'2026-04-09 11:19 PM');
 assert.equal(ev('parseDate("2024-02-29").dateAdd(1, "years")'),'2025-02-28');
 assert.equal(ev('dateSubtract("2024-03-31",1,"months")'),'2024-02-29');
 assert.equal(ev('dateAdd("2026-03-31T23:30:00+08:00",60,"minutes")'),'2026-04-01T00:30+08:00');
 assert.equal(ev('dateBetween("2026-01-01","2026-04-01","quarters")'),-1);
 assert.equal(ev('dateBetween("2025-03-01","2025-01-31","months")'),1);
 assert.equal(ev('dateBetween("2026-02-01","2026-01-01","days")'),31);
 assert.equal(ev('timestamp("1970-01-01T08:00+08:00")'),0);
 assert.equal(ev('week("2021-01-01")'),53);
 assert.equal(ev('day("2026-04-12")'),7);
 assert.equal(ev('dateRange("2026-01-01", "2026-03-12").dateEnd().date()'),12);
 assert.equal(ev('dateStart(dateRange("2026-01-01", "2026-03-12"))'),'2026-01-01');
 assert.equal(ev('parseDate("2026-04-09") < today() ? "old" : today() < now() ? "ok" : "future"'),'ok');
 assert.equal(ev('!false && true || false ? 2 : 1/0'),2);
 assert.equal(ev('/* check */ [5,2,7].sort().findIndex(current>2)'),1);
 assert.equal(ev('[5,2,7].find(current>9)'),null);
 assert.equal(ev('log2(8) + round(pi()) + log10(100)'),8);
 assert.throws(()=>ev('dateAdd("2025-02-29",1,"days")'),/日期/);
 assert.throws(()=>ev('dateAdd("2026-01-01",1,"wrong")'),/日期单位/);
 assert.throws(()=>ev('["sample"].first().prop("Anything")'),/关联/);
});
test('relation lookups after find, first and sort work with dependencies, and stale date ends are ignored',async()=>{
 const x=fixture(), schema=x.schema.sources;
 schema.items.properties.Period={type:'date'};
 x.update(x.b,x.read(x.b).replace('Unit: 4.6','Unit: 4.6\nPeriod: 2025-01-03\nnf_date_ranges:\n  Period: {start: 2025-01-03, end: 2025-01-07}'));
 const fields=schema.master.properties;
 fields.Rounded.formula.expression='prop("Rows").sort(current.prop("Unit")).first().prop("Subtotal")+prop("Rows").find(current.prop("Quantity")>1).prop("Quantity")';
 f.validateDependencies(schema,'master','Rounded');
 assert.throws(()=>f.validateDependencies(schema,'master','Rounded','prop("Rows").first().prop("Missing")'),/找不到/);
 fields.Result={type:'formula',formula:{expression:'prop("Rows").map(dateBetween(current.prop("Period").dateEnd(), current.prop("Period").dateStart(), "days")).sum()'}};
 x.update(x.rules,JSON.stringify(x.schema));
 assert.equal((await x.run()).errors,0);
 assert.equal(parse(fm(x.read(x.a))).Rounded,11.2);
 assert.equal(parse(fm(x.read(x.a))).Result,4);
 x.update(x.b,x.read(x.b).replace('Period: 2025-01-03','Period: 2025-01-04'));
 assert.equal((await x.run()).errors,0);
 assert.equal(parse(fm(x.read(x.a))).Result,0);
});

test('only time-dependent workspaces wake at the following local midnight or minute, without an edit',async()=>{
 const x=fixture(), index=new f.CalculationIndex();
 const run=clock=>f.updateLocalCalculations(x.app,x.rules,()=>true,()=>{},index,clock);
 const first=new Date(2025,11,31,23,59,41);
 await run(first);assert.equal(index.nextTick,undefined);
 const rounded=x.schema.sources.master.properties.Rounded.formula;
 rounded.expression='today()';
 x.update(x.rules,JSON.stringify(x.schema));await run(first);
 assert.equal(parse(fm(x.read(x.a))).Rounded,'2025-12-31');
 const midnight=new Date(2026,0,1);
 assert.equal(index.nextTick,midnight.getTime());
 assert.equal((await run(first)).evaluated,0);
 assert.equal((await run(midnight)).written,1);
 assert.equal(parse(fm(x.read(x.a))).Rounded,'2026-01-01');
 rounded.expression='minute(now())';
 x.update(x.rules,JSON.stringify(x.schema));await run(midnight);
 assert.equal(index.nextTick,midnight.getTime()+60000);
 assert.equal((await run(new Date(midnight.getTime()+60010))).written,1);
 assert.equal(parse(fm(x.read(x.a))).Rounded,1);
 rounded.expression='/* now() */ "today()"';
 x.update(x.rules,JSON.stringify(x.schema));await run(midnight);assert.equal(index.nextTick,undefined);
});

test('an upgrade restores currency/percentage formats without changing edited formats or raw numeric values',()=>{
 const ev=s=>f.evaluateFormula(f.parseFormula(s,true),()=>null);
 assert.equal(ev('formatNumber(0.123456, "percent", 2)'),'12.35%');
 assert.match(ev('formatNumber(2099, "yuan")'),/2,099\.00/);
 assert.equal(ev('formatNumber(2333.1415,"number_with_commas",1)'),'2,333.1');
 const plan={sources:{a:{properties:{X:{type:'number',numberFormat:'percent'},Y:{type:'number',numberFormat:'yuan'}}}}};
 const rules=JSON.stringify({version:1,autoRefresh:true,sources:{a:{properties:{X:{type:'number'},Y:{type:'number',numberFormat:'usd'}}}}});
 const actual=f.mergeLocalRules(rules,plan);
 assert.equal(JSON.parse(actual).sources.a.properties.X.numberFormat,'percent');
 assert.equal(JSON.parse(actual).sources.a.properties.Y.numberFormat,'usd');
 assert.equal(f.mergeLocalRules(actual,plan),actual);
});

test('create two empty local Bases and compute a new rollup of a formula through a user-created link',async()=>{
 const x=environment();
 const order=await f.createLocalBase(x.app,'Demo/Orders');
 const parts=await f.createLocalBase(x.app,'Demo/Lines');
 const rules=x.app.vault.getFileByPath('nebula-notion-rules.json');
 const sources=()=>f.readSources(x.read(rules));
 const parsed=file=>parse(x.read(file));
 const table=file=>f.calculationTargets(file,x.read(file),sources())[0];
 const items=table(parts).source,orders=table(order).source;
 assert.notEqual(items,orders);
 assert.equal(x.app.vault.getMarkdownFiles().length,0);
 assert.equal(f.readRuleDocument(x.read(rules)).autoRefresh,true);
 assert.deepEqual(parsed(parts).views.map(v=>v.type),['table','nebula-board','nebula-gallery','nebula-list','nebula-feed','nebula-calendar','nebula-timeline']);
 const add=async (file,key,type,setting)=>{
  const target=table(file),folder=sources()[target.source].folder;
  const field=f.inputField(rules,sources(),key,type,setting);
  await f.addLocalProperty(x.app,rules,target.source,key,field.spec,{...target.table,targetFolder:field.targetFolder,
   next:()=>f.inputFieldPlan(target.table.text,0,target.source,folder,field)});
 };
 await add(parts,'Quantity','number','number');
 await add(parts,'Price','number','yuan');
 await add(parts,'Labels','multi_select','Design，Review');
 await add(order,'Items','relation',items);
 await f.addCalculation(x.app,rules,table(parts),'Subtotal',{type:'formula',formula:{expression:'prop("Price") * prop("Quantity")'}});
 await f.addCalculation(x.app,rules,table(order),'Total',{type:'rollup',rollup:{relation_property_name:'Items',rollup_property_name:'Subtotal',function:'sum'}});
 for(const b of [parts,order]){
  const base=parsed(b);
  for(const [i,view]of base.views.entries()){
   const filter=f.recordFilter([base.filters,view.filters]);
   assert.deepEqual(filter.unsupported,[]);
   const schema=f.recordSchema(base,view,[],filter,{},b.path);
   assert.equal(schema.canCreate,true);
   assert.equal(schema.defaults.nf_source_collection,table(b).source);
   assert.equal(schema.titleProperty,'名称');
   const names=schema.fields.map(o=>o.key);
   if(b===order){
    assert.equal(schema.fields.find(o=>o.key==='Items').targetFolder,'Demo/Lines');
    assert.equal(view.order.includes('note.Total'),i===0);
   }else{
    assert.ok(names.includes('Price'));assert.equal(view.nebulaTable.tags.Labels,'multi');
    assert.equal(view.order.includes('note.Price'),i===0);
    assert.equal(view.order.includes('note.Subtotal'),i===0);
   }
  }
 }
 const row=(path,id,props)=>x.add(path,'---\n'+stringify({nf_source_collection:id,...props})+'---\n\nKeep body\n');
 const l=row('Demo/Lines/L.md',items,{Price:2.5,Quantity:4});
 const o=row('Demo/Orders/O.md',orders,{Items:['[[Demo/Lines/L]]']});
 const extra=row('Other/Stray.md',orders,{Items:['[[Demo/Lines/L]]']});
 const refresh=()=>f.updateLocalCalculations(x.app,rules,()=>true,()=>{});
 assert.equal((await refresh()).written,2);assert.equal(parse(fm(x.read(o))).Total,10);
 assert.equal(parse(fm(x.read(extra))).Total,undefined);
 x.update(l,x.read(l).replace('Quantity: 4','Quantity: 7'));
 assert.equal((await refresh()).written,2);assert.equal(parse(fm(x.read(o))).Total,17.5);
 assert.match(x.read(o),/Keep body/);
 assert.equal((await refresh()).written,0);
});
test('fresh Bases reuse nearest rules without changing refresh preference and undo failed publication',async()=>{
 const x=environment(), rules=x.add('Local/nebula-notion-rules.json',JSON.stringify({version:1,autoRefresh:false,sources:{}}));
 const base=await f.createLocalBase(x.app,'Local/Work');
 assert.equal(Object.values(f.readSources(x.read(rules)))[0].folder,'Work');
 assert.equal(f.readRuleDocument(x.read(rules)).autoRefresh,false);
 await assert.rejects(f.createLocalBase(x.app,'Local/Work'),/已有|已存在/);
 assert.equal(x.app.vault.getFileByPath(base.path),base);
 const removed=[];
 x.app.vault.process=async()=>{throw Error('blocked');};
 x.app.fileManager={trashFile:async f=>removed.push(f.path)};
 await assert.rejects(f.createLocalBase(x.app,'Local/New'),/blocked/);
 assert.deepEqual(removed,['Local/New.base']);
 assert.throws(()=>f.localDatabase('Local/../Hidden','id'));
 assert.throws(()=>f.localDatabase('.hidden/Test','id'));
 assert.throws(()=>f.localDatabase('_private/Test','id'));
 assert.throws(()=>f.inputField(rules,{},'target','relation','foreign'));
 assert.throws(()=>f.inputField(rules,{},'A','select','A,A'));
 assert.throws(()=>f.inputField(rules,{},'A','number','hidden'));
});

test('let, map, first and nested rollups keep both ends when only a remote end changes',async()=>{
 const x=fixture(),fields=x.schema.sources.master.properties;
 x.schema.sources.items.properties.Period={type:'date'};
 x.update(x.b,x.read(x.b).replace('Unit: 4.6','Unit: 4.6\nPeriod: 2026-01-30\nnf_date_ranges:\n  Period: {start: 2026-01-30, end: 2026-02-04}'));
 const formula=expression=>({type:'formula',formula:{expression}});
 const rollup=method=>({type:'rollup',rollup:{relation_property_name:'Rows',rollup_property_name:'Period',function:method}});
 fields.Original=rollup('show_original');fields.Latest=rollup('latest_date');
 fields.Earliest=rollup('earliest_date');fields.Days=rollup('date_range');
 fields.Nested=formula('let(span, prop("Rows").map(current.prop("Period")).first(), dateBetween(span.dateEnd(),span.dateStart(),"days"))');
 fields.ViaFirst=formula('prop("Rows").first().prop("Period").dateEnd()');
 fields.Again=formula('prop("Original").first().dateEnd()');
 fields.Scalar=formula('formatDate(prop("Rows").first().prop("Period"),"YYYY-MM-DD")');
 x.update(x.rules,JSON.stringify(x.schema));
 const idx=new f.CalculationIndex(),run=()=>f.updateLocalCalculations(x.app,x.rules,()=>true,()=>{},idx);
 for (const [end,days] of [['2026-02-04',5],['2026-02-08',9]]) {
  x.update(x.b,x.read(x.b).replace('end: 2026-02-04','end: '+end));idx.mark(x.b.path);
  assert.equal((await run()).errors,0);
  const read=parse(fm(x.read(x.a)));
  assert.equal(read.Nested,days);assert.equal(read.Days,days);assert.equal(read.Latest,end);
  assert.equal(read.Earliest,'2026-01-30');assert.equal(read.Scalar,'2026-01-30');
  assert.equal(read.ViaFirst,end);assert.equal(read.Again,end);
  assert.deepEqual(read.Original,['2026-01-30 → '+end]);
 }
});
test('date aggregates reject invalid calendar days and reversed dates, compare actual times and retain whole calendar days',()=>{
 const a=f.summarize;
 assert.equal(a('date_range',['2026-03-07','2026-03-09']),2);
 assert.equal(a('date_range',['2026-01-31 → 2026-02-02','2026-01-12']),21);
 assert.equal(a('latest_date',['2026-02-02T09:00+09:00','2026-02-02T02:00Z']),'2026-02-02T02:00Z');
 for(const v of ['2026-02-30','abc','2026-01-04 → 2026-01-03','2026-02-01 → 2026-02-03 → 2026-02-04'])
   assert.throws(()=>a('latest_date',[v]),/日期/);
});

test('formula string matching and replacement handle Unicode, captures, empty matches and bounded expansion',()=>{
 const ev=expr=>f.evaluateFormula(f.parseFormula(expr,true),key=>key==='Title'?'图12 甲3 👋':'');
 assert.equal(ev('prop("Title").test("[0-9]+")'),true);
 assert.equal(ev('test("a","[0-9]")'),false);
 assert.deepEqual(ev('match(prop("Title"),"[0-9]+")'),['12','3']);
 assert.deepEqual(ev('match("two","[0-9]+")'),[]);
 assert.deepEqual(ev('match("👋上海", ".")'),['👋','上','海']);
 assert.equal(ev('prop("Title").replace("[0-9]+","#")'),'图# 甲3 👋');
 assert.equal(ev('prop("Title").replaceAll("([0-9]+)","[$1]")'),'图[12] 甲[3] 👋');
 assert.equal(ev('replaceAll("abc","^|$","!")'),'!abc!');
 assert.equal(ev('replaceAll("123","[0-9]","$$$&")'),'$1$2$3');
 assert.equal(ev('repeat("列",3)'),'列列列');
 assert.equal(ev('repeat("列",0)'),'');
 assert.throws(()=>ev('prop("Title").match("[a-")'),/RE2/);
 assert.throws(()=>ev('repeat("a",80000)'),/过长/);
 assert.throws(()=>ev('repeat("a",-1)'),/次数/);
 assert.throws(()=>ev('repeat("a",6000).match("a")'),/过多/);
 assert.throws(()=>ev('repeat("a",6000).replaceAll("(.+)",repeat("$1",20))'),/过长/);
 assert.equal(ev('add(2,4).multiply(5).subtract(3).divide(3)'),9);
 assert.equal(ev('cbrt(-8)'),-2);assert.throws(()=>ev('divide(3,0)'),/除数/);
});

test('one evaluation reuses invariant nested lists but never captures an outer item, index or a previous record',()=>{
 const formula=f.parseFormula('prop("Values").map(prop("Values").filter(current > 1).length() + index).sum()',true);
 let reads=0;
 const run=list=>f.evaluateFormula(formula,()=>{reads++;return list;});
 assert.equal(run([1,2,3]),9);
 assert.equal(reads,2);
 assert.equal(run([1,0]),1);assert.equal(reads,4);
 const ev=source=>f.evaluateFormula(f.parseFormula(source,true),()=>null);
 assert.deepEqual(ev('[1,2,3].map(let(bound,current, [1,2,3].filter(current > bound).length()))'),[2,1,0]);
 assert.deepEqual(ev('[["a"],["b","c"]].map(current.map(index + 1).sum())'),[1,3]);
 assert.deepEqual(ev('[1,2,3].map(index + [4,5].map(index).sum())'),[1,2,3]);
 assert.deepEqual(ev('[1,2].map(if(current==1,"ok",repeat("b",current)))'),['ok','bb']);
 const rel=f.relationList(['a','b','c'],k=>k==='a'?1:2);
 assert.deepEqual(f.evaluateFormula(f.parseFormula('prop("Rows").map(current.prop("Value")+index)',true),()=>rel),[1,3,4]);
});
test('overgrown intermediate expressions stop safely and the next evaluation still runs',()=>{
 const ev=(source,list=[])=>f.evaluateFormula(f.parseFormula(source,true),()=>list);
 assert.throws(()=>ev('('.repeat(500)+'1'+')'.repeat(500)),/嵌套/);
 assert.throws(()=>ev('1'+' + 2'.repeat(400)),/嵌套/);
 assert.throws(()=>ev('prop("Test").join(repeat("A",65536))',Array(100).fill('')),/过长/);
 assert.throws(()=>ev('let(x, prop("Test"), x.map(x).length())',Array(1000).fill(1)),/中间结果/);
 assert.throws(()=>ev('prop("Test").map(let(x,current,prop("Test").map(current+x).sum()))',Array(600).fill(1)),/计算步骤|中间结果/);
 assert.equal(ev('prop("Test").sum()',[1,2]),3);
});

test('local upgrade carries calendar and timeline date fields through the same offline restore path',async()=>{
 for (const type of ['calendar','timeline']) {
  const s=snapshot(),x=environment();
  Object.assign(s.data['datasource/'+sid].properties,{Start:{type:'date',id:'A%2FB'},End:{type:'date',id:'end'}});
  const payload=s.data['view/'+view];
  payload.type=type;payload.configuration=type==='calendar'?{date_property_id:'A/B',view_range:'week',show_weekends:false}:
     {date_property_id:'A/B',end_date_property_id:'end',show_table:false,preference:{zoom_level:'quarter',center_timestamp:1792756800000}};
  const file=x.add(s.base,s.baseText);
  x.contents.set('.notion-backup/Notion-source.zip',s.zip());
  await f.applyLocalUpgrade(x.app,await f.prepareLocalUpgrade(x.app));
  const [restored]=parse(x.read(file)).views;
  assert.equal(restored.type,'nebula-'+type);
  const layout=restored.nebulaLayout;
  assert.equal(layout.defaultDate,'Start');
  if (type==='calendar') {
   assert.equal(layout.zoom,'week');assert.equal(layout.weekends,false);
  } else {
   assert.equal(layout.zoom,'quarter');assert.equal(layout.endDate,'End');
   assert.equal(layout.centerTimestamp,1792756800000);assert.equal(layout.showTable,false);
  }
  assert.equal((await f.prepareLocalUpgrade(x.app)).edits.length,0);
  payload.configuration.date_property_id='lost';
  assert.throws(()=>f.readNotionBackup(s.zip()),/日期字段/);
 }
});

test('minute changes update only timed sources and their consumers, including clock corrections and midnight',async()=>{
 const x=fixture(),index=new f.CalculationIndex();
 x.schema.sources.items.properties.Subtotal.formula.expression='minute(now())';
 x.schema.sources.days={folder:'Data/Days',properties:{Today:{type:'formula',formula:{expression:'today()'}}}};
 x.schema.sources.static={folder:'Data/Fixed',properties:{Const:{type:'formula',formula:{expression:'4 + 4'}}}};
 const day=x.add('Data/Days/M.md','---\nnf_source_collection: days\n---\n');
 for(let i=0;i<36;i++) x.add('Data/Fixed/'+i+'.md','---\nnf_source_collection: static\nConst: 8\n---\n');
 x.update(x.rules,JSON.stringify(x.schema));
 const run=(date,hour,minute)=>f.updateLocalCalculations(x.app,x.rules,()=>true,()=>{},index,new Date(2026,0,date,hour,minute));
 assert.equal((await run(1,23,58)).evaluated,40);
 assert.equal((await run(1,23,59)).evaluated,3);
 assert.equal(parse(fm(x.read(x.a))).Rounded,59);
 assert.equal((await run(1,23,59)).evaluated,0);
 assert.equal((await run(2,0,0)).evaluated,4);
 assert.equal(parse(fm(x.read(day))).Today,'2026-01-02');
 assert.equal(parse(fm(x.read(x.a))).Rounded,0);
 assert.equal((await run(1,23,52)).evaluated,4);
 assert.equal(parse(fm(x.read(day))).Today,'2026-01-01');
 assert.equal(parse(fm(x.read(x.a))).Rounded,52);
});

test('a conditional formula can release and reacquire a reader without altering its relation',async()=>{
 const x=fixture(),index=new f.CalculationIndex(),fields=x.schema.sources.master.properties;
 fields.Enabled={type:'checkbox'};
 fields.Result={type:'formula',formula:{expression:'if(prop("Enabled"), prop("Rows").map(current.prop("Subtotal")).sum(), 1)'}};
 x.update(x.rules,JSON.stringify(x.schema));
 x.update(x.a,x.read(x.a).replace('Rows:', 'Enabled: true\nRows:'));
 const run=()=>f.updateLocalCalculations(x.app,x.rules,()=>true,()=>{},index);
 await run();
 assert.equal(parse(fm(x.read(x.a))).Rounded,9.2);
 x.update(x.a,x.read(x.a).replace('Enabled: true','Enabled: false'));index.mark(x.a.path);
 assert.equal((await run()).evaluated,2);
 x.update(x.b,x.read(x.b).replace('Quantity: 2','Quantity: 4'));index.mark(x.b.path);
 assert.equal((await run()).evaluated,1);
 assert.equal(parse(fm(x.read(x.a))).Rounded,1);
 x.update(x.a,x.read(x.a).replace('Enabled: false','Enabled: true'));index.mark(x.a.path);
 assert.equal((await run()).evaluated,2);
 assert.equal(parse(fm(x.read(x.a))).Rounded,18.4);
 x.update(x.b,x.read(x.b).replace('Quantity: 4','Quantity: 5'));index.mark(x.b.path);
 assert.equal((await run()).evaluated,3);
 assert.equal(parse(fm(x.read(x.a))).Rounded,23);
});

test('an abandoned pass neither commits speculative edges nor swallows a late metadata notification',()=>{
 const index=new f.CalculationIndex(),sources={items:{properties:{}}};
 const rows=['a','b','c'].map(key=>({key,source:'items',properties:{}}));
 const pass=()=>index.start('rules',sources,rows);
 const first=pass();first.observe('a','b');first.commit();
 index.mark('a');
 const stale=pass();stale.observe('a','c');
 index.mark('b');stale.commit();
 const fresh=pass();assert.ok(fresh.selected('b'));assert.ok(fresh.selected('a'));
 fresh.observe('a','b');fresh.commit();
 index.mark('c');assert.equal(pass().selected('a'),false);
});

test('live embeds and cards share one clock per view and resume only relevant time-dependent chains',()=>{
 const sources={
  a:{properties:{children:{relation:{data_source_id:'b'}}}},
  b:{properties:{parent:{relation:{data_source_id:'a'}},time:{formula:{expression:'minute(now())'}}}},
  c:{properties:{day:{formula:{expression:'today()'}}}},
  d:{properties:{label:{formula:{expression:'"today()" /* now() */'}}}}
 };
 const doc=new EventTarget();doc.visibilityState='visible';
 const pending=new Map();
 const win={document:doc,setTimeout(fn,ms){pending.set(fn,ms);return fn;},clearTimeout(fn){pending.delete(fn);}};
 let count=0, now=new Date(2026,4,5,16,7,12);
 const clock=new f.RuleTimer(()=>now);
 const add=id=>clock.include(win,sources,f.relatedRuleSources(sources,[id]),()=>count++);
 const focus=()=>doc.dispatchEvent(new Event('visibilitychange'));
 add('d');assert.equal(pending.size,0);
 add('c');const previous=[...pending.keys()][0];
 add('a');add('c');
 assert.deepEqual([...pending.values()],[48000]);
 // A cancelled timer may already be queued. A browser timer may also fire early.
 now=new Date(2026,4,5,16,7,59,999);
 previous();[...pending.keys()][0]();assert.deepEqual([...pending.values()],[1]);
 doc.visibilityState='hidden';now=new Date(2026,4,5,16,9);
 [...pending.keys()][0]();focus();assert.equal(count,0);
 doc.visibilityState='visible';focus();focus();assert.equal(count,1);assert.equal(pending.size,0);
 add('b');now=new Date(2026,4,5,15,9);focus();assert.equal(count,2);
 add('a');clock.reset();now=new Date(2026,4,6,15,9);focus();assert.equal(count,2);assert.equal(pending.size,0);
});
