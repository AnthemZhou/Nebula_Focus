import {setIcon, type App} from 'obsidian';
import {asText, firstPreview, type CardRow, type CardSettings} from './notion-view-model';

type MediaRow=Pick<CardRow,'values'> & {entry:Pick<CardRow['entry'],'file'>};
export function imagePath(app:App,row:MediaRow,value:unknown):string|undefined {
  for (const input of Array.isArray(value) ? value : [value]) {
    if (typeof input !== 'string') continue;
    let path = (/^!?\[\[([^\]|#]+)/.exec(input)?.[1] ?? input).trim();
    if (/%[0-9a-f]{2}/i.test(path)) {try {path = decodeURIComponent(path);} catch {continue;}}
    if (!/\.(png|jpe?g|webp|avif|gif|bmp|heic|heif)$/i.test(path) || /^(?:[a-z]+:|[/\\])/i.test(path)) continue;
    const file = app.vault.getFileByPath(path) ?? app.metadataCache.getFirstLinkpathDest(path,row.entry.file.path);
    if (file && !file.path.split('/').some(part => part.startsWith('.'))) return app.vault.getResourcePath(file);
  }
}
export function image(host:HTMLElement,src:string,failed:()=>void) {
  const img = host.createEl('img',{attr:{alt:'',loading:'lazy',decoding:'async',draggable:'false'}});
  img.onerror = () => {img.remove(); failed();};
  img.src = src;
}

export function cardIcon(host:HTMLElement,app:App,row:MediaRow,always:boolean) {
  const raw = asText(row.values.nf_icon);
  if (!raw && !always) return;
  const el = host.createSpan({cls:'nf-card-icon',attr:{'aria-hidden':'true'}});
  const src = imagePath(app,row,raw);
  if (src) image(el,src,()=>setIcon(el,'file-text'));
  else if (raw && [...raw].length <= 9 && !raw.includes('[[')) el.setText(raw);
  else setIcon(el,'file-text');
}

// The preview reads local note text only. Embedded queries, scripts, HTML
// and remote media are never executed to create cards.
export class CardMedia {
  private pending = new Map<HTMLElement,()=>Promise<void>>();
  private observer?: IntersectionObserver;
  private queue:(()=>Promise<void>)[] = [];
  private active = 0;
  private stopped = false;
  constructor(private app:App,private settings:CardSettings,host:HTMLElement) {
    const Observer = host.ownerDocument.defaultView?.IntersectionObserver;
    if (Observer) this.observer = new Observer(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        this.observer?.unobserve(el);
        const job = this.pending.get(el);
        this.pending.delete(el);
        if (job) this.enqueue(job);
      }
    },{rootMargin:'480px'});
  }
  close() {this.stopped = true; this.observer?.disconnect(); this.pending.clear(); this.queue.length=0;}
  private enqueue(job:()=>Promise<void>) {
    this.queue.push(job);
    this.next();
  }
  private next() {
    if (this.active>=4 || !this.queue.length || this.stopped) return;
    const job = this.queue.shift()!;
    this.active++;
    void job().finally(() => {this.active--; this.next();});
  }
  cover(host:HTMLElement,row:CardRow,feed:boolean) {
    const {layout} = this.settings, values = row.values;
    if (!feed && (!layout.cover || layout.cover==='none')) return;
    const el = host.createDiv({cls:'nf-card-cover'});
    const page = layout.cover === 'page_cover' || feed;
    const src = imagePath(this.app,row,page ? values.nf_cover : layout.cover === 'property' && layout.coverProperty ? values[layout.coverProperty] : undefined);
    const load = async () => {
      try {
        const body = await this.app.vault.cachedRead(row.entry.file);
        if (this.stopped) return;
        const preview = firstPreview(body.slice(0,32768));
        const local = imagePath(this.app,row,preview.path) ??
          (!src && !preview.text && !page ? imagePath(this.app,row,values.nf_cover) : undefined);
        const fallback = () => {
          if (preview.text) {el.addClass('is-excerpt');el.createSpan({text:preview.text});}
          else if (feed || layout.kind === 'board') el.remove();
          else {el.addClass('is-blank');setIcon(el,'file-text');}
        };
        if (local) image(el,local,fallback);
        else fallback();
      } catch {el.remove();}
    };
    const defer = () => {
      if (this.stopped) return;
      if (this.observer) {this.pending.set(el,load);this.observer.observe(el);}
      else this.enqueue(load);
    };
    if (src) image(el,src,defer);
    else defer();
  }
}
