const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const {parse,stringify}=require('yaml');
const sources=['schedule-time','schedule-model','timeline','schedule-move','view-model','datetime-cell'];
const code=buildSync({stdin:{resolveDir:process.cwd(),loader:'ts',contents:sources.map(src=>'export * from "./src/notion-'+src+'";').join('\n')},
 bundle:true,write:false,format:'cjs',platform:'node',external:['obsidian']}).outputFiles[0].text;
const m={exports:{}};
new Function('module','exports','require',code)(m,m.exports,k=>k==='obsidian'?{
 Modal:class{},getFrontMatterInfo:text=>({exists:true,frontmatter:text.split('---\n')[1]}),parseYaml:parse
}:require(k));
const f=m.exports;
const day=f.dayOf;
const row=(values,extra={})=>({title:'Test',values,entry:{file:{path:'Tasks/1.md',stat:{mtime:1,ctime:2}}},...extra});
const settings={layout:{database:'Tasks.base'},folder:'Tasks',collection:'tasks',columns:['note.Start','note.End'],
 fields:{Start:{type:'date'},End:{type:'date'},Computed:{type:'date',readOnly:true}}};
const range=(start,end)=>({Start:start,nf_date_ranges:{Start:{start,end,time_zone:null}}});
test('month and week navigation clips to actual civil dates and never puts a day in two cells',()=>{
 assert.ok(Number.isNaN(day('2026-02-29')));
 assert.equal(f.dayTitle(day('2024-02-29')),'2024年2月29日');
 assert.equal(f.dayISO(f.advance(day('2024-01-31'),'month',1)),'2024-02-29');
 assert.equal(f.dayISO(f.advance(day('2024-02-29'),'year',1)),'2025-02-28');
 assert.equal(f.dayISO(f.advance(f.minDay,'quarter',-1)),'0001-01-01');
 assert.equal(f.dayISO(f.advance(f.maxDay,'5_years',1)),'9999-12-31');
 for (const sunday of [true,false]) for (const weekends of [true,false]) {
  for (let i=0;i<48;i++) {
   const start=f.advance(day('2024-01-01'),'month',i);
   const cells=f.weeksOf(start,false,sunday,weekends).flat();
   assert.equal(cells.length,new Set(cells).size);
   assert.equal(f.weekday(cells[0]),sunday && weekends?0:1);
   const end=f.rangeOf(start,'month').last;
   for(let d=start;d<=end;d++){
    assert.equal(cells.includes(d),weekends||f.weekDay(d));
    assert.ok(cells.includes(f.nearestVisible(d,weekends)));
   }
  }
 }
 assert.equal(f.weeksOf(day('2026-03-01'),true,false,true).length,1);
});
test('schedule parses native, imported, computed, timestamp and two-field intervals without inventing dates',()=>{
 const records=[
   row({Start:'2026-02-02'}),row({Start:'2026-02-02 → 2026-02-06'}),row(range('2026-01-30','2026-02-02')),
   row({Start:{start:'2026-01-10',end:'2026-01-10'}}),row({Start:'2026-02-30'}),row({}),row({Start:'2026-03-01',nf_unavailable_fields:['Start']}),
   row({...range('2026-03-02','2026-03-10'),Start:'2026-03-03'}),row({Start:'2026-03-01'},{results:new Map([['Start',{error:'waiting'}]])}),
   row({Start:'2026-03-01'}),row({Start:'2026-04-02 → 2026-04-01'})];
 const {items,waiting}=f.scheduleRows(records,'Start',undefined,new Set([records[9]]));
 assert.equal(items.length,4);assert.equal(waiting.length,7);
 assert.deepEqual(f.onDay(items,day('2026-02-02')).map(i=>records.indexOf(i.row)),[2,1,0]);
 assert.equal(f.eventPeriod(items[1]),'2026年1月30日 – 2月2日');
 assert.deepEqual(waiting.map(x=>x.reason),['日期格式需核对',undefined,'日期暂不可用','日期区间需核对','日期暂不可用','日期暂不可用','结束早于开始']);
 const separate=f.scheduleRows([row({Start:'2026-05-01',End:'2026-05-05'}),row({End:'2026-05-03'})],'Start','End');
 assert.equal(separate.items[0].to,day('2026-05-05'));assert.equal(separate.waiting[0].reason,'缺少开始日期');
 assert.equal(f.scheduleRows(records,'file.mtime').items.length,records.length);
 assert.equal(f.nearestEntry(items,day('2026-02-28'),false),day('2026-02-06'));
});
test('multi-day cards reserve a single continuous lane, with complete per-day overflow counts',()=>{
 const first=day('2026-02-02');
 const days=Array.from({length:5},(_,i)=>first+i);
 const rows=[...Array.from({length:6},(_,i)=>row(range('2026-01-31',i===0?'2026-02-11':'2026-02-04'))),
  row({Start:'2026-02-05'}),row({Start:'2026-02-07'})];
 const {items}=f.scheduleRows(rows,'Start');
 const {counts,overflow,segments}=f.placeWeek(days,items,3);
 assert.deepEqual(counts,[6,6,6,2,1]);assert.deepEqual(overflow,[3,3,3,0,0]);
 assert.equal(segments[0].before,true);assert.equal(segments[0].after,true);
 assert.equal(segments[3].lane,1);assert.equal(segments[3].left,3);
 assert.equal(f.nearestEntry([items[7]],first,false),undefined);
});
test('timeline ticks cover the full date extent, including leap years and cropped bars',()=>{
 const focus=day('2024-02-29');
 const items=f.scheduleRows([row(range('2023-12-31','2024-04-02'))],'Start').items;
 for (const [zoom,count] of Object.entries({hours:24,day:8,week:7,bi_week:14,month:29,quarter:3,year:12,'5_years':20})) {
  const extent=f.rangeOf(focus,zoom);
  const {ticks}=f.timelineScale(extent,zoom);
  assert.equal(ticks.length,count);
  assert.ok(Math.abs(ticks.reduce((total,t)=>total+t.length,0)-(extent.last-extent.first+1))<.001);
  const bar=f.barPosition(items[0],extent);
  assert.equal(bar.x,0);assert.equal(bar.before,true);
  assert.equal(bar.after,zoom!=='year' && zoom!=='5_years');
 }
 const time=f.scheduleRows([row({Start:f.calendarValue('2024-02-29','06:00'),End:f.calendarValue('2024-02-29','12:00')})],'Start','End');
 const pos=f.barPosition(time.items[0],{first:focus,last:focus});
 assert.equal(pos.x,.25);assert.equal(pos.right,.5);
});
function fileCase(values,key='Start',end) {
 const record=row({nf_source_collection:'tasks',nf_source_id:'a',...values}),file=record.entry.file;
 const item=f.scheduleRows([record],key,end);
 const selected=item.items[0]??item.waiting[0];
 let source='---\n# Keep\n'+stringify(record.values)+'---\nSource\n';
 const app={vault:{getFileByPath:()=>file,process:async(_,fn)=>{source=fn(source);}}};
 return {read:()=>source,patch:fn=>source=fn(source),values:()=>parse(source.split('---\n')[1]),record,
  move:(d,active)=>f.moveSchedule(app,{queueWrite:fn=>fn()},settings,selected,key,day(d),end,active)};
}
test('moving a date range preserves its duration, unrelated data and intervening edits on undo',async()=>{
 const fields=range('2026-04-30','2026-05-03');
 const x=fileCase({...fields,Amount:12});
 const undo=await x.move('2026-05-06');
 assert.deepEqual(x.values().nf_date_ranges,range('2026-05-06','2026-05-09').nf_date_ranges);
 x.patch(s=>s.replace('Amount: 12','Amount: 15').replace('Source','Note'));
 await undo();
 assert.equal(x.values().Start,fields.Start);assert.deepEqual(x.values().nf_date_ranges,fields.nf_date_ranges);
 assert.equal(x.values().Amount,15);assert.match(x.read(),/# Keep/);assert.match(x.read(),/Note/);
});
test('moving separate dates or assigning the waiting list checks both fields before write and before undo',async()=>{
 const x=fileCase({Start:'2026-02-02',End:'2026-02-06'},'Start','End');
 const undo=await x.move('2026-03-02');
 assert.equal(x.values().End,'2026-03-06');
 x.patch(s=>s.replace('2026-03-06','2026-03-07'));
 await assert.rejects(undo,/已变化/);assert.equal(x.values().End,'2026-03-07');
 const y=fileCase({},'Start','End');
 y.patch(s=>s.replace('# Keep','End: 2026-01-01'));
 await assert.rejects(()=>y.move('2026-04-06'),/已变化/);assert.equal(y.values().Start,undefined);
 const z=fileCase({}),before=z.read();
 await assert.rejects(()=>z.move('2025-01-01',()=>false),/视图已变化/);
 const rollback=await z.move('2026-01-01');assert.equal(z.values().Start,'2026-01-01');
 await rollback();assert.equal(z.read(),before);
});
test('moving local timestamps preserves full precision and declines unsupported or computed fields',async()=>{
 const original=f.calendarValue('2026-01-31','13:20:00').replace(/([+-]\d\d:\d\d)$/,'.123456789$1');
 const item=fileCase({Start:original});
 await item.move('2026-02-01');assert.ok(f.civilTime(item.values().Start));
 assert.match(item.values().Start,/2026-02-01T13:20:00\.123456789[+-]/);
 const formula=fileCase({Computed:'2026-03-01'},'Computed');
 await assert.rejects(()=>formula.move('2026-03-02'),/不可编辑/);
 const invalid=fileCase({Start:'2026-02-30'});
 await assert.rejects(()=>invalid.move('2026-03-02'),/不可编辑/);
 const mismatch=fileCase({Start:'2026-01-01'});
 mismatch.record.schema={Start:{type:'formula'}};
 await assert.rejects(()=>mismatch.move('2026-03-02'),/不可编辑/);
});

test('floating native timestamps keep their local clock without inventing an offset',async()=>{
 assert.equal(f.civilTime('2026-02-29T13:20'),undefined);
 assert.equal(f.civilTime('2026-01-31T24:00'),undefined);
 const x=fileCase({Start:'2026-01-31T13:20:13.32145',End:'2026-02-01T09:00'},'Start','End');
 const before=x.read(),undo=await x.move('2026-03-07');
 assert.equal(x.values().Start,'2026-03-07T13:20:13.32145');
 assert.equal(x.values().End,'2026-03-08T09:00');
 await undo();assert.equal(x.read(),before);
 assert.equal(f.schedulePair('2026-01-31T12:59','2026-01-31T13:00'),true);
 assert.equal(f.schedulePair('2026-01-31T13:00','2026-01-31T12:59'),false);
 assert.equal(f.schedulePair('2026-01-31T12:59','2026-01-31T13:00Z'),false);
});
