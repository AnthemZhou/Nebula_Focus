const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {buildSync} = require('esbuild');
const {JSDOM} = require('jsdom');
const loadGeometryStyles = require('./load-geometry-styles.cjs');
const source = buildSync({entryPoints:['src/idea-row-heights.ts'],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const widthsSource = buildSync({entryPoints:['src/idea-widths.ts'],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
function load(extra={}) {
  const module = {exports:{}};
  new vm.Script(source).runInContext(vm.createContext({module,exports:module.exports,console,...extra}));
  return module.exports;
}
const geometry = load();
test('variable-height boundaries agree for hit testing, clipped viewports and empty tables', () => {
  const offsets = geometry.heightOffsets([32,56,76,32]);
  assert.deepEqual([...offsets], [0,32,88,164,196]);
  for (const [y,index] of [[-4,0],[0,0],[31.9,0],[32,1],[87.9,1],[88,2],[164,3],[500,3]])
    assert.equal(geometry.rowIndexAt(offsets,y),index);
  assert.deepEqual([...geometry.visibleRowRange(offsets,33,100)],[1,3]);
  assert.deepEqual([...geometry.visibleRowRange(offsets,196,230)],[0,0]);
  assert.deepEqual([...geometry.visibleRowRange([0],0,100)],[0,0]);
});
function fixture({name='想法收集箱',profile,properties=['formula.想法','note.领域']}={}) {
  const dom = new JSDOM('<!doctype html><body><div class="bases-view"><div class="bases-thead"></div><div class="bases-table-container"></div></div></body>', {pretendToBeVisual:true});
  const win=dom.window, doc=win.document;
  loadGeometryStyles(doc);
  win.ResizeObserver=class {observe(){}disconnect(){}};
  win.HTMLElement.prototype.createSpan=function({cls,text}={}) {
    const span=this.ownerDocument.createElement('span');span.className=cls??'';span.textContent=text??'';
    this.append(span);return span;
  };
  win.HTMLElement.prototype.setChildrenInPlace=function(nodes) {
    for (const child of [...this.children]) if (!nodes.includes(child)) child.remove();
    nodes.forEach((child,i)=>{if(this.children[i]!==child)this.insertBefore(child,this.children[i]??null);});
  };
  const box=(el,width,height,top=0,left=0)=>{
    Object.defineProperty(el,'offsetWidth',{configurable:true,get:()=>width});
    Object.defineProperty(el,'clientWidth',{configurable:true,get:()=>width});
    el.getBoundingClientRect=()=>({top,left,width,height:typeof height==='function'?height():height,
      right:left+width,bottom:top+(typeof height==='function'?height():height),x:left,y:top});
  };
  const host=doc.querySelector('.bases-view'),container=doc.querySelector('.bases-table-container'),thead=doc.querySelector('.bases-thead');
  box(host,400,300);box(container,400,()=>parseFloat(container.style.height)||300);box(thead,400,30);
  const entries=[32,56,76,32,100].map((height,id)=>({height,file:{path:`${id}.md`},getValue(){return `row ${id}:${this.height}`;}}));
  const props=properties;
  class Row {
    constructor(view){this.view=view;this.el=doc.createElement('div');this.el.className='bases-tr';this.cells=[];}
    render(entry,properties){
      this.entry=entry;
      if(!this.cells.length)this.cells=properties.map(prop=>{
        const el=doc.createElement('div');el.className='bases-td';el.dataset.property=prop;
        const inner=el.appendChild(doc.createElement('div'));inner.className='bases-table-cell';
        inner.contentEditable='true';inner.setAttribute('tabindex','0');
        this.view.cellLookup.set(el,{prop,el});return {prop,el,inner};
      });
      for(const cell of this.cells)if(!cell.inner.contains(doc.activeElement))cell.inner.textContent=entry.file.path;
    }
    virtualize(widths,left,right){
      let x=0;const cells=[];
      for(let i=0;i<widths.length;i++){const end=x+widths[i];if(end>=left&&x<=right)cells.push(this.cells[i].el);x=end;}
      this.el.setChildrenInPlace(cells);
    }
  }
  const table=container.appendChild(doc.createElement('div')),tbody=table.appendChild(doc.createElement('div'));
  tbody.style.height='300px';box(table,400,()=>parseFloat(tbody.style.height));box(tbody,400,()=>parseFloat(tbody.style.height));
  const nativeCalls={update:0,rect:0,closest:0};
  const original={
    updateVirtualDisplay(){nativeCalls.update++;},
    getCellRect(){nativeCalls.rect++;return 'native';},
    getClosestCellIndexWithinGroup(){nativeCalls.closest++;return 'native';}
  };
  const view={...original,type:'table',_loaded:true,config:Object.freeze({name,nebulaTable:profile}),
    queryController:{viewContainerEl:host},containerEl:container,scrollEl:host,theadEl:thead,
    data:{properties:props,data:entries,groupedData:[{entries}]},rows:[],unusedRows:[],cellLookup:new WeakMap(),
    groups:[{tableEl:table,tbodyEl:tbody,virtualize(){}}],columnInfo:Object.fromEntries(props.map(prop=>[prop,{customWidth:200,getWidth(){return this.customWidth;}}])),
    minColWidth:40,maxColWidth:300,header:{cells:[],virtualize(){}},footerSummary:{shouldDisplay:()=>false,virtualize(){}},
    getRowBaseHeight:()=>30,getRowHeightMult:()=>2,isGroupCollapsed:g=>!!g.collapsed,
    activeCell:null,selection:null,activeCellEl:doc.createElement('div'),selectionEl:doc.createElement('div')};
  for(const entry of entries){const row=new Row(view);row.render(entry,props);row.virtualize([200,200],0,400);tbody.append(row.el);view.rows.push(row);}
  const {IdeaRowHeights}=load({HTMLElement:win.HTMLElement,console:{warn(){}}});
  const adapter=new IdeaRowHeights();
  // JSDOM does not calculate text layout. Feed measured CSS-pixel heights into
  // the production layout, hit-testing, selection and cleanup paths.
  adapter.readHeight=row=>entries.find(entry=>row.querySelector('.bases-table-cell').textContent===entry.file.path)?.height??32;
  return {dom,doc,view,adapter,entries,original,nativeCalls,tbody,container,host,box,close(){adapter.clear();dom.window.close();}};
}

test('mixed wrap settings apply to title and ordinary cells in live rows and height probes',()=>{
  for(const [wrap, titleWrap, otherWrap] of [[false,true,false],[true,false,true]]) {
    const profile={titleColumn:'formula.想法',titleProperty:'标题',tags:{},attachments:[],wrap,
      columnWrap:{'formula.想法':titleWrap}};
    const f=fixture({profile});
    try {
      const heights=[];
      f.adapter.readHeight=row=>{
        const cells=[...row.children].map(cell=>cell.dataset.buiCellWrap);
        heights.push(cells);return 68;
      };
      assert.equal(f.adapter.refresh(f.view),true);f.view.updateVirtualDisplay();
      const expected=[String(titleWrap),String(otherWrap)];
      assert.equal(heights.length,f.entries.length);heights.forEach(pair=>assert.deepEqual(pair,expected));
      for(const row of f.view.rows) assert.deepEqual([...row.el.children].map(c=>c.dataset.buiCellWrap),expected);
    } finally {f.close();}
  }
});

test('inert row measurements compact only the same supported tag cells as the live picker',()=>{
  const f=fixture();try{
    f.view.queryController.view=f.view;f.view.updateProperty=()=>{};
    for(const entry of f.entries){entry.file.extension='md';entry.getRawProperty=()=>['Blender'];}
    const prototype=f.view.rows[0].constructor.prototype,render=prototype.render;
    prototype.render=function(entry,properties){render.call(this,entry,properties);for(const cell of this.cells)cell.renderer={entry,propertyEditor:{}};};
    const observed=[];
    f.adapter.readHeight=row=>{observed.push([...row.querySelectorAll('.bui-tag-picker-cell')].map(el=>el.dataset.property));return 32;};
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    assert.equal(observed.length,f.entries.length);assert.ok(observed.every(values=>values.length===1&&values[0]==='note.领域'));
    observed.length=0;f.view.isReadOnly=true;f.adapter.invalidate();f.view.updateVirtualDisplay();
    assert.equal(observed.length,f.entries.length);assert.ok(observed.every(values=>values.length===0));
  }finally{f.close();}
});

test('inert height probes retain native flex overflow so long tags wrap at the live column width',()=>{
  const f=fixture();try{
    const style=f.doc.head.appendChild(f.doc.createElement('style'));
    // Relevant native rules: hidden overflow makes the flex item's automatic
    // minimum inline size zero; visible overflow would use tag min-content.
    style.textContent='.bases-table-cell,.multi-select-container{overflow:hidden}.multi-select-container{display:flex;flex:1 1 auto;flex-wrap:wrap}';
    const prototype=f.view.rows[0].constructor.prototype,render=prototype.render;
    prototype.render=function(entry,properties){
      render.call(this,entry,properties);
      const inner=this.cells[1].inner;
      inner.innerHTML='<div class="multi-select-container"><div class="multi-select-pill">Blender</div><div class="multi-select-pill">很长的自定义标签名称</div></div>';
    };
    let reads=0;
    f.adapter.readHeight=row=>{
      reads++;
      const cell=row.querySelector('[data-property="note.领域"]');
      assert.equal(cell.style.width,'200px');
      for(const item of cell.querySelectorAll('.bases-table-cell,.multi-select-container')){
        assert.equal(f.dom.window.getComputedStyle(item).overflow,'hidden');
        assert.equal(f.dom.window.getComputedStyle(item).height,'auto');
        assert.equal(f.dom.window.getComputedStyle(item).maxHeight,'none');
      }
      return 76;
    };
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    const first=f.tbody.style.height;
    // Native metadata/query updates can replace entries while retaining files.
    f.view.data.groupedData[0].entries=f.entries.map(entry=>({...entry}));
    f.adapter.invalidate();f.view.updateVirtualDisplay();
    assert.equal(f.tbody.style.height,first);assert.equal(reads,f.entries.length*2);
    assert.equal(f.container.querySelector('[aria-hidden="true"]'),null);
  }finally{f.close();}
});

test('native rows keep their editor nodes while layout, hit testing and selection share measured heights',()=>{
  const f=fixture();
  try {
    const oldRow=f.view.rows[1], oldEditor=oldRow.cells[1].inner;
    oldEditor.focus();f.view.activeCell={groupIdx:0,row:1,column:1};
    f.view.selection={groupIdx:0,top:1,bottom:2,start:0,end:1};
    assert.equal(f.adapter.refresh(f.view),true);f.view.updateVirtualDisplay();
    assert.equal(f.view.rows.find(row=>row.entry===f.entries[1]),oldRow);
    assert.equal(f.doc.activeElement,oldEditor);
    assert.equal(f.tbody.style.height,'296px');
    assert.deepEqual([...f.view.rows].map(row=>row.el.style.top),['0px','32px','88px','164px','196px']);
    assert.equal(f.view.activeCellEl.style.height,'55px');
    assert.equal(f.view.selectionEl.style.insetBlockStart,'32px');
    assert.equal(f.view.selectionEl.style.height,'132px');
    const hit=f.view.getClosestCellIndexWithinGroup({clientX:240,clientY:90},0);
    assert.deepEqual({...hit},{groupIdx:0,row:2,column:1});
    const rect=f.view.getCellRect({groupIdx:0,row:2,column:1});
    assert.deepEqual({...rect},{top:58,bottom:164,left:200,right:400});
    f.adapter.clear();
    assert.equal(f.view.updateVirtualDisplay,f.original.updateVirtualDisplay);
    assert.equal(f.view.getCellRect,f.original.getCellRect);
    assert.equal(f.view.getClosestCellIndexWithinGroup,f.original.getClosestCellIndexWithinGroup);
    assert.equal(f.host.classList.contains('bui-ideas-auto'),false);
    assert.equal(oldRow.el.style.getPropertyValue('--bases-table-row-height'),'');
    assert.equal(f.nativeCalls.update,1);
  } finally {f.close();}
});

test('reordering, filtering, content changes and collapsed groups rebuild a consistent vertical index',()=>{
  const f=fixture();
  try {
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    f.entries[0].height=80;
    f.view.data.groupedData=[{entries:[f.entries[2],f.entries[0],f.entries[4]]}];
    f.view.updateVirtualDisplay();
    assert.deepEqual([...f.view.rows].map(row=>row.el.style.top),['0px','76px','156px']);
    assert.equal(f.tbody.style.height,'256px');
    assert.equal(f.view.getClosestCellIndexWithinGroup({clientX:20,clientY:155},0).row,1);
    assert.equal(f.view.getClosestCellIndexWithinGroup({clientX:20,clientY:156},0).row,2);
    f.view.data.groupedData[0].collapsed=true;f.view.updateVirtualDisplay();
    assert.equal(f.tbody.style.height,'0px');assert.equal(f.view.rows.length,0);
    f.view.data.groupedData[0].collapsed=false;f.view.updateVirtualDisplay();
    assert.equal(f.view.rows.length,3);assert.equal(f.tbody.style.height,'256px');
  } finally {f.close();}
});

test('unsupported native group changes restore all geometry methods together',()=>{
  const f=fixture();
  try {
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    f.view.groups[0].virtualize=null;
    f.view.updateVirtualDisplay();
    assert.equal(f.view.updateVirtualDisplay,f.original.updateVirtualDisplay);
    assert.equal(f.view.getCellRect,f.original.getCellRect);
    assert.equal(f.view.getClosestCellIndexWithinGroup,f.original.getClosestCellIndexWithinGroup);
    assert.equal(f.nativeCalls.update,1);
    assert.equal(f.adapter.refresh(f.view),false);
  } finally {f.close();}
});

test('disabling automatic heights restores the original native multiline class, including unloaded views',()=>{
  for(const originalMultiline of [false,true])for(const loaded of [false,true]){
    const f=fixture();
    try {
      f.container.classList.toggle('mod-multiline',originalMultiline);
      f.view.getRowHeightMult=()=>originalMultiline?2:1;
      assert.equal(f.adapter.refresh(f.view),true);f.view.updateVirtualDisplay();
      assert.equal(f.container.classList.contains('mod-multiline'),true);
      f.view._loaded=loaded;f.adapter.clear();
      assert.equal(f.container.classList.contains('mod-multiline'),originalMultiline);
      assert.equal(f.view.updateVirtualDisplay,f.original.updateVirtualDisplay);
      assert.equal(f.nativeCalls.update,loaded?1:0,'class restoration does not depend on a native redraw');
      // A later enable captures the current native appearance, not an old
      // presentation's state from a previous switch.
      f.view._loaded=true;f.container.classList.toggle('mod-multiline',!originalMultiline);
      assert.equal(f.adapter.refresh(f.view),true);f.view.updateVirtualDisplay();f.adapter.clear();
      assert.equal(f.container.classList.contains('mod-multiline'),!originalMultiline);
    } finally {f.close();}
  }
});

test('page navigation nearest scrolling preserves header margins and handles oversized rows',()=>{
  assert.equal(geometry.nearestScroll(100,120,180,200,1000),100);
  assert.equal(geometry.nearestScroll(100,60,90,200,1000),60);
  assert.equal(geometry.nearestScroll(100,270,350,200,1000),150);
  assert.equal(geometry.nearestScroll(100,80,400,200,1000),80);
  assert.equal(geometry.nearestScroll(0,-30,50,200,1000),0);
  assert.equal(geometry.nearestScroll(900,1100,1150,200,950),950);
});

test('offscreen rows stay virtualized while a horizontally scrolled native editor remains mounted',()=>{
  const f=fixture();
  try {
    Object.defineProperty(f.dom.window,'innerHeight',{value:40,configurable:true});
    Object.defineProperty(f.dom.window,'innerWidth',{value:180,configurable:true});
    const editor=f.view.rows[1].cells[1].inner;
    f.box(editor,150,20,40,220);editor.focus();
    f.view.activeCell={groupIdx:0,row:1,column:1};
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    assert.equal(f.view.rows.length,3);
    assert.equal(f.doc.activeElement,editor);
    assert.equal(editor.isConnected,true);
    assert.equal(f.view.rows.some(row=>row.entry===f.entries[4]),false);
  } finally {f.close();}
});

test('fast page scroll keeps only the distant focused row and the visible range mounted',()=>{
  const f=fixture();
  try {
    const {view,entries}=f;
    while(entries.length<100) {
      const path=entries.length+'.md';
      entries.push({height:32,file:{path},getValue(){return path;}});
    }
    Object.defineProperty(f.dom.window,'innerHeight',{value:120,configurable:true});
    const editor=view.rows[0].cells[0].inner;
    f.box(editor,150,20,0);editor.focus();
    f.adapter.refresh(view);view.updateVirtualDisplay();
    f.box(f.container,400,()=>parseFloat(f.container.style.height),-1800);
    f.box(editor,150,20,-1800);view.updateVirtualDisplay();
    assert.equal(f.doc.activeElement,editor);
    assert.ok(view.rows.some(r=>r.entry===entries[0]));
    assert.ok(view.rows.some(r=>entries.indexOf(r.entry)>40));
    assert.ok(view.rows.length<16);
    assert.ok(!view.rows.some(r=>r.entry===entries[20]));
  } finally {f.close();}
});

test('large grouped tables measure a distant viewport first and finish remaining rows over multiple frames',async()=>{
  const f=fixture();
  try {
    const frames=controlledFrames(f), {entries,view}=f;
    while(entries.length<120) {
      const path=entries.length+'.md';
      entries.push({height:32,file:{path},getValue(){return path;}});
    }
    const table=f.container.appendChild(f.doc.createElement('div')), body=table.appendChild(f.doc.createElement('div'));
    f.box(table,400,()=>parseFloat(body.style.height)||0);
    f.box(body,400,()=>parseFloat(body.style.height)||0);
    view.groups.push({tableEl:table,tbodyEl:body,virtualize(){}});
    view.data.groupedData=[{entries:entries.slice(0,60)},{entries:entries.slice(60)}];
    Object.defineProperty(f.dom.window,'innerHeight',{value:180,configurable:true});
    f.box(f.container,400,3840,-2400);
    const measured=new Set();
    f.adapter.readHeight=row=>{measured.add(row.querySelector('.bases-table-cell').textContent);return 32;};
    f.adapter.refresh(view);view.updateVirtualDisplay();
    assert.ok(measured.has('75.md'));
    assert.ok(!measured.has('0.md'));
    assert.ok(measured.size<25);
    for(let i=0;i<25 && measured.size<entries.length;i++) await frames.flush();
    assert.equal(measured.size,entries.length);
  } finally {f.close();}
});

test('continuous native column resize does no row measurement and commits exact heights once on release',()=>{
  const f=fixture();
  try {
    const resizer=f.view.theadEl.appendChild(f.doc.createElement('div'));
    resizer.className='bases-table-header-resizer';
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    const before=f.adapter.stats()[0];
    resizer.dispatchEvent(new f.dom.window.MouseEvent('pointerdown',{button:0,bubbles:true}));
    resizer.dispatchEvent(new f.dom.window.Event('dragstart',{bubbles:true}));
    // Chromium transfers the pointer stream to HTML drag-and-drop here.
    f.dom.window.dispatchEvent(new f.dom.window.Event('pointercancel'));
    f.dom.window.dispatchEvent(new f.dom.window.Event('pointerup'));
    assert.equal(f.adapter.isResizing(),true);
    assert.equal(f.adapter.stats()[0].resizeKind,'drag');
    assert.equal(f.adapter.stats()[0].dragStarts,1);
    assert.equal(f.adapter.stats()[0].ignoredPointerCancels,1);
    f.entries[0].height=128; // Text now wraps at the narrower final native width.
    for(let step=0;step<30;step++) {
      f.view.columnInfo['formula.想法'].customWidth=100+step;
      f.view.updateVirtualDisplay();
      assert.equal(f.adapter.refresh(f.view),false);
    }
    let stats=f.adapter.stats()[0];
    assert.equal(stats.previewLayouts-before.previewLayouts,30);
    assert.equal(stats.measurementBatches,before.measurementBatches);
    assert.equal(stats.measuredRows,before.measuredRows);
    assert.equal(f.view.rows[1].el.style.top,'32px');
    assert.equal(f.view.getClosestCellIndexWithinGroup({clientX:20,clientY:33},0).row,1);
    // Unrelated editor blur does not end a desktop/mobile resize gesture.
    f.view.rows[0].cells[0].inner.dispatchEvent(new f.dom.window.FocusEvent('blur'));
    assert.equal(f.adapter.isResizing(),true);
    f.dom.window.dispatchEvent(new f.dom.window.Event('drop'));
    assert.equal(f.adapter.isResizing(),false);
    assert.equal(f.adapter.stats()[0].lastResizeEnd,'drop');
    f.view.updateVirtualDisplay();
    stats=f.adapter.stats()[0];
    assert.equal(stats.measurementBatches,before.measurementBatches+1);
    assert.equal(stats.measuredRows,before.measuredRows+f.entries.length);
    assert.equal(f.view.rows[1].el.style.top,'128px');
    assert.equal(f.view.getClosestCellIndexWithinGroup({clientX:20,clientY:127},0).row,0);
    assert.equal(f.view.getClosestCellIndexWithinGroup({clientX:20,clientY:128},0).row,1);
    assert.equal(f.view.columnInfo['formula.想法'].customWidth,129);
    f.view.updateVirtualDisplay();
    assert.equal(f.adapter.stats()[0].measurementBatches,stats.measurementBatches);
  } finally {f.close();}
});

test('invalid rows are mounted together before dimension reads; unchanged selection and scroll reuse the cache',()=>{
  const f=fixture();
  try {
    let fragmentWrites=0, reads=0;
    const append=f.container.append.bind(f.container);
    f.container.append=(...nodes)=>{if(nodes.some(node=>node.nodeType===11))fragmentWrites++;append(...nodes);};
    const read=f.adapter.readHeight.bind(f.adapter);
    f.adapter.readHeight=(row,width)=>{
      reads++;
      assert.equal(f.container.querySelectorAll('.bases-tr[aria-hidden="true"]').length,f.entries.length);
      return read(row,width);
    };
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    assert.equal(fragmentWrites,1);assert.equal(reads,f.entries.length);
    f.view.selection={groupIdx:0,top:1,bottom:3,start:0,end:1};
    f.view.updateVirtualDisplay();f.view.updateVirtualDisplay();
    assert.equal(fragmentWrites,1);assert.equal(reads,f.entries.length);
    assert.equal(f.container.querySelectorAll('[aria-hidden="true"]').length,0);
  } finally {f.close();}
});

function controlledFrames(f) {
  const frames=new Map();let next=0;
  f.dom.window.requestAnimationFrame=callback=>{const id=++next;frames.set(id,callback);return id;};
  f.dom.window.cancelAnimationFrame=id=>frames.delete(id);
  return {
    get pending(){return frames.size;},
    async flush(){
      await Promise.resolve();
      const callbacks=[...frames.values()];frames.clear();
      for(const callback of callbacks)callback(f.dom.window.performance.now());
      await Promise.resolve();
      return callbacks.length;
    },
  };
}

test('virtual scroll retains the create row after summaries without transient height loss or focus detachment',()=>{
  const f=fixture();
  try {
    const footer=f.host.appendChild(f.doc.createElement('div'));footer.className='bui-ideas-new-row';
    const button=footer.appendChild(f.doc.createElement('button'));button.textContent='新建条目';button.focus();
    const summary=f.doc.createElement('div');summary.className='bases-summary';
    f.view.footerSummary.el=summary;f.view.footerSummary.shouldDisplay=()=>true;
    const changes=new f.dom.window.MutationObserver(()=>{});changes.observe(f.host,{childList:true});
    const nativeChildren=f.host.setChildrenInPlace;
    let documentBottom=1140;
    // A browser clamps an ancestor already scrolled to its end if a forced
    // layout sees the table temporarily shortened by the 33 px action row.
    f.host.setChildrenInPlace=function(nodes){nativeChildren.call(this,nodes);if(!footer.isConnected)documentBottom-=33;};
    f.adapter.afterRender=()=>{if(!footer.isConnected)f.host.append(footer);};
    f.adapter.refresh(f.view);
    for(let i=0;i<20;i++)f.view.updateVirtualDisplay();
    assert.equal(documentBottom,1140);
    assert.equal(f.doc.activeElement,button);
    assert.deepEqual([...f.host.children],[f.view.theadEl,f.container,summary,footer]);
    assert.equal(changes.takeRecords().some(record=>[...record.removedNodes].includes(footer)),false);
    changes.disconnect();
  } finally {f.close();}
});

test('measurement probes and native selection or focus chrome do not invalidate every row',async()=>{
  const f=fixture(),frames=controlledFrames(f);
  try {
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    const before=f.adapter.stats()[0];
    for(const cls of ['bui-tag-width-measure','bui-text-width-measure','bui-row-height-measure']){
      const probe=f.container.appendChild(f.doc.createElement('div'));probe.className=cls;
      const text=probe.appendChild(f.doc.createElement('span'));
      text.textContent='measurement';text.style.width='1000px';
      // Probe descendants may be observed and then removed as a separate record.
      text.remove();probe.remove();
    }
    const cell=f.view.rows[0].cells[0];
    cell.el.classList.add('is-selected');cell.inner.classList.add('is-focused');
    f.container.classList.add('has-focus');
    f.tbody.append(f.view.activeCellEl,f.view.selectionEl);
    f.view.activeCellEl.classList.add('mod-selection');f.view.activeCellEl.style.height='56px';
    f.view.selectionEl.style.top='12px';f.view.selectionEl.appendChild(f.doc.createElement('span'));
    assert.equal(await frames.flush(),0);
    assert.equal(frames.pending,0);
    assert.equal(f.adapter.stats()[0].measurementBatches,before.measurementBatches);
    cell.el.classList.remove('is-selected');cell.inner.classList.remove('is-focused');
    f.container.classList.remove('has-focus');f.view.activeCellEl.remove();f.view.selectionEl.remove();
    assert.equal(await frames.flush(),0);
    f.view.updateVirtualDisplay();
    assert.equal(f.adapter.stats()[0].measurementBatches,before.measurementBatches);
  } finally {f.close();}
});

test('row content mutations remeasure only their row while container mutations invalidate the table',async()=>{
  const f=fixture(),frames=controlledFrames(f);
  try {
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    const cell=f.view.rows[0].cells[0];
    const mutations=[
      ()=>{cell.inner.textContent='edited title';},
      ()=>{cell.inner.firstChild.data='typed character';},
      ()=>{const pill=cell.inner.appendChild(f.doc.createElement('span'));pill.className='multi-select-pill';pill.textContent='new tag';},
      ()=>{cell.inner.classList.add('mod-editing','is-focused');},
      ()=>{cell.inner.style.padding='4px';},
      ()=>{const probe=f.container.appendChild(f.doc.createElement('div'));probe.className='bui-tag-width-measure';probe.remove();cell.inner.textContent='real change beside a probe';},
      ()=>{const editor=cell.inner.appendChild(f.doc.createElement('textarea'));editor.value='native editor';},
    ];
    for(const mutate of mutations){
      const before=f.adapter.stats()[0];mutate();
      assert.equal(await frames.flush(),1);
      assert.equal(f.adapter.stats()[0].measurementBatches,before.measurementBatches+1);
      assert.equal(f.adapter.stats()[0].measuredRows,before.measuredRows+1);
      assert.equal(frames.pending,0,'the content update settles after one layout');
    }
    const before=f.adapter.stats()[0].measuredRows;
    f.container.style.fontSize='18px';
    await frames.flush();
    assert.equal(f.adapter.stats()[0].measuredRows,before+f.entries.length);
  } finally {f.close();}
});

test('pointer resize cancel and unload remove transient preview state and pending final measurements',()=>{
  const f=fixture();
  try {
    const resizer=f.view.theadEl.appendChild(f.doc.createElement('div'));resizer.className='bases-table-header-resizer';
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    resizer.dispatchEvent(new f.dom.window.MouseEvent('pointerdown',{button:0,bubbles:true}));
    assert.equal(f.adapter.isResizing(),true);
    f.dom.window.dispatchEvent(new f.dom.window.Event('pointercancel'));
    assert.equal(f.adapter.isResizing(),false);
    resizer.dispatchEvent(new f.dom.window.MouseEvent('pointerdown',{button:0,bubbles:true}));
    f.adapter.clear();
    assert.equal(f.host.classList.contains('bui-ideas-resizing'),false);
    assert.equal(f.adapter.isResizing(),false);
    resizer.dispatchEvent(new f.dom.window.Event('dragstart',{bubbles:true}));
    assert.equal(f.host.classList.contains('bui-ideas-resizing'),false);
    assert.equal(f.view.updateVirtualDisplay,f.original.updateVirtualDisplay);
  } finally {f.close();}
});

test('classification minima reuse unchanged fonts and unique labels; native resizing performs no measurement',()=>{
  const dom=new JSDOM('<!doctype html><body><div class="bases-view"><div class="bases-thead"><div class="bases-td"><div class="header-inner" style="padding:0 8px;gap:4px"><span class="bases-table-header-name" style="font-size:14px">领域</span></div></div></div><div class="bases-table-container"><div class="bases-td" data-property="note.领域"><div class="bases-table-cell" data-property-type="multitext"><div class="multi-select-container" style="padding:6px 8px;gap:2px"><div class="multi-select-pill" style="gap:2px"><span class="multi-select-pill-content" style="font-size:14px;padding:1px 6px">AI</span><span class="multi-select-pill-remove-button" style="width:14px"></span></div><div class="multi-select-input" style="font-size:14px;min-width:8px"></div></div></div></div></div></div></body>');
  const win=dom.window,doc=win.document;
  loadGeometryStyles(doc);
  let rectangles=0,textReads=0,styleReads=0;
  const nativeStyle=win.getComputedStyle.bind(win);win.getComputedStyle=el=>{styleReads++;return nativeStyle(el);};
  win.HTMLElement.prototype.getBoundingClientRect=function(){
    rectangles++;
    if(this.classList.contains('bases-view'))return {width:800,height:300};
    if(nativeStyle(this).position==='fixed'){textReads++;return {width:[...this.textContent].length*8,height:18};}
    return {width:this.classList.contains('multi-select-pill-remove-button')?14:0,height:14};
  };
  const host=doc.querySelector('.bases-view'),container=doc.querySelector('.bases-table-container'),header=doc.querySelector('.bases-thead .bases-td');
  const values=Array.from({length:50},()=>['AI']);
  const info={customWidth:65,getWidth(min,max){return Math.max(min,Math.min(max,this.customWidth));}};
  const original=info.getWidth;
  const view={type:'table',_loaded:true,queryController:{viewContainerEl:host},containerEl:container,config:{name:'想法收集箱'},
    data:{properties:['note.领域'],data:values.map(tags=>({getValue:()=>({data:tags})}))},columnInfo:{'note.领域':info},
    header:{cells:[{prop:'note.领域',el:header,innerEl:header.firstElementChild}]},updateVirtualDisplay(){}};
  const module={exports:{}};
  new vm.Script(widthsSource)
    .runInContext(vm.createContext({module,exports:module.exports,HTMLElement:win.HTMLElement}));
  const widths=new module.exports.IdeaColumnWidths();
  try {
    assert.equal(widths.refresh(view),true);
    assert.equal(textReads,2); // Header plus AI, although AI occurs in 50 rows.
    const before={rectangles,textReads,styleReads};
    for(let i=0;i<30;i++)assert.equal(widths.refresh(view),false);
    assert.equal(rectangles,before.rectangles);
    assert.equal(textReads,before.textReads);
    assert.equal(styleReads-before.styleReads,30); // One host-font signature, no per-label style reads.
    const normal=info.getWidth(40,300);
    host.classList.add('bui-ideas-resizing');
    const drag={rectangles,styleReads};
    values[0].push('一条新的很长的分类标签');
    for(let i=0;i<30;i++){info.customWidth=65+i;assert.equal(widths.refresh(view),false);}
    assert.equal(rectangles,drag.rectangles);assert.equal(styleReads,drag.styleReads);
    host.classList.remove('bui-ideas-resizing');
    assert.equal(widths.refresh(view),true);
    assert(info.getWidth(40,300)>normal);
    assert.equal(info.customWidth,94);
    widths.clear();assert.equal(info.getWidth,original);assert.equal(info.customWidth,94);
  } finally {widths.clear();dom.window.close();}
});

test('classification width is stable across empty first rows, metadata refresh and virtualized tag cells',()=>{
  const dom=new JSDOM(`<!doctype html><body><style>
    .multi-select-pill-content,.multi-select-input{font-size:16px}
    .multi-select-container{padding:5px 8px 6px;gap:4px 6px}
    .multi-select-pill{padding:0;gap:0}
    .multi-select-pill-content{padding:1px 6px}
    .bui-tag-picker-cell .multi-select-pill-remove-button{display:none}
  </style><div class="bases-view bui-ideas-base"><div class="bases-thead"><div class="bases-td"><div class="header-inner"><span class="bases-table-header-name" style="font-size:16px">领域</span></div></div></div><div class="bases-table-container"><div class="bases-td" data-property="note.领域"><div class="bases-table-cell" data-property-type="multitext"><div class="multi-select-container"><div class="multi-select-input"></div></div></div></div></div></div></body>`);
  const win=dom.window,doc=win.document;
  loadGeometryStyles(doc);
  win.HTMLElement.prototype.getBoundingClientRect=function(){
    if(this.classList.contains('bases-view'))return {width:430,height:300};
    if(win.getComputedStyle(this).position==='fixed')return {width:[...this.textContent].length*16,height:20};
    return {width:this.classList.contains('multi-select-pill-remove-button')?12:0,height:20};
  };
  const host=doc.querySelector('.bases-view'),container=doc.querySelector('.bases-table-container'),cell=container.firstElementChild,header=doc.querySelector('.bases-thead .bases-td');
  const info={customWidth:130,getWidth(){return this.customWidth;}};
  const labels=['Blender','编程','C4D','很长的自定义标签名称'];
  const entries=[[],labels].map((value,index)=>({file:{path:`${index}.md`,extension:'md'},getValue:()=>({data:value}),getRawProperty:()=>value}));
  const view={type:'table',_loaded:true,queryController:{viewContainerEl:host},containerEl:container,config:{name:'想法收集箱'},
    data:{properties:['note.领域'],data:entries},rows:[{cells:[{prop:'note.领域',el:cell,renderer:{entry:entries[0],propertyEditor:{}}}]}],columnInfo:{'note.领域':info},
    header:{cells:[{prop:'note.领域',el:header,innerEl:header.firstElementChild}]},updateVirtualDisplay(){}};
  const module={exports:{}};
  new vm.Script(widthsSource)
    .runInContext(vm.createContext({module,exports:module.exports,HTMLElement:win.HTMLElement}));
  const widths=new module.exports.IdeaColumnWidths();
  view.queryController.view=view;view.updateProperty=()=>{};
  try{
    widths.refresh(view);const initial=info.getWidth(40,300);
    assert.equal(cell.classList.contains('bui-tag-picker-cell'),false,'measurement does not mark live cells');
    cell.classList.add('bui-tag-picker-cell');
    assert.equal(widths.refresh(view),false,'later picker decoration must not change the cached clamp');
    assert.equal(info.getWidth(40,300),initial,'first frame and decorated frame use identical widths');
    const list=cell.querySelector('.multi-select-container');
    list.insertAdjacentHTML('afterbegin','<div class="multi-select-pill"><div class="multi-select-pill-content">Blender</div><div class="multi-select-pill-remove-button"></div></div>');
    widths.invalidate();widths.refresh(view);
    assert.equal(info.getWidth(40,300),initial,'populated first row uses the same tag box as an empty row');
    // A new empty entry/query identity does not change the same label-set width.
    view.data.data=[...entries,{getValue:()=>({data:[]})}];
    info.customWidth=130;widths.invalidate();widths.refresh(view);
    assert.equal(info.getWidth(40,300),initial);
    cell.remove();widths.invalidate();widths.refresh(view);
    assert.equal(info.getWidth(40,300),initial,'offscreen native cells retain the same schema and styles');
    container.append(cell);view.isReadOnly=true;widths.refresh(view);
    assert.equal(info.getWidth(40,300),initial+12,'a native fallback reserves its visible remove control even before stale picker decoration is removed');
    assert.equal(container.querySelector('[aria-hidden="true"]'),null);assert.equal(info.customWidth,130);
  }finally{widths.clear();dom.window.close();}
});


test('unrecognized native layout shapes fall back without wrapping geometry methods',()=>{
  const f=fixture();try {
    f.view.groups[0].tbodyEl={};
    assert.equal(f.adapter.refresh(f.view),false);
    assert.equal(f.view.updateVirtualDisplay,f.original.updateVirtualDisplay);
    assert.equal(f.host.classList.contains('bui-ideas-auto'),false);
    assert.equal(f.container.querySelector('[aria-hidden="true"]'),null);
  }finally{f.close();}
});

const financeProfile={titleColumn:'formula.流水页面',titleProperty:'流水摘要',tags:{税务分类:'multi'},wrap:true,attachments:[]};
test('mobile auto-sized title columns fit the complete display name and respect manual widths',()=>{
  const dom = new JSDOM('<body class="is-mobile"><div class="bases-view" style="--bui-touch-target:44px"><div class="bases-td"><div style="--icon-xs:16px;padding:0 8px;column-gap:4px"><span class="bases-table-header-name">流水摘要</span></div></div><div class="bases-table-container"></div></div></body>');
  const win = dom.window, doc = win.document;
  loadGeometryStyles(doc);
  win.HTMLElement.prototype.getBoundingClientRect = function() {
    return {width: this.matches('.bases-view') ? 320 : this.matches('.bui-text-width-measure') ? this.textContent.length * 10 : 0, height: 20};
  };
  const host = doc.querySelector('.bases-view'), header = host.querySelector('.bases-td');
  const prop = financeProfile.titleColumn;
  const names = ['短标题', '项目 A 报销付款'];
  const info = {getWidth() {return this.customWidth || 75;}};
  const view = {type:'table', _loaded:true, queryController:{viewContainerEl:host}, containerEl:host.lastElementChild,
    config:{name:'月度收支',nebulaTable:financeProfile}, columnInfo:{[prop]:info},
    header:{cells:[{prop,el:header,innerEl:header.firstElementChild}]}, updateVirtualDisplay(){},
    data:{properties:[prop],data:names.map((name,index)=>({
      file:{path:index+'.md'}, getRawProperty:()=>names[index], getValue:()=>({data:index+'.md'}),
    }))}};
  const module = {exports:{}};
  new vm.Script(widthsSource).runInContext(vm.createContext({module,exports:module.exports,HTMLElement:win.HTMLElement}));
  const widths = new module.exports.IdeaColumnWidths();
  try {
    widths.refresh(view);
    const chrome = 44 + 16 + 16 + 4 + 2;
    assert.equal(info.getWidth(), names[1].length * 10 + chrome);
    // Some native renderers have additional internal padding around the link.
    info.contentWidth = 138;
    assert.equal(info.getWidth(), 138 + 44 + 16 + 4 + 2);
    const fullWidth = info.getWidth();
    header.remove();
    header.firstElementChild.style.removeProperty('--icon-xs');
    widths.invalidate();
    assert.equal(widths.refresh(view),false);
    assert.equal(info.getWidth(),fullWidth,'scrolling past the title cannot rewrap the row');
    header.firstElementChild.style.setProperty('--icon-xs','16px');
    widths.clear();
    host.createDiv=({cls})=>{const strip=doc.createElement('div');strip.className=cls;host.append(strip);return strip;};
    header.firstElementChild.style.setProperty('--icon-xs','calc(16px * 1)');
    header.firstElementChild.style.fontSize='16px';
    widths.refresh(view);
    assert.equal(info.getWidth(),fullWidth,'a table can also open with its title off screen');
    assert.equal(header.isConnected,false);
    assert.equal(host.querySelector('.bui-text-width-measure'),null);
    host.prepend(header);
    info.customWidth = 90;
    assert.equal(info.getWidth(), 90);
    widths.refresh(view);
    assert.equal(info.getWidth(), 90);
    delete info.customWidth;
    names[0] = '一份需要完整显示的很长文件名'.repeat(3);
    widths.refresh(view);
    assert.equal(info.getWidth(), names[0].length * 10 + chrome);
    doc.body.classList.remove('is-mobile');
    widths.refresh(view);
    assert.equal(info.getWidth(), 75);
  } finally {widths.clear();win.close();}
});
test('profiled finance tables use natural content heights and restore native layout when wrapping is disabled',()=>{
  const profile=structuredClone(financeProfile),f=fixture({name:'收支流水',profile,properties:['formula.流水页面','note.税务分类']});
  try{
    assert.equal(f.adapter.refresh(f.view),true);f.view.updateVirtualDisplay();
    assert.ok(f.host.classList.contains('bui-ideas-auto'));
    assert.equal(f.view.rows.find(row=>row.entry===f.entries[1]).el.style.getPropertyValue('--bases-table-row-height'),'56px');
    assert.equal(f.view.rows.find(row=>row.entry===f.entries[2]).el.style.getPropertyValue('--bases-table-row-height'),'76px');
    assert.equal(f.view.getClosestCellIndexWithinGroup({clientX:20,clientY:120},0).row,2);
    profile.wrap=false;assert.equal(f.adapter.refresh(f.view),true);
    assert.equal(f.view.updateVirtualDisplay,f.original.updateVirtualDisplay);
    assert.equal(f.host.classList.contains('bui-ideas-auto'),false);
  }finally{f.close();}
});

test('ordinary finance-named tables without an explicit profile keep native row geometry',()=>{
  const f=fixture({name:'收支流水'});try{
    assert.equal(f.adapter.refresh(f.view),false);assert.equal(f.view.updateVirtualDisplay,f.original.updateVirtualDisplay);
  }finally{f.close();}
});

test('finance measurement uses the decorated title inset and unavailable badge without mutating native rows',()=>{
  const f=fixture({name:'资金总览',profile:structuredClone(financeProfile),properties:['formula.流水页面','note.税务分类']});
  try{
    let unavailable=true;
    for(const entry of f.entries) entry.getRawProperty=property=>property==='nf_unavailable_fields'?(unavailable?['税务分类']:[]):undefined;
    const prototype=f.view.rows[0].constructor.prototype,render=prototype.render;
    prototype.render=function(entry,properties){
      render.call(this,entry,properties);
      const title=this.cells[0].inner;title.textContent='';
      const link=f.doc.createElement('a');link.className='internal-link';link.textContent=entry.file.path;title.append(link);
      this.cells[1].inner.textContent='formulaResult://pending';
    };
    let reads=0;
    f.adapter.readHeight=row=>{
      reads++;
      assert.ok(row.querySelector('.bui-title-column .bui-idea-title-cell .bui-idea-title'));
      assert.equal(row.querySelector('.bui-unavailable-value')?.textContent,unavailable?'未取得':undefined);
      assert.equal(row.querySelector('.bui-unavailable-cell')!==null,unavailable);
      return 32;
    };
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();assert.equal(reads,f.entries.length);
    assert.equal(f.view.rows.some(row=>row.el.querySelector('.bui-unavailable-value')),false,'only inert measurement clones are changed');
    unavailable=false;f.view.updateVirtualDisplay();assert.equal(reads,f.entries.length*2,'unavailable metadata participates in the row-height cache');
  }finally{f.close();}
});

test('mobile plaintext title editing measures the live focused typography without replacing the editor',()=>{
  const f=fixture({name:'收支流水',profile:structuredClone(financeProfile),properties:['formula.流水页面','note.税务分类']});
  try{
    f.doc.body.className='bui-enabled is-mobile';
    const style=f.doc.head.appendChild(f.doc.createElement('style'));
    style.textContent='a[contenteditable="plaintext-only"]:focus{font:400 18px/28px sans-serif;letter-spacing:0.6px;word-spacing:1.5px;padding:4px 36px}';
    const live=f.view.rows[0].cells[0].inner;
    live.replaceChildren();live.removeAttribute('contenteditable');
    const editor=f.doc.createElement('a');editor.className='internal-link bui-idea-title';
    editor.setAttribute('contenteditable','plaintext-only');editor.tabIndex=0;editor.textContent='正在修改的中文流水标题';
    live.append(editor);editor.focus();
    const focusedCopies=[];
    f.adapter.readHeight=row=>{
      const copied=row.querySelector('[contenteditable="plaintext-only"]');
      if(copied){
        const actual=f.dom.window.getComputedStyle(editor), measured=f.dom.window.getComputedStyle(copied);
        focusedCopies.push({copied,actual:[actual.fontSize,actual.lineHeight,actual.letterSpacing,actual.wordSpacing,actual.padding],
          measured:[measured.fontSize,measured.lineHeight,measured.letterSpacing,measured.wordSpacing,measured.padding]});
        return 68;
      }
      return 32;
    };
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    assert.equal(focusedCopies.length,1);assert.equal(f.doc.activeElement,editor);
    assert.deepEqual(focusedCopies[0].measured,focusedCopies[0].actual);
    assert.equal(focusedCopies[0].copied.textContent,'正在修改的中文流水标题');
    assert.notEqual(focusedCopies[0].copied,editor);
    assert.equal(f.view.rows[0].cells[0].inner.querySelector('a'),editor);
    assert.equal(f.view.rows[0].el.style.getPropertyValue('--bases-table-row-height'),'68px');
  }finally{f.close();}
});

test('finance columns retain complete header minima after tag opt-out and restore on teardown',()=>{
  const dom=new JSDOM('<!doctype html><body><div class="bases-view bui-ideas-base"><div class="bases-thead"><div class="bases-td"><div class="header-inner"><span class="bases-table-header-name">税务分类</span></div></div></div><div class="bases-table-container"><div class="bases-td"><div class="bases-table-cell" data-property-type="text"><div class="metadata-input-longtext">长期资产购置</div></div></div></div></div></body>');
  const win=dom.window,doc=win.document;loadGeometryStyles(doc);
  win.HTMLElement.prototype.getBoundingClientRect=function(){
    if(this.classList.contains('bases-view'))return {width:700,height:300};
    if(win.getComputedStyle(this).position==='fixed')return {width:[...this.textContent].length*16,height:20};
    return {width:0,height:20};
  };
  const host=doc.querySelector('.bases-view'),container=doc.querySelector('.bases-table-container'),cell=container.firstElementChild,header=doc.querySelector('.bases-thead .bases-td');
  const property='税务"分类';cell.dataset.property=`note.${property}`;
  const profile={...financeProfile,tags:{[property]:'single'}};
  const info={customWidth:30,getWidth(){return this.customWidth;}},original=info.getWidth;
  const entry={file:{path:'entry.md',extension:'md'},getValue:()=>({data:'长期资产购置'}),getRawProperty:()=> '长期资产购置'};
  const view={type:'table',_loaded:true,queryController:{viewContainerEl:host},containerEl:container,
    config:{name:'收支流水',get:key=>key==='nebulaTable'?profile:undefined},
    data:{properties:[`note.${property}`],data:[entry]},rows:[],columnInfo:{[`note.${property}`]:info},
    header:{cells:[{prop:`note.${property}`,el:header,innerEl:header.firstElementChild}]},updateVirtualDisplay(){}};
  const module={exports:{}};
  new vm.Script(widthsSource).runInContext(vm.createContext({module,exports:module.exports,HTMLElement:win.HTMLElement}));
  const widths=new module.exports.IdeaColumnWidths();
  try{
    assert.equal(widths.refresh(view),true);assert.ok(info.getWidth()>96);assert.equal(info.customWidth,30);
    profile.tags={};assert.equal(widths.refresh(view),true);assert.ok(info.getWidth()>=64);assert.ok(info.getWidth()<96);assert.equal(info.customWidth,30);
    header.querySelector('.bases-table-header-name').textContent='公司账面现金余额';
    assert.equal(widths.refresh(view),true);assert.ok(info.getWidth()>='公司账面现金余额'.length*16,'long ordinary property names fit fully');
    view.config={name:'普通表格'};
    widths.refresh(view);assert.ok(info.getWidth()>='公司账面现金余额'.length*16,'unconfigured tables also retain their header minimum');
    widths.clear();assert.equal(info.getWidth,original);assert.equal(info.customWidth,30);
  }finally{widths.clear();dom.window.close();}
});


test('stale missing-result metadata does not hide zero, newly entered values, or local formula columns',()=>{
  const profile={titleColumn:'formula.流水页面',titleProperty:'流水摘要',tags:{},wrap:true,attachments:[]};
  const f=fixture({name:'资金总览',profile,properties:['formula.流水页面','note.金额','formula.本地汇总']});
  try{
    let raw='formulaResult://pending',expectBadge=true;
    for(const entry of f.entries) entry.getRawProperty=property=>property==='nf_unavailable_fields'?['金额','本地汇总']:property==='金额'?raw:'formulaResult://pending';
    let reads=0;
    f.adapter.readHeight=row=>{
      reads++;
      assert.equal(row.querySelector('[data-property="note.金额"] .bui-unavailable-value')!==null,expectBadge);
      assert.equal(row.querySelector('[data-property="formula.本地汇总"] .bui-unavailable-value'),null);
      return 32;
    };
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();assert.equal(reads,f.entries.length);
    for(const value of [0,1200,'已确认','formula.本地汇总',false]){
      raw=value;expectBadge=false;const before=reads;f.view.updateVirtualDisplay();assert.equal(reads-before,f.entries.length);
    }
    for(const value of [null,undefined,'',[], 'formulaResult://missing']){
      raw=value;expectBadge=true;const before=reads;f.adapter.invalidate();f.view.updateVirtualDisplay();assert.equal(reads-before,f.entries.length);
    }
  }finally{f.close();}
});

test('first-pass asynchronous title rendering cannot cache an empty or previous finance title height',()=>{
  const f=fixture({name:'收支流水',profile:structuredClone(financeProfile),properties:['formula.流水页面','note.税务分类']});
  try{
    for(const entry of f.entries) entry.getRawProperty=property=>property==='流水摘要'?`不同的较长标题 ${entry.file.path}`:undefined;
    const prototype=f.view.rows[0].constructor.prototype,render=prototype.render;
    prototype.render=function(entry,properties){
      render.call(this,entry,properties);
      this.cells[0].inner.replaceChildren(); // The native asynchronous formula renderer has not committed its link yet.
    };
    const titles=[];
    f.adapter.readHeight=row=>{
      const title=row.querySelector('.bui-title-column .bui-idea-title');
      assert.ok(title);assert.ok(title.dataset.href);titles.push(title.textContent);return 54;
    };
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    assert.deepEqual(titles,f.entries.map(entry=>`不同的较长标题 ${entry.file.path}`));
    assert.equal(f.view.rows.every(row=>row.el.style.getPropertyValue('--bases-table-row-height')==='54px'),true);
    assert.equal(f.view.rows.some(row=>row.el.querySelector('.bui-idea-title')),false,'the synthesized content exists only in inert measurement clones');
    titles.length=0;f.entries[0].getRawProperty=property=>property==='流水摘要'?'更新后的标题':undefined;
    f.view.updateVirtualDisplay();assert.deepEqual(titles,['更新后的标题'],'source-title changes invalidate a still-pending formula render');
  }finally{f.close();}
});

test('measurement clones keep native column widths when a narrow table is inside a wider viewport',()=>{
  const f=fixture({name:'资金总览',profile:structuredClone(financeProfile),properties:['formula.流水页面','note.税务分类']});
  try{
    const css=f.doc.createElement('style');css.textContent='.bases-tr{display:flex;min-width:100%}.bases-td{display:flex;flex:1 0 auto}';f.doc.head.append(css);
    f.adapter.readHeight=(row,width)=>{
      const rowStyle=f.dom.window.getComputedStyle(row);
      assert.equal(rowStyle.width,`${width}px`);assert.equal(rowStyle.minWidth,'0');assert.equal(rowStyle.maxWidth,`${width}px`);
      for(const cell of row.children){
        const style=f.dom.window.getComputedStyle(cell);
        assert.equal(style.width,'200px');assert.equal(style.maxWidth,'200px');
        assert.equal(style.flexGrow,'0');assert.equal(style.flexShrink,'0');assert.equal(style.flexBasis,'200px');
      }
      return 50;
    };
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    assert.equal(f.view.rows.every(row=>row.el.style.getPropertyValue('--bases-table-row-height')==='50px'),true);
    assert.equal(f.view.rows[0].cells[0].el.style.flex,'','native cell flex behavior stays untouched');
  }finally{f.close();}
});

test('mobile relation rows keep short links compact and reserve editor space only when active',()=>{
  const dom=new JSDOM(`<body class="is-mobile bui-enabled"><div class="bases-tr">
    <div class="bases-td bui-relation-property"><div class="bases-table-cell"><div class="multi-select-container">
    <div class="multi-select-pill bui-relation-pill"><span class="bui-relation-link">示例项目 A</span><span class="multi-select-pill-remove-button">×</span></div>
    <div class="multi-select-input" tabindex="0"></div></div></div></div></div>`);
  try{
    const doc=dom.window.document,style=doc.createElement('style');
    style.textContent=require('node:fs').readFileSync('styles.css','utf8');
    doc.head.append(style);
    const row=doc.querySelector('.bases-tr'),cell=row.firstElementChild,inner=cell.firstElementChild;
    const remove=doc.querySelector('.multi-select-pill-remove-button'),input=doc.querySelector('.multi-select-input');
    const computed=node=>dom.window.getComputedStyle(node);
    assert.equal(computed(remove).display,'none');
    assert.equal(computed(input).position,'absolute');
    assert.equal(computed(input.parentElement).alignContent,'center');
    input.append(doc.createElement('br'));
    assert.equal(computed(input).position,'absolute','WebKit empty line does not add a row');
    input.focus();
    assert.ok(cell.matches(':focus-within'));
    // JSDOM caches computed styles across focus changes until the DOM mutates.
    doc.head.append(style);
    assert.notEqual(computed(remove).display,'none');
    assert.notEqual(computed(input).position,'absolute');
    input.blur();
    cell.classList.add('bui-measuring-editor');
    assert.notEqual(computed(remove).display,'none');
    const adapter=new geometry.IdeaRowHeights();
    inner.getBoundingClientRect=()=>({height:35});
    assert.equal(adapter.readHeight(row,137),44);
    inner.getBoundingClientRect=()=>({height:85});
    assert.equal(adapter.readHeight(row,137),86);
    doc.body.classList.remove('is-mobile');
    inner.getBoundingClientRect=()=>({height:29});
    assert.equal(adapter.readHeight(row,137),32);
  }finally{dom.window.close();}
});

test('inert finance measurement distinguishes classifications and attachments from relation text',()=>{
  const profile={...financeProfile,attachments:['票据附件']};
  const f=fixture({name:'收支流水',profile,properties:['formula.流水页面','note.税务分类','note.票据附件','note.关联项目']});
  try{
    const prototype=f.view.rows[0].constructor.prototype,render=prototype.render;
    prototype.render=function(entry,properties){
      render.call(this,entry,properties);
      this.cells[3].inner.innerHTML='<div class="multi-select-container"><div class="multi-select-pill internal-link"><span class="multi-select-pill-content">关联项目的完整名称</span></div></div>';
    };
    f.adapter.readHeight=row=>{
      assert.equal(row.querySelector('[data-property="note.税务分类"]').classList.contains('bui-tag-column'),true);
      assert.equal(row.querySelector('[data-property="note.票据附件"]').classList.contains('bui-attachment-column'),true);
      assert.equal(row.querySelector('[data-property="note.关联项目"]').classList.contains('bui-attachment-column'),false);
      const relation=row.querySelector('[data-property="note.关联项目"]');
      assert.equal(relation.classList.contains('bui-tag-column'),false);
      assert.equal(relation.classList.contains('bui-relation-column'),true);
      assert.ok(relation.querySelector('.bui-relation-pill .bui-relation-link'));
      assert.equal(relation.querySelector('.bui-semantic-tag, .bui-native-tag'),null);
      return 50;
    };
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
  }finally{f.close();}
});

test('relationship minima use the header and permit wrapped aliases, without turning prose or attachments into tags',()=>{
  const dom=new JSDOM(`<!doctype html><body><style>
    .multi-select-container{padding:6px 8px;gap:0}
    .multi-select-pill{padding:0;gap:0}
    .bui-relation-link{font-size:14px;padding-left:20px}
    .multi-select-input{font-size:14px;min-width:8px}
    .bui-relation-property .multi-select-pill-remove-button{visibility:hidden}
  </style><div class="bases-view bui-ideas-base"><div class="bases-thead"><div class="bases-td"><div class="header-inner"><span class="bases-table-header-name" style="font-size:14px">关联项目</span></div></div></div><div class="bases-table-container"><div class="bases-td" data-property="note.关联项目"><div class="bases-table-cell" data-property-type="multitext"><div class="multi-select-container"><div class="multi-select-pill internal-link"><span class="multi-select-pill-content">短名</span><span class="multi-select-pill-remove-button"></span></div><div class="multi-select-input"></div></div></div></div></div></div></body>`);
  const win=dom.window,doc=win.document;loadGeometryStyles(doc);
  const measured=[];
  win.HTMLElement.prototype.getBoundingClientRect=function(){
    if(this.classList.contains('bases-view'))return {width:700,height:300};
    if(win.getComputedStyle(this).position==='fixed'){measured.push(this.textContent);return {width:[...this.textContent].length*8,height:18};}
    return {width:this.classList.contains('multi-select-pill-remove-button')?12:0,height:18};
  };
  const host=doc.querySelector('.bases-view'),container=doc.querySelector('.bases-table-container'),header=doc.querySelector('.bases-thead .bases-td');
  const info=()=>({getWidth(){return 20;}}),relation=info(),prose=info(),media=info(),original=relation.getWidth;
  const alias='相关项目的完整显示名称',wiki=`[[Projects/一段完全不应该显示的很长路径/项目记录.md|${alias}]]`;
  const profile={titleColumn:'file.name',titleProperty:'标题',tags:{},wrap:true,attachments:['附件']};
  const view={type:'table',_loaded:true,queryController:{viewContainerEl:host},containerEl:container,config:{name:'财务',nebulaTable:profile},
    data:{properties:['note.关联项目','note.说明','note.附件'],data:[{getValue:property=>({data:property==='note.说明'?['普通长文本，不应该被限制列宽']:[wiki]})}]},
    columnInfo:{'note.关联项目':relation,'note.说明':prose,'note.附件':media},
    header:{cells:[{prop:'note.关联项目',el:header,innerEl:header.firstElementChild}]},updateVirtualDisplay(){}};
  const module={exports:{}};new vm.Script(widthsSource).runInContext(vm.createContext({module,exports:module.exports,HTMLElement:win.HTMLElement}));
  const widths=new module.exports.IdeaColumnWidths();
  try{
    assert.equal(widths.refresh(view),true);
    assert.equal(measured.includes(alias),false);
    assert.ok(relation.getWidth() < alias.length*8,'a long relation can wrap within the column');
    assert.equal(prose.getWidth(),20);assert.equal(media.getWidth(),20);
    // A custom relationship name and an empty first cell still use the column's
    // actual wiki values, keeping the same complete-label clamp.
    const initial=relation.getWidth();container.firstElementChild.dataset.property='note.来源单据';
    container.querySelector('.multi-select-pill').remove();
    view.data.properties[0]='note.来源单据';view.header.cells[0].prop='note.来源单据';
    view.columnInfo['note.来源单据']=relation;delete view.columnInfo['note.关联项目'];
    widths.refresh(view);assert.equal(relation.getWidth(),initial);
    assert.equal(container.querySelector('.bui-relation-pill'),null,'only the inert clone receives presentation classes');
    widths.clear();assert.equal(relation.getWidth,original);
  }finally{widths.clear();dom.window.close();}
});


test('automatic last column keeps its width and cell positions when its pane widens or narrows',()=>{
  const f=fixture();try{
    const last=f.view.columnInfo['note.领域'];
    delete last.customWidth;last.contentWidth=120;last.getWidth=()=>120;
    f.box(f.host,900,300);
    f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    assert.equal(f.container.style.width,'320px');
    const before=f.view.getCellRect({groupIdx:0,row:0,column:1});
    f.box(f.host,250,300);f.view.updateVirtualDisplay();
    assert.equal(f.container.style.width,'320px');
    assert.deepEqual(f.view.getCellRect({groupIdx:0,row:0,column:1}),before);
    f.box(f.host,1300,300);f.view.updateVirtualDisplay();
    assert.equal(f.container.style.width,'320px');
    assert.equal(last.contentWidth,120);
  }finally{f.close();}
});

test('phone tables retain the existing last-column fill behavior',()=>{
  const f=fixture();try{
    f.doc.body.classList.add('is-mobile');
    const last=f.view.columnInfo['note.领域'];delete last.customWidth;last.contentWidth=120;last.getWidth=()=>120;
    f.box(f.host,400,300);f.adapter.refresh(f.view);f.view.updateVirtualDisplay();
    assert.equal(f.container.style.width,'399px');
  }finally{f.close();}
});

test('Notion frozen columns stay mounted with their native header and editor when scrolled beyond the prefix', () => {
  const props = Array.from({length: 10}, (_, i) => `note.Field${i}`);
  for (const wrap of [true, false]) {
    const profile = {titleColumn: props[0], titleProperty: 'Field0', tags: {}, attachments: [], wrap};
    const f = fixture({name: 'Imported view', profile, properties: props});
    try {
      const {view, host, container, box, doc} = f;
      view.config = {...view.config, nebulaNotionFrozenColumnIndex: 1};
      const makeStrip = () => {
        const row = new view.rows[0].constructor(view);
        row.render(f.entries[0], props);
        for (const cell of row.cells) cell.innerEl = cell.inner;
        return row;
      };
      view.header = makeStrip(); view.theadEl.append(view.header.el);
      view.footerSummary = makeStrip(); view.footerSummary.shouldDisplay = () => true;
      for (const column of Object.values(view.columnInfo)) column.customWidth = 100;
      host.style.overflowX = 'auto'; box(host, 380, 300);
      host.scrollLeft = 480; box(container, 1000, 300, 0, -480);
      assert.equal(f.adapter.refresh(view), true);
      view.updateVirtualDisplay();
      assert(host.classList.contains('bui-notion-frozen'));
      for (const strip of [view.header, view.rows[0], view.footerSummary]) {
        assert.equal(strip.cells[0].el.style.insetInlineStart, '0px');
        assert.equal(strip.cells[1].el.style.insetInlineStart, '100px');
        assert.equal(strip.cells[2].el.isConnected, false, 'an offscreen nonfrozen cell remains virtualized');
      }
      const editor = view.rows[0].cells[0].inner;
      editor.focus();
      view.activeCell = {groupIdx:0,row:0,column:1};
      view.updateVirtualDisplay();
      assert.equal(doc.activeElement, editor);
      assert.equal(view.activeCellEl.style.insetInlineStart, '580px');
      assert.equal(view.getClosestCellIndexWithinGroup({clientX:120,clientY:20},0).column,1);
      assert.equal(view.getClosestCellIndexWithinGroup({clientX:260,clientY:20},0).column,7);
      assert.equal(view.getCellRect(view.activeCell).left,580);
      f.adapter.clear(); assert(!host.classList.contains('bui-notion-frozen'));
      assert.equal(host.querySelector('.bui-notion-frozen-cell'),null);
    } finally { f.close(); }
  }
});
