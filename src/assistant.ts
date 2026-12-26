import {isImeKey} from './ime-key';
import {Component, Modal, Notice, Platform, Plugin, Setting, setIcon, type TextComponent, type ToggleComponent} from 'obsidian';
import {AssistantEngine, assistantConfig, assistantPreset, chatEndpoint, type AssistantConfig, type ChatEvent, type ChatImage, type Transport} from './assistant-engine';
import {apiKey, assistantRequest, checkApiKey} from './assistant-api';
import type {ChangePreview, RecordService} from './record-api';
import {MobileAssistantDock, sizePhoneDraft, supportPhoneNavigation} from './assistant-dock';
import {fitAssistantSettings} from './assistant-settings-viewport';
import {chatFeatures, dockResult, readOnlyAnswer, type Bubble, type DockNotice} from './assistant-turn';
import {PhoneChat} from './assistant-phone';
import {renderAssistantMarkdown} from './assistant-markdown';
import {containMessageSelection, messageCopyButton} from './assistant-selection';
import {version as runningVersion} from '../manifest.json';

type Attachment = {file: File; preview: string; image?: ChatImage};

const localService = (url: string) => /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|\/)/.test(url);

export class RecordingAssistant extends Component {
  private engine: AssistantEngine;
  private modal?: AssistantModal;
  private settingsModal?: AssistantSettings;
  private abort?: AbortController;
  private bubbles: Bubble[] = [];
  private attachments: Attachment[] = [];
  private draft = '';
  private status = '';
  private stopped = false;
  private busy = false;
  private quick = false;
  private notice?: DockNotice;
  private noticeTimer?: number;
  autoRead = false;
  thinking = true;
  search = false;
  get features() {return chatFeatures(this.config.endpoint, this.config.model);}
  private dock?: MobileAssistantDock;
  constructor(readonly plugin: Plugin, readonly records: RecordService, private readConfig: () => unknown,
    private writeConfig: (config: AssistantConfig) => Promise<void>) {
    super();
    this.engine = new AssistantEngine(input => records.handle(input), plugin.app.vault.getName(),
      (input, signal) => records.reviewChange(input, signal, change => new Promise<boolean>(resolve => {
        if (this.stopped || signal.aborted) {resolve(false); return;}
        new ConfirmRecordChange(this, change, signal, resolve).open();
      })));
  }
  get config() {return assistantConfig(this.readConfig());}
  get app() {return this.plugin.app;}
  onload() {
    this.plugin.addCommand({id: 'open-recording-assistant', name: '打开 AI 记录', callback: () => this.open()});
  }
  onunload() {this.stopped = true; this.dismissNotice(); this.cancel(); this.modal?.close(); this.settingsModal?.close(); this.releaseAttachments(); this.clearDocks();}
  refreshDock(doc: Document, enabled: boolean) {
    const active = enabled && !this.stopped && doc.body.classList.contains('is-phone');
    // The native navbar is temporarily detached while the soft keyboard is up.
    // Retain both our independent surface and the native control references.
    const host = active ? doc.querySelector<HTMLElement>('.mobile-navbar') : null;
    if (active && this.dock?.isConnected && this.dock.host.ownerDocument === doc) {
      this.dock.attachPage();
      if (host && this.dock.host !== host) this.dock.bindHost(host);
      return;
    }
    this.clearDocks();
    if (host) this.dock = new MobileAssistantDock(host, this);
  }
  clearDocks() {this.dock?.destroy(); this.dock = undefined;}
  open() {
    if (this.stopped) return;
    if (this.modal) {this.modal.input?.focus(); return;}
    this.dock?.endFocus();
    this.dismissNotice(); this.modal = new AssistantModal(this); this.modal.open();
  }
  openSettings() {
    if (this.settingsModal) return;
    this.settingsModal = new AssistantSettings(this); this.settingsModal.open();
  }
  settingsClosed() {this.settingsModal = undefined; this.modal?.render(); this.dock?.render();}
  closeChat() {this.modal?.close();}
  closed() {if (!this.quick) this.cancel(); this.modal = undefined;}
  dismissNotice() {
    if (this.noticeTimer !== undefined) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = undefined; this.notice = undefined; this.dock?.render();
  }
  get state() {return {notice: this.notice, bubbles: this.bubbles, attachments: this.attachments, draft: this.draft, status: this.status, busy: this.busy};}
  setDraft(value: string) {this.draft = value; this.dock?.render();}
  private savedKey(id: string) {
    try {return this.app.secretStorage.getSecret(id)?.trim();}
    catch {throw Error('无法读取本机的 Obsidian 密钥存储，请重新打开 Obsidian 后重试');}
  }
  async saveConfig(config: AssistantConfig, key?: string) {
    if (this.busy) throw Error('请等待当前记录完成，或先停止，再更改 AI 配置');
    const url = chatEndpoint(config.endpoint);
    const id = config.secretId, replacement = apiKey(key);
    if (id.length > 64 || !/^[a-z0-9-]+$/.test(id)) throw Error('密钥名称请使用 1 到 64 个小写字母、数字或短横线');
    const previous = this.config;
    if (replacement) {
      try {this.app.secretStorage.setSecret(id, replacement);}
      catch {throw Error('无法写入本机的 Obsidian 密钥存储，请检查密钥名称后重试');}
      if (this.savedKey(id) !== replacement) throw Error('未能确认新密钥已保存，请重试');
    } else if (!localService(url) && !apiKey(this.savedKey(id))) {
      throw Error('本机没有这个名称的密钥，请粘贴 API 密钥或选择已保存的密钥名称');
    }
    // The model is required when sending, not when storing a credential.
    try {await this.writeConfig(config);}
    catch {throw Error(replacement ? '密钥已存入本机，但插件设置写入失败，请重试' : '插件设置写入失败，请重试');}
    if (previous.endpoint !== config.endpoint || previous.model !== config.model) {
      this.engine.clear(); this.search = false; this.dock?.endFocus(); this.dismissNotice();
      for (const bubble of this.bubbles) delete bubble.activity;
      if (this.bubbles.length) this.bubbles.push({kind: 'assistant', text: 'AI 服务或模型已更换，后续对话从新上下文开始；已保存的页面保留。'});
    }
    this.dock?.render();
  }
  private releaseAttachments() {for (const item of this.attachments) URL.revokeObjectURL(item.preview); this.attachments = [];}
  removeAttachment(item: Attachment) {
    if (this.busy) return;
    this.attachments = this.attachments.filter(value => value !== item); URL.revokeObjectURL(item.preview); this.modal?.renderAttachments(); this.dock?.render();
  }
  addFiles(files: File[]) {
    if (this.busy || this.stopped) return;
    if (!this.config.imageInput) {new Notice('当前配置未启用图片输入，请在 AI 设置中选择支持图片的模型并启用'); return;}
    for (const file of files) {
      if (this.attachments.length >= 4) {new Notice('每次最多添加 4 张截图'); break;}
      if (!/\.(png|jpe?g|webp|gif|heic|heif)$/i.test(file.name) || file.size > 20 * 1024 * 1024 || !file.size) {new Notice('请选择 20 MB 以内的图片'); continue;}
      this.attachments.push({file, preview: URL.createObjectURL(file)});
    }
    this.modal?.renderAttachments(); this.dock?.render();
  }
  clear() {
    if (this.busy) return;
    this.dock?.endFocus();
    this.engine.clear(); this.dismissNotice(); this.search = false; this.bubbles = []; this.releaseAttachments(); this.draft = ''; this.status = ''; this.modal?.render(); this.dock?.render();
  }
  cancel() {if (this.abort) {this.abort.abort(); this.status = '正在停止…'; this.modal?.renderStatus();}}
  async verifyKey(config: AssistantConfig, input: string, signal: AbortSignal) {
    const url = chatEndpoint(config.endpoint);
    const replacement = apiKey(input);
    // Editing a URL must never send the previously saved credential to a new destination.
    if (!replacement && (config.secretId !== this.config.secretId || url !== chatEndpoint(this.config.endpoint))) {
      throw Error('地址或密钥名称已更改，请先保存设置，或粘贴本次要验证的密钥。');
    }
    const key = replacement ?? apiKey(this.savedKey(config.secretId));
    if (!key) throw Error('请先粘贴 API 密钥。');
    const message = await checkApiKey(url, key, config.model, signal);
    return replacement ? message + '新密钥还需点击「保存」。' : message;
  }
  private transport(config: AssistantConfig): Transport {
    const url = chatEndpoint(config.endpoint), key = apiKey(this.savedKey(config.secretId));
    if (!key && !localService(url)) throw Error('请先在 AI 设置中保存 API 密钥');
    return (body, signal) => assistantRequest(url, key, signal, body);
  }
  private async prepare(item: Attachment, signal: AbortSignal): Promise<ChatImage> {
    if (signal.aborted) throw Error('已停止');
    if (item.image) return item.image;
    // Finish encoding before creating a vault attachment. A failed preview
    // can then be retried without leaving duplicate originals behind.
    const img = new Image(), canvas = createEl('canvas');
    img.src = item.preview;
    let dataUrl: string;
    try {
      try {await img.decode();} catch {throw Error(`无法读取图片「${item.file.name}」，请换为 PNG 或 JPEG`);}
      if (signal.aborted) throw Error('已停止');
      const scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d'); if (!ctx) throw Error('无法准备截图');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      if (!dataUrl.startsWith('data:image/')) throw Error('无法准备截图');
    } finally {
      // Free the WebView's backing buffers before reading the full original.
      canvas.width = canvas.height = 0;
      img.removeAttribute('src');
    }
    const data = await item.file.arrayBuffer();
    if (signal.aborted) throw Error('已停止');
    const saved = await this.records.storeAttachment(item.file.name, data);
    item.image = {name: item.file.name, path: saved.path, wikiLink: saved.wikiLink, dataUrl};
    return item.image;
  }
  async send(origin: 'chat' | 'dock' = 'chat', regenerate?: Bubble) {
    const text = regenerate ? '' : this.draft.trim();
    if (this.busy || this.stopped || !regenerate && !text && !this.attachments.length) return;
    if (text.length > AssistantEngine.maxMessageLength) {new Notice(`单条消息请控制在 ${AssistantEngine.maxMessageLength} 字以内`); return;}
    const config = this.config;
    const quick = origin === 'dock', search = !!(this.search && this.features.search && !quick && !regenerate);
    const thinking = !quick && this.features.thinking ? this.thinking : undefined;
    const attachments = regenerate ? [] : [...this.attachments];
    if (search && attachments.length) {new Notice('智能搜索仅发送当前文字，请移除截图或关闭搜索'); return;}
    if (regenerate && (!this.bubbles.includes(regenerate) || !regenerate.activity)) return;
    let transport: Transport;
    try {
      if (!config.model.trim()) throw Error('请先在 AI 设置中填写模型 ID');
      if (attachments.length && !config.imageInput) throw Error('当前模型未启用图片输入，请移除截图或更换支持图片的模型');
      transport = this.transport(config);
    }
    catch (error) {new Notice(error instanceof Error ? error.message : '请先配置 AI'); this.openSettings(); return;}
    this.busy = true; this.abort = new AbortController(); this.status = '正在准备…';
    this.quick = quick; this.dismissNotice();
    if (quick) this.dock?.beginTurn([text, ...attachments.map(item => '📎 ' + item.file.name)].filter(Boolean).join('\n'));
    const page = this.app.workspace?.getActiveFile()?.path;
    this.modal?.renderStatus(); this.dock?.render();
    const started = Date.now(), first = this.bubbles.length, steps = new Set<string>();
    let question: string | undefined, failed = false;
    const receive = (event: ChatEvent) => {
      if (event.kind === 'step') {
        failed = !event.ok;
        steps.add(event.text + (event.ok ? '' : '（未完成）'));
        return;
      }
      if (event.kind === 'status' && (regenerate || search)) steps.add(event.text.replace(/正在|…/g, ''));
      if (event.kind === 'text') {
        question = event.question;
        if (!regenerate && !search) steps.add(question ? '等待补充信息' : '整理回答');
      }
      this.event(event, {seconds: Math.max(1, Math.round((Date.now() - started) / 1000)), steps: [...steps]});
    };
    try {
      const images: ChatImage[] = [];
      for (const item of attachments) images.push(await this.prepare(item, this.abort.signal));
      if (this.abort.signal.aborted || this.stopped) throw Error('已停止');
      if (!regenerate) {
        this.bubbles.push({kind: 'user', text: text + (images.length ? '\n' + images.map(image => `📎 ${image.name}`).join('\n') : '')});
        this.draft = ''; this.modal?.render(); this.dock?.render();
      }
      if (regenerate || search) {
        const prompt = regenerate ? this.bubbles.slice(0, this.bubbles.indexOf(regenerate)).reverse().find(row => row.kind === 'user')?.text : '';
        receive({kind: 'status', text: search ? '正在请求智能搜索…' : '正在重新生成回答（只读）…'});
        const answer = await readOnlyAnswer(transport, this.abort.signal, config.model.trim(),
          regenerate ? {prompt: prompt ?? '', answer: regenerate.text} : {query: text}, thinking);
        receive({kind: 'text', text: answer});
      } else {
        await this.engine.send(text, images, config.model.trim(), transport, this.abort.signal, receive, page, {quick, thinking});
      }
      if (!regenerate) this.releaseAttachments();
    } catch (error) {
      this.bubbles.push({kind: 'error', text: error instanceof Error ? error.message : '处理失败'});
    } finally {
      if (quick && !this.modal && !this.stopped) {
        this.notice = dockResult(this.bubbles.slice(first), question, failed);
        if (this.dock?.finishTurn(this.notice, this.bubbles.at(-1))) this.notice = undefined;
        else if (this.notice.kind === 'success') this.noticeTimer = window.setTimeout(() => this.dismissNotice(), 5500);
      }
      this.busy = false; this.quick = false; this.abort = undefined; this.status = ''; this.modal?.render(); this.dock?.render();
    }
  }
  private event(event: ChatEvent, activity?: Bubble['activity']) {
    if (event.kind === 'status') {this.status = event.text; this.modal?.renderStatus(); return;}
    if (event.kind === 'text') this.bubbles.push({kind: 'assistant', text: event.text, activity});
    if (event.kind === 'record') {
      const {title, path, created, updated, idempotent, trashed, viewChange, database} = event.result;
      if (trashed === true && typeof path === 'string') {
        this.bubbles.push({kind:'record', changed:true, text:'已移入回收站 · ' + (typeof title === 'string' ? title : path)});
      } else if (typeof viewChange === 'string' && typeof database === 'string') {
        this.bubbles.push({kind:'record', changed:true, text:'已' + viewChange, path:database});
      } else if (typeof path === 'string') this.bubbles.push({kind: 'record', path, changed: !!(created || updated) && !idempotent, text: `${idempotent ? '已存在' : created ? '已新建' : updated ? '已更新' : '无需更改'} · ${typeof title === 'string' ? title : path}`});
    }
    this.modal?.renderMessages(true);
  }
}

