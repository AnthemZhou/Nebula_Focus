const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const mod = {exports: {}};
const code = buildSync({entryPoints: ['src/record-date.ts'], bundle: true, platform: 'node', format: 'cjs', write: false}).outputFiles[0].text;
new Function('module', 'exports', code)(mod, mod.exports);
const {recordDate} = mod.exports;
const local = date => {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}` +
    (date.getSeconds() ? ':' + pad(date.getSeconds()) : '');
};

test('explicit timezone ISO instants use runtime local time with original source retained', () => {
  const utc = '2025-12-05T01:55:00.000Z', offset = '2025-12-05T09:55:00+08:00';
  assert.deepEqual(recordDate(utc), {text: local(new Date(utc)), source: utc});
  assert.equal(recordDate(offset).text, recordDate(utc).text);
  const seconds = '2026-01-01T00:00:27Z';
  assert.equal(recordDate(seconds).text, local(new Date(seconds)));
  assert.equal(recordDate('2025-12-05T01:55Z').text, recordDate(utc).text);
});

test('Date values preserve the instant without mutation; invalid dates, prose and timezone-free strings are untouched', () => {
  const date = new Date('2025-12-31T23:59:59Z'), time = date.getTime();
  assert.deepEqual(recordDate(date), {text: local(date), source: date.toISOString()});
  assert.equal(date.getTime(), time);
  for (const value of ['2025-12-05', '2025-12-05T09:55:00', 'Paid on 2025-12-05T09:55:00Z',
    '2025-02-29T00:00:00Z', '2024-02-30T00:00:00Z', '2025-13-01T00:00:00Z', '2025-01-01T24:00:00Z',
    '2025-01-01T00:60:00Z', '2025-01-01T00:00:00+08:60', new Date(NaN), 0, null]) assert.equal(recordDate(value), null);
  assert.ok(recordDate('2024-02-29T00:00:00Z'));
});

test('operation logs retain day-only precision, local hours and an unambiguous offset when edited', () => {
  const out = buildSync({entryPoints: ['src/notion-datetime-cell.ts'], external:['obsidian'], bundle:true, platform:'node', format:'cjs',write:false});
  const m = {exports:{}};
  new Function('require','module','exports',out.outputFiles[0].text)(() => ({}),m,m.exports);
  const {calendarValue,calendarParts} = m.exports;
  assert.deepEqual(calendarParts('2026-12-01'), {day:'2026-12-01',time:''});
  assert.equal(calendarValue('2026-12-01',''),'2026-12-01');
  assert.equal(calendarValue('','17:30'),null);
  for (const time of ['00:00','09:05','17:30','17:30:04']) {
    const expected = new Date('2026-12-01T' + time).getTime();
    const value = calendarValue('2026-12-01',time);
    assert.equal(Date.parse(value),expected);
    assert.deepEqual(calendarParts(value), {day:'2026-12-01',time});
  }
  assert.throws(() => calendarValue('2026-02-31','10:00'));
  assert.equal(calendarParts('未知'),undefined);
});

test('a date range decorates the native picker and drops stale ends after edits or row recycling', async()=>{
  const {JSDOM}=require('jsdom');
  const dom=new JSDOM('<body><div id="grid"><div class="row"><div class="bases-td" data-property="note.Due"><div class="bases-table-cell"><input type="date" value="2026-03-01"></div></div></div></div></body>');
  const doc=dom.window.document,proto=dom.window.HTMLElement.prototype;
  proto.createSpan=function({cls}){const span=doc.createElement('span');span.className=cls;this.append(span);return span;};
  proto.setText=function(text){this.textContent=text;};
  const result=buildSync({entryPoints:['src/native-formula-cells.ts'],external:['obsidian'],bundle:true,platform:'node',format:'cjs',write:false});
  const module={exports:{}};
  new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,()=>({Modal:class{}}));
  const rules={name:'nebula-notion-rules.json',path:'Demo/nebula-notion-rules.json'};
  const file={path:'Demo/Task.md'},start='2026-03-01',end='2026-03-03';
  const props={nf_source_collection:'tasks',Due:start,nf_date_ranges:{Due:{start,end}}};
  const app={vault:{getFileByPath:p=>p===rules.path?rules:null,getMarkdownFiles:()=>[file],
    cachedRead:async()=>JSON.stringify({version:1,sources:{tasks:{properties:{Due:{type:'date'}}}}})},
    metadataCache:{getFileCache:()=>({frontmatter:props})}};
  const grid=doc.querySelector('#grid'),input=doc.querySelector('input'),cell={el:doc.querySelector('.bases-td'),prop:'note.Due'};
  const entry={file,getRawProperty:k=>props[k]};
  const view={type:'table',config:{name:'Tasks'},rows:[{entry,cells:[cell]}]};
  const label=()=>grid.querySelector('.bui-range-end');
  let ready;
  const loaded=new Promise(resolve=>{ready=resolve;});
  const cells=new module.exports.NativeFormulaCells(app,ready);
  cells.refresh(view,grid);await loaded;
  cells.refresh(view,grid);cells.refresh(view,grid);
  assert.equal(label().textContent,'→ 2026/03/03');
  assert.equal(grid.querySelectorAll('.bui-range-end').length,1);
  assert.equal(input.value,start);assert.equal(input.disabled,false);
  const probe=grid.querySelector('.row').cloneNode(true);
  cells.measure(probe,file.path);
  assert.equal(probe.querySelectorAll('.bui-range-end').length,1);
  let changes=0;input.addEventListener('change',()=>changes++);
  input.value='2026-03-02';input.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(changes,1);assert.equal(label(),null);
  cells.refresh(view,grid);assert.equal(label(),null);
  input.value=start;props.Due='2026-03-02';cells.refresh(view,grid);assert.equal(label(),null);
  props.Due=start;props.nf_date_ranges.Due.end='2026-02-29';cells.refresh(view,grid);assert.equal(label(),null);
  props.nf_date_ranges.Due.end=end;cells.refresh(view,grid);assert.ok(label());
  cell.prop='note.Other';cells.refresh(view,grid);assert.equal(label(),null);
  cell.prop='note.Due';cells.refresh(view,grid);assert.ok(label());
  cells.clear();assert.equal(label(),null);assert.equal(input.isConnected,true);
  dom.window.close();
});

test('date intervals compare actual instants and reject missing, ambiguous or malformed endpoints', () => {
  const {datePoint,datePair,intervalInput,editableInterval}=mod.exports;
  assert.equal(datePair('2026-11-30','2026-12-01'),true);
  assert.equal(datePair('2026-11-30T23:59:59-02:00','2026-12-01T01:59:59+03:00'),false);
  assert.equal(datePair('2026-12-01T00:30+08:00','2026-11-30T17:00Z'),true);
  assert.equal(datePair('2026-12-01T00:30:00.000000002Z','2026-12-01T00:30:00.000000001Z'),false);
  for (const value of [null,'2026-02-29','2026-12-32','2026-01-01T24:50Z','2026-04-01T15:30',new Date()]) assert.equal(datePoint(value),false);
  const start='2028-02-29', end='2028-03-03';
  assert.equal(intervalInput({start,end:null}),true);
  for (const value of [{start},{start,end,extra:false},{start,end:start+'T01:00Z'},{start:end,end:start},{start:null,end}])
    assert.equal(intervalInput(value),false);
  for(const item of [{start,end,time_zone:'Europe/Paris'},{start:end,end},{start,end,extra:{}},null])
    assert.equal(editableInterval(start,{Period:item},'Period'),false);
  assert.deepEqual(editableInterval(start,{Period:{start,end,time_zone:null}},'Period'),{start,end});
});
