import type {RuleValue} from './notion-text-style';

// References are capabilities, not display strings. Track them by position so
// two people with the same name stay distinct through filtering and sorting.
export type Field = string | {info:'id'|'name'|'email'; field?:string};
export type ReadField = (name:Field, end?:boolean)=>RuleValue;
export type Reference = {read?:ReadField};
export type Variables = Map<string,RuleValue> & {refs?:Map<string,ReadField>};
const readers = new WeakMap<RuleValue[],(ReadField|undefined)[]>();
const personIds = new WeakMap<ReadField,string>();

export function relationList(keys:string[],read:(key:string,name:Field,end?:boolean)=>RuleValue) {
  readers.set(keys,keys.map(key=>(name,end)=>read(key,name,end)));
  return keys;
}

function personInfo(name:string,details:unknown,field:Field) {
  if (typeof field==='string' || field.field || field.info==='id') throw Error('需要关联记录');
  if (field.info==='name') return name;
  const person=details as {name?:unknown;email?:unknown}|undefined;
  if (person?.name===name && typeof person.email==='string') return person.email;
  throw Error('这个成员没有可用的本地邮箱');
}

export function personNames(names:string[],details:unknown) {
  // Do not annotate the original frontmatter. It can be shared with another
  // field or live beyond this snapshot.
  const list=names.slice();
  readers.set(list,list.map((name,i)=>{
    const person=Array.isArray(details)?details[i] as {name?:unknown;id?:unknown}|undefined:undefined;
    const read:ReadField=key=>personInfo(name,person,key);
    if (person?.name===name && typeof person.id==='string' && person.id) personIds.set(read,person.id);
    return read;
  }));
  return list;
}

export function readAuthor(name:unknown,details:unknown,key:Field) {
  if (name==null || name==='') return null;
  if (typeof name!=='string' || typeof key==='string') throw Error('成员字段无效');
  return personInfo(name,Array.isArray(details)?details[0]:details,{info:key.info});
}

export function readerAt(list:RuleValue[],index:number) {return readers.get(list)?.[index];}

export function uniqueMembers(list:RuleValue[]) {
  if (!readers.has(list) || !list.every(item=>typeof item==='string')) return;
  const seen=new Set<string>();
  return reorder(list,Array.from(list.keys()).filter(i=>{
    const ref=readerAt(list,i),id=ref&&personIds.get(ref);
    const key=id?'person:'+id:'text:'+list[i];
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }));
}

export function reorder(list:RuleValue[],indices:number[]) {
  const output=indices.map(i=>list[i]),refs=readers.get(list);
  if (refs) readers.set(output,indices.map(i=>refs[i]));
  return output;
}

export function flattenList(lists:RuleValue[]) {
  const output:RuleValue[]=[],refs:(ReadField|undefined)[]=[];
  for (const item of lists) {
    if (Array.isArray(item)) item.forEach((value,i)=>{output.push(value);refs.push(readerAt(item,i));});
    else {output.push(item);refs.push(undefined);}
  }
  if (refs.some(Boolean)) readers.set(output,refs);
  return output;
}

export function scopeOf(variables:Variables):Variables {
  const copy:Variables=new Map(variables);
  if (variables.refs) copy.refs=new Map(variables.refs);
  return copy;
}

export function bind(variables:Variables,key:string,value:RuleValue,reference?:Reference) {
  variables.set(key,value);
  if (reference?.read) (variables.refs??=new Map()).set(key,reference.read);
  else variables.refs?.delete(key);
}
