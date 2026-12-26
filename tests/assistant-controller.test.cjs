const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const code = buildSync({entryPoints: ['src/assistant.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['obsidian']}).outputFiles[0].text;
function fixture(http, initial, image = {}) {
  let stored = initial ?? {endpoint: 'https://example.test/v1', model: 'vision-tools', secretId: 'test-key'};
  const secrets = new Map([['test-key', 'private-api-key']]), notices = [], requests = [];
  const app = {vault: {getName: () => 'Vault'}, secretStorage: {listSecrets: () => [...secrets.keys()], getSecret: id => secrets.get(id), setSecret: (id, key) => secrets.set(id, key)}};
  const mod = {exports: {}};
  class Component {}
  class Modal {open() {} close() {}}
  new Function('require', 'module', 'exports', 'window', 'Image', 'createEl', code)(() => ({Component, Modal, Setting: image.Setting, Platform: {isPhone: !!image.phone}, setIcon: (el, icon) => el.dataset.icon = icon, Notice: class {constructor(text) {notices.push(text);}}, requestUrl: async options => {requests.push(options); return http(options);}}), mod, mod.exports, {setTimeout, clearTimeout}, image.Image, image.createEl);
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
test('saving a key before choosing a model works, but sending still requires a model', async () => {
  const f = fixture(() => assert.fail('no requests'), {});
  await f.controller.saveConfig(f.controller.config, '  new-test-value  ');
  assert.equal(f.secrets.get('nebula-focus-ai'), 'new-test-value');
  assert.equal(f.config().model, '');
  f.controller.setDraft('keep draft'); await f.controller.send();
  assert.equal(f.requests.length, 0); assert.match(f.notices.at(-1), /模型/);
  assert.equal(f.controller.state.draft, 'keep draft');
  await f.controller.saveConfig({...f.controller.config, model: 'model'}, '   ');
  assert.equal(f.secrets.get('nebula-focus-ai'), 'new-test-value');
});
test('empty credentials only work with an existing key or a local service', async () => {
  const f = fixture(() => {}, {});
  await assert.rejects(f.controller.saveConfig(f.controller.config), /本机没有/);
  assert.deepEqual(f.config(), {});
  const local = {...f.controller.config, endpoint: 'http://localhost:1234/v1', model: 'local'};
  await f.controller.saveConfig(local);
  assert.deepEqual(f.config(), local);
});
test('a failed credential write or read cannot silently succeed, expose the key, or update config', async () => {
  const f = fixture(() => {});
  const next = {...f.controller.config, model: 'changed'};
  const storage = f.app.secretStorage, failure = () => {throw Error('test-secret');};
  storage.setSecret = () => {};
  await assert.rejects(f.controller.saveConfig(next, 'test-secret'), /未能确认/);
  storage.setSecret = failure;
  await assert.rejects(f.controller.saveConfig(next, 'test-secret'), e => /无法写入/.test(e.message) && !e.message.includes('test-secret'));
  storage.getSecret = failure;
  await assert.rejects(f.controller.saveConfig(next), e => /无法读取/.test(e.message) && !e.message.includes('test-secret'));
  assert.equal(f.config().model, 'vision-tools');
  assert.equal(f.secrets.get('test-key'), 'private-api-key');
});
test('phone settings save the live paste, reopen with a status only, and follow the selected alias', async () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<div class="modal"><div class="modal-content"></div></div>');
  const doc = dom.window.document, content = doc.querySelector('.modal-content');
  const controls = {};
  content.createEl = tag => content.appendChild(doc.createElement(tag));
  content.createDiv = () => controls.feedback = content.createEl('div');
  content.empty = () => content.replaceChildren();
  class Setting {
    nameEl = {createSpan: () => controls.status = content.createEl('span')};
    setName(name) {this.name = name; return this;}
    setClass() {return this;}
    setDesc() {return this;}
    addText(init) {
      const inputEl = controls[this.name] = content.createEl('input');
      init({inputEl, setValue(v) {inputEl.value = v; return this;}, setPlaceholder(v) {inputEl.placeholder = v; return this;},
        onChange(fn) {inputEl.oninput = () => fn(inputEl.value); return this;}});
      return this;
    }
    addDropdown(init) {
      init({addOption() {return this;}, setValue() {return this;}, onChange(fn) {controls.preset = fn;}});
      return this;
    }
    addToggle(init) {init({setValue(v) {this.value = v;}, getValue() {return this.value;}}); return this;}
    addButton(init) {
      init({setButtonText(t) {this.label = t; return this;}, setCta() {return this;},
        onClick(fn) {controls[this.label === '保存' ? 'save' : 'verify'] = fn;}, setDisabled() {}});
      return this;
    }
  }
  const f = fixture(() => ({status: 200, json: {data: [{id: 'deepseek-flash'}]}}), {}, {Setting, phone: true});
  const open = () => {
    f.controller.openSettings();
    const modal = f.controller.settingsModal;
    Object.assign(modal, {app: f.app, modalEl: content.parentElement, contentEl: content, setTitle() {}, close() {this.onClose();}});
    modal.onOpen();
    return controls['API 密钥'];
  };
  try {
    const field = open();
    assert.equal(controls.status.textContent, '本机未保存');
    assert.equal(field.type, 'password');
    field.value = 'paste-without-event';
    await controls.save();
    assert.equal(f.secrets.get('nebula-focus-ai'), 'paste-without-event');
    assert.equal(field.value, '');
    assert.match(f.notices.at(-1), /密钥已保存/);
    const reopened = open();
    assert.equal(reopened.value, '');
    assert.match(reopened.placeholder, /留空沿用/);
    assert.equal(controls.status.textContent, '本机已保存');
    assert.ok(!JSON.stringify([f.config(), f.notices, content.innerHTML]).includes('paste-without-event'));
    controls.preset('deepseek');
    assert.equal(controls.status.textContent, '本机未保存');
    await controls.save();
    assert.ok(reopened.isConnected); assert.match(f.notices.at(-1), /本机没有/);
    controls['密钥名称'].value = 'test-key'; controls['密钥名称'].oninput();
    assert.equal(controls.status.textContent, '本机已保存');
    reopened.value = 'test-replacement'; reopened.oninput();
    assert.equal(controls.status.textContent, '待保存');
    assert.equal(f.requests.length, 0);
    await controls.verify();
    assert.match(controls.feedback.textContent, /DeepSeek 密钥验证通过.*保存/);
    assert.equal(f.secrets.get('test-key'), 'private-api-key');
    controls['模型'].oninput();
    assert.equal(controls.feedback.textContent, '');
    await controls.save();
    assert.equal(f.secrets.get('test-key'), 'test-replacement');
    assert.equal(f.secrets.get('nebula-focus-ai'), 'paste-without-event');
    assert.equal(f.requests.length, 1);
  } finally {dom.window.close();}
});
const deepseek = {endpoint: 'https://api.deepseek.com', model: 'deepseek-flash', secretId: 'test-key'};
test('key check and chat use the same bearer token for a pasted header, including a previously saved header', async () => {
  const f = fixture(r => r.method === 'GET' ? {status: 200, json: {data: [{id: deepseek.model}]}}
    : {status: 200, json: {choices: [{message: {content: 'ok'}}]}}, deepseek);
  const header = '  Authorization: Bearer "test-\u200bvalue"  ';
  f.secrets.set('test-key', header);
  f.controller.setDraft('private draft');
  f.app.workspace = {getActiveFile() {throw Error('do not access vault');}};
  const result = await f.controller.verifyKey(deepseek, '', new AbortController().signal);
  assert.match(result, /DeepSeek 密钥验证通过/);
  assert.deepEqual(f.requests, [{url: 'https://api.deepseek.com/models', method: 'GET', headers: {Authorization: 'Bearer test-value'}, throw: false}]);
  assert.equal(f.controller.state.draft, 'private draft');
  assert.equal(f.secrets.get('test-key'), header);
  delete f.app.workspace;
  await f.controller.send();
  assert.equal(f.requests[1].headers.Authorization, 'Bearer test-value');
  assert.equal(f.requests[1].url, 'https://api.deepseek.com/chat/completions');
  await f.controller.saveConfig(deepseek, 'Bearer Bearer test-value');
  assert.equal(f.secrets.get('test-key'), 'test-value');
});
test('masked, invalid and incomplete keys do not replace a credential or leave the device', async () => {
  const f = fixture(() => assert.fail('no requests'), deepseek);
  for (const key of ['sk-****last', 'abc...xyz', 'key with whitespace', 'Bearer ', 'test\nvalue', '••••••']) {
    await assert.rejects(f.controller.saveConfig(deepseek, key), /完整/);
    await assert.rejects(f.controller.verifyKey(deepseek, key, new AbortController().signal), /完整/);
  }
  assert.equal(f.requests.length, 0); assert.equal(f.secrets.get('test-key'), 'private-api-key');
});
test('key check does not forward a saved key to an edited destination or trust an unexpected response', async () => {
  const f = fixture(() => ({status: 200, json: {error: 'sensitive'}}), deepseek);
  const verify = (config, value) => f.controller.verifyKey(config, value, new AbortController().signal);
  await assert.rejects(verify({...deepseek, endpoint: 'https://example.test/v1'}, ''), /已更改/);
  await assert.rejects(verify({...deepseek, secretId: 'other'}, ''), /已更改/);
  assert.equal(f.requests.length, 0);
  await assert.rejects(verify({...deepseek, endpoint: 'https://api.openai.com/v1/chat/completions'}, 'new-value'), /未收到有效的模型列表/);
  assert.equal(f.requests[0].url, 'https://api.openai.com/v1/models');
  assert.equal(f.requests[0].headers.Authorization, 'Bearer new-value');
  assert.equal(f.secrets.get('test-key'), 'private-api-key');
});
test('DeepSeek authentication and balance errors are distinct and do not expose the response', async () => {
  for (const [status, expected] of [[401,/DeepSeek 认证失败.*401/],[402,/DeepSeek API 余额不足.*402/]]) {
    const f = fixture(() => ({status, get json() {throw Error('private-api-key');}}), deepseek);
    await assert.rejects(f.controller.verifyKey(deepseek, '', new AbortController().signal), e => expected.test(e.message) && !e.message.includes('private-api-key'));
    f.controller.setDraft('test'); await f.controller.send();
    const message = f.controller.state.bubbles.at(-1).text;
    assert.match(message, expected); assert.doesNotMatch(message, /private-api-key/);
    if (status === 401) assert.doesNotMatch(message, /余额|额度|模型/);
  }
});
test('a failed authentication attempt cannot replay the rejected task on the next message', async () => {
  let authorized = false;
  const f = fixture(() => authorized ? {status: 200, json: {choices: [{message: {content: 'ok'}}]}} : {status: 401}, deepseek);
  f.controller.setDraft('未发送成功的记录请求'); await f.controller.send();
  authorized = true;
  await f.controller.saveConfig(deepseek, 'replacement');
  f.controller.setDraft('你好'); await f.controller.send();
  const body = JSON.parse(f.requests[1].body);
  assert.deepEqual(body.messages.filter(m => m.role === 'user').map(m => m.content), ['你好']);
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

test('phone dock shares the page animation, ignoring late navbar updates and detachment', async () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<body class="is-phone"><div class="workspace"><div class="workspace-split mod-root"></div></div><div class="mobile-navbar"></div></body>');
  const doc = dom.window.document, bar = doc.querySelector('.mobile-navbar'), page = doc.querySelector('.mod-root');
  const f = fixture(async () => {throw Error('unexpected request');});
  try {
    f.controller.refreshDock(doc, true);
    const dock = page.querySelector(':scope > .bui-ai-dock-host'), input = dock.querySelector('textarea');
    input.focus();
    input.dispatchEvent(new dom.window.CompositionEvent('compositionstart'));
    input.value = '继续输入';
    for (const x of [55, 215, 307, 169, 42, -95, 0]) {
      page.style.transform = 'translate3d(' + x + 'px,0,0)';
      bar.style.transform = 'translateX(' + (x + 88) + 'px)';
      bar.classList.toggle('is-sliding-sidebar');
      await Promise.resolve();
      assert.equal(dock.parentElement, page);
      assert.equal(dock.style.transform, '');
      assert.equal(dock.style.transition, '');
    }
    bar.remove(); f.controller.refreshDock(doc, true);
    const replacement = doc.createElement('div'); replacement.className = 'mobile-navbar';
    doc.body.append(replacement); f.controller.refreshDock(doc, true);
    assert.equal(doc.activeElement, input);
    assert.equal(doc.querySelectorAll('.bui-ai-dock-host').length, 1);
    input.dispatchEvent(new dom.window.CompositionEvent('compositionend'));
    assert.equal(f.controller.state.draft, '继续输入');
    f.controller.clearDocks();
    assert.equal(page.childElementCount, 0);
    assert.equal(replacement.className, 'mobile-navbar');
  } finally {f.controller.clearDocks(); dom.window.close();}
});

test('late workspace mount waits for the active composer to blur and drops the old offset', async () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<body class="is-phone"><div class="workspace"></div><div class="mobile-navbar" style="transform:translateX(120px)"></div></body>');
  const doc = dom.window.document, f = fixture(async () => {throw Error('unexpected request');});
  try {
    f.controller.refreshDock(doc, true);
    const dock = doc.querySelector('.bui-ai-dock-host'), input = dock.querySelector('textarea');
    input.focus();
    const page = doc.createElement('div'); page.className = 'workspace-split mod-root';
    doc.querySelector('.workspace').append(page);
    f.controller.refreshDock(doc, true);
    assert.equal(doc.activeElement, input); assert.equal(dock.parentElement, doc.body);
    input.blur();
    assert.equal(dock.parentElement, page); assert.equal(dock.style.transform, '');
    doc.querySelector('.mobile-navbar').style.transform = 'translateX(80px)';
    await Promise.resolve();
    assert.equal(dock.style.transform, '');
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

function chatFixture() {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM(), doc = dom.window.document;
  const f = fixture(() => {});
  const el = dom.window.HTMLElement.prototype;
  el.empty = function () {this.replaceChildren();};
  el.createEl = function (tag, {text, cls} = {}) {
    const node = this.appendChild(doc.createElement(tag));
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  el.createDiv = function (opts) {return this.createEl('div', opts);};
  f.controller.open();
  const modal = f.controller.modal, log = modal.messages = doc.createElement('div');
  modal.app = f.app;
  return {...f, modal, log, dom};
}

test('chat appends new rows without rebuilding or re-announcing existing messages', () => {
  const f = chatFixture();
  const {dom, modal, log} = f;
  try {
    modal.renderMessages();
    assert.equal(log.childElementCount, 2);
    f.controller.event({kind:'text', text:'first'});
    const first = log.firstElementChild;
    assert.equal(first.querySelector('p').textContent, 'first');
    f.controller.event({kind:'text', text:'second'});
    modal.renderMessages();
    assert.equal(log.firstElementChild, first);
    assert.deepEqual([...log.children].map(el => el.textContent), ['first', 'second']);
    f.controller.clear(); modal.renderMessages();
    assert.equal(log.childElementCount, 2);
    assert.notEqual(log.firstElementChild, first);
  } finally {dom.window.close();}
});

function mobileChatFixture() {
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
  f.controller.open();
  const modal = f.controller.modal;
  doc.body.className = 'is-phone';
  doc.head.createEl('style',{text:require('node:fs').readFileSync('styles.css','utf8')});
  const layer=doc.body.createDiv({cls:'modal-container'});
  modal.modalEl = layer.createDiv({cls:'modal'}); modal.contentEl = modal.modalEl.createDiv();modal.setTitle=()=>{};
  const close=modal.modalEl.createDiv({cls:'modal-header-button mod-raised clickable-icon'});
  return {...f, modal, close, dom, doc, layer};
}

test('phone prompts only insert an editable draft and do not overwrite or send it', () => {
  const f = mobileChatFixture();
  const {dom, doc, modal, close, layer} = f;
  try {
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

test('only assistant replies get Markdown, with Chinese emphasis, line breaks, lists, code, and scrollable tables', () => {
  const {controller, log, dom} = chatFixture();
  try {
    controller.state.bubbles.push({kind: 'user', text: '保留 **原文**\n1. 你好'}, {kind: 'error', text: '**错误**'});
    const text = ['## 处理方式', '', '查到 `任务.base`。', '请选择：', '',
      '1. **清空「说明」的值**（保留属性）', '2. **移除字段**——影响整个视图', '',
      '> 只处理这条记录。', '', '---', '', '| 字段 | 结果 |', '|---|---:|', '| 说明 | *待确认* |', '',
      '```js', 'const s = "**原文**";', '```'].join('\n');
    controller.event({kind: 'text', text});
    const reply = log.querySelector('.bui-ai-assistant');
    assert.equal(log.querySelector('.bui-ai-user').textContent, '保留 **原文**\n1. 你好');
    assert.equal(log.querySelector('.bui-ai-user').childElementCount, 0);
    assert.equal(log.querySelector('.bui-ai-error').textContent, '**错误**');
    assert.equal(reply.querySelector('h2').textContent, '处理方式');
    assert.equal(reply.querySelector('p code').textContent, '任务.base');
    assert.ok(reply.querySelector('p br'));
    assert.deepEqual([...reply.querySelectorAll('ol li strong')].map(x => x.textContent), ['清空「说明」的值', '移除字段']);
    assert.ok(reply.querySelector('blockquote')); assert.ok(reply.querySelector('hr'));
    assert.equal(reply.querySelector('.bui-ai-table table tbody td em').textContent, '待确认');
    assert.equal(reply.querySelector('pre code').textContent, 'const s = "**原文**";');
    assert.equal(controller.state.bubbles.at(-1).text, text);
  } finally {dom.window.close();}
});

test('local Markdown links show the title, resolve Unicode filenames and open only on tap', () => {
  const {app, controller, log, dom} = chatFixture();
  const opened = [];
  app.metadataCache = {getFirstLinkpathDest: path => path === '缺失' ? null : {path}};
  app.workspace = {openLinkText: path => opened.push(path)};
  try {
    const uri = 'obsidian://open?vault=Vault&file=' + encodeURIComponent('示例/我的记录.md');
    controller.event({kind:'text', text:'[查看记录](' + uri + ')。[[清单/计划|计划]]\n' + uri + '。\n[[缺失]]'});
    assert.deepEqual(opened, []);
    assert.equal(log.textContent.includes('%'), false);
    const links = Array.from(log.querySelectorAll('a'));
    assert.deepEqual(links.map(a => a.textContent), ['查看记录','计划','我的记录','缺失']);
    for (const a of links) a.click();
    assert.deepEqual(opened, ['示例/我的记录.md', '清单/计划', '示例/我的记录.md']);
  } finally {dom.window.close();}
});

test('AI formatting never loads external images, executes embeds, or enables arbitrary URI actions', () => {
  const {controller, log, dom} = chatFixture();
  try {
    controller.event({kind:'text', text:[
      '![像素](https://example.test/pixel) <img src="x" onerror="alert(1)">',
      '[跳转](javascript:alert(1)) [新建](obsidian://new?file=x) [其他库](obsidian://open?vault=Other&file=x)',
      '[参考](https://example.test/docs)', '', '```dataviewjs', 'dv.view("example")', '```',
    ].join('\n')});
    assert.equal(log.querySelectorAll('img, iframe, script, object, embed, [onerror]').length, 0);
    assert.deepEqual([...log.querySelectorAll('a')].map(a=>a.href), ['https://example.test/docs']);
    assert.equal(log.querySelector('pre code').textContent, 'dv.view("example")');
  } finally {dom.window.close();}
});

test('dock shows the sent message and short answer on the page, leaving details in the full chat', async () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<body class="is-phone"><div class="mobile-navbar"></div></body>');
  const doc = dom.window.document;
  const answers = [
    '【请确认】放入收集箱还是看板？\n\n**详细说明**：两个视图都可编辑。',
    '整理完了。' // No actual tool success. Do not report a write.
  ];
  const f = fixture(async () => ({status:200, json:{choices:[{message:{content:answers.shift(), reasoning_content:'opaque-secret'}}]}}));
  try {
    f.controller.refreshDock(doc,true);
    const input = doc.querySelector('textarea');
    const send = async text => {
      input.value = text; input.dispatchEvent(new dom.window.Event('input'));
      doc.querySelector('.bui-ai-dock-send').click();
      assert.equal(doc.querySelector('.bui-ai-focus .bui-ai-status').previousElementSibling.textContent,text);
      assert.equal(doc.querySelector('.bui-ai-focus .bui-ai-status').textContent,'正在处理…');
      await new Promise(r=>setImmediate(r));
      assert.equal(f.controller.modal, undefined); assert.equal(input.value,'');
    };
    await send('整理一下想法');
    const layer = doc.querySelector('.bui-ai-focus');
    assert.equal(layer.querySelector('.bui-ai-focus-reply').textContent, '放入收集箱还是看板？');
    assert.doesNotMatch(layer.textContent,/详细说明|opaque-secret|【请确认】|正在处理/);
    assert.match(f.controller.state.bubbles.at(-1).text, /详细说明/);
    assert.doesNotMatch(JSON.stringify(f.controller.state), /opaque-secret|【请确认】/);
    layer.querySelector('.bui-ai-answer').click();
    assert.equal(doc.activeElement,input);
    await send('收集箱');
    assert.equal(doc.querySelector('textarea'),input);
    assert.equal(doc.querySelectorAll('.bui-ai-focus').length,1);
    assert.equal(layer.querySelectorAll('.bui-ai-focus-reply').length,2);
    assert.equal(layer.querySelector('.bui-ai-focus-log').lastElementChild.textContent,'整理完了。');
    assert.match(f.requests[1].body, /放入收集箱还是看板/);
    assert.equal(f.controller.state.notice,undefined);
    input.value='还没发的草稿'; input.dispatchEvent(new dom.window.Event('input'));
    layer.querySelector('.bui-ai-focus-close').click();
    assert.equal(layer.isConnected,false);assert.equal(input.value,'还没发的草稿');
    assert.equal(f.controller.state.bubbles.length,4);
    f.controller.open(); assert.equal(f.controller.state.notice,undefined);
  } finally {f.controller.clearDocks();dom.window.close();}
});

test('dock success waits for real records, survives a peek, and regeneration never calls tools', async () => {
  let release;
  const gate = new Promise(resolve=>{release=resolve;});
  const scope = {database:'Test.base',view:'Inbox'};
  const tool = action => ({tool_calls:[{id:action, function:{name:'nebula_records',arguments:JSON.stringify({...scope,action})}}]});
  const answers = [tool('schema'), tool('create'), {content:'已记录'}, {content:'回答的新版本', ...tool('create')}];
  const f = fixture(async () => {
    await gate;
    return {status:200,json:{choices:[{message:answers.shift()}]}};
  });
  let writes = 0;
  f.controller.records.handle = async input => {
    if (input.action === 'schema') return {ok:true,result:scope};
    writes++; return {ok:true,result:{path:'Test.md',title:'示例',created:true}};
  };
  f.controller.setDraft('添加示例'); const turn = f.controller.send('dock');
  assert.equal(f.controller.state.notice,undefined);
  f.controller.open(); f.controller.closed(); release(); await turn;
  assert.deepEqual(f.controller.state.notice, {kind:'success',text:'已新建 · 示例',path:'Test.md'});
  const answer = f.controller.state.bubbles.at(-1);
  assert.ok(answer.activity.steps.includes('核对视图和字段'));
  f.controller.setDraft('保留草稿'); await f.controller.send('chat',answer);
  assert.equal(f.controller.state.draft,'保留草稿');
  assert.equal(f.controller.state.bubbles.at(-1).text,'回答的新版本');
  assert.equal(writes,1); assert.equal(f.requests.length,4);
  assert.equal(JSON.parse(f.requests[3].body).tools,undefined);
});

test('DeepSeek search is opt-in, isolated from vault data, with citations and no record tools', async () => {
  const f=fixture(async()=>({status:200,json:{choices:[{message:{content:'回答',annotations:[
    {url_citation:{url:'https://example.test/doc',title:'示例'}},{url_citation:{url:'javascript:bad()',title:'不安全'}}
  ]}}]}}),{endpoint:'https://api.deepseek.com',model:'deepseek-flash',secretId:'test-key'});
  f.app.workspace = {getActiveFile:()=>({path:'not-for-search.md'})};
  f.controller.setDraft('上一条私有指令'); await f.controller.send();
  f.controller.thinking=false;f.controller.search=true;f.controller.setDraft('查公开资料'); await f.controller.send();
  const body=JSON.parse(f.requests.at(-1).body);
  assert.deepEqual(body.thinking,{type:'disabled'});assert.deepEqual(body.tools,[{type:'deepseek_web_search'}]);
  assert.doesNotMatch(f.requests.at(-1).body,/not-for-search|上一条私有|nebula_records|Vault/);
  const answer=f.controller.state.bubbles.at(-1).text;
  assert.match(answer,/https:\/\/example.test\/doc/);assert.doesNotMatch(answer,/javascript:/);
  f.controller.setDraft('从页面记录'); await f.controller.send('dock');
  assert.doesNotMatch(f.requests.at(-1).body,/deepseek_web_search|查公开资料/);
  assert.equal(JSON.parse(f.requests.at(-1).body).tools[0].function.name,'nebula_records');
});

test('phone reply controls use only the chosen answer and do not submit or write automatically', async () => {
  const {dom, doc, modal, controller, app, requests} = mobileChatFixture();
  const copied = [], shared = [], files = [], speech = [];
  app.workspace = {getActiveFile:()=>null};
  app.fileManager = {getNewFileParent:()=>({isRoot:()=>true})};
  app.vault.create = async(path,content)=>{files.push({path,content}); return {path};};
  dom.window.navigator.clipboard={writeText:async text=>copied.push(text)};
  dom.window.navigator.share=async payload=>shared.push(payload);
  dom.window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
  dom.window.speechSynthesis={speak:item=>speech.push(item),cancel(){}};
  try {
    modal.app=app; modal.onOpen();
    const button = label => doc.querySelector('[aria-label="'+label+'"]');
    const reply = {kind:'assistant',text:'**整理好了**',activity:{seconds:2,steps:['查询记录','整理回答']}};
    controller.state.bubbles.push({kind:'user',text:'不要分享这一行'}, reply);
    modal.render();
    assert.equal(doc.querySelector('.bui-ai-activity').open,false);
    assert.equal(doc.querySelectorAll('.bui-ai-response-tools button').length,7);
    assert.equal(files.length,0); assert.equal(speech.length,0);
    button('有帮助').click(); assert.equal(reply.vote,'up');
    button('没帮助').click(); assert.equal(reply.vote,'down');
    assert.equal(button('有帮助').getAttribute('aria-pressed'),'false');
    button('没帮助').click();assert.equal(reply.vote,undefined);
    button('复制').click();button('分享').click();
    assert.deepEqual(copied,[reply.text]);assert.deepEqual(shared,[{text:reply.text}]);
    button('朗读').click();assert.equal(speech.length,1);
    button('停止朗读').click();button('开启自动朗读').click();
    assert.equal(controller.autoRead,true);
    button('保存回答到新笔记').click();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(files.length,1);
    assert.match(files[0].path,/^AI 回复 .+\.md$/);
    assert.equal(files[0].content,'# AI 回复\n\n**整理好了**\n');
    assert.ok(button('打开已保存的笔记'));
    assert.equal(requests.length,0);
    controller.event({kind:'text',text:'下一条'});
    assert.equal(speech.length,2);
    modal.onClose();
  } finally {dom.window.close();}
});

test('phone voice input populates a draft only and releases recognition when leaving', () => {
  const {dom,doc,modal,controller,requests} = mobileChatFixture();
  let mic, stops=0;
  dom.window.webkitSpeechRecognition=class {
    start(){mic=this;} abort(){stops++;} stop(){this.onend();}
  };
  try {
    modal.onOpen(); doc.querySelector('.bui-ai-voice').click();
    assert.equal(mic.lang,'zh-CN');
    mic.onresult({results:[[{transcript:'记录想法'}]]}); mic.onend();
    assert.equal(controller.state.draft,'记录想法');
    assert.equal(modal.input.value,'记录想法');assert.equal(modal.sendButton.disabled,false);
    assert.equal(requests.length,0); assert.equal(stops,1);
    modal.onClose();
  } finally {dom.window.close();}
});

test('fallback clarification holds onto short numbered choices, with no log details', async () => {
  const f=fixture(async()=>({status:200,json:{choices:[{message:{content:'读取了两个视图。\n你要哪个？\n1. 收集箱\n2. 看板'}}]}}));
  f.controller.setDraft('记录想法'); await f.controller.send('dock');
  assert.equal(f.controller.state.notice.kind,'question');
  assert.equal(f.controller.state.notice.text,'你要哪个？ 1. 收集箱  2. 看板');
});

test('phone formats emphasis between Chinese characters, emoji bullets, numbered options and multiple paths', () => {
  const {dom,doc,modal,controller,app,requests}=mobileChatFixture();
  try {
    modal.app=app; modal.onOpen();
    const text=[
      '这个工具的**能力限制**如下：', '',
      '- ❌ 不会永久删除', '- ✅ 确认后移入回收站', '',
      '请选择：', '',
      '1. **想删掉整条记录** → 确认笔记', '2. **想清空某条记录的某些字段** → 保留笔记', '',
      '可用的视图：', '',
      '- `Demo/示例一.base`（Ideas）', '- `Demo/示例二.base`、`Demo/示例三.base`',
    ].join('\n');
    controller.event({kind:'text',text});
    const reply=doc.querySelector('.bui-ai-answer');
    assert.deepEqual([...reply.querySelectorAll('strong')].map(n=>n.textContent),
      ['能力限制','想删掉整条记录','想清空某条记录的某些字段']);
    assert.deepEqual([...reply.querySelectorAll('ul, ol')].map(n=>[n.localName,n.children.length]),
      [['ul',2],['ol',2],['ul',2]]);
    assert.deepEqual([...reply.querySelectorAll('li code')].map(n=>n.textContent),
      ['Demo/示例一.base','Demo/示例二.base','Demo/示例三.base']);
    assert.doesNotMatch(reply.textContent,/`|\*\*/);
    assert.equal(requests.length,0);
  } finally {dom.window.close();}
});

test('phone renders links, lists and inline code in one message including backtick-wrapped note links', async () => {
  const {dom,doc,modal,controller,app,requests}=mobileChatFixture();
  const opened=[];
  app.metadataCache={getFirstLinkpathDest:path=>({path})};
  app.workspace={openLinkText:path=>opened.push(path)};
  try {
    modal.app=app;modal.onOpen();
    const preview=doc.querySelector('.bui-ai-format-check');
    preview.open=true; preview.dispatchEvent(new dom.window.Event('toggle'));
    assert.equal(preview.querySelector('a').textContent,'设计灵感');
    assert.equal(preview.querySelectorAll('ol li').length,2);
    assert.equal(controller.state.bubbles.length,0);assert.equal(requests.length,0);
    const path='Demo/示例lu.md',uri='obsidian://open?vault=Vault&file='+encodeURIComponent(path);
    const text=['我找到一条记录，位于 `原生表格编辑` 视图：','',
      '- [示例lu]('+uri+') — `'+path+'`','',
      '可选做法：','1. **打开记录**','2. 查看 `[示例lu]('+uri.replace('&','&amp;')+')`'].join('\n');
    controller.event({kind:'text',text});
    const reply=doc.querySelector('.bui-ai-answer');
    assert.equal(reply.querySelectorAll('ol li').length,2);
    assert.equal(reply.querySelector('ul li a').textContent,'示例lu');
    assert.equal(reply.querySelector('strong').textContent,'打开记录');
    assert.deepEqual([...reply.querySelectorAll('code')].map(n=>n.textContent),['原生表格编辑',path]);
    assert.doesNotMatch(reply.textContent,/obsidian:|%[A-F\d]{2}|`|\*\*/);
    for (const a of reply.querySelectorAll('a')) a.click();
    assert.deepEqual(opened,[path,path]);
  } finally {dom.window.close();}
});

test('exiting the overlay mid-request preserves draft and task and never brings the blur back', async () => {
  const {JSDOM}=require('jsdom');
  const dom=new JSDOM('<body class="is-phone"><div class="mobile-navbar"></div></body>');
  const doc=dom.window.document;
  let release;
  const f=fixture(()=>new Promise(resolve=>{release=resolve;}));
  try {
    f.controller.refreshDock(doc,true);
    f.controller.setDraft('添加示例');
    const turn=f.controller.send('dock');
    const input=doc.querySelector('.bui-ai-dock textarea');
    doc.querySelector('.bui-ai-focus-close').click();
    assert.ok(f.controller.state.busy);
    assert.equal(doc.querySelector('.bui-ai-focus'),null);
    release({status:200,json:{choices:[{message:{content:'【请确认】放到哪里？'}}]}});
    await turn;
    assert.equal(doc.querySelector('.bui-ai-focus'),null);
    assert.equal(doc.querySelector('.bui-ai-quick').textContent,'放到哪里？');
    assert.equal(input.disabled,false);
    doc.querySelector('.bui-ai-quick button').click();
    assert.equal(doc.activeElement,input);
    assert.equal(f.requests.length,1);
  } finally {f.controller.clearDocks();dom.window.close();}
});

test('phone pending status follows the latest bubble and record and goes away after completion', () => {
  const {dom,doc,modal,controller,app}=mobileChatFixture();
  try {
    modal.app=app; modal.onOpen();
    controller.busy=true;controller.status='正在理解…';
    controller.state.bubbles.push({kind:'user',text:'检查清单'});
    modal.render();
    const log=doc.querySelector('.bui-ai-messages'),pending=doc.querySelector('.bui-ai-status');
    assert.equal(log.lastElementChild,pending);
    assert.equal(pending.previousElementSibling.querySelector('.bui-ai-user').textContent,'检查清单');
    controller.event({kind:'record',result:{created:true,path:'Example.md',title:'示例'}});
    assert.equal(log.lastElementChild,pending);
    assert.ok(pending.previousElementSibling.matches('.bui-ai-record'));
    controller.event({kind:'text',text:'已完成'});
    controller.busy=false;controller.status='';modal.render();
    assert.equal(doc.querySelector('.bui-ai-status'),null);
    assert.equal(log.lastElementChild.querySelector('.bui-ai-answer').textContent,'已完成');
    modal.onClose();
  } finally {dom.window.close();}
});

test('whole user message copy and native selection never extend to tools or adjacent messages', async () => {
  const {dom,doc,modal,controller,app}=mobileChatFixture();
  const copied=[];
  dom.window.navigator.clipboard={writeText:async text=>copied.push(text)};
  try {
    modal.app=app; modal.onOpen();
    const text='两行文字\n保留原样。';
    controller.state.bubbles.push({kind:'assistant',text:'前一条'},{kind:'user',text},{kind:'assistant',text:'下一条'});
    modal.render();
    const user=doc.querySelector('.bui-ai-user'),sel=doc.getSelection();
    doc.querySelector('[aria-label="复制我的消息"]').click();
    assert.deepEqual(copied,[text]);
    user.dispatchEvent(new dom.window.Event('pointerdown',{bubbles:true}));
    const range=doc.createRange();
    range.setStart(doc.querySelector('.bui-ai-answer p').firstChild,1);
    range.setEnd(user.firstChild,4);
    sel.addRange(range);doc.dispatchEvent(new dom.window.Event('selectionchange'));
    assert.equal(sel.toString(),'两行文字');
    range.setStart(user.firstChild,5);
    range.setEnd(doc.querySelectorAll('.bui-ai-answer p')[1].firstChild,2);
    sel.removeAllRanges();sel.addRange(range);doc.dispatchEvent(new dom.window.Event('selectionchange'));
    assert.equal(sel.toString(),'保留原样。');
    modal.onClose();
  } finally {dom.window.close();}
});
