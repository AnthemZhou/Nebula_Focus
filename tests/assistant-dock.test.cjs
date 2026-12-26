const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {buildSync} = require('esbuild');
const code = buildSync({entryPoints:['src/assistant-dock.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian']}).outputFiles[0].text;
function fixture() {
  const dom = new JSDOM('<body><div class="mobile-navbar"><div class="mobile-navbar-actions"><div class="mobile-navbar-action"><button aria-label="返回">back</button></div></div></div></body>');
  const doc=dom.window.document, host=doc.querySelector('.mobile-navbar'), menus=[], actions=[];
  const m={exports:{}};new Function('require','module','exports',code)(()=>({setIcon:(el,icon)=>el.dataset.icon=icon}),m,m.exports);
  let dock;
  const controller={state:{draft:'',busy:false,attachments:[]},config:{imageInput:true},setDraft(value){this.state.draft=value;dock?.render();},
    open(){actions.push('open');},openSettings(){actions.push('settings');},send(origin){actions.push(['send',this.state.draft,origin]);return Promise.resolve();},
    cancel(){actions.push('cancel');},addFiles(files){this.state.attachments.push(...files);actions.push('files');}};
  dock=new m.exports.MobileAssistantDock(host,controller);
  const input=doc.querySelector('textarea'), send=doc.querySelector('.bui-ai-dock-send');
  const enter=options=>input.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...options}));
  return {doc,win:dom.window,host,dock,controller,actions,menus,input,send,enter,close(){dock.destroy();dom.window.close();}};
}
test('mobile composer shares a draft, sends explicitly and never sends while IME is composing',()=>{
  const f=fixture();try {
    assert.equal(f.send.disabled,true);
    f.input.dispatchEvent(new f.win.CompositionEvent('compositionstart'));
    f.input.value='报销';f.input.dispatchEvent(new f.win.Event('input'));
    f.enter({ctrlKey:true,isComposing:true});assert.deepEqual(f.actions,[]);
    assert.equal(f.controller.state.draft,'');
    f.input.dispatchEvent(new f.win.CompositionEvent('compositionend'));
    assert.equal(f.controller.state.draft,'报销');assert.equal(f.send.disabled,false);
    f.enter({});assert.deepEqual(f.actions,[],'plain Enter remains a newline');
    f.enter({metaKey:true});assert.deepEqual(f.actions,[['send','报销','dock']]);
    f.controller.state.busy=true;f.dock.render();assert.equal(f.input.disabled,true);
    f.send.click();assert.equal(f.actions.at(-1),'cancel');
  }finally{f.close();}
});
test('attachment menu retains native page controls and unmount restores their original host',()=>{
  const f=fixture();try {
    let back=0;const native=f.host.querySelector('.mobile-navbar-actions');native.querySelector('button').addEventListener('click',()=>back++);
    f.doc.querySelector('[aria-label="附件与页面操作"]').click();
    const items=()=>[...f.doc.querySelectorAll('.bui-ai-dock-menu button')];
    assert.deepEqual(items().map(i=>i.textContent),['添加截图','AI 设置','返回']);
    items().find(i=>i.textContent==='返回').click();assert.equal(back,1);
    f.doc.querySelector('[aria-label="附件与页面操作"]').click();
    items().find(i=>i.textContent==='AI 设置').click();assert.equal(f.actions.at(-1),'settings');
    f.controller.config.imageInput=false;f.doc.querySelector('[aria-label="附件与页面操作"]').click();
    assert.equal(items().find(i=>i.textContent==='添加截图').disabled,true);
    f.dock.destroy();assert.equal(f.host.className,'mobile-navbar');assert.equal(native.parentElement,f.host);assert.equal(f.doc.querySelector('.bui-ai-dock'),null);
  }finally{f.close();}
});
test('choosing screenshots stays on the page with the same draft and attachments',()=>{
  const f=fixture();try {
    f.controller.setDraft('补上发票');const picker=f.doc.querySelector('input[type=file]');
    Object.defineProperty(picker,'files',{value:[new f.win.File(['image'],'receipt.png',{type:'image/png'})]});
    picker.dispatchEvent(new f.win.Event('change'));
    assert.equal(f.controller.state.draft,'补上发票');assert.equal(f.controller.state.attachments.length,1);
    assert.deepEqual(f.actions,['files']);assert.equal(f.actions.some(a=>Array.isArray(a)&&a[0]==='send'),false);
  }finally{f.close();}
});

