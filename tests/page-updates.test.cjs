const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const {fixture} = require('./page-sidebar-fixture.cjs');
const load = file => {
  const mod = {exports:{}};
  new Function('module','exports',buildSync({entryPoints:['src/'+file+'.ts'],bundle:true,platform:'node',
    format:'cjs',write:false}).outputFiles[0].text)(mod,mod.exports);
  return mod.exports;
};
const {ActivityIndex,activityGroups}=load('sidebar-activity');
const {buildPageTree,readPageTreeSettings}=load('page-tree');
const tick = f=>new Promise(resolve=>f.win.setTimeout(resolve,85));
const names = f=>[...f.doc.querySelectorAll('.bui-page-row')].map(r=>r.dataset.id);
const node = (path,mtime=0)=>({path,name:path.split('/').at(-1),stat:{mtime}});
const folder = (path,...children)=>({...node(path),children});
const now=Date.now(), day=86400000;

test('batched edits, ties and backward sync match a fresh outline and activity list across nested notes, external bases and hidden files',()=>{
  const records='Data/Records/'+'a'.repeat(32);
  const base='Data/Bases/'+'a'.repeat(32)+'.base';
  const paths=['Alpha.md','Alpha/One.md','Alpha/Two.md','Alpha/Two/One.md','Beta.md','Board.base','Board/Row.md',
    base,records+'/Row.md','Data/Pages/Example.md','Hidden.md','Missing.md'];
  const files=paths.map((path,i)=>node(path,now-i*day));
  const root=folder('/',files[0],folder('Alpha',files[1],files[2],folder('Alpha/Two',files[3])),files[4],files[5],
    folder('Board',files[6]), folder('Data',node('Data/schema.json'),node('Data/index.json'),node('Data/manifest.json'),
      folder('Data/Bases',files[7]),folder('Data/Records',folder(records,files[8])),folder('Data/Pages',files[9])),files[10]);
  const settings=readPageTreeSettings({sort:'modified',hiddenPaths:['Hidden.md']});
  const actual=buildPageTree(root,settings), index=new ActivityIndex(actual);
  let seed=7047;
  const random = n=>{seed=(1664525*seed+1013904223)>>>0; return seed%n;};
  for(let round=0;round<140;round++){
    const batch=new Map();
    for(let i=0;i<1+round%9;i++){
      const file=files[random(files.length)];
      const mtime = random(12)===0?0:now-day*random(42);
      file.stat.mtime=mtime;batch.set(file.path,mtime);
    }
    index.apply(batch);
    const expected=buildPageTree(root,settings);
    assert.deepEqual(actual,expected,'round '+round);
    assert.deepEqual(activityGroups(actual,new Date(now)),activityGroups(expected,new Date(now)));
  }
});

test('editing an imported note with the same display name avoids re-reading every alias, while a changed title rebuilds the visible row', async ()=>{
  const f=fixture();
  try {
    const File=f.find('Zebra.md').constructor;
    const imported=Array.from({length:300},(_,i)=>new File(String(i).padStart(32,'0')+'.md'));
    f.root.children.push(...imported);
    const sample=imported[0];
    f.metadata.set(sample.path,{frontmatter:{nf_source_id:sample.basename,aliases:['First']}});
    f.sidebar.onload();await f.view.onOpen();
    const tree=f.sidebar.tree(),before=f.row('Home');
    let reads=0;
    const cache=f.app.metadataCache;
    const read=cache.getFileCache;
    cache.getFileCache=file=>{reads++;return read(file);};
    f.metadata.get(sample.path).frontmatter.score=2;
    for (let i=0;i<6;i++) cache.trigger('changed',sample);
    await tick(f);
    assert.equal(f.sidebar.tree(),tree);
    assert.equal(f.row('Home'),before);
    assert.ok(reads<=12);
    f.metadata.get(sample.path).frontmatter.aliases=['Renamed'];
    cache.trigger('changed',sample);await tick(f);
    assert.notEqual(f.sidebar.tree(),tree);
    assert.equal(f.sidebar.tree().find(n=>n.id===sample.path).title,'Renamed');
    assert.equal(f.reads.length,0);
  } finally {f.close();}
});

