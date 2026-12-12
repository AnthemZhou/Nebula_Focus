const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const code = buildSync({entryPoints:['src/finance-native-migration.ts'], bundle:true, write:false, platform:'node', format:'cjs', external:['obsidian']}).outputFiles[0].text;
const mod = {exports:{}};
new Function('require','module','exports',code)(() => ({parseYaml:JSON.parse,stringifyYaml:JSON.stringify,normalizePath:path=>path,parseLinktext:link=>({path:link.split('#')[0]}),Notice:class{}}),mod,mod.exports);
const {migrateFinanceBases} = mod.exports;

function fixture() {
  const original = JSON.stringify({views:[{type:'nebula-finance',name:'流水',titleProperty:'note.摘要',order:['摘要','金额']},{type:'table',name:'我的视图'}]});
  const files = new Map([['Finance.base',original],['Native.base','not serialized'],['Record.md','# Keep body']]);
  const backups = new Map(), directories = new Set(), writes = [];
  const vault = {configDir:'.obsidian',getFiles:()=>[...files.keys()].map(path=>({path,extension:path.split('.').pop()})),
    read:async file=>files.get(file.path), process:async(file,fn)=>{writes.push(file.path);files.set(file.path,fn(files.get(file.path)));},
    adapter:{exists:async path=>directories.has(path)||backups.has(path),mkdir:async path=>directories.add(path),write:async(path,text)=>backups.set(path,text)}};
  return {vault,files,backups,writes,original};
}
test('backs up exact original before conversion; preserves native views and never touches Markdown',async()=>{
  const f=fixture();
  const result=await migrateFinanceBases(f.vault,'nebula-focus');
  assert.deepEqual(result,{converted:['Finance.base'],failed:[]});
  const backup=JSON.parse([...f.backups.values()][0]);assert.equal(backup.content,f.original);assert.equal(backup.path,'Finance.base');
  assert.equal(JSON.parse(f.files.get('Finance.base')).views[1].name,'我的视图');
  assert.equal(f.files.get('Record.md'),'# Keep body');assert.equal(f.files.get('Native.base'),'not serialized');
  assert.deepEqual(f.writes,['Finance.base']);
  await migrateFinanceBases(f.vault,'nebula-focus');assert.equal(f.backups.size,1);assert.equal(f.writes.length,1);
});
test('backup failure leaves source untouched and is reported',async()=>{
  const f=fixture();f.vault.adapter.write=async()=>{throw Error('disk full');};
  assert.deepEqual(await migrateFinanceBases(f.vault,'nebula-focus'),{converted:[],failed:['Finance.base']});
  assert.equal(f.files.get('Finance.base'),f.original);assert.deepEqual(f.writes,[]);
});
test('concurrent user edits win over the prepared conversion',async()=>{
  const f=fixture(), changed=f.original+'\n';
  f.vault.process=async(file,fn)=>f.files.set(file.path,fn(changed));
  assert.deepEqual(await migrateFinanceBases(f.vault,'nebula-focus'),{converted:[],failed:['Finance.base']});
  assert.equal(f.files.get('Finance.base'),changed);assert.equal(f.backups.size,1);
});
test('malformed legacy config is reported without mutation',async()=>{
  const f=fixture();f.files.set('Finance.base',JSON.stringify({views:[{type:'nebula-finance',order:42}]}));
  assert.deepEqual(await migrateFinanceBases(f.vault,'nebula-focus'),{converted:[],failed:['Finance.base']});
  assert.equal(f.backups.size,0);assert.deepEqual(f.writes,[]);
});

test('startup leaves unopened cloud Bases alone and converts an opened legacy Base once', async()=>{
  const f=fixture(), listeners={}, commands=[], reads=[];
  const files=f.vault.getFiles().map(file=>({...file,stat:{mtime:100}}));
  f.vault.getFiles=()=>{throw Error('startup must not traverse the vault');};
  f.vault.getFileByPath=path=>files.find(file=>file.path===path);
  f.vault.read=async file=>{reads.push(file.path);return f.files.get(file.path);};
  const ws={on:(event,fn)=>{listeners[event]=fn;},onLayoutReady:fn=>fn(),getActiveFile:()=>null,getLeavesOfType:()=>[]};
  mod.exports.registerFinanceMigration({app:{vault:f.vault,workspace:ws,metadataCache:{}},manifest:{id:'nebula-focus'},
    register(){},registerEvent(){},registerMarkdownPostProcessor(){},addCommand:c=>commands.push(c)});
  assert.deepEqual(reads,[]);
  const file=f.vault.getFileByPath('Finance.base');
  listeners['file-open'](file);listeners['file-open'](file);
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(reads,['Finance.base']);assert.deepEqual(f.writes,['Finance.base']);assert.equal(commands.length,1);
});


test('a note and its rendered embeds share migration work and an unavailable Base can retry', async()=>{
  const f=fixture(), listeners={}, callbacks=[];
  const base={path:'Finance.base',extension:'base',stat:{mtime:1}};
  const note={path:'Home.md',extension:'md'};
  let post, attempts=0;
  f.vault.getFiles=()=>{throw Error('unrelated Bases must remain untouched');};
  f.vault.getFileByPath=path=>path===base.path?base:null;
  f.vault.read=async file=>{assert.equal(file,base);if(++attempts===1)throw Error('offline');return f.files.get(file.path);};
  const app={vault:f.vault,workspace:{on:(event,fn)=>{listeners[event]=fn;},onLayoutReady:fn=>fn(),
    getActiveFile:()=>note,getLeavesOfType:()=>[]},metadataCache:{getFileCache:()=>({embeds:[{link:'Finance.base#View'}]}),
    getFirstLinkpathDest:(path,from)=>{assert.equal(from,note.path);return f.vault.getFileByPath(path);}}};
  mod.exports.registerFinanceMigration({app,manifest:{id:'nebula-focus'},register:fn=>callbacks.push(fn),
    registerEvent(){},registerMarkdownPostProcessor:fn=>{post=fn;},addCommand(){}});
  await new Promise(r=>setImmediate(r));
  assert.equal(attempts,1);assert.deepEqual(f.writes,[]);
  const el={querySelectorAll:()=>[{getAttribute:()=>base.path}]};
  post(el,{sourcePath:note.path});listeners['file-open'](base);
  await new Promise(r=>setImmediate(r));
  assert.equal(attempts,2);assert.deepEqual(f.writes,[base.path]);
  callbacks.forEach(fn=>fn());post(el,{sourcePath:note.path});assert.equal(attempts,2);
});
