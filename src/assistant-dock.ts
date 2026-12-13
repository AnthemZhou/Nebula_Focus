import {setIcon} from 'obsidian';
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

/** Keep an independent surface: Obsidian detaches its navbar when the software
 * keyboard opens. Only mirror its drawer motion; never move a focused input.
 * Native controls stay available from the attachment menu. */
export class MobileAssistantDock {
  private surface: HTMLElement;
  private motionObserver?: MutationObserver;
  private root: HTMLElement;
  private input: HTMLTextAreaElement;
  private sendButton: HTMLButtonElement;
  private addButton: HTMLButtonElement;
  private picker: HTMLInputElement;
  private composing = false;
  private closeMenu?: () => void;
  constructor(public host: HTMLElement, private controller: RecordingAssistant) {
    const doc = host.ownerDocument;
    this.surface = doc.createElement('div'); this.surface.className = 'bui-ai-dock-host mod-raised';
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
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing && !this.composing) {
        event.preventDefault(); this.submit();
      }
    });
    this.input.addEventListener('paste', event => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length && controller.config.imageInput) {event.preventDefault(); controller.addFiles(files); controller.open();}
    });
    this.root.append(this.input);
    const openChat = () => {
      this.input.blur();
      controller.setDraft(this.input.value);
      controller.open();
    };
    supportPhoneNavigation(button('查看 AI 对话', 'message-circle', openChat), openChat);
    this.sendButton = button('发送', 'arrow-up', () => this.submit());
    this.sendButton.className = 'bui-ai-dock-send';
    this.picker = doc.createElement('input'); this.picker.type = 'file'; this.picker.accept = 'image/*'; this.picker.multiple = true; this.picker.hidden = true;
    this.picker.addEventListener('change', () => {
      if (!this.isConnected) return;
      const files = Array.from(this.picker.files ?? []); this.picker.value = ''; this.closeMenu?.();
      if (files.length) {controller.addFiles(files); controller.open();}
    });
    this.picker.addEventListener('cancel', () => this.closeMenu?.());
    this.root.append(this.picker); this.surface.append(this.root);
    host.after(this.surface);
    const Observer = doc.defaultView?.MutationObserver;
    if (Observer) this.motionObserver = new Observer(() => this.syncMotion());
    this.bindHost(host); this.render();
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
    this.motionObserver?.observe(host, {attributes: true, attributeFilter: ['style']});
    this.syncMotion();
  }
  private syncMotion() {
    for (const property of ['transform', 'transition']) {
      const value = this.host.style.getPropertyValue(property);
      if (this.surface.style.getPropertyValue(property) !== value) this.surface.style.setProperty(property, value);
    }
  }
  get isConnected() {return this.surface.isConnected;}
  private submit() {
    if (this.composing) return;
    if (this.controller.state.busy) {this.controller.cancel(); return;}
    this.controller.setDraft(this.input.value);
    if (!this.input.value.trim() && !this.controller.state.attachments.length) return;
    this.input.blur(); this.controller.open(); void this.controller.send();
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
      add(label, icon, () => target.click(), target.matches(':disabled, [aria-disabled="true"], .is-disabled'));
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
  render() {
    const {draft, busy, attachments} = this.controller.state;
    if (!this.composing && this.input.value !== draft) {this.input.value = draft; sizePhoneDraft(this.input);}
    this.input.disabled = busy;
    const label = busy ? '停止' : '发送';
    if (this.sendButton.getAttribute('aria-label') !== label) {this.sendButton.setAttribute('aria-label', label); setIcon(this.sendButton, busy ? 'square' : 'arrow-up');}
    this.sendButton.disabled = !busy && !draft.trim() && !attachments.length;
    this.addButton.setAttribute('aria-label', attachments.length ? `附件与页面操作，已添加 ${attachments.length} 张截图` : '附件与页面操作');
  }
  destroy() {this.closeMenu?.(); this.motionObserver?.disconnect(); this.surface.remove(); this.host.classList.remove('bui-ai-docked');}
}
