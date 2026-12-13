const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const m = {exports:{}};
const code = buildSync({entryPoints:['src/notion-rule-model.ts'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
new Function('module','exports',code)(m,m.exports);
const {NotionRuleModel} = m.exports;
const formula = expression => ({type:'formula',formula:{expression}});
const sources = {
  book:{properties:{Entries:{type:'relation',relation:{data_source_id:'entries',dual_property:{synced_property_name:'Book'}}},
    Total:{type:'rollup',rollup:{function:'sum',relation_property_name:'Entries',rollup_property_name:'Net'}}}},
  entries:{properties:{Book:{type:'relation'},Amount:{type:'number'},Hold:{type:'number'},Status:{type:'select'},Date:{type:'date'},
    Net:formula('if(["paid", "cleared"].includes(prop("Status")), round(prop("Amount") * 100) / 100, 0)'),
    Month:formula('formatDate(prop("Date"), "YYYY-MM")'),
    Label:formula('lets(amount, prop("Amount"), ifs(prop("Hold") == 0, "zero", prop("Hold") < amount, "partial", style("other", "gray")))')}}
};
const book = {key:'book',source:'book',properties:{Entries:['one','one'],Total:999}};
const one = {key:'one',source:'entries',properties:{Book:['book'], Amount:12.34,Status:'paid',Date:'2026-11-01T00:01:00+08:00'}};
const model = (...rows) => new NotionRuleModel(sources,rows,ref=>ref);
test('live rollups follow unique links and new reverse-linked records without using stored formula snapshots',()=>{
  const two={key:'two',source:'entries',properties:{Book:['book'],Amount:5,Status:'paid',Net:10000}};
  assert.equal(model(book,one,two).get(book,'Total'),17.34);
  const changed={...one,properties:{...one.properties,Status:'pending'}};
  assert.equal(model(book,changed,two).get(book,'Total'),5);
  assert.equal(book.properties.Total,999);
});
test('missing linked rows and conflicting bidirectional edits are reported rather than omitted from totals',()=>{
  assert.throws(()=>model(book).get(book,'Total'),/未导入/);
  assert.throws(()=>model(book,{...one,properties:{...one.properties,Book:[]}}).get(book,'Total'),/关联不一致/);
});
test('Notion empty numeric comparisons differ from zero, source calendar dates keep their month',()=>{
  assert.equal(model(one).get(one,'Label'),'other');
  assert.equal(model(one).get(one,'Month'),'2026-11');
  const withHold={...one,properties:{...one.properties,Hold:0}};
  assert.equal(model(withHold).get(withHold,'Label'),'zero');
});
test('cycles, unsupported functions and invalid field references cannot be used to fabricate results',()=>{
  const row={key:'r',source:'custom',properties:{A:15}};
  const schema={custom:{properties:{A:formula('prop("B")'),B:formula('prop("A")'),C:formula('if(true, 1, unknown())'),D:formula('prop("unknown")')}}};
  const computed=new NotionRuleModel(schema,[row],ref=>ref);
  for(const f of computed.fields(row)) assert.ok(f.error);
});
test('literal split, join and trim separate verified text before applying a gray annotation',()=>{
  const row={key:'r',source:'demo',properties:{Note:'  [A] done\ncheck B  ',Verified:'[A] done'}};
  const schema={demo:{properties:{Note:{type:'rich_text'},Verified:{type:'rich_text'},
    Display:formula('lets(n,prop("Note"),d,prop("Verified"),if(not empty(d) and contains(n,d),n.split(d).join("").trim() + "\\n" + d.style("gray"),n))')}}};
  const result=new NotionRuleModel(schema,[row],ref=>ref,true).get(row,'Display');
  assert.equal(result.runs.map(r=>r.text).join(''),'check B\n[A] done');
  assert.deepEqual(result.runs.at(-1).marks,['gray']);
  const mismatch={...row,properties:{...row.properties,Verified:'[A] done!'}};
  assert.equal(new NotionRuleModel(schema,[mismatch],ref=>ref,true).get(mismatch,'Display'),row.properties.Note);
});
test('conditional text runs retain foreground and background through references, but snapshots stay plain',()=>{
  const row={key:'r',source:'demo',properties:{Approved:true,Note:'Check'}};
  const schema={demo:{properties:{Approved:{type:'checkbox'},Note:{type:'rich_text'},
    Label:formula('if(prop("Approved"), style("OK","green","green_background"), style("Wait","yellow","yellow_background"))'),
    Remark:formula('if(prop("Label") == "OK", prop("Note").style("gray"), prop("Note"))'),
    Matches:formula('includes([prop("Label")], "OK")'),
    Mixed:formula('prop("Label") + ": " + prop("Remark")'), Stripped:formula('unstyle(prop("Label"),"green_background")')}}};
  const display=new NotionRuleModel(schema,[row],ref=>ref,true);
  assert.equal(display.get(row,'Matches'),true);
  assert.deepEqual(display.get(row,'Mixed').runs,[{text:'OK',marks:['green','green_background']},{text:': ',marks:[]},{text:'Check',marks:['gray']}]);
  assert.deepEqual(display.get(row,'Stripped').runs,[{text:'OK',marks:['green']}]);
  const pending={...row,properties:{Approved:false,Note:'Check'}};
  const next=new NotionRuleModel(schema,[pending],ref=>ref,true);
  assert.deepEqual(next.get(pending,'Label').runs,[{text:'Wait',marks:['yellow','yellow_background']}]);
  assert.equal(next.get(pending,'Remark'),'Check');
  assert.equal(new NotionRuleModel(schema,[row],ref=>ref).get(row,'Mixed'),'OK: Check');
});

test('rollups sharing a long reverse relation resolve each link once per direction',()=>{
  const schema={group:{properties:{Members:{type:'relation'},Score:{type:'number'}}},
    member:{properties:{Groups:{type:'relation',relation:{data_source_id:'group',dual_property:{synced_property_name:'Members'}}},
      Scores:{type:'rollup',rollup:{function:'show_original',relation_property_name:'Groups',rollup_property_name:'Score'}}}}};
  const members=Array.from({length:250},(_,i)=>({key:'m'+i,source:'member',properties:{Groups:['b','a']}}));
  const groups=['a','b','c'].map((key,i)=>({key,source:'group',properties:{Members:members.map(row=>row.key),Score:i}}));
  const missing={key:'missing',source:'member',properties:{Groups:['a']}};
  let resolutions=0;
  const graph=new NotionRuleModel(schema,[...groups,...members,missing],ref=>{resolutions++;return ref;});
  for(const row of members) assert.deepEqual(graph.get(row,'Scores'),[1,0,2],'direct order before reverse-only members');
  assert.ok(resolutions<=members.length*5,'the reverse index must also serve membership checks');
  assert.throws(()=>graph.get(missing,'Scores'),/关联不一致/);
});

test('nested list formulas follow verified relations, scope current and index, and ignore stale snapshots',()=>{
  const schema={
    group:{properties:{
      Threshold:{type:'number'},
      Members:{type:'relation',relation:{data_source_id:'member',dual_property:{synced_property_name:'Group'}}},
      Amount:formula('lets(active, prop("Members").filter(current.prop("Active")), active.filter(current.prop("Tasks").some(current.prop("Hours") > prop("Threshold"))).map(current.prop("Score") + index).sum())'),
      First:formula('prop("Members").map(current.prop("Tasks").some(current.prop("Hours") > 0) and current.prop("Active")).first()')
    }},
    member:{properties:{Group:{type:'relation'},Active:{type:'checkbox'},Tasks:{type:'relation',relation:{data_source_id:'task'}},
      Score:formula('prop("Tasks").map(current.prop("Hours")).sum()')}},
    task:{properties:{Hours:{type:'number'}}},
  };
  const group={key:'g',source:'group',properties:{Members:['a','a','b'],Threshold:1}};
  const a={key:'a',source:'member',properties:{Group:['g'],Active:true,Tasks:['x','y'],Score:888}};
  const b={key:'b',source:'member',properties:{Group:['g'],Active:false,Tasks:['x']}};
  const c={key:'c',source:'member',properties:{Group:['g'],Active:true,Tasks:['y']}};
  const x={key:'x',source:'task',properties:{Hours:1}},y={key:'y',source:'task',properties:{Hours:3}};
  const graph=(...rows)=>new NotionRuleModel(schema,[group,a,b,...rows],ref=>ref);
  assert.equal(graph(c,x,y).get(group,'Amount'),8);
  assert.equal(graph(c,x,y).get(group,'First'),true);
  assert.throws(()=>graph(c,x).get(group,'Amount'),/未导入/);
  assert.throws(()=>graph(x,{...y,source:'member'}).get(group,'Amount'),/跨库/);
});

test('plain lists support typed sums and first, without granting access to linked properties',()=>{
  const row={key:'demo',source:'notes',properties:{Note:'3 alpha\n-2.5 beta'}};
  const schema={notes:{properties:{Note:{type:'rich_text'},
    Total:formula('prop("Note").split("\\n").map(toNumber(current.split(" ").first())).sum()'),
    Empty:formula('[].sum()'),None:formula('[].first()'),Any:formula('[].some(true)'),
    Bad:formula('[10,"x"].sum()'),Fake:formula('["demo"].map(current.prop("Note"))')}}};
  const values=new NotionRuleModel(schema,[row],ref=>ref);
  assert.equal(values.get(row,'Total'),.5);
  assert.equal(values.get(row,'Empty'),0);
  assert.equal(values.get(row,'None'),null);
  assert.equal(values.get(row,'Any'),false);
  assert.throws(()=>values.get(row,'Bad'),/数值/);
  assert.throws(()=>values.get(row,'Fake'),/关联记录/);
});
