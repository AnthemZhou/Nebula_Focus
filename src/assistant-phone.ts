import {Notice, setIcon} from 'obsidian';
import type {RecordingAssistant} from './assistant';
import type {Bubble} from './assistant-turn';
import {copyMessage, messageCopyButton} from './assistant-selection';

function label(button: HTMLElement, text: string, icon: string) {
  button.setAttribute('aria-label', text);
  button.title = text; setIcon(button, icon);
}

function action(parent: HTMLElement, text: string, icon: string, run: () => void) {
  const button = parent.createEl('button', {attr: {type: 'button'}});
  label(button, text, icon);
  button.addEventListener('click', run);
  return button;
}

type Recognition = {
  lang: string;
  onresult: (event: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void;
  onend: () => void;
  onerror: () => void;
  start(): void; stop(): void; abort(): void;
};
type RecognitionAPI = new () => Recognition;

/** Scope voice input, speech and feedback to this sheet. No analytics or polling. */
export class PhoneChat {
  private speaking?: HTMLButtonElement;
  private listening?: Recognition;
  private reader!: HTMLButtonElement;
  private title!: HTMLButtonElement;
  private voice!: HTMLButtonElement;
  private thinking!: HTMLButtonElement;
  private search!: HTMLButtonElement;
  private tools!: HTMLElement;
  private mode!: HTMLElement;
  private input!: HTMLTextAreaElement;
  private get win() {return this.content.ownerDocument.defaultView!;}
  constructor(private controller: RecordingAssistant, private content: HTMLElement) {}

  header(toolbar: HTMLElement) {
    this.title = action(toolbar, 'AI 设置', 'chevron-down', () => this.controller.openSettings());
    this.title.className = 'bui-ai-chat-title';
    const caption = this.title.createSpan();
    this.title.prepend(caption);
    const pill = toolbar.createDiv({cls: 'bui-ai-session'});
    this.reader = action(pill, '自动朗读', 'volume-x', () => {
      if (!this.win.speechSynthesis) {new Notice('当前系统不支持朗读'); return;}
      this.controller.autoRead = !this.controller.autoRead;
      if (!this.controller.autoRead) this.stopReading();
      this.updateReader();
    });
    this.updateReader();
    return action(pill, '新对话', 'message-circle-plus', () => {
      this.stopReading(); this.stopVoice(); this.controller.clear();
    });
  }
  private updateReader() {
    const on = this.controller.autoRead;
    this.reader.setAttribute('aria-pressed', String(on));
    label(this.reader, on ? '关闭自动朗读' : '开启自动朗读', on ? 'volume-2' : 'volume-x');
  }
  private updateTitle() {
    const first = this.controller.state.bubbles.find(row => row.kind === 'user');
    const text = first?.text.trim().split('\n')[0] || 'AI 记录';
    if (this.title.firstElementChild!.textContent !== text) this.title.firstElementChild!.textContent = text;
  }
  composer(actions: HTMLElement, input: HTMLTextAreaElement) {
    this.input = input;
    const toggle = (name: 'thinking' | 'search', text: string, icon: string) => {
      const button = action(actions, text, icon, () => {
        if (!this.controller.features[name]) {
          new Notice(name === 'search' ? '智能搜索需要 DeepSeek 官方 deepseek-flash 模型' : '此接口使用服务商默认的思考设置'); return;
        }
        this.controller[name] = !this.controller[name]; this.update();
      });
      button.className = 'bui-ai-mode'; button.createSpan({text});
      return button;
    };
    this.thinking = toggle('thinking', '深度思考', 'atom');
    this.search = toggle('search', '智能搜索', 'globe');
    this.tools = actions;
    this.mode = this.content.createDiv({cls: 'bui-ai-footer'});
    this.voice = action(actions, '语音输入', 'audio-lines', () => this.dictate());
    this.voice.className = 'bui-ai-voice';
    // A quick tap toggles dictation. A longer press stops on release.
    // Keep long-press selection and paste on the textarea native.
    let down: number | undefined, suppressClick = false;
    this.voice.addEventListener('pointerdown', event => {
      suppressClick = false;
      if (this.listening || event.button !== 0 || !event.isPrimary) return;
      try {this.voice.setPointerCapture?.(event.pointerId);} catch {return;}
      down = event.timeStamp;
      this.dictate();
    });
    this.voice.addEventListener('pointerup', event => {
      if (down === undefined) return;
      if (event.timeStamp - down >= 350) this.listening?.stop();
      down = undefined; suppressClick = true;
    });
    this.voice.addEventListener('pointercancel', () => {down = undefined; this.stopVoice();});
    this.voice.addEventListener('click', event => {
      if (suppressClick && event.detail) event.stopImmediatePropagation();
      suppressClick = false;
    }, true);
  }
  update() {
    const {busy} = this.controller.state;
    const features = this.controller.features;
    this.thinking.setAttribute('aria-pressed', String(features.thinking && this.controller.thinking));
    const search = features.search && this.controller.search;
    this.search.setAttribute('aria-pressed', String(search));
    this.mode.classList.toggle('is-search', search);
    this.mode.textContent = search ? '联网仅发送本次文字，不读取或写入笔记' : '回答由 AI 生成，仅供参考';
    this.thinking.disabled = this.search.disabled = busy;
    this.updateVoice();
    this.content.querySelectorAll<HTMLButtonElement>('.bui-ai-retry').forEach(button => {button.disabled = busy;});
    this.updateTitle();
    if (busy) this.stopVoice();
  }
  updateVoice() {
    const {busy, attachments} = this.controller.state;
    this.tools.classList.toggle('show-voice', !busy && !attachments.length && !this.input.value.trim());
  }
  private dictate() {
    if (this.listening) {this.listening.stop(); return;}
    const win = this.win as Window & {SpeechRecognition?: RecognitionAPI; webkitSpeechRecognition?: RecognitionAPI};
    const API = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    const fallback = () => {this.input.focus(); new Notice('请使用系统键盘的麦克风听写');};
    if (!API) {fallback(); return;}
    try {
      this.stopReading();
      const mic = this.listening = new API();
      mic.lang = 'zh-CN';
      mic.onresult = event => {
        if (this.listening !== mic || this.controller.state.busy) return;
        this.input.value += Array.from(event.results, result => result[0].transcript).join('');
        this.input.dispatchEvent(new this.win.Event('input', {bubbles: true}));
      };
      mic.onend = () => {if (this.listening === mic) this.stopVoice();};
      mic.onerror = () => {if (this.listening === mic) {this.stopVoice(); fallback();}};
      label(this.voice, '结束听写', 'square'); mic.start();
    } catch {this.stopVoice(); fallback();}
  }
  private stopVoice() {
    const mic = this.listening;
    this.listening = undefined;
    if (mic) {
      try {mic.abort();} catch { /* The host may already have stopped recording. */ }
      label(this.voice, '语音输入', 'audio-lines');
    }
  }
  private stopReading() {
    if (!this.speaking) return;
    label(this.speaking, '朗读', 'volume-2'); this.speaking = undefined;
    this.win.speechSynthesis.cancel();
  }
  private read(button: HTMLButtonElement, text: string) {
    const same = this.speaking === button;
    this.stopReading();
    if (same) return;
    if (!this.win.speechSynthesis || !this.win.SpeechSynthesisUtterance) {new Notice('当前系统不支持朗读'); return;}
    const speech = new this.win.SpeechSynthesisUtterance(text);
    speech.lang = 'zh-CN';
    this.speaking = button; label(button, '停止朗读', 'square');
    speech.onend = speech.onerror = () => {
      if (this.speaking === button) {this.speaking = undefined; label(button, '朗读', 'volume-2');}
    };
    this.win.speechSynthesis.speak(speech);
  }
  private async share(text: string) {
    if (!this.win.navigator.share) {await copyMessage(this.content.ownerDocument, text); return;}
    try {await this.win.navigator.share({text});}
    catch (error) {if ((error as Error).name !== 'AbortError') new Notice('分享失败，可复制回答后分享');}
  }
  private async save(bubble: Bubble, button: HTMLButtonElement) {
    const app = this.controller.app;
    button.disabled = true;
    try {
      if (bubble.savedPath) {
        await app.workspace.openLinkText(bubble.savedPath, '', false);
        this.controller.closeChat();
        return;
      }
      const parent = app.fileManager.getNewFileParent(app.workspace.getActiveFile()?.path ?? '');
      const name = 'AI 回复 ' + new Date().toISOString().replace(/[:.]/g, '-');
      const path = (parent.isRoot() ? '' : parent.path + '/') + name + '.md';
      // A fixed heading keeps generated YAML out of frontmatter.
      const note = await app.vault.create(path, '# AI 回复\n\n' + bubble.text + '\n');
      bubble.savedPath = note.path; label(button, '打开已保存的笔记', 'file-check');
      new Notice('回答已保存为新笔记');
    } catch {new Notice('无法保存或打开笔记，请检查仓库');}
    finally {button.disabled = false;}
  }
  response(row: HTMLElement, bubble: Bubble, body: HTMLElement, fresh: boolean) {
    const {activity} = bubble;
    if (activity) {
      const details = row.createEl('details', {cls: 'bui-ai-activity'});
      row.prepend(details);
      const summary = details.createEl('summary', {text: `已处理（用时 ${activity.seconds} 秒）`});
      setIcon(summary.createSpan(), 'chevron-right');
      for (const step of activity.steps) details.createDiv({text: step});
    }
    const bar = row.createDiv({cls: 'bui-ai-response-tools', attr: {role: 'group', 'aria-label': '回答操作'}});
    messageCopyButton(bar, bubble.text, '复制');
    const vote = (value: 'up' | 'down') => {
      bubble.vote = bubble.vote === value ? undefined : value;
      sync();
    };
    const up = action(bar, '有帮助', 'thumbs-up', () => vote('up'));
    const down = action(bar, '没帮助', 'thumbs-down', () => vote('down'));
    function sync() {
      up.setAttribute('aria-pressed', String(bubble.vote === 'up'));
      down.setAttribute('aria-pressed', String(bubble.vote === 'down'));
    }
    sync();
    const read = action(bar, '朗读', 'volume-2', () => this.read(read, body.innerText));
    action(bar, '分享', 'forward', () => void this.share(bubble.text));
    const save = action(bar, bubble.savedPath ? '打开已保存的笔记' : '保存回答到新笔记',
      bubble.savedPath ? 'file-check' : 'database', () => void this.save(bubble, save));
    if (activity) {
      const retry = action(bar, '重新生成回答，不重复执行', 'rotate-cw', () => {
        this.stopReading(); void this.controller.send('chat', bubble);
      });
      retry.className = 'bui-ai-retry';
    }
    if (fresh && this.controller.autoRead) this.read(read, body.innerText);
  }
  destroy() {this.stopVoice(); this.stopReading();}
}
