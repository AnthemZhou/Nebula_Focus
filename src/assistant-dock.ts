import {isImeKey} from './ime-key';
import {setIcon} from 'obsidian';
import type {Bubble, DockNotice} from './assistant-turn';
import {QuickConversation} from './assistant-focus';
import type {RecordingAssistant} from './assistant';

/** On iOS, dismissing the keyboard can consume click. Handle a stationary
 * release for chat navigation only. Leave submission and pickers on click. */
export function supportPhoneNavigation(button: HTMLElement, navigate: () => void) {
  button.classList.add('bui-ai-navigation');
  let press: {id: number; x: number; y: number; at: number} | undefined;
  let skipClick = false;
  const moved = (event: PointerEvent) => press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10;
  button.addEventListener('pointerdown', event => {
    skipClick = event.button === 0 && event.isPrimary !== false;
    press = skipClick ? {id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp} : undefined;
    if (!press) return;
    // Keep a tap on the icon attached to the button even if WebKit loses
    // focus or replaces an SVG path between press and release.
    if (button.hasPointerCapture && !button.hasPointerCapture(event.pointerId)) {
      try {button.setPointerCapture(event.pointerId);} catch { /* Pointer already released. */ }
    }
    if (event.pointerType === 'touch') event.preventDefault();
  }, true);
  button.addEventListener('pointermove', event => {if (moved(event)) press = undefined;}, true);
  button.addEventListener('pointercancel', () => {press = undefined;}, true);
  button.addEventListener('pointerup', event => {
    const tap = press && press.id === event.pointerId && !moved(event) && event.timeStamp - press.at < 600;
    press = undefined;
    if (tap && button.isConnected) {
      event.stopPropagation();
      navigate();
    }
  }, true);
  button.addEventListener('click', event => {
    // Keyboard and accessibility activation do not have a pointer sequence.
    if (skipClick && event.detail > 0) {event.preventDefault(); event.stopImmediatePropagation();}
    skipClick = false;
  }, true);
}

/** Older phone webviews need an explicit height. Keep the real textarea
 * mounted and let CSS cap its growth when the keyboard is showing. */
export function sizePhoneDraft(input: HTMLTextAreaElement) {
  if (input.ownerDocument.defaultView?.CSS?.supports('field-sizing', 'content')) return;
  const scroll = input.scrollTop;
  input.style.removeProperty('--bui-draft-height');
  if (input.value) {
    input.style.setProperty('--bui-draft-height', `${input.scrollHeight}px`);
    input.scrollTop = scroll;
  }
}

/** The page owns the swipe animation. The native navbar is only a source of
 * controls: it can animate separately and detach while the keyboard is up. */
