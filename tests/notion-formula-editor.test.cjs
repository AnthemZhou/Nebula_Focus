const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {buildSync}=require('esbuild');

const code=buildSync({entryPoints:['src/notion-formula-editor.ts'],bundle:true,write:false,format:'cjs',platform:'node',external:['obsidian']}).outputFiles[0].text;

test('edit, preview, validate and persist one shared formula without writing record values',async()=>{
  const dom=new JSDOM('<body></body>'),doc=dom.window.document;
  const proto=dom.window.HTMLElement.prototype;
  proto.createEl=function(tag,options={}) {
    const child=doc.createElement(tag);
    if(options.text)child.textContent=options.text;
    if(options.cls)child.className=options.cls;
    if('value' in options)child.value=options.value;
    for(const [k,v] of Object.entries(options.attr||{}))child.setAttribute(k,v);
    this.append(child);return child;
  };
  proto.createSpan=function(options){return this.createEl('span',options);};
  dom.window.DocumentFragment.prototype.createSpan=function(options){return proto.createEl.call(this,'span',options);};
  proto.createDiv=function(options){return this.createEl('div',options);};
  proto.addClass=function(c){this.classList.add(c);};proto.removeClass=function(c){this.classList.remove(c);};
  proto.setText=function(v){this.textContent=v;};proto.empty=function(){this.replaceChildren();};
  class Modal {
    constructor(app){this.app=app;this.contentEl=doc.body.createDiv();}
    setTitle(t){this.title=t;}
    close(){this.onClose();this.contentEl.remove();}
  }
  const m={exports:{}};new Function('module','exports','require',code)(m,m.exports,()=>({Modal}));
  const source='book',field='Balance',rules={path:'Book/nebula-notion-rules.json'},note={path:'Book/A.md'};
  const schema={Amount:{type:'number'},Balance:{type:'formula',id:'keep',formula:{expression:'prop("Amount") * 2'}},
    Twice:{type:'formula',formula:{expression:'prop("Balance") * 2'}}};
  const noteData={nf_source_collection:source,Amount:5,Balance:999};
  let stored=JSON.stringify({version:1,note:'preserve',sources:{book:{properties:schema}}});
  let writes=0;
  const app={vault:{getMarkdownFiles:()=>[note],getFileByPath:p=>p===rules.path?rules:null,
    cachedRead:async()=>stored,process:async(file,change)=>{assert.equal(file,rules);const next=change(stored);stored=next;writes++;}},
    metadataCache:{getFileCache:()=>({frontmatter:noteData})}};
  const open=async()=>{const modal=new m.exports.FormulaEditor(app,rules,note.path,field);await modal.onOpen();return modal.contentEl;};
  let form=await open();
  const input=form.querySelector('textarea'),preview=form.querySelector('output'),save=form.querySelector('.mod-cta');
  assert.equal(input.value,'prop("Amount") * 2');assert.equal(preview.value,'10');
  const mirror=form.querySelector('.bui-formula-highlight');
  assert.equal(mirror.textContent,input.value);
  for(const [type,value] of Object.entries({function:'prop',field:'"Amount"',operator:'*',number:'2'}))
    assert.equal(mirror.querySelector('.bui-syntax-'+type).textContent,value);
  assert.deepEqual([...form.querySelectorAll('.bui-formula-toolbar select')].map(s=>s.selectedOptions[0].textContent),
    ['插入字段','文字颜色','背景色']);
  for(const [control,color] of [['文字颜色','green'],['背景色','green']]) {
    const picker=form.querySelector('select[aria-label="'+control+'"]');
    picker.value=color;picker.onchange();
  }
  assert.ok(preview.querySelector('.bui-notion-green.bui-notion-green_background'));
  assert.equal(mirror.textContent,input.value);
  assert.equal(preview.value,'10');
  for(const bad of ['if(true, 1, prop("unknown"))','if(false, prop("Twice"), 0)','if(true, 1)','prop("Amount") *']) {
    input.value=bad;input.oninput();assert.ok(save.disabled,bad);assert.ok(preview.classList.contains('is-error'));
  }
  input.value='';input.oninput();
  const pick=form.querySelector('select');pick.value='Amount';pick.onchange();
  assert.equal(input.value,'prop("Amount")');
  input.value+=' + 7';input.oninput();
  assert.equal(preview.value,'12');assert.equal(writes,0);
  const concurrent=JSON.parse(stored);concurrent.sources.book.properties.Amount.name='Updated elsewhere';stored=JSON.stringify(concurrent);
  await save.onclick();
  const updated=JSON.parse(stored);
  assert.equal(writes,1);assert.equal(noteData.Balance,999);assert.equal(updated.note,'preserve');
  assert.equal(updated.sources.book.properties.Amount.name,'Updated elsewhere');
  assert.equal(updated.sources.book.properties.Balance.id,'keep');
  form=await open();assert.equal(form.querySelector('textarea').value,'prop("Amount") + 7');
  const other=JSON.parse(stored);other.sources.book.properties.Balance.formula.expression='1';stored=JSON.stringify(other);
  form.querySelector('textarea').value='3';form.querySelector('textarea').oninput();await form.querySelector('.mod-cta').onclick();
  assert.match(form.querySelector('output').value,/别处修改/);assert.equal(writes,1);
  form.querySelector('.modal-button-container button').click();
  assert.equal(writes,1);dom.window.close();
});

test('preview validates filtered relation scopes, including dormant branches and empty nested relations',()=>{
  const m={exports:{}};
  new Function('module','exports','require',code)(m,m.exports,()=>({Modal:class{}}));
  const relation=data_source_id=>({type:'relation',relation:{data_source_id}});
  const sources={
    teams:{properties:{Points:{type:'formula',formula:{expression:'0'}},Members:relation('members')}},
    members:{properties:{Tasks:relation('tasks'),Active:{type:'checkbox'},Team:relation('teams')}},
    tasks:{properties:{Score:{type:'number'}}}
  };
  const row={key:'team',source:'teams',properties:{}};
  const workspace={sources,rows:new Map([[row.key,row]])};
  const preview=body=>m.exports.previewFormula({},workspace,row,'Points',
    'lets(active, prop("Members").filter(current.prop("Active")), active.map('+body+').sum())');
  assert.equal(preview('current.prop("Tasks").map(current.prop("Score") + index).sum()'),0);
  assert.throws(()=>preview('if(false, current.prop("Score"), 0)'),/找不到字段/);
  assert.throws(()=>preview('current.prop("Tasks").some(current.prop("Active"))'),/找不到字段/);
  assert.throws(()=>preview('current.prop("Team").map(current.prop("Points")).sum()'),/循环计算/);
  assert.throws(()=>preview('[1].map(current.prop("Active"))'),/关联记录/);
});