/** Keep the actual target and decision outside the model's control. */
class ConfirmRecordChange extends Modal {
  private approved = false;
  constructor(controller: RecordingAssistant, private change: ChangePreview, private signal: AbortSignal,
    private resolve: (approved: boolean) => void) {super(controller.app);}
  private abort = () => this.close();
  onOpen() {
    const {database, view, path, label, summary} = this.change;
    this.modalEl.classList.add('bui-ai-confirm');
    this.setTitle(path ? '确认删除这条记录？' : '确认修改表格列？');
    this.contentEl.createEl('p', {text:summary, cls:'bui-ai-change-title'});
    this.contentEl.createEl('p', {text:database + ' · ' + view, cls:'bui-ai-hint'});
    if (path) this.contentEl.createEl('code', {text:path});
    this.contentEl.createEl('p', {text:path
      ? '整篇笔记将移入当前仓库的 .trash，其他视图也将不再显示它。已有的引用和附件会保留。'
      : '仅调整当前视图的显示列。已有的笔记、属性值和其他视图都会保留。'});
    const buttons = this.contentEl.createDiv({cls:'bui-ai-confirm-buttons'});
    const cancel = buttons.createEl('button', {text:'取消'});
    cancel.addEventListener('click', () => this.close());
    const confirm = buttons.createEl('button', {text:label, cls:path ? 'mod-warning' : 'mod-cta'});
    confirm.addEventListener('click', () => {
      if (this.signal.aborted || !this.modalEl.isConnected) return;
      this.approved = true; this.close();
    });
    this.signal.addEventListener('abort', this.abort, {once:true});
    cancel.focus();
  }
  onClose() {
    this.signal.removeEventListener('abort', this.abort);
    this.resolve(this.approved && !this.signal.aborted);
    this.contentEl.empty();
  }
}

