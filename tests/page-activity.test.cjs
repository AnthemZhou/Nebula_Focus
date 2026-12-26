const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const {fixture} = require('./page-sidebar-fixture.cjs');
const mod = {exports:{}};
new Function('module','exports',buildSync({entryPoints:['src/sidebar-activity.ts'], bundle:true,platform:'node',
  format:'cjs',write:false}).outputFiles[0].text)(mod,mod.exports);
const {activityGroups,activityPeriod,activityStamp,ActivityCalendar} = mod.exports;
const local = (days,minute=0) => {
  const now = new Date();
  return new Date(now.getFullYear(),now.getMonth(),now.getDate()-days,12,minute,0,0).getTime();
};
const names = f => Array.from(f.doc.querySelectorAll('.bui-page-row'), el=>el.dataset.id);
const toggle = (f,date) => f.click(f.doc.querySelectorAll('.bui-activity-layout button')[+date]);
function seed(f) {
  const File=f.find('Zebra.md').constructor,Folder=f.find('Home').constructor;
  f.root.children.push(new File('Board.base'), new Folder('Board',[new File('Board/Child.md')]));
  for (const [path,days] of Object.entries({'Home.md':40,'Home/Child.md':0,'Alpha.md':1,'Zebra.md':0,
    'Board.base':9,'Board/Child.md':2})) f.find(path).stat={mtime:local(days,path==='Zebra.md'?0:15)};
  f.setActive('Home/Child.md');
}

test('periods use local dates across month and year boundaries, malformed dates are safe, and ties are stable',()=>{
  const now = new Date(2027,0,1,0,1);
  const stamp = d=>new Date(2027,0,1-d,23,58).getTime();
  assert.deepEqual([-1,0,1,2,6,7,29,30].map(d=>activityPeriod(stamp(d),now)),
    ['未来日期','今天','昨天','近七天','近七天','近三十天','近三十天','更早']);
  assert.equal(activityStamp(new Date(stamp(1)),now,true),'2026/12/31 23:58');
  const row=(path,time)=>({filePath:path,children:[],modifiedTime:time});
  const a=row('a',stamp(0)),b=row('b',stamp(0));
  const groups=activityGroups([a,b,a,row('c',NaN),row('d',Infinity),row('e',0)],now);
  assert.deepEqual(groups.map(g=>g.period),['今天','时间未知']);
  assert.deepEqual(groups[0].items,[a,b]);
  assert.equal(groups[1].items.length,3);
});

test('calendar updates on local midnight and after a phone wakes without polling or leaking listeners',()=>{
  const doc=new EventTarget(),win=new EventTarget();
  let elapsed=0, count=0, fire,active;
  Object.assign(win,{document:doc,
    setTimeout(fn,wait){elapsed=wait;fire=fn;active=true;return 5;},
    clearTimeout(id){if(id===5)active=false;},
  });
  let time=new Date(2028,1,28,23,59,10);
  const calendar = new ActivityCalendar(win,()=>{count++;},()=>time);
  calendar.setActive(true);calendar.setActive(true);
  assert.equal(elapsed,50100);assert.equal(count,0);
  time=new Date(2028,1,29,0,0,1);
  fire();assert.equal(count,1);
  win.dispatchEvent(new Event('focus'));assert.equal(count,1);
  time=new Date(2028,2,3,8);
  doc.dispatchEvent(new Event('visibilitychange'));assert.equal(count,2);
  calendar.setActive(false);assert.equal(active,false);
  time=new Date(2028,2,4,9);
  doc.dispatchEvent(new Event('visibilitychange'));win.dispatchEvent(new Event('focus'));fire();
  assert.equal(count,2);assert.equal(active,false);
});