test('a late picker result cannot reopen chat after the dock was destroyed', () => {
  const f = fixture(); try {
    const picker = f.doc.querySelector('input[type=file]');
    Object.defineProperty(picker, 'files', {value: [new f.win.File(['image'], 'receipt.png')]});
    f.dock.destroy();
    picker.dispatchEvent(new f.win.Event('change'));
    assert.deepEqual(f.actions, []);
  } finally {f.close();}
});

test('screenshot picker opens synchronously from the menu click and outside pointer closes it',()=>{
  const f=fixture();try {
    let picked=0;f.doc.querySelector('input[type=file]').click=()=>picked++;
    const plus=f.doc.querySelector('[aria-label="附件与页面操作"]');plus.click();
    f.doc.querySelector('.bui-ai-dock-menu button').click();assert.equal(picked,1);
    assert.ok(f.doc.querySelector('.bui-ai-dock-menu'),'keep the activating node mounted for the iOS picker');
    f.doc.querySelector('input[type=file]').dispatchEvent(new f.win.Event('cancel'));
    assert.equal(f.doc.querySelector('.bui-ai-dock-menu'),null);
    plus.click();f.doc.body.dispatchEvent(new f.win.Event('pointerdown',{bubbles:true}));
    assert.equal(f.doc.querySelector('.bui-ai-dock-menu'),null);
    assert.equal(plus.getAttribute('aria-expanded'),'false');
  }finally{f.close();}
});

test('independent composer follows native drawer motion even while the navbar is detached', async () => {
  const f = fixture(); try {
    const surface = f.doc.querySelector('.bui-ai-dock-host');
    f.input.focus(); f.input.value = '继续输入'; f.input.dispatchEvent(new f.win.Event('input'));
    f.host.remove();
    f.host.style.transform = 'translateX(280px)'; f.host.style.transition = 'none';
    await Promise.resolve();
    assert.equal(surface.style.transform, 'translateX(280px)'); assert.equal(surface.style.transition, 'none');
    assert.equal(f.doc.activeElement, f.input); assert.equal(f.input.value, '继续输入');
    f.host.style.transform = ''; f.host.style.transition = '';
    await Promise.resolve();
    assert.equal(surface.style.transform, ''); assert.equal(surface.style.transition, '');
    f.dock.destroy(); f.host.style.transform = 'translateX(100px)'; await Promise.resolve();
    assert.equal(surface.style.transform, '', 'destroy disconnects the native motion observer');
    assert.equal(surface.isConnected, false); assert.equal(f.host.classList.contains('bui-ai-docked'), false);
  } finally {f.close();}
});

test('phone chat opens on a completed tap even when keyboard dismissal eats click',()=>{
  const f=fixture();try {
    const chat=f.doc.querySelector('[aria-label="查看 AI 对话"]');
    const pointer=(type,x=12)=>chat.dispatchEvent(new f.win.MouseEvent(type,{clientX:x,clientY:10,bubbles:true}));
    const click=()=>chat.dispatchEvent(new f.win.MouseEvent('click',{bubbles:true,detail:1}));
    f.input.focus();f.input.value='草稿';
    pointer('pointerdown');pointer('pointerup');
    assert.equal(f.controller.state.draft,'草稿');
    assert.notEqual(f.doc.activeElement,f.input);
    assert.deepEqual(f.actions,['open']);
    click();
    pointer('pointerdown');pointer('pointermove',42);pointer('pointerup');click();
    pointer('pointerdown');pointer('pointercancel');pointer('pointerup');click();
    assert.deepEqual(f.actions,['open'],'no duplicate navigation on synthesized click, drag or cancellation');
    chat.click();
    assert.deepEqual(f.actions,['open','open'],'keyboard activation remains available');
  }finally{f.close();}
});

