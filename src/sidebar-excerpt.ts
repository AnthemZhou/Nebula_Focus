import {readableName} from './sidebar-catalog';

/** Only used to read a hit, never to rewrite Markdown. Return the actual
 * zero-based source line (including frontmatter) for Obsidian navigation. */
export type BodyMatch={line:number;excerpt:string};
export const foldSearch=(value:string)=>value.normalize('NFKC').toLocaleLowerCase();
let graphemes:Intl.Segmenter|undefined;

/** Never slice the original with an offset into its NFKC representation.
 * Only short, displayed strings take the grapheme path, never a whole note. */
export function originalSpan(label:string,folded:string,at:number,length:number) {
  if (at<0 || !length) return;
  if (label.length===folded.length && !/\p{M}|\u200d|\p{Emoji_Modifier}|\p{Regional_Indicator}/u.test(label) &&
    foldSearch(label.slice(at,at+length))===folded.slice(at,at+length)) return {at,length};
  if (label.length>4096 || typeof Intl.Segmenter!=='function') return;
  graphemes??=new Intl.Segmenter(undefined,{granularity:'grapheme'});
  let offset=0,start=-1;
  for (const {segment,index} of graphemes.segment(label)) {
    offset+=foldSearch(segment).length;
    if (start<0 && offset>at) start=index;
    if (start>=0 && offset>=at+length) return {at:start,length:index+segment.length-start};
  }
}
const importedId=/\b(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/gi;

function lineCount(text:string,end:number) {
  let lines=0;
  for (let i=0;i<end;i++) {
    if (text[i]==='\n' || (text[i]==='\r' && text[i+1]!=='\n')) lines++;
  }
  return lines;
}

function displayLine(text:string) {
  return text.replace(/!?\[\[([^\]\n]{1,1500})\]\]/g,(_match:string,link:string)=>{
    const [path,alias]=link.split('|');
    const name=path.split('#')[0].split('/').at(-1)?.replace(/\.(md|base)$/i,'');
    return readableName(alias || name || '','链接');
  }).replace(/!?\[([^\]\n]{0,500})\]\((?:[^()\n]|\([^()\n]*\))*\)/g,(_match:string,label:string)=>label||'附件')
    .replace(/(?:https?|obsidian):\/\/[^\s<>]+/gi,'链接')
    .replace(/(?:%[0-9A-F]{2}){4,}/gi,'…')
    .replace(importedId,'')
    .replace(/^\s*(?:[#>]+\s*|[-*+]\s+\[[ xX]\]\s*)/,'')
    .replace(/\*\*|~~|`+/g,'')
    .replace(/\s+/g,' ').trim();
}

export function bodyMatch(raw:string,start:number,query:string):BodyMatch|undefined {
  const needle=foldSearch(query).trim();
  if (!needle) return;
  const body=raw.slice(start),normalized=foldSearch(body);
  const index=normalized.indexOf(needle);
  if (index===-1) return;
  // Normalization may change the number of code units in a line. Count
  // breaks in the folded text but show the original case and spelling.
  const before=lineCount(normalized,index);
  const line=lineCount(raw,start)+before;
  let offset=index;
  if (normalized.length!==body.length) {
    let begin=0;
    for (let i=0;i<before;i++) {
      while (begin<body.length && body[begin]!=='\n' && body[begin]!=='\r') begin++;
      begin+=body[begin]==='\r' && body[begin+1]==='\n'?2:1;
    }
    offset=begin+index-1-Math.max(normalized.lastIndexOf('\n',index),normalized.lastIndexOf('\r',index));
  }
  const left=Math.max(0,offset-1024);
  const chunk=body.slice(left,offset+1536);
  const startAt=Math.max(chunk.lastIndexOf('\n',offset-left),chunk.lastIndexOf('\r',offset-left))+1;
  const text=displayLine(chunk.slice(startAt).split(/[\r\n]/,1)[0]);
  const compact=foldSearch(text);
  const hit=originalSpan(text,compact,compact.indexOf(needle),needle.length);
  if (!hit) return {line,excerpt:'链接或格式标记中有匹配'};
  const from=Math.max(0,hit.at-12),to=Math.min(text.length,hit.at+Math.min(hit.length,100)+56);
  const snippet=text.slice(from,to).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g,'');
  return {line,excerpt:(from?'…':'')+snippet+(to<text.length?'…':'')};
}