test('desktop and mobile date lists use the time of each file, not descendant changes, and expose no hidden or duplicate pins',async ()=>{
  for (const mobile of [false,true]) {
    const f=fixture({sort:'modified',favorites:['Home','Home/Child.md'],hiddenPaths:['Zebra.md']},true,{mobile});
    try {
      seed(f);
      await f.view.onOpen();
      assert.equal(f.doc.querySelector('.bui-activity-layout').hidden,false);
      const scroll = f.doc.querySelector('.bui-pages-scroll');
      scroll.scrollTop=84; toggle(f,true);
      assert.equal(scroll.scrollTop,0);
      assert.deepEqual(names(f),['Home/Child.md','Alpha.md','Board/Child.md','Board','Home']);
      assert.equal(f.doc.querySelector('.bui-page-favorite'),null);
      assert.equal(f.row('Home').getAttribute('aria-expanded'),null);
      assert.equal(f.row('Home/Child.md').getAttribute('aria-selected'),'true');
      assert.equal(f.row('Home/Child.md').querySelector('.bui-activity-summary span').textContent,'Home');
      assert.equal(f.row('Board/Child.md').querySelector('.bui-activity-summary span').textContent,'Board');
      assert.equal(f.row('Board').querySelector('time').dateTime,new Date(local(9,15)).toISOString());
      assert.equal(f.doc.querySelectorAll('[aria-selected="true"]').length,1);
      scroll.scrollTop=140;toggle(f,false);
      assert.equal(scroll.scrollTop,84);
      assert.equal(f.doc.querySelectorAll('.bui-page-favorite').length,2);
      toggle(f,true);await f.settle();
      assert.equal(scroll.scrollTop,140);
      assert.equal(f.writes.at(-1).activityByDate,true);
      assert.deepEqual(f.reads,[]);
      f.click(f.row('Board/Child.md'));await f.settle();
      assert.equal(f.opens.at(-1).path,'Board/Child.md');
      assert.equal(f.collapsed(),+mobile);
    } finally {f.close();}
  }
});

test('date grouping can be collapsed, scoped and located without modifying manual order or outline disclosure',async ()=>{
  const f=fixture({sort:'modified',activityByDate:true,collapsedSections:['pages']});
  try {
    seed(f); await f.view.onOpen();
    const before=f.sidebar.settings.expanded;
    f.click(f.doc.querySelector('[data-group="今天"]'));
    assert.equal(f.row('Zebra.md'),undefined);
    f.setActive('Zebra.md');f.view.syncActivePage();
    assert.ok(f.row('Zebra.md'));
    f.click(f.doc.querySelector('.bui-pages-collapse'));
    assert.deepEqual(names(f),[]);
    assert.deepEqual(f.sidebar.settings.collapsedSections,['pages']);
    f.click(f.doc.querySelector('[data-group="更早"]'));
    f.key(f.row('Home'),'ArrowRight',{altKey:true});
    assert.deepEqual(names(f),['Home/Child.md']);
    f.click(f.doc.querySelector('.bui-pages-back'));
    f.key(f.row('Home/Child.md'),'ArrowDown',{altKey:true});
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.sidebar.settings.expanded,before);
    f.key(f.row('Board/Child.md'),'ArrowRight');
    await f.settle();
    assert.equal(f.sidebar.byDate,false);
    assert.equal(f.sidebar.sort,'modified');
    assert.equal(f.doc.activeElement,f.row('Board/Child.md'));
    assert.equal(f.row('Board').getAttribute('aria-expanded'),'true');
    assert.deepEqual(f.sidebar.settings.order,{});
  } finally {f.close();}
});

test('the activity choice survives toggling back to directory sort and a failed save restores the previous view',async()=>{
  const f=fixture({sort:'modified',sortBeforeRecent:'name',activityByDate:true});
  try {
    seed(f); await f.view.onOpen();
    const clock=f.doc.querySelector('.bui-pages-activity-button');
    f.click(clock);await f.settle();
    assert.equal(f.sidebar.sort,'name');assert.equal(f.doc.querySelector('.bui-activity-layout').hidden,true);
    f.click(clock);await f.settle();
    assert.equal(f.sidebar.byDate,true);
    f.failSave();toggle(f,false);assert.equal(f.sidebar.byDate,false);
    await f.settle();assert.equal(f.sidebar.byDate,true);
    assert.ok(f.doc.querySelector('.is-by-date .bui-activity-entry'));
    assert.match(f.notices.at(-1),/未能保存/);
  } finally {f.close();}
});
