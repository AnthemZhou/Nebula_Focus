import type {App, MarkdownPostProcessorContext, Plugin} from 'obsidian';
import {renderAssistantMarkdown} from './assistant-markdown';
import {notionColors} from './notion-text-style';

const headings='h1,h2,h3,h4,h5,h6';
const toggle=/[ \t]*\{toggle="true"\}\s*$/;
const color=/[ \t]*\{color="([a-z]+)(_bg|_background)?"\}\s*$/;
const header=/^(#{1,6})[ \t]+(.+?)[ \t]*\{toggle="true"\}\s*$/;
type Fold={start:number;end:number;title:string;body:string};

// A leading tab after a toggle heading becomes an indented code block in
// CommonMark. Detect exactly that source shape, never arbitrary examples.
export function notionFolds(text:string) {
  const lines=text.replace(/\r\n?/g,'\n').split('\n');
  const result:Fold[]=[];
  let fence='';
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    if (fence) {
      if (line.trim().startsWith(fence) && !line.trim().slice(fence.length).replaceAll(fence[0],'')) fence='';
      continue;
    }
    fence=/^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? '';
    const match=header.exec(line);
    if (!match) continue;
    const body:string[]=[];
    for (let j=i+1;j<lines.length;j++) {
      if (lines[j].trim() && !lines[j].startsWith('\t')) break;
      body.push(lines[j].slice(1));
    }
    while (body.length && !body.at(-1)?.trim()) body.pop();
    if (!body.length) continue;
    result.push({start:i,end:i+body.length,title:match[2],body:body.join('\n')});
    i+=body.length;
  }
  return result;
}

function colors(el:HTMLElement) {
  for (const block of el.querySelectorAll<HTMLElement>(headings+',p,li,blockquote')) {
    const tail=block.lastChild;
    if (tail?.nodeType!==3) continue;
    const match=color.exec(tail.textContent ?? '');
    if (!match || !Object.hasOwn(notionColors,match[1])) continue;
    block.classList.add('bui-notion-'+match[1]+(match[2]?'_background':''));
    tail.textContent=tail.textContent!.slice(0,match.index);
  }
}
type PreviewLinks = {open:(path:string)=>void;image:(el:HTMLElement,path:string,alt:string)=>boolean};
export function renderBody(app:App,host:HTMLElement,text:string,source:string,depth=0,links?:PreviewLinks) {
  const render=(markdown:string,el:HTMLElement)=>{
    renderAssistantMarkdown(el,markdown,app.vault.getName(),links?.open ?? (path=>{
      const dest=app.metadataCache.getFirstLinkpathDest(path.split('#')[0],source);
      if (dest) void app.workspace.getLeaf(false).openFile(dest);
    }),links?.image);
    colors(el);
  };
  const lines=text.split('\n');
  let cursor=0;
  const section=(stop:number)=>{
    const chunk=lines.slice(cursor,stop).join('\n').trimEnd();
    if (chunk.trim()) render(chunk,host.createDiv());
  };
  for (const fold of depth<12?notionFolds(text):[]) {
    section(fold.start);
    const details=host.createEl('details',{cls:'nf-import-nested'});
    render(fold.title,details.createEl('summary'));
    renderBody(app,details.createDiv(),fold.body,source,depth+1,links);
    cursor=fold.end+1;
  }
  section(lines.length);
}
function decorateHeading(heading:HTMLElement) {
  const last=heading.lastChild;
  if (last?.nodeType!==3 || !toggle.test(last.textContent ?? '')) return;
  last.textContent=last.textContent!.replace(toggle,'');
  heading.classList.add('nf-import-heading');
  const native=heading.querySelector<HTMLElement>('.heading-collapse-indicator');
  if (native) {
    native.setAttribute('aria-label','展开或折叠');
    return;
  }
  const button=heading.createEl('button',{cls:'nf-import-trigger',attr:{'aria-label':'展开或折叠','aria-expanded':'true'}});
  heading.prepend(button);
  button.onclick=e=>{
    e.preventDefault();e.stopPropagation();
    const open=button.getAttribute('aria-expanded')==='true';
    const wrapper=heading.parentElement?.classList.contains('el-'+heading.localName)?heading.parentElement:heading;
    const next=wrapper.nextElementSibling;
    const body=next?.matches('.nf-import-body')?next:next?.querySelector('.nf-import-body');
    if (body) {
      body.classList.toggle('nf-import-hidden',open);
      button.setAttribute('aria-expanded',String(!open));
    } else heading.querySelector<HTMLElement>('.heading-collapse-indicator')?.click();
  };
}

// The postprocessor runs per preview section. Native editor text and
// CommonMark fenced blocks are intentionally left alone.
export async function renderNotionPage(app:App,el:HTMLElement,ctx:MarkdownPostProcessorContext) {
  const meta:unknown=ctx.frontmatter ?? app.metadataCache.getCache(ctx.sourcePath)?.frontmatter;
  if (!meta || typeof meta!=='object' || !('nf_source_id' in meta) || typeof meta.nf_source_id!=='string') return;
  if (el.closest('.cm-editor, .nf-import-body')) return;
  colors(el);
  for (const h of el.querySelectorAll<HTMLElement>(headings)) decorateHeading(h);
  const examples=el.querySelectorAll<HTMLElement>('pre > code:not([class*="language-"])');
  if (!examples.length) return;
  const file=app.vault.getFileByPath(ctx.sourcePath);
  if (!file) return;
  const raw=await app.vault.cachedRead(file);
  if (!raw.includes('{toggle="true"}')) return;
  const folds=notionFolds(raw);
  const normalized=(s:string)=>s.replace(/\r/g,'').replace(/^\t+/gm,indent=>'    '.repeat(indent.length)).trim();
  for (const code of examples) {
    const parent=code.parentElement;
    if (!parent || !el.contains(code)) continue;
    const info=ctx.getSectionInfo(parent);
    const value=normalized(code.textContent ?? '');
    const fold=folds.find(f=>info && info.lineStart<=f.end && info.lineEnd>f.start &&
      normalized(f.body)===value);
    if (!fold || !value) continue;
    const body=el.createDiv({cls:'nf-import-body'});
    renderBody(app,body,fold.body,ctx.sourcePath);
    parent.replaceWith(body);
  }
}

export function registerNotionPages(plugin:Plugin) {
  plugin.registerMarkdownPostProcessor((el,ctx)=>renderNotionPage(plugin.app,el,ctx));
}
