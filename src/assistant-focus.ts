import {setIcon} from 'obsidian';
import {renderAssistantMarkdown} from './assistant-markdown';
import {containMessageSelection, messageCopyButton} from './assistant-selection';
import type {Bubble, DockNotice} from './assistant-turn';

/** A short, page-local transcript. The dock and its active keyboard stay in
 * place, and the full conversation remains owned by RecordingAssistant. */
export class QuickConversation {
  private layer: HTMLElement;
  private log: HTMLElement;
  private pending?: HTMLElement;
  private observer?: ResizeObserver;
  private releaseSelection: () => void;
  private doc: Document;
  readonly closeButton: HTMLButtonElement;

  constructor(surface: HTMLElement, private vault: string, private openNote: (path:string) => void,
    private exit: () => void) {
    const doc = this.doc = surface.ownerDocument;
    this.layer = doc.createElement('section');
    this.layer.className = 'bui-ai-focus';
    this.layer.setAttribute('aria-label', '快捷对话');
    const close = this.closeButton = doc.createElement('button');
    close.type = 'button'; close.className = 'bui-ai-focus-close';
    close.setAttribute('aria-label', '退出对话，返回页面');
    setIcon(close,'x');
    close.addEventListener('click', exit);
    this.log = doc.createElement('div');
    this.log.className = 'bui-ai-focus-log';
    this.log.setAttribute('role','log');
    this.log.addEventListener('click', event => {
      const target = event.target as Element;
      if (!target.closest('button, a') && target.closest('[data-kind="question"]') && !doc.getSelection()?.toString()) {
        surface.querySelector('textarea')?.focus();
      }
    });
    this.releaseSelection = containMessageSelection(this.log);
    this.layer.append(close, this.log);
    surface.before(this.layer);
    doc.addEventListener('keydown', this.key);
    const measure = () => {
      this.layer.style.setProperty('--bui-dock-size', surface.offsetHeight + 'px');
      if (surface.contains(doc.activeElement) && !doc.getSelection()?.toString()) this.log.scrollTop = this.log.scrollHeight;
    };
    measure();
    const Observer = doc.defaultView?.ResizeObserver;
    if (Observer) {
      this.observer = new Observer(measure);
      this.observer.observe(surface);
      this.observer.observe(this.log);
    }
  }
  private key = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.isComposing && !this.doc.querySelector('.modal-container, .bui-ai-dock-menu')) {
      event.preventDefault();
      this.exit();
    }
  };
  begin(text: string) {
    const group = this.doc.createElement('div');
    group.className = 'bui-ai-sent';
    const bubble = this.doc.createElement('div');
    bubble.className = 'bui-ai-bubble bui-ai-user bui-ai-selectable';
    bubble.textContent = text;
    group.append(bubble);
    messageCopyButton(group, text, '复制我的消息');
    const waiting = this.pending = this.doc.createElement('div');
    waiting.className = 'bui-ai-status';
    waiting.setAttribute('role','status');
    waiting.textContent = '正在处理…';
    this.log.append(group, waiting);
    this.log.scrollTop = this.log.scrollHeight;
  }
  finish(notice: DockNotice, last?: Bubble) {
    const row = this.pending;
    if (!row) return;
    this.pending = undefined;
    row.replaceChildren();
    row.className = 'bui-ai-focus-reply';
    row.dataset.kind = notice.kind;
    const body = this.doc.createElement('div');
    body.className = 'bui-ai-assistant bui-ai-answer bui-ai-selectable';
    row.append(body);
    let text = notice.text;
    if (notice.kind === 'reply' && last?.kind === 'assistant') {
      // Show the short answer. Leave detailed steps in the full chat.
      text = last.text.trim().split(/\n\s*\n/)[0];
      renderAssistantMarkdown(body, text, this.vault, this.openNote);
    } else if (notice.kind === 'success' && notice.path) {
      const link = this.doc.createElement('a');
      link.textContent = text; link.href = '#';
      link.addEventListener('click', event => {event.preventDefault(); this.openNote(notice.path!);});
      body.append(link);
    } else body.textContent = text;
    messageCopyButton(row, text, '复制回复');
    this.log.scrollTop = this.log.scrollHeight;
  }
  destroy() {
    this.observer?.disconnect();
    this.doc.removeEventListener('keydown', this.key);
    this.releaseSelection();
    this.layer.remove();
  }
}
