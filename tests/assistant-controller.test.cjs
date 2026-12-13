const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const code = buildSync({entryPoints: ['src/assistant.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['obsidian']}).outputFiles[0].text;
function fixture(http, initial, image = {}) {
  let stored = initial ?? {endpoint: 'https://example.test/v1', model: 'vision-tools', secretId: 'test-key'};
  const secrets = new Map([['test-key', 'private-api-key']]), notices = [], requests = [];
  const app = {vault: {getName: () => 'Vault'}, secretStorage: {getSecret: id => secrets.get(id), setSecret: (id, key) => secrets.set(id, key)}};
  const mod = {exports: {}};
  class Component {}
  class Modal {open() {} close() {}}
  new Function('require', 'module', 'exports', 'window', 'Image', 'createEl', code)(() => ({Component, Modal, Platform: {isPhone: !!image.phone}, setIcon: (el, icon) => el.dataset.icon = icon, Notice: class {constructor(text) {notices.push(text);}}, requestUrl: async options => {requests.push(options); return http(options);}}), mod, mod.exports, {setTimeout, clearTimeout}, image.Image, image.createEl);
  const controller = new mod.exports.RecordingAssistant({app}, {handle: async () => ({ok: true, result: {}})}, () => stored, async config => {stored = config;});
  return {controller, app, secrets, notices, requests, config: () => stored};
}
test('controller sends the configured model and authorization without persisting the secret in config', async () => {
  const f = fixture(async () => ({status: 200, json: {choices: [{message: {content: '请明确目标数据库。'}}]}}));
  await f.controller.saveConfig(f.controller.config, 'replacement-secret');
  assert.equal(f.config().secretId, 'test-key'); assert.ok(!JSON.stringify(f.config()).includes('replacement-secret'));
  f.controller.setDraft('记录报销'); await f.controller.send();
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].url, 'https://example.test/v1/chat/completions');
  assert.equal(f.requests[0].headers.Authorization, 'Bearer replacement-secret');
  const body = JSON.parse(f.requests[0].body); assert.equal(body.model, 'vision-tools'); assert.equal(body.tools[0].function.name, 'nebula_records');
  assert.equal(f.controller.state.bubbles.at(-1).text, '请明确目标数据库。'); assert.equal(f.controller.state.busy, false);
});
test('missing configuration opens setup and preserves draft without making requests', async () => {
  const f = fixture(async () => {throw Error('must not send');}, {});
  f.controller.setDraft('记录报销'); await f.controller.send();
  assert.equal(f.requests.length, 0); assert.equal(f.controller.state.draft, '记录报销'); assert.ok(f.notices.length);
});
test('HTTP and network errors are actionable and never include response bodies or keys', async () => {
  for (const http of [async () => ({status: 401, json: {error: {message: 'private-api-key'}}}), async () => {throw Error('Authorization: private-api-key');}]) {
    const f = fixture(http); f.controller.setDraft('记录'); await f.controller.send();
    assert.equal(f.controller.state.bubbles.at(-1).kind, 'error'); assert.ok(!JSON.stringify(f.controller.state).includes('private-api-key')); assert.equal(f.controller.state.busy, false);
  }
});
test('cancel ends a pending HTTP wait and late responses do not create records', async () => {
  let resolve; const pending = new Promise(r => {resolve = r;});
  const f = fixture(() => pending); f.controller.setDraft('记录'); const turn = f.controller.send();
  await new Promise(r => setImmediate(r)); f.controller.cancel(); await turn;
  assert.equal(f.controller.state.busy, false); assert.match(f.controller.state.bubbles.at(-1).text, /停止/);
  resolve({status: 200, json: {choices: [{message: {content: 'late'}}]}});
  await new Promise(r => setImmediate(r)); assert.ok(!JSON.stringify(f.controller.state.bubbles).includes('late'));
});
test('session survives closing and clearing only removes conversation state', async () => {
  const f = fixture(async () => ({status: 200, json: {choices: [{message: {content: 'ok'}}]}}));
  f.controller.setDraft('hello'); await f.controller.send(); f.controller.closed(); assert.equal(f.controller.state.bubbles.length, 2);
  f.controller.clear(); assert.equal(f.controller.state.bubbles.length, 0); assert.equal(f.secrets.get('test-key'), 'private-api-key');
});
test('changing endpoint or model starts fresh context while preserving saved keys and the draft', async () => {
  const f = fixture(async () => ({status: 200, json: {choices: [{message: {content: '旧服务回复', reasoning_content: 'provider-specific-context'}}]}}));
  f.controller.setDraft('第一笔'); await f.controller.send();
  f.controller.setDraft('第二笔');
  await f.controller.saveConfig({...f.controller.config, endpoint: 'https://api.deepseek.com', model: 'deepseek-flash', secretId: 'deepseek-key'}, 'new-key');
  assert.equal(f.controller.state.draft, '第二笔'); assert.equal(f.secrets.get('test-key'), 'private-api-key');
  await f.controller.send();
  const request = f.requests.at(-1), body = JSON.parse(request.body);
  assert.equal(request.url, 'https://api.deepseek.com/chat/completions'); assert.equal(request.headers.Authorization, 'Bearer new-key');
  assert.equal(body.messages.length, 2); assert.equal(body.messages[1].content, '第二笔');
  assert.ok(!JSON.stringify(body).includes('provider-specific-context'));
  await f.controller.saveConfig({...f.controller.config, model: 'custom-text-model', imageInput: false});
  f.controller.setDraft('第三笔'); await f.controller.send();
  assert.equal(JSON.parse(f.requests.at(-1).body).messages.length, 2);
});
test('text-only configuration blocks images before storing attachments or making requests', async () => {
  const f = fixture(async () => {throw Error('must not send');});
  await f.controller.saveConfig({...f.controller.config, imageInput: false});
  f.controller.addFiles([{name: 'receipt.png', size: 10}]);
  assert.equal(f.controller.state.attachments.length, 0); assert.match(f.notices.at(-1), /图片/);
  // Also guard images already selected before the capability was changed.
  f.controller.state.attachments.push({file: {name: 'pending.png'}, preview: 'blob:pending'});
  f.controller.setDraft('记报销'); await f.controller.send();
  assert.equal(f.requests.length, 0); assert.equal(f.controller.state.draft, '记报销'); assert.match(f.notices.at(-1), /未启用图片/);
});
test('configuration cannot change credentials or model during an active request', async () => {
  let resolve; const f = fixture(() => new Promise(done => {resolve = done;}));
  f.controller.setDraft('记录'); const turn = f.controller.send();
  await assert.rejects(() => f.controller.saveConfig({...f.controller.config, model: 'other'}, 'another-key'), /当前记录/);
  assert.equal(f.config().model, 'vision-tools'); assert.equal(f.secrets.get('test-key'), 'private-api-key');
  resolve({status: 200, json: {choices: [{message: {content: 'ok'}}]}}); await turn;
});
test('each user instruction carries the current page path without silently reading its body',async()=>{
  const f=fixture(async()=>({status:200,json:{choices:[{message:{content:'请确认修改内容'}}]}}));
  let path='Notes/当前页面.md';f.app.workspace={getActiveFile:()=>({path})};
  f.controller.setDraft('补上说明');await f.controller.send();
  const first=JSON.parse(f.requests[0].body).messages[1].content;
  assert.ok(first.includes(path));assert.ok(first.includes('用户消息：补上说明'));assert.ok(first.includes('仅作上下文'));
  assert.equal(f.controller.state.bubbles[0].text,'补上说明');
  path='Notes/另一页.md';f.controller.setDraft('记录到这里');await f.controller.send();
  const second=JSON.parse(f.requests[1].body).messages.at(-1).content;assert.ok(second.includes(path));
});

test('phone keyboard detaching the native navbar never removes the focused AI input or its IME draft', () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<body class="is-phone"><div class="app-container"><div class="mobile-navbar"><div class="mobile-navbar-actions"></div></div></div></body>');
  const {document: doc} = dom.window, native = doc.querySelector('.mobile-navbar'), parent = native.parentElement;
  const f = fixture(async () => {throw Error('typing must not send');});
  try {
    f.controller.refreshDock(doc, true);
    const input = doc.querySelector('.bui-ai-dock textarea'); input.focus();
    input.dispatchEvent(new dom.window.CompositionEvent('compositionstart'));
    input.value = '报'; input.dispatchEvent(new dom.window.Event('input'));
    // Obsidian's keyboardWillShow handler detaches its navbar; the next plugin
    // scan runs before Chinese composition has committed the controller draft.
    native.remove(); f.controller.refreshDock(doc, true);
    assert.equal(input.isConnected, true);
    assert.equal(doc.activeElement, input);
    assert.equal(doc.querySelector('.bui-ai-dock textarea'), input);
    input.value = '报销记录'; input.dispatchEvent(new dom.window.CompositionEvent('compositionend'));
    assert.equal(f.controller.state.draft, '报销记录');
    input.setSelectionRange(2, 2);
    parent.append(native); f.controller.refreshDock(doc, true);
    assert.equal(doc.activeElement, input); assert.equal(input.selectionStart, 2);
    assert.equal(doc.querySelectorAll('.bui-ai-dock').length, 1);
    input.value += ' 123'; input.dispatchEvent(new dom.window.Event('input'));
    assert.equal(f.controller.state.draft, '报销记录 123'); assert.equal(f.requests.length, 0);
    f.controller.refreshDock(doc, false);
    assert.equal(doc.querySelector('.bui-ai-dock'), null); assert.equal(native.classList.contains('bui-ai-docked'), false);
  } finally {f.controller.clearDocks(); dom.window.close();}
});

