import {setIcon} from 'obsidian';
import {foldSearch,originalSpan} from './sidebar-excerpt';

function markMatch(host:HTMLElement,label:string,query:string) {
  const normalized=foldSearch(query).trim();
  if (!normalized) {host.append(label);return;}
  const text=foldSearch(label);
  const words=text.includes(normalized)?[normalized]:normalized.split(/[/\s]+/).filter(Boolean);
  const ranges=words.flatMap(word=>originalSpan(label,text,text.indexOf(word),word.length)??[])
    .sort((a,b)=>a.at-b.at || b.length-a.length);
  let from=0;
  for (const {at,length} of ranges) {
    if (at<from) continue;
    host.append(label.slice(from,at));
    host.createEl('mark',{text:label.slice(at,at+length)});
    from=at+length;
  }
  host.append(label.slice(from));
}

/** Selection, navigation and tap suppression are shared by title, tag,
 * bookmark and folder hits. Retain neither a row nor the vault on close. */
export class SearchChoices {
  private tabActions=new WeakMap<HTMLButtonElement,()=>void>();
  private cancelResultTouch?:()=>void;

  constructor(private input:HTMLInputElement,private results:HTMLElement,
    private close:()=>void,private stopped:()=>boolean) {}

  cancel() {
    this.cancelResultTouch?.();
    this.cancelResultTouch=undefined;
  }
  allowTab(button:HTMLButtonElement,open:()=>void) {
    button.setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter');
    this.tabActions.set(button,open);
  }
  navigate(event: KeyboardEvent) {
    if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); this.close(); return;}
    const target = event.target as HTMLElement;
    const hit=target===this.input ? this.results.querySelector<HTMLElement>('.bui-sidebar-search-result') : target;
    const row=hit?.closest<HTMLElement>('.bui-search-hit');
    const locate=row?.querySelector<HTMLButtonElement>('.bui-search-locate');
    const main=row?.querySelector<HTMLButtonElement>('button.bui-sidebar-search-result');
    if (!event.shiftKey && event.key==='Enter' && (event.altKey || event.metaKey || event.ctrlKey)) {
      if (target===this.input || target===main || target===locate) {
        event.preventDefault(); event.stopPropagation();
        if (event.altKey) locate?.click();
        else if (main) this.tabActions.get(main)?.();
      }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (locate && main && ((target===main && event.key==='ArrowRight') || (target===locate && event.key==='ArrowLeft'))) {
      event.preventDefault(); event.stopPropagation();
      (target===main ? locate : main).focus();
      return;
    }
    if (target === this.input && event.key === 'Enter') {
      event.preventDefault();
      this.results.querySelector<HTMLButtonElement>('button.bui-sidebar-search-result')?.click();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    if (target === this.input ? ['Home', 'End'].includes(event.key) : !this.results.contains(target)) return;
    const items = [...this.results.querySelectorAll<HTMLElement>('.bui-sidebar-search-result, .bui-sidebar-search-more')];
    if (!items.length) return;
    const current = items.indexOf(target===locate && main ? main : target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowUp' ? (current < 0 ? items.length - 1 : current - 1) : current + 1;
    event.preventDefault(); event.stopPropagation();
    (items[next] ?? this.input).focus();
  }
  choice(host: HTMLElement, title: string, detail: string, choose: (newTab?:boolean) => void, icon?: string, depth = 0) {
    const button = host.createEl('button', {cls: 'bui-sidebar-search-result', attr:{type:'button'}});
    button.style.setProperty('--bui-search-depth', String(Math.min(8, depth)));
    if (depth) {
      button.classList.add('is-child-page');
      const guides = button.createSpan({cls: 'bui-search-branches', attr: {'aria-hidden': 'true'}});
      for (let level = 0; level < Math.min(8, depth); level++) guides.createSpan({cls: 'bui-search-branch'});
    }
    const label = button.createSpan({cls: 'bui-sidebar-search-title'});
    if (icon) setIcon(label.createSpan({cls: 'bui-sidebar-search-kind'}), icon);
    markMatch(label,title,this.input.value);
    if (detail) button.createSpan({cls: 'bui-sidebar-search-path', text: detail});
    this.activate(button,choose);
    return button;
  }
  bodyResult(button:HTMLButtonElement,excerpt:string,line:number,location:string) {
    const text=button.querySelector<HTMLElement>('.bui-sidebar-search-path');
    if (text) {text.replaceChildren();markMatch(text,excerpt,this.input.value);}
    const title=button.querySelector<HTMLElement>('.bui-sidebar-search-title');
    if (!title) return;
    button.classList.add('is-body-match');
    const header=button.createSpan({cls:'bui-search-match-label'});
    title.before(header);
    header.append(title);
    const origin=header.createSpan({cls:'bui-search-origin'});
    origin.createSpan({text:'第 '+(line+1)+' 行'});
    if (location) origin.createSpan({cls:'bui-search-parent',text:'· '+location});
  }
  alias(button:HTMLButtonElement,name:string) {
    const alias=button.createSpan({cls:'bui-search-alias',text:'别名 · '});
    markMatch(alias,name,this.input.value);
    button.querySelector('.bui-sidebar-search-path')?.before(alias);
  }
  activate(button: HTMLButtonElement, choose: (newTab?:boolean) => void) {
    // iOS may consume the compatibility click while dismissing a keyboard.
    // Activate a completed, stationary touch at pointerup, before that focus
    // transition. Scrolling, cancellation and long presses remain gestures.
    let press: {id: number; x: number; y: number; at: number} | undefined;
    let suppressTouchClick = false;
    button.addEventListener('pointerdown', event => {
      this.cancel();
      suppressTouchClick = event.pointerType === 'touch';
      press = event.pointerType === 'touch' && event.isPrimary !== false && event.button === 0
        ? {id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp} : undefined;
      if (press) this.cancelResultTouch = () => {press = undefined;};
    });
    button.addEventListener('pointermove', event => {
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) press = undefined;
    });
    button.addEventListener('pointercancel', () => {press = undefined;});
    button.addEventListener('pointerup', event => {
      const tap = press; press = undefined;
      if (!tap || tap.id !== event.pointerId || event.timeStamp - tap.at > 600 ||
          Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 10 || this.stopped()) return;
      choose();
    });
    button.addEventListener('keydown', () => {suppressTouchClick = false;});
    button.addEventListener('click', event => {
      if (suppressTouchClick) {suppressTouchClick = false; return;}
      if (!this.stopped()) choose(event.metaKey || event.ctrlKey);
    });
  }
}
