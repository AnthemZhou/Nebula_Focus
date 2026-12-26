import {Lexer, type MarkedToken, type Token} from 'marked';

function notePath(href: string, vault: string) {
  try {
    if (/^obsidian:\/\//i.test(href)) {
      const url = new URL(href.replace(/&amp;(?=(?:file|vault)=)/gi, '&'));
      const target = url.searchParams.get('vault');
      if (url.host !== 'open' || (target && target !== vault)) return;
      return url.searchParams.get('file') || undefined;
    }
    if (!/^[a-z][\w+.-]*:|^\/\//i.test(href)) return decodeURIComponent(href);
  } catch { /* A malformed link remains text. */ }
}

const noteName = (path: string) => path.split('/').pop()?.replace(/\.md$/i, '') || path;

// Use Markdown structure only. Replies are untrusted: no HTML insertion, remote
// image loads, Obsidian embeds, or executable code-block postprocessors.
export function renderAssistantMarkdown(host: HTMLElement, source: string, vault: string, openNote: (path: string) => void,
  localImage?: (el:HTMLElement, path:string, alt:string) => boolean) {
  // Chat also runs in the mobile modal and in its offline preview. Build
  // inert DOM nodes without relying on host helpers for block elements.
  function child<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K) {
    return parent.appendChild(host.ownerDocument.createElement(tag));
  }
  function link(parent: HTMLElement, href: string, label: string, tokens?: Token[]) {
    const path = notePath(href, vault);
    const web = /^https?:\/\//i.test(href);
    if (!web && (!path || /(^|\/)\.\.(\/|$)|^\/|[\\\r\n]/.test(path))) {
      parent.append(label);
      return;
    }
    const anchor = child(parent, 'a');
    if (web) {
      anchor.href = href;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    } else if (path) {
      anchor.href = `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(path)}`;
      anchor.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        openNote(path);
      });
    }
    if (path && (!label || label === href)) anchor.textContent = noteName(path);
    else if (tokens?.length) render(anchor, tokens);
    else anchor.textContent = label || href;
  }

  function text(parent: HTMLElement, value: string) {
    if (parent.closest('a')) {parent.append(value); return;}
    let start = 0;
    for (const match of value.matchAll(/!?\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]|obsidian:\/\/open\?[^\s<>"，。；！？）】]+/gi)) {
      parent.append(value.slice(start, match.index));
      if (match[1]) {
        if (!match[0].startsWith('!') || !localImage?.(parent,match[1],match[2] ?? ''))
          link(parent, match[1], match[2] || noteName(match[1]));
      }
      else link(parent, match[0], match[0]);
      start = match.index + match[0].length;
    }
    parent.append(value.slice(start));
  }

  function render(parent: HTMLElement, tokens: Token[]) {
    // The built-in lexer has no custom token extensions.
    for (const token of tokens as MarkedToken[]) {
      switch (token.type) {
        case 'space': case 'def': break;
        case 'text':
          if (token.tokens) render(parent, token.tokens);
          else text(parent, token.text);
          break;
        case 'escape': case 'html': parent.append(token.text); break;
        case 'br': case 'hr': child(parent, token.type); break;
        case 'strong': case 'em': case 'del': case 'blockquote':
          render(child(parent, token.type), token.tokens);
          break;
        case 'paragraph': render(child(parent, 'p'), token.tokens); break;
        case 'heading': {
          const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;
          render(child(parent, headings[token.depth - 1]), token.tokens);
          break;
        }
        case 'codespan': {
          // Some models wrap the returned markdownLink itself in inline code.
          const note = /^(?:\[([^\]\n]+)\]\((obsidian:\/\/open\?[^\s<>]+)\)|(obsidian:\/\/open\?[^\s<>]+))$/iu.exec(token.text);
          if (note) link(parent, note[2] || note[3], note[1] || '');
          else child(parent, 'code').textContent = token.text;
          break;
        }
        case 'code': child(child(parent, 'pre'), 'code').textContent = token.text; break;
        case 'link': link(parent, token.href, token.text, token.tokens); break;
        case 'image':
          if (!localImage?.(parent,token.href,token.text)) parent.append(token.text || '图片');
          break;
        case 'list': {
          const list = token.ordered ? child(parent, 'ol') : child(parent, 'ul');
          if (typeof token.start === 'number') list.setAttribute('start', String(token.start));
          for (const item of token.items) render(child(list, 'li'), item.tokens);
          break;
        }
        case 'checkbox': parent.append(token.checked ? '☑ ' : '☐ '); break;
        case 'table': {
          const wrap = child(parent, 'div'); wrap.className = 'bui-ai-table';
          const table = child(wrap, 'table');
          const header = child(table, 'thead'), body = child(table, 'tbody');
          for (const cells of [token.header, ...token.rows]) {
            const row = child(cells === token.header ? header : body, 'tr');
            for (const cell of cells) {
              const td = child(row, cell.header ? 'th' : 'td');
              if (cell.align) td.setAttribute('align', cell.align);
              render(td, cell.tokens);
            }
          }
          break;
        }
      }
    }
  }
  try {
    render(host, Lexer.lex(source, {gfm: true, breaks: true}));
  } catch {
    // If the lexer fails, still make note links readable. Never turn the
    // model's text into HTML or enable Obsidian command/creation URLs.
    host.replaceChildren();
    host.classList.add('is-plain-text');
    let cursor = 0;
    for (const hit of source.matchAll(/\[([^\]\n]+)\]\((obsidian:\/\/open\?[^\s<>]+?)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*/gi)) {
      text(host, source.slice(cursor, hit.index));
      if (hit[2]) link(host, hit[2], hit[1]);
      else if (hit[3]) text(child(host, 'code'), hit[3]);
      else child(host, 'strong').textContent = hit[4];
      cursor = hit.index + hit[0].length;
    }
    text(host, source.slice(cursor));
  }
}