test('replacing native navigation preserves IME focus, tracks the new bar and recovers a removed surface', async () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<body class="is-phone"><div class="mobile-navbar"></div></body>');
  const doc = dom.window.document, old = doc.querySelector('.mobile-navbar');
  const f = fixture(async () => {throw Error('typing must not send');});
  try {
    f.controller.refreshDock(doc, true);
    const input = doc.querySelector('textarea'), surface = doc.querySelector('.bui-ai-dock-host');
    input.focus();
    input.dispatchEvent(new dom.window.CompositionEvent('compositionstart'));
    input.value = '报销'; input.dispatchEvent(new dom.window.Event('input'));
    const bar = doc.createElement('div'); bar.className = 'mobile-navbar';
    old.replaceWith(bar); f.controller.refreshDock(doc, true);
    assert.equal(doc.activeElement, input);
    assert.equal(old.classList.contains('bui-ai-docked'), false);
    bar.style.transform = 'translateX(150px)'; old.style.transform = 'translateX(50px)';
    await Promise.resolve();
    assert.equal(surface.style.transform, 'translateX(150px)');
    input.dispatchEvent(new dom.window.CompositionEvent('compositionend'));
    surface.remove(); f.controller.refreshDock(doc, true);
    assert.equal(doc.querySelectorAll('.bui-ai-dock-host').length, 1);
    assert.equal(doc.querySelector('textarea').value, '报销');
  } finally {f.controller.clearDocks(); dom.window.close();}
});