export class MobileAssistantDock {
  private surface: HTMLElement;
  private motionObserver?: MutationObserver;
  private onPage = false;
  private root: HTMLElement;
  private input: HTMLTextAreaElement;
  private prompt: HTMLElement;
  private visibleNotice?: DockNotice;
  private focus?: QuickConversation;
  private previews: HTMLElement;
  private chatButton: HTMLButtonElement;
  private sendButton: HTMLButtonElement;
  private addButton: HTMLButtonElement;
  private picker: HTMLInputElement;
  private composing = false;
  private closeMenu?: () => void;
  constructor(public host: HTMLElement, private controller: RecordingAssistant) {
    const doc = host.ownerDocument;
    this.surface = doc.createElement('div'); this.surface.className = 'bui-ai-dock-host';
    this.prompt = doc.createElement('div'); this.prompt.className = 'bui-ai-quick'; this.prompt.setAttribute('role', 'status');
    this.previews = doc.createElement('div'); this.previews.className = 'bui-ai-attachments';
    this.surface.append(this.prompt, this.previews);
    this.root = doc.createElement('div'); this.root.className = 'bui-ai-dock';
    this.root.setAttribute('role', 'group'); this.root.setAttribute('aria-label', 'AI 对话');
    const button = (label: string, icon: string, action: () => void) => {
      const el = doc.createElement('button'); el.type = 'button'; el.setAttribute('aria-label', label);
      setIcon(el, icon); el.addEventListener('click', event => {event.preventDefault(); event.stopPropagation(); action();});
      this.root.append(el); return el;
    };
    this.addButton = button('附件与页面操作', 'plus', () => this.menu());
    this.input = doc.createElement('textarea'); this.input.rows = 1; this.input.placeholder = '询问 AI…';
    this.input.setAttribute('aria-label', '向 AI 发送消息');
    this.input.addEventListener('input', () => {
      sizePhoneDraft(this.input);
      if (!this.composing) controller.setDraft(this.input.value);
    });
    this.input.addEventListener('compositionstart', () => {this.composing = true;});
    this.input.addEventListener('compositionend', () => {this.composing = false; controller.setDraft(this.input.value);});
    this.input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !isImeKey(event) && !this.composing) {
        event.preventDefault(); this.submit();
      }
    });
    this.input.addEventListener('paste', event => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length && controller.config.imageInput) {event.preventDefault(); controller.addFiles(files);}
    });
    this.root.append(this.input);
    const openChat = () => {
      this.input.blur();
      controller.setDraft(this.input.value);
      controller.open();
    };
    this.chatButton = button('查看 AI 对话', 'message-circle', openChat);
    supportPhoneNavigation(this.chatButton, openChat);
    this.sendButton = button('发送', 'arrow-up', () => this.submit());
    this.sendButton.className = 'bui-ai-dock-send';
    this.picker = doc.createElement('input'); this.picker.type = 'file'; this.picker.accept = 'image/*'; this.picker.multiple = true; this.picker.hidden = true;
    this.picker.addEventListener('change', () => {
      if (!this.isConnected) return;
      const files = Array.from(this.picker.files ?? []); this.picker.value = ''; this.closeMenu?.();
      if (files.length) {controller.addFiles(files);}
    });
    this.picker.addEventListener('cancel', () => this.closeMenu?.());
    this.root.append(this.picker); this.surface.append(this.root);
    if (!this.attachPage()) {
      // Older hosts and early startup may not have a root split yet.
      host.after(this.surface);
      const Observer = doc.defaultView?.MutationObserver;
      if (Observer) this.motionObserver = new Observer(() => this.syncMotion());
      this.input.addEventListener('blur', this.onBlur);
    }
    this.bindHost(host); this.render();
  }
  private onBlur = () => {this.attachPage();};
  attachPage() {
    if (this.onPage) return true;
    const doc = this.surface.ownerDocument;
    if (this.focus || this.composing || this.surface.contains(doc.activeElement)) return false;
    const page = doc.querySelector<HTMLElement>('.workspace > .workspace-split.mod-root');
    if (!page) return false;
    this.motionObserver?.disconnect();
    this.motionObserver = undefined;
    this.input.removeEventListener('blur', this.onBlur);
    this.surface.classList.remove('is-sliding-sidebar');
    this.surface.style.removeProperty('transition');
    this.surface.style.removeProperty('transform');
    page.append(this.surface);
    this.onPage = true;
    return true;
  }
  // The app can rebuild the native bar while a keyboard composition is active.
  // Reconnect only its motion source, leaving the live textarea in place.
  bindHost(host: HTMLElement) {
    if (host !== this.host) {
      this.closeMenu?.();
      this.motionObserver?.disconnect();
      this.host.classList.remove('bui-ai-docked');
      this.host = host;
    }
    host.classList.add('bui-ai-docked');
    if (this.onPage) return;
    this.motionObserver?.observe(host, {attributes: true, attributeFilter: ['style', 'class']});
    this.syncMotion();
  }
  private syncMotion() {
    // Obsidian disables transitions via a class during a swipe, not always
    // inline. Never animate each successive pointer position or the reset.
    const dragging = this.host.classList.contains('is-sliding-sidebar');
    this.surface.classList.toggle('is-sliding-sidebar', dragging);
    const transform = this.host.style.transform;
    this.surface.style.transition = dragging ? 'none' : transform ? this.host.style.transition : '';
    this.surface.style.transform = transform;
  }
  get isConnected() {return this.surface.isConnected;}
  beginTurn(text: string) {
    this.closeMenu?.();
    if (!this.focus) {
      const app = this.controller.app;
      const exit = () => this.endFocus();
      this.focus = new QuickConversation(this.surface, app.vault.getName(), path => {
        if (!app.metadataCache.getFirstLinkpathDest(path.split('#')[0], '') && !app.vault.getFileByPath(path)) {
          this.controller.open();
          return;
        }
        exit();
        void app.workspace.openLinkText(path, '', false);
      }, exit);
      supportPhoneNavigation(this.focus.closeButton, exit);
    }
    this.focus.begin(text);
  }
  finishTurn(notice: DockNotice, last?: Bubble) {
    if (!this.focus) return false;
    this.focus.finish(notice, last);
    return true;
  }
  endFocus() {
    if (!this.focus) return;
    this.input.blur();
    this.focus.destroy();
    this.focus = undefined;
  }
  private submit() {
    if (this.composing) return;
    if (this.controller.state.busy) {this.controller.cancel(); return;}
    this.controller.setDraft(this.input.value);
    if (!this.input.value.trim() && !this.controller.state.attachments.length) return;
    this.input.blur(); void this.controller.send('dock');
  }
  private menu() {
    if (this.closeMenu) {this.closeMenu(); return;}
    // Keep this menu in the web view. iOS native action-sheet callbacks lose
    // the trusted gesture needed to open a file input's system picker.
    const doc = this.host.ownerDocument, menu = doc.createElement('div');
    menu.className = 'bui-ai-dock-menu'; menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '附件与页面操作'); this.addButton.setAttribute('aria-expanded', 'true');
    const add = (label: string, icon: string, run: () => void, disabled = false, close = true) => {
      const item = doc.createElement('button'); item.type = 'button';
      setIcon(item, icon); item.append(label);
      item.setAttribute('role', 'menuitem'); item.disabled = disabled;
      item.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation(); run(); if (close) this.closeMenu?.();
      });
      menu.append(item);
    };
    // iOS also needs the activating element to remain mounted until the picker settles.
    add('添加截图', 'image-plus', () => this.picker.click(), this.controller.state.busy || !this.controller.config.imageInput, false);
    add('AI 设置', 'settings', () => this.controller.openSettings());
    const controls = this.host.querySelectorAll<HTMLElement>('.mobile-navbar-actions .mobile-navbar-action');
    const commands: Record<string, [string, string]> = {back: ['返回', 'arrow-left'], forward: ['前进', 'arrow-right'],
      search: ['搜索', 'search'], new: ['新建页面', 'square-pen'], tabs: ['标签页', 'panels-top-left'], menu: ['页面菜单', 'menu']};
    let separator = false;
    for (const control of controls) {
      const target = control.querySelector<HTMLElement>('button, .clickable-icon') ?? control;
      const command = Object.entries(commands).find(([key]) => control.classList.contains(`mobile-navbar-action-${key}`))?.[1];
      const label = target.getAttribute('aria-label') || control.getAttribute('aria-label') || target.getAttribute('title') || command?.[0];
      if (!label) continue;
      if (!separator) {menu.append(doc.createElement('hr')); separator = true;}
      const icon = command?.[1] ?? Object.values(commands).find(([text]) => text === label)?.[1] ?? 'circle-ellipsis';
      add(label, icon, () => {this.endFocus(); target.click();}, target.matches(':disabled, [aria-disabled="true"], .is-disabled'));
    }
    const outside = (event: Event) => {
      if (!event.composedPath().includes(menu) && !event.composedPath().includes(this.addButton)) this.closeMenu?.();
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {event.preventDefault(); this.closeMenu?.(); this.addButton.focus();}
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
          (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }
    };
    this.closeMenu = () => {
      menu.remove(); doc.removeEventListener('pointerdown', outside, true); menu.removeEventListener('keydown', keys);
      this.addButton.setAttribute('aria-expanded', 'false'); this.closeMenu = undefined;
    };
    doc.addEventListener('pointerdown', outside, true); menu.addEventListener('keydown', keys);
    const rect = this.surface.getBoundingClientRect();
    menu.style.setProperty('--bui-ai-menu-bottom', `${Math.max(12, (doc.defaultView?.innerHeight ?? rect.bottom) - rect.top + 8)}px`);
    doc.body.append(menu); menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }
  private renderExtras() {
    const {notice, attachments, busy} = this.controller.state;
    const doc = this.host.ownerDocument;
    if (this.visibleNotice !== notice) {
      this.visibleNotice = notice;
      this.chatButton.classList.toggle('has-reply', !!notice);
      this.chatButton.setAttribute('aria-label', notice ? '查看 AI 对话，有新回复' : '查看 AI 对话');
      this.prompt.replaceChildren();
      this.prompt.dataset.kind = notice?.kind ?? '';
      if (notice && notice.kind !== 'reply') {
        const text = doc.createElement('button'), dismiss = doc.createElement('button');
        text.type = dismiss.type = 'button'; text.textContent = notice.text;
        text.addEventListener('click', () => {
          if (notice.kind === 'question') this.input.focus();
          else if (notice.path) {
            this.controller.dismissNotice();
            void this.controller.app.workspace.openLinkText(notice.path, '', false);
          } else this.controller.open();
        });
        dismiss.setAttribute('aria-label', '收起提示'); setIcon(dismiss, 'x');
        dismiss.addEventListener('click', () => this.controller.dismissNotice());
        this.prompt.append(text, dismiss);
      }
    }
    if (!attachments.length && !this.previews.childElementCount) return;
    const images = this.previews.querySelectorAll('img');
    if (images.length !== attachments.length || attachments.some((item, i) => images[i].getAttribute('src') !== item.preview)) {
      this.previews.replaceChildren();
      for (const item of attachments) {
        const chip = doc.createElement('div'), image = doc.createElement('img'), remove = doc.createElement('button');
        chip.className = 'bui-ai-attachment'; image.src = item.preview; image.alt = item.file.name;
        remove.type = 'button'; remove.setAttribute('aria-label', '移除 ' + image.alt); setIcon(remove, 'x');
        remove.addEventListener('click', () => this.controller.removeAttachment(item));
        chip.append(image, remove); this.previews.append(chip);
      }
    }
    this.previews.querySelectorAll('button').forEach(button => {button.disabled = busy;});
  }
  render() {
    const {draft, busy, attachments} = this.controller.state;
    this.renderExtras();
    if (!this.composing && this.input.value !== draft) {this.input.value = draft; sizePhoneDraft(this.input);}
    this.input.disabled = busy;
    const label = busy ? '停止' : '发送';
    if (this.sendButton.getAttribute('aria-label') !== label) {this.sendButton.setAttribute('aria-label', label); setIcon(this.sendButton, busy ? 'square' : 'arrow-up');}
    this.sendButton.disabled = !busy && !draft.trim() && !attachments.length;
    this.addButton.setAttribute('aria-label', attachments.length ? `附件与页面操作，已添加 ${attachments.length} 张截图` : '附件与页面操作');
  }
  destroy() {
    this.input.removeEventListener('blur', this.onBlur);
    this.endFocus(); this.closeMenu?.(); this.motionObserver?.disconnect();
    this.surface.remove(); this.host.classList.remove('bui-ai-docked');
  }
}
