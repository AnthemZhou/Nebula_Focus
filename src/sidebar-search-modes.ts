import {Platform, setIcon} from 'obsidian';

const tabs = ['直接搜索', '标签', '书签', '文件列表'] as const;
export type SearchMode = typeof tabs[number];

/** The same four controls work as a tab strip or a compact chooser while
 * the keyboard is up. Never remount the search input or its results. */
export class SearchModes {
  readonly element: HTMLElement;
  private buttons = new Map<SearchMode, HTMLButtonElement>();
  private current?: SearchMode;
  private picker?: HTMLButtonElement;
  private label?: HTMLElement;
  private observer?: ResizeObserver;

  constructor(header: HTMLElement, private input: HTMLInputElement, choose: (mode: SearchMode)=>void) {
    this.element = header.parentElement!.createDiv({cls: 'bui-sidebar-search-modes',
      attr: {role: 'group', 'aria-label': '搜索范围'}});
    for (const mode of tabs) {
      const button = this.element.createEl('button', {attr: {type: 'button', 'aria-label':mode}});
      if (mode === '直接搜索' || mode === '文件列表') {
        const prefix = mode === '直接搜索';
        if (!prefix) button.append('文件');
        button.createSpan({cls:'bui-search-optional',text:prefix ? '直接' : '列表'});
        if (prefix) button.append('搜索');
      } else button.append(mode);
      this.buttons.set(mode,button);
      // Touching a category should neither dismiss nor reopen the keyboard.
      button.addEventListener('pointerdown',event=>{if (event.button===0) event.preventDefault();});
      button.addEventListener('mousedown',event=>{if (event.button===0) event.preventDefault();});
      button.addEventListener('click',()=>{
        this.close();
        choose(mode);
      });
    }
    if (!Platform.isPhone) return;
    const picker = this.picker = header.createEl('button',{cls:'bui-search-picker',
      attr:{type:'button','aria-expanded':'false'}});
    this.label = picker.createSpan();
    setIcon(picker.createSpan({attr:{'aria-hidden':'true'}}),'chevron-down');
    header.prepend(picker);
    picker.addEventListener('click',event=>{
      if (this.open) {this.close(); return;}
      picker.setAttribute('aria-expanded','true');
      const Observer = header.ownerDocument.defaultView?.ResizeObserver;
      if (Observer) {
        // When rotation exposes the normal tabs, discard the temporary state
        // so it cannot block Enter or obscure hits on the next rotation.
        const resize = this.observer = new Observer(entries=>{
          if (this.observer===resize && entries.some(entry=>!entry.contentRect.width)) this.close(false);
        });
        resize.observe(picker);
      }
      if (!event.detail && this.input.ownerDocument.activeElement===picker) this.focusSelected();
    });
    input.addEventListener('pointerdown',()=>this.close());
    input.addEventListener('input',()=>this.close());
  }

  update(mode:SearchMode) {
    if (mode===this.current) return;
    this.current=mode;
    for (const [key,button] of this.buttons) button.setAttribute('aria-pressed',String(key===mode));
    this.picker?.setAttribute('aria-label','切换搜索范围，当前为'+mode);
    if (this.label) this.label.textContent=mode==='直接搜索'?'搜索':mode==='文件列表'?'文件':mode;
  }

  private get open() {return this.picker?.getAttribute('aria-expanded')==='true';}
  private focusSelected() {
    if (this.current) this.buttons.get(this.current)?.focus({preventScroll:true});
  }

  close(restoreFocus=true) {
    if (!this.open) return;
    this.observer?.disconnect();
    this.observer=undefined;
    if (restoreFocus && this.element.contains(this.input.ownerDocument.activeElement))
      this.picker?.focus({preventScroll:true});
    this.picker?.setAttribute('aria-expanded','false');
  }

  handle(event:KeyboardEvent) {
    if (!this.open) return false;
    if (event.key==='Escape') this.close();
    else if (event.target===this.input && ['ArrowDown','ArrowUp','Enter'].includes(event.key)) this.focusSelected();
    else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
}
