const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const {version, id} = require('../manifest.json');
const code = buildSync({entryPoints:['src/mobile-version.ts'], bundle:true, write:false, external:['obsidian'], format:'cjs'}).outputFiles[0].text;

function watch(dir) {
  const notices = [], paths = [], tasks = new Map(), mod = {exports:{}};
  let seq = 0, onChange, dispose, read;
  const doc = {hidden:false, defaultView:{
    setTimeout(fn) {tasks.set(++seq, fn);return seq;},
    clearTimeout(n) {tasks.delete(n);}
  }};
  const adapter = {read(path) {paths.push(path); return read();}};
  new Function('require','module','exports',code)(()=>({Notice:class {constructor(msg) {notices.push(msg);}}}),mod,mod.exports);
  mod.exports.watchMobileVersion({
    manifest:{dir, version}, app:{vault:{adapter,configDir:'.custom'}},
    registerDomEvent(el, event, fn) {assert.equal(el,doc);assert.equal(event,'visibilitychange');onChange=fn;},
    register(fn) {dispose=fn;}
  },doc);
  return {paths,tasks,notices,dispose,visibility(hidden) {doc.hidden=hidden;onChange();},
    async tick(fn) {
      read=fn;
      assert.equal(tasks.size,1);
      const [key,run]=tasks.entries().next().value;
      tasks.delete(key);run();
      await new Promise(resolve=>setImmediate(resolve));
    }};
}

test('phone checks just the local manifest after resume and announces each mismatch once', async()=>{
  const f=watch('.test/plugins/nebula-focus');
  assert.deepEqual(f.paths,[]);
  await f.tick(()=>JSON.stringify({id,version}));
  assert.equal(f.notices.length,0);
  f.visibility(true);assert.equal(f.tasks.size,0);
  const next='99.1.3';
  for(let i=0;i<2;i++){
    f.visibility(false);f.visibility(false);
    await f.tick(()=>JSON.stringify({id,version:next}));
  }
  assert.deepEqual(f.paths,Array(3).fill('.test/plugins/nebula-focus/manifest.json'));
  assert.equal(f.notices.length,1);
  assert.ok(f.notices[0].includes(version) && f.notices[0].includes(next));
  f.visibility(false);f.dispose();assert.equal(f.tasks.size,0);
});

test('partial and unavailable cloud files are silent and stale reads are ignored',async()=>{
  const f=watch();
  for(const read of [()=>'{',()=>Promise.reject(Error('offline')),()=>JSON.stringify({id:'other',version:'99.0.0'})]){
    f.visibility(false);
    await f.tick(read);
  }
  assert.equal(f.paths[0],'.custom/plugins/nebula-focus/manifest.json');
  for (const stop of [()=>f.visibility(true), f.dispose]) {
    let complete;
    f.visibility(false);
    await f.tick(()=>new Promise(resolve=>{complete=resolve;}));
    stop();
    complete(JSON.stringify({id,version:'99.0.1'}));
    await new Promise(resolve=>setImmediate(resolve));
  }
  assert.deepEqual(f.notices,[]);
});