test('chat handles a tap on an inner icon even when the icon consumes pointer events',()=>{
  const f=fixture();try {
    const chat=f.doc.querySelector('[aria-label="查看 AI 对话"]');
    const icon=chat.appendChild(f.doc.createElement('span'));
    let capture;
    chat.hasPointerCapture=()=>false;
    chat.setPointerCapture=id=>{capture=id;};
    f.input.focus();f.input.value='一\n二\n三';
    for (const name of ['pointerdown','pointerup']) {
      icon.addEventListener(name,e=>e.stopPropagation());
      const ev=new f.win.MouseEvent(name,{bubbles:true,cancelable:true,clientX:15,clientY:15});
      Object.defineProperties(ev,{pointerId:{value:17},pointerType:{value:'touch'}});
      icon.dispatchEvent(ev);
    }
    icon.dispatchEvent(new f.win.MouseEvent('click',{bubbles:true,detail:1}));
    assert.equal(capture,17);
    assert.deepEqual(f.actions,['open']);
    assert.equal(f.controller.state.draft,'一\n二\n三');
  }finally{f.close();}
});

test('phone draft grows, shrinks and keeps its selection in older webviews',()=>{
  const f=fixture();try {
    Object.defineProperty(f.input,'scrollHeight',{get:()=>f.input.value.includes('\n')?68:44});
    f.input.focus();f.input.value='行一\n行二';f.input.setSelectionRange(2,2);
    f.input.dispatchEvent(new f.win.Event('input'));
    assert.equal(f.input.style.getPropertyValue('--bui-draft-height'),'68px');
    assert.equal(f.input.selectionStart,2);assert.equal(f.doc.activeElement,f.input);
    f.controller.setDraft('single');assert.equal(f.input.style.getPropertyValue('--bui-draft-height'),'44px');
    f.controller.setDraft('');assert.equal(f.input.style.getPropertyValue('--bui-draft-height'),'');
    assert.equal(f.actions.length,0);
  }finally{f.close();}
});

test('drawer motion has no independent easing during a swipe or when the page returns', async () => {
  const f = fixture();
  try {
    const dock = f.doc.querySelector('.bui-ai-dock-host');
    const style = f.doc.createElement('style');
    f.doc.body.className = 'bui-enabled is-phone';
    style.textContent = require('node:fs').readFileSync('styles.css', 'utf8'); f.doc.head.append(style);
    f.host.classList.add('is-sliding-sidebar');
    f.host.style.transition = 'transform .3s ease-out';
    for (const offset of [215, 88, 12]) {
      f.host.style.transform = 'translateX(' + offset + 'px)';
      await Promise.resolve();
      assert.equal(dock.style.transform, f.host.style.transform);
      assert.equal(dock.style.transition, 'none');
    }
    f.host.classList.remove('is-sliding-sidebar'); f.host.style.transform = '';
    await Promise.resolve();
    assert.equal(dock.style.transform, '');
    assert.equal(f.win.getComputedStyle(dock).transition, 'none');
  } finally { f.close(); }
});

test('a screenshot can be reviewed and removed directly from the dock', () => {
  const f = fixture();
  try {
    const item = {file: {name:'photo.png'}, preview:'blob:test'};
    f.controller.state.attachments.push(item);
    f.controller.removeAttachment = value => {assert.equal(value, item); f.controller.state.attachments = []; f.dock.render();};
    f.dock.render();
    assert.equal(f.doc.querySelector('img').alt, 'photo.png');
    f.doc.querySelector('.bui-ai-attachment button').click();
    assert.equal(f.doc.querySelector('img'), null);
    assert.deepEqual(f.actions, []);
  } finally {f.close();}
});