class AssistantSettings extends Modal {
  private stopFitting?: () => void;
  private verification?: AbortController;
  constructor(private controller: RecordingAssistant) {super(controller.app);}
  onOpen() {
    // The manifest and the executable can reach a phone at different times.
    this.setTitle('AI 记录设置 · ' + runningVersion);
    this.modalEl.classList.add('bui-ai-settings');
    const manifestVersion = this.controller.plugin.manifest?.version;
    if (manifestVersion && manifestVersion !== runningVersion) {
      this.contentEl.createEl('p', {cls: 'mod-warning', text:
        `插件文件版本不一致。正在运行 ${runningVersion}，配置清单为 ${manifestVersion}。请等待同步完成，保留草稿后重新加载插件。`});
    }
    const config = this.controller.config;
    this.contentEl.createEl('p', {text: '支持 OpenAI、DeepSeek 和其他兼容 Chat Completions 的服务。模型必须支持工具调用；记录截图还需支持图片输入。发送时，消息、截图和所需的数据库内容会交给所选服务。'});
    let endpointInput: TextComponent, modelInput: TextComponent, secretInput: TextComponent, keyInput: TextComponent, imageToggle: ToggleComponent;
    const modelHint = () => /^https:\/\/api\.openai\.com(?:\/|$)/i.test(endpointInput.inputEl.value.trim())
      ? '例如 gpt-5.4-mini' : '服务商提供的模型 ID';
    new Setting(this.contentEl).setName('快速填写').setDesc('预设仅填写下面的配置，地址和模型都可继续修改。更换服务或模型后，会重置对话上下文。')
      .addDropdown(dropdown => dropdown.addOption('custom', '自定义 / 保持当前').addOption('openai', 'OpenAI').addOption('deepseek', 'DeepSeek').setValue('custom').onChange(value => {
        if (value !== 'openai' && value !== 'deepseek') return;
        const preset = assistantPreset(value);
        keyInput.setValue('');
        endpointInput.setValue(preset.endpoint); modelInput.setPlaceholder(modelHint()).setValue(preset.model);
        secretInput.setValue(preset.secretId); imageToggle.setValue(preset.imageInput);
        refreshKeyStatus();
      }));
    new Setting(this.contentEl).setName('API 地址').setDesc('填写服务商的基础地址或完整的 /chat/completions 地址。选用预设时可保留原值。')
      .addText(text => {endpointInput = text; text.setValue(config.endpoint).onChange(() => {modelInput.setPlaceholder(modelHint()); resetFeedback();});});
    new Setting(this.contentEl).setName('模型').setDesc('填写账号可用、支持工具调用的模型 ID。可以先保存密钥，发送前再填写模型。')
      .addText(text => {modelInput = text; text.setPlaceholder(modelHint()).setValue(config.model).onChange(() => resetFeedback());});
    new Setting(this.contentEl).setName('图片输入').setDesc('需要识别截图且模型支持图片时开启。只记文字可以关闭。')
      .addToggle(toggle => {imageToggle = toggle; toggle.setValue(config.imageInput);});
    new Setting(this.contentEl).setName('密钥名称').setDesc('这是 Obsidian 查找密钥用的别名。建议保留默认值，密钥本身请粘贴到下一栏。')
      .addText(text => {secretInput = text; text.setValue(config.secretId).onChange(() => refreshKeyStatus());});
    const keySetting = new Setting(this.contentEl).setName('API 密钥').setDesc('已保存的密钥不会显示原文。「验证密钥」只向所填地址请求模型列表，不发送笔记或对话。')
      .addText(text => {keyInput = text; text.inputEl.type = 'password'; text.inputEl.autocomplete = 'off'; text.onChange(() => refreshKeyStatus());});
    const keyStatus = keySetting.nameEl.createSpan({cls: 'bui-ai-key-state', attr: {role: 'status'}});
    const feedback = this.contentEl.createDiv({cls: 'bui-ai-key-feedback', attr: {role: 'status'}});
    const resetFeedback = () => {
      this.verification?.abort();
      feedback.textContent = '';
      feedback.classList.remove('bui-ai-error');
    };
    const showFeedback = (message: string) => {
      feedback.textContent = message;
      if (!Platform.isPhone) return;
      // The sheet itself does not resize when a result pushes the actions down.
      const area = this.contentEl.getBoundingClientRect();
      const save = this.contentEl.querySelector('button.mod-cta')?.getBoundingClientRect();
      if (save && save.bottom > area.bottom && feedback.getBoundingClientRect().top < area.bottom) {
        this.contentEl.scrollTop += save.bottom - area.bottom + 12;
      }
    };
    const showError = (reason: unknown) => {
      feedback.classList.add('bui-ai-error');
      const message = reason instanceof Error ? reason.message : '操作失败，请重试';
      showFeedback(message);
      new Notice(message);
    };
    const refreshKeyStatus = () => {
      // Check the name only. Never populate the password field with a stored key or a mask.
      let saved: boolean | undefined;
      try {saved = this.app.secretStorage.listSecrets().includes(secretInput.inputEl.value.trim());}
      catch {saved = undefined;}
      const pending = !!keyInput.inputEl.value.trim();
      keyStatus.textContent = pending ? '待保存' : saved === undefined ? '无法查询' : saved ? '本机已保存' : '本机未保存';
      keyStatus.classList.toggle('is-saved', !!saved && !pending);
      keyInput.setPlaceholder(saved ? '已保存，留空沿用' : '粘贴 API 密钥');
      resetFeedback();
    };
    refreshKeyStatus();
    // iOS paste and autofill can update the native field before an input event.
    const readForm = (): AssistantConfig => ({
      endpoint: endpointInput.inputEl.value.trim(), model: modelInput.inputEl.value.trim(),
      secretId: secretInput.inputEl.value.trim(), imageInput: imageToggle.getValue(),
    });
    const actions = new Setting(this.contentEl).setClass('bui-ai-key-actions');
    actions.addButton(button => button.setButtonText('验证密钥').onClick(async () => {
      resetFeedback();
      const verification = this.verification = new AbortController();
      button.setDisabled(true);
      button.setButtonText('验证中…');
      try {
        const result = await this.controller.verifyKey(readForm(), keyInput.inputEl.value, verification.signal);
        if (!verification.signal.aborted) showFeedback(result);
      } catch (reason) {
        if (!verification.signal.aborted) showError(reason);
      } finally {
        if (this.verification === verification) {
          this.verification = undefined;
          button.setButtonText('验证密钥').setDisabled(false);
        }
      }
    }));
    actions.addButton(button => button.setButtonText('保存').setCta().onClick(async () => {
      resetFeedback();
      button.setDisabled(true);
      const next = readForm();
      const key = keyInput.inputEl.value.trim();
      try {
        await this.controller.saveConfig(next, key);
        keyInput.setValue('');
        this.close();
        const message = key ? 'API 密钥已保存到本机' : 'AI 配置已保存';
        new Notice(next.model ? message : message + '，发送前请填写模型 ID');
      } catch (reason) {showError(reason);}
      finally {button.setDisabled(false);}
    }));
    if (Platform.isPhone) this.stopFitting = fitAssistantSettings(this.contentEl);
  }
  onClose() {this.verification?.abort(); this.stopFitting?.(); this.contentEl.empty(); this.controller.settingsClosed();}
}
class AssistantModal extends Modal {
  input?: HTMLTextAreaElement;
  private composing = false;
  private messages!: HTMLElement;
  private renderedCount = 0;
  private phone?: PhoneChat;
  private releaseSelection?: () => void;
  private attachmentList!: HTMLElement;
  private status!: HTMLElement;
  private sendButton!: HTMLButtonElement;
  private attachButton!: HTMLButtonElement;
  private clearButton!: HTMLButtonElement;
  constructor(private controller: RecordingAssistant) {super(controller.app);}
  onOpen() {
    this.modalEl.classList.add('bui-ai-modal'); this.setTitle('AI 记录');
    if (Platform.isPhone) {
      // Recent Obsidian builds use the generic header control for the close icon.
      const close = this.modalEl.querySelector<HTMLElement>(':scope > .modal-close-button, :scope > .modal-header-button:not(.mod-start)') ??
        this.modalEl.createEl('button', {cls: 'modal-close-button bui-ai-back', attr: {type: 'button'}});
      close.setAttribute('aria-label', '返回页面');
      close.replaceChildren();
      setIcon(close, 'chevron-left');
      const back = () => {
        // Commit a pending IME candidate before the modal detaches its textarea.
        this.input?.blur();
        if (this.input && !this.controller.state.busy) this.controller.setDraft(this.input.value);
        this.close();
      };
      supportPhoneNavigation(close, back);
      if (close.classList.contains('bui-ai-back')) close.addEventListener('click', back);
      this.phone = new PhoneChat(this.controller, this.contentEl);
    }
    const toolbar = this.contentEl.createDiv({cls: 'bui-ai-toolbar'});
    this.clearButton = this.phone?.header(toolbar) ?? this.button(toolbar, '新对话', 'message-square-plus', () => this.controller.clear());
    if (!this.phone) this.button(toolbar, 'AI 设置', 'settings', () => this.controller.openSettings());
    this.messages = this.contentEl.createDiv({cls: 'bui-ai-messages', attr: {role: 'log', 'aria-label': '对话记录'}});
    if (this.phone) this.releaseSelection = containMessageSelection(this.messages);
    this.status = this.contentEl.createDiv({cls: 'bui-ai-status', attr: {role: 'status', 'aria-live': 'polite'}});
    this.attachmentList = this.contentEl.createDiv({cls: 'bui-ai-attachments'});
    const compose = this.contentEl.createDiv({cls: 'bui-ai-compose'});
    this.input = compose.createEl('textarea', {attr: {rows: Platform.isPhone ? '1' : '3', placeholder: this.phone ? '发消息或按住语音键说话' : '想记录或更新什么？', 'aria-label': '消息'}});
    const updateDraft = () => {
      if (!this.input) return;
      if (!this.composing) this.controller.setDraft(this.input.value);
      this.updateComposer();
    };
    this.input.addEventListener('compositionstart', () => {this.composing = true;});
    this.input.addEventListener('compositionend', () => {this.composing = false; updateDraft();});
    this.input.addEventListener('input', updateDraft);
    this.input.addEventListener('keydown', event => {if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !isImeKey(event) && !this.composing) {event.preventDefault(); void this.controller.send();}});
    this.input.addEventListener('paste', event => {const files = Array.from(event.clipboardData?.files ?? []); if (files.length) {event.preventDefault(); this.controller.addFiles(files);}});
    const actions = compose.createDiv({cls: 'bui-ai-actions'}), picker = actions.createEl('input', {attr: {type: 'file', accept: 'image/*', multiple: ''}});
    picker.hidden = true;
    picker.addEventListener('change', () => {this.controller.addFiles(Array.from(picker.files ?? [])); picker.value = '';});
    this.phone?.composer(actions, this.input);
    this.attachButton = this.button(actions, '添加截图', this.phone ? 'circle-plus' : 'image-plus', () => picker.click());
    this.attachButton.classList.add('bui-ai-plus');
    this.sendButton = this.button(actions, '发送', 'arrow-up', () => {if (this.controller.state.busy) this.controller.cancel(); else if (!this.composing) void this.controller.send();});
    this.sendButton.classList.add('mod-cta'); this.render();
  }
  private button(parent: HTMLElement, label: string, icon: string, run: () => void) {
    const button = parent.createEl('button', {attr: {'aria-label': label}}); setIcon(button.createSpan(), icon); button.createSpan({text: label}); button.addEventListener('click', run); return button;
  }
  private updateComposer() {
    if (!this.input || !Platform.isPhone) return;
    const {busy, attachments} = this.controller.state;
    const hasText = !!this.input.value.trim();
    this.sendButton.disabled = !busy && !hasText && !attachments.length;
    this.clearButton.disabled = busy || (!hasText && !attachments.length && !this.controller.state.bubbles.length);
    this.phone?.updateVoice();
    this.messages.classList.toggle('has-draft', !!this.input.value || busy);
    sizePhoneDraft(this.input);
  }
  render() {
    if (!this.input) return;
    const {draft} = this.controller.state;
    if (!this.composing && this.input.value !== draft) this.input.value = draft;
    this.renderMessages(); this.renderAttachments(); this.renderStatus();
  }
  renderMessages(fresh = false) {
    if (!this.messages) return;
    const {bubbles} = this.controller.state;
    // A session only appends messages until the user starts a new chat.
    // Preserve existing links and avoid re-announcing prior log entries.
    if (this.renderedCount === bubbles.length && this.messages.childElementCount) return;
    if (!this.renderedCount || !bubbles.length) this.messages.empty();
    if (!bubbles.length) {
      this.renderedCount = 0;
      if (Platform.isPhone) {
        const intro = this.messages.createDiv({cls: 'bui-ai-intro'});
        intro.createEl('h2', {text: '想从哪里开始？'});
        const prompts = intro.createDiv({cls: 'bui-ai-prompts'});
        for (const [label, icon, draft] of [
          ['新建任务', 'list-plus', '帮我新建一条任务，内容是'],
          ['记录灵感', 'lightbulb', '帮我记下这个想法：'],
          ['更新进度', 'list-checks', '帮我更新这项任务的进度：'],
        ]) {
          this.button(prompts, label, icon, () => {
            if (!this.input || this.input.value || this.controller.state.busy) return;
            this.input.value = draft;
            this.controller.setDraft(draft);
            this.updateComposer();
            this.input.focus();
          });
        }
        intro.createEl('p', {cls: 'bui-ai-hint', text: '首次使用请先配置 AI。对话仅在本次运行中保留，已写入的笔记和附件会保存到库里。'});
        const preview = intro.createEl('details', {cls: 'bui-ai-format-check'});
        preview.createEl('summary', {text: '预览回复格式'});
        preview.addEventListener('toggle', () => {
          if (!preview.open || preview.childElementCount > 1) return;
          const body = preview.createDiv({cls: 'bui-ai-assistant bui-ai-answer'});
          const example = '已找到 **1 条记录**，位于 `收集箱` 视图。\n\n- [设计灵感](obsidian://open?file=%E8%AE%BE%E8%AE%A1%E7%81%B5%E6%84%9F.md)\n\n1. 查看记录\n2. 更新内容';
          renderAssistantMarkdown(body, example, this.controller.app.vault.getName(), () => new Notice('这是离线排版示例，不会打开或修改任何笔记。'));
        });
        return;
      }
      this.messages.createEl('p', {cls: 'bui-ai-welcome', text: '用一句话新建或更新记录，也可以附上截图。\n试试「把这张图存进灵感库，标题用海报配色」。'});
      this.messages.createEl('p', {cls: 'bui-ai-hint', text: '首次使用请填写 AI 设置。聊天暂存于本次插件运行期间，已写入的页面和附件会保留。'});
      return;
    }
    for (const bubble of bubbles.slice(this.renderedCount)) {
      const sent = this.phone && bubble.kind === 'user';
      const group = sent ? this.messages.createDiv({cls:'bui-ai-sent'}) : this.messages;
      const row = group.createDiv({cls: `bui-ai-bubble bui-ai-${bubble.kind}`});
      if (sent) {
        row.classList.add('bui-ai-selectable');
        messageCopyButton(group, bubble.text, '复制我的消息');
      }
      if (bubble.path) {
        const link = row.createEl('a', {text: bubble.text, href: `obsidian://open?vault=${encodeURIComponent(this.app.vault.getName())}&file=${encodeURIComponent(bubble.path)}`});
        link.addEventListener('click', event => {event.preventDefault(); this.close(); void this.app.workspace.openLinkText(bubble.path!, '', false);});
      } else if (bubble.kind === 'assistant') {
        const body = this.phone ? row.createDiv({cls: 'bui-ai-answer bui-ai-selectable'}) : row;
        renderAssistantMarkdown(body, bubble.text, this.controller.app.vault.getName(), path => {
          const file = this.app.metadataCache.getFirstLinkpathDest(path.split('#')[0], '');
          if (!file) {new Notice('当前库中未找到这条笔记'); return;}
          this.close();
          void this.app.workspace.openLinkText(path, '', false);
        });
        this.phone?.response(row, bubble, body, fresh);
      } else row.textContent = bubble.text;
    }
    this.renderedCount = bubbles.length;
    if (this.phone && this.controller.state.busy) this.messages.append(this.status);
    this.messages.scrollTop = this.messages.scrollHeight;
  }
  renderAttachments() {
    if (!this.attachmentList) return;
    this.attachmentList.empty();
    for (const item of this.controller.state.attachments) {
      const chip = this.attachmentList.createDiv({cls: 'bui-ai-attachment'});
      chip.createEl('img', {attr: {src: item.preview, alt: item.file.name}});
      const remove = this.button(chip, `移除 ${item.file.name}`, 'x', () => this.controller.removeAttachment(item)); remove.disabled = this.controller.state.busy;
    }
    this.updateComposer();
  }
  renderStatus() {
    if (!this.status) return;
    const {busy, status} = this.controller.state;
    this.status.textContent = status || (!this.phone && !this.controller.config.imageInput ? '当前配置仅接收文字，可在 AI 设置中启用图片输入。' : '');
    if (this.phone) {
      if (!busy) this.status.remove();
      else if (this.status !== this.messages.lastElementChild) {
        this.messages.append(this.status);
        this.messages.scrollTop = this.messages.scrollHeight;
      }
    }
    this.input!.disabled = busy; this.attachButton.disabled = busy || !this.controller.config.imageInput; this.clearButton.disabled = busy;
    const label = busy ? '停止' : '发送';
    if (this.sendButton.getAttribute('aria-label') !== label) {
      this.sendButton.setAttribute('aria-label', label);
      setIcon(this.sendButton.firstElementChild as HTMLElement, busy ? 'square' : 'arrow-up');
      this.sendButton.lastElementChild!.textContent = label;
    }
    this.updateComposer(); this.phone?.update();
  }
  onClose() {this.releaseSelection?.(); this.phone?.destroy(); this.controller.closed(); this.contentEl.empty(); this.input = undefined;}
}
