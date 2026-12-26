import type {RE2JS} from 're2js';
// A static module name keeps this inside the offline bundle. Only initialize
// the Unicode tables if a view actually needs a pattern formula.
declare const require:(id:'re2js')=>typeof import('re2js');

// Never feed an imported expression into the host's backtracking regexp
// engine. One formula may run on every row, on the UI thread, on a phone.
const cache=new Map<string,RE2JS>();
const outputLimit=65536;

export function repeatText(value:string,count:number) {
  if (!Number.isSafeInteger(count) || count<0) throw Error('重复次数应为非负整数');
  if (!value || !count) return '';
  if (value.length*count>outputLimit) throw Error('重复后的文本过长');
  return value.repeat(count);
}

function compile(pattern:string) {
  if (pattern.length>512) throw Error('匹配模式过长');
  let compiled=cache.get(pattern);
  if (compiled) return compiled;
  try {compiled=require('re2js').RE2JS.compile(pattern);}
  catch {throw Error('无法识别匹配模式，请使用 RE2 语法');}
  if (compiled.programSize()>2048 || compiled.groupCount()>32) throw Error('匹配模式过于复杂');
  if (cache.size>=32) cache.delete(cache.keys().next().value!);
  cache.set(pattern,compiled);
  return compiled;
}

export function matchText(method:'match'|'test'|'replace'|'replaceAll',text:string,pattern:string,substitute='') {
  const compiled=compile(pattern);
  if (text.length>outputLimit || substitute.length>outputLimit || compiled.programSize()*text.length>8_000_000)
    throw Error('匹配的文本或模式过长');
  const m=compiled.matcher(text);
  if (method==='test') return m.find();
  const results:string[]=[];
  let offset=0,output='',count=0;
  // Expand captures in bounded pieces. A tiny template containing many
  // copies of a long capture must not allocate one unbounded replacement.
  const pieces=method==='match'?[]:substitute.split(/(\$(?:\d\d?|&|\$))/);
  const add=(piece:string)=>{
    if (output.length+piece.length>outputLimit) throw Error('替换后的文本过长');
    output+=piece;
  };
  while (m.find()) {
    if (++count>4096 || count*pieces.length>65536) throw Error('匹配结果过多，请缩小范围');
    if (method==='match') {results.push(m.group() ?? '');continue;}
    add(text.slice(offset,m.start()));
    for (let i=0;i<pieces.length;i++) {
      const piece=pieces[i];
      if (!(i%2)) add(piece);
      else if (piece==='$$') add('$');
      else {
        const group=piece==='$&'?0:Number(piece.slice(1));
        add(group<=compiled.groupCount()?m.group(group) ?? '':piece);
      }
    }
    offset=m.end();
    if (method==='replace') break;
  }
  if (method==='match') return results;
  add(text.slice(offset));
  return output;
}