function screenshotFixture(read, encode) {
  const canvases = [], saved = [];
  const f = fixture(async () => ({status: 200, json: {choices: [{message: {content: 'ok'}}]}}), undefined, {
    Image: class {naturalWidth = 3000; naturalHeight = 1500; async decode() {} removeAttribute() {}},
    createEl: () => {
      const canvas = {getContext: () => ({fillRect() {}, drawImage() {}}), toDataURL: encode ?? (() => 'data:image/jpeg;base64,AA==')};
      canvases.push(canvas); return canvas;
    },
  });
  f.controller.records.storeAttachment = async name => {saved.push(name); return {path: name, wikiLink: '[[' + name + ']]'};};
  f.controller.state.attachments.push({file: {name: 'receipt.png', arrayBuffer: read}, preview: 'blob:preview'});
  f.controller.setDraft('记录报销');
  return {...f, canvases, saved};
}

test('stopping while reading a screenshot does not save an attachment or send a request', async () => {
  let release;
  const f = screenshotFixture(() => new Promise(resolve => {release = resolve;}));
  const turn = f.controller.send();
  await new Promise(resolve => setImmediate(resolve));
  f.controller.cancel(); release(new ArrayBuffer(4)); await turn;
  assert.deepEqual(f.saved, []);
  assert.equal(f.requests.length, 0);
  assert.equal(f.controller.state.draft, '记录报销');
  assert.equal(f.canvases[0].width * f.canvases[0].height, 0);
});

test('invalid screenshot encoding never writes a duplicate original on retry', async () => {
  let attempt = 0;
  const f = screenshotFixture(async () => new ArrayBuffer(4), () => ++attempt === 1 ? 'data:,' : 'data:image/jpeg;base64,AA==');
  await f.controller.send();
  assert.deepEqual(f.saved, []); assert.equal(f.requests.length, 0);
  assert.equal(f.canvases[0].width, 0);
  await f.controller.send();
  assert.deepEqual(f.saved, ['receipt.png']); assert.equal(f.requests.length, 1);
  assert.equal(f.canvases[1].width, 0);
});

test('overlong text is rejected before any attachment decoding or storage', async () => {
  const f = screenshotFixture(async () => new ArrayBuffer(4));
  const text = '字'.repeat(20001); f.controller.setDraft(text);
  await f.controller.send();
  assert.equal(f.canvases.length, 0); assert.deepEqual(f.saved, []);
  assert.equal(f.controller.state.draft.length, text.length); assert.match(f.notices.at(-1), /20000/);
});