test('date and tree reordering reuse visible controls and listeners, including a selected note, without duplicating an open',async()=>{
  for (const activityByDate of [false,true]) {
    const f=fixture({sort:'modified',activityByDate,expanded:['Home']},true,{mobile:true});
    try {
      const alpha=f.find('Alpha.md'),z=f.find('Zebra.md'),child=f.find('Home/Child.md');
      alpha.stat={mtime:now-day}; z.stat={mtime:now-3*day}; child.stat={mtime:now-7*day};
      f.sidebar.onload(); await f.view.onOpen();
      const a=f.row(alpha.path),b=f.row(z.path),c=f.row(child.path);
      a.focus();
      const edit=async(file,mtime)=>{file.stat.mtime=mtime;f.app.vault.trigger('modify',file);await tick(f);};
      await edit(alpha,now-day+1000);assert.equal(a,f.row(alpha.path));
      assert.equal(a.querySelector('time').dateTime,new Date(alpha.stat.mtime).toISOString());
      assert.ok(names(f).indexOf(alpha.path)<names(f).indexOf(z.path));
      await edit(z,now);
      assert.ok(names(f).indexOf(alpha.path)>names(f).indexOf(z.path));
      assert.equal(f.row(alpha.path),a);assert.equal(f.row(z.path),b);
      assert.equal(f.doc.activeElement,a); assert.equal(f.view.pageIcons.get(z.path).length,1);
      await edit(child,now+1000);
      assert.equal(f.row(child.path),c);
      if (activityByDate) assert.equal(names(f)[0],child.path);
      else assert.equal(f.row('Home').querySelector('time').dateTime,new Date(child.stat.mtime).toISOString());
      await edit(child,0);assert.equal(c.querySelector('time'),null);
      f.click(c);await f.settle();
      assert.deepEqual(f.opens,[{path:child.path,mode:false}]);
      assert.deepEqual(f.writes,[]);
    } finally {f.close();}
  }
});

test('reordering above the reading position preserves the top visible row and its pixel offset',async()=>{
  const f=fixture({sort:'modified',activityByDate:true});
  try {
    const a=f.find('Alpha.md'),z=f.find('Zebra.md');
    a.stat={mtime:now-day}; z.stat={mtime:now-2*day};
    f.sidebar.onload(); await f.view.onOpen();
    const scroll=f.doc.querySelector('.bui-pages-scroll');
    scroll.scrollTop=430;
    scroll.getBoundingClientRect=()=>({top:40,bottom:500,height:460});
    const anchor=f.row(a.path);
    anchor.getBoundingClientRect=()=>({top:56+names(f).indexOf(a.path)*41,bottom:104,height:40});
    z.stat.mtime=now; f.app.vault.trigger('modify',z); await tick(f);
    assert.equal(f.row(a.path),anchor);
    assert.equal(scroll.scrollTop,471);
    scroll.scrollTop=0;
    z.stat.mtime=0; f.app.vault.trigger('modify',z);await tick(f);
    assert.equal(scroll.scrollTop,0);
  }finally{f.close();}
});

test('renaming or hiding a file in the timestamp batch never revives an old node or an old callback',async()=>{
  const f=fixture({sort:'modified',activityByDate:true});
  try {
    const z=f.find('Zebra.md');z.stat={mtime:now};
    f.sidebar.onload(); await f.view.onOpen();
    z.stat.mtime=now+1000;f.app.vault.trigger('modify',z);
    const old=z.path;
    z.name=z.path='Revised.md';z.basename='Revised';
    f.app.vault.trigger('rename',z,old);
    await tick(f);assert.ok(f.row(z.path));assert.equal(f.row(old),undefined);
    z.stat.mtime+=1000;f.app.vault.trigger('modify',z);
    await f.sidebar.update(s=>({...s,hiddenPaths:[z.path]}));
    await tick(f);assert.equal(f.row(z.path),undefined);
    assert.deepEqual(f.opens,[]);
  }finally{f.close();}
});