test('chat appends new rows without rebuilding or re-announcing existing messages', () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM(), doc = dom.window.document;
  const f = fixture(() => {});
  try {
    f.controller.open();
    const modal = f.controller.modal, log = modal.messages = doc.createElement('div');
    log.empty = () => log.replaceChildren();
    log.createEl = (tag, {text}) => {const el = doc.createElement(tag); el.textContent = text; log.append(el); return el;};
    log.createDiv = opts => log.createEl('div', opts);
    modal.renderMessages();
    assert.equal(log.childElementCount, 2);
    f.controller.event({kind:'text', text:'first'});
    const first = log.firstElementChild;
    f.controller.event({kind:'text', text:'second'});
    modal.renderMessages();
    assert.equal(log.firstElementChild, first);
    assert.deepEqual([...log.children].map(el => el.textContent), ['first', 'second']);
    f.controller.clear(); modal.renderMessages();
    assert.equal(log.childElementCount, 2);
    assert.notEqual(log.firstElementChild, first);
  } finally {dom.window.close();}
});

test('phone prompts only insert an editable draft and do not overwrite or send it', () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM(), doc = dom.window.document;
  const el = dom.window.HTMLElement.prototype;
  el.createEl = function (tag,{cls,attr,text}={}) {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    for (const [key, value] of Object.entries(attr ?? {})) node.setAttribute(key,value);
    this.append(node);return node;
  };
  el.createDiv = function (opts) {return this.createEl('div',opts);};
  el.createSpan = function (opts) {return this.createEl('span',opts);};
  el.empty = function () {this.replaceChildren();};
  const f = fixture(() => {throw Error('unexpected request');}, undefined, {phone:true});
  try {
    f.controller.open();
    const modal = f.controller.modal;
    doc.body.className = 'is-phone';
    doc.head.createEl('style',{text:require('node:fs').readFileSync('styles.css','utf8')});
    const layer=doc.body.createDiv({cls:'modal-container'});
    modal.modalEl = layer.createDiv({cls:'modal'}); modal.contentEl = modal.modalEl.createDiv();modal.setTitle=()=>{};
    const close=modal.modalEl.createDiv({cls:'modal-header-button mod-raised clickable-icon'});
    let closed=0;
    modal.close=()=>{closed++;};
    modal.onOpen();
    const prompts = doc.querySelectorAll('.bui-ai-prompts button');
    assert.equal(prompts.length,3);
    assert.ok(modal.sendButton.disabled);
    prompts[0].click();
    assert.equal(doc.activeElement, modal.input);
    assert.match(f.controller.state.draft,/新建/);
    assert.equal(modal.sendButton.disabled,false);
    const original = modal.input.value;
    prompts[1].click();
    assert.equal(modal.input.value, original);
    modal.input.dispatchEvent(new dom.window.CompositionEvent('compositionstart'));
    modal.input.value = original + 'zhong';
    modal.input.dispatchEvent(new dom.window.Event('input'));
    modal.render();
    assert.equal(modal.input.value,original+'zhong','refresh preserves the active IME candidate');
    modal.input.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true}));
    modal.sendButton.click();
    assert.equal(f.controller.state.draft,original);
    assert.equal(f.requests.length,0);
    modal.input.value = original + '中文';
    modal.input.dispatchEvent(new dom.window.CompositionEvent('compositionend'));
    assert.equal(f.controller.state.draft,original+'中文');
    modal.input.value += '\n二\n三';
    for (const type of ['pointerdown','pointerup']) close.dispatchEvent(new dom.window.MouseEvent(type,{bubbles:true}));
    assert.equal(closed,1);
    assert.notEqual(doc.activeElement,modal.input);
    assert.equal(f.controller.state.draft,original+'中文\n二\n三');
    modal.input.value = ''; modal.input.dispatchEvent(new dom.window.Event('input'));
    assert.ok(modal.sendButton.disabled);
    f.controller.busy=true; modal.renderStatus();
    assert.equal(modal.sendButton.getAttribute('aria-label'),'停止');
    assert.equal(modal.sendButton.disabled,false);
    assert.equal(f.requests.length,0);
    // During native dismissal only the child moves. The remaining wrapper
    // must reveal the previous page for the full duration of the slide.
    modal.modalEl.style.transform='translateY(100%)';
    const css=dom.window.getComputedStyle(layer);
    assert.equal(css.backgroundColor,'rgba(0, 0, 0, 0)');
    assert.equal(css.paddingTop,'0px');
  } finally {dom.window.close();}
});
