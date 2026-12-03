/** Optional local receipt checks for immutable, authorized amounts in a rule source. */
export type ReceiptSpec = {
  status: string; posted: string; key: string; path: string; seal: string; person: string; personId: string;
  fields: string[]; relations: string[];
  references: {via: string; field: string; sameLink?: string; options?: unknown[]; numeric?: boolean}[];
};
type Row = {key: string; source: string; properties: Record<string, unknown>};
type Context = {rows: Row[]; linked: (row: Row, field: string) => Row[]};

// The formula engine runs synchronously during native grid paint on desktop and mobile.
// Implement the SHA-256 compression function with 32-bit words and UTF-8 inputs.
const roundConstants = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
];
const rotate = (n: number, k: number) => (n >>> k) | (n << (32 - k));
export function receiptDigest(text: string) {
  const bytes=new TextEncoder().encode(text), pad=new Uint8Array(Math.ceil((bytes.length+9)/64)*64);
  pad.set(bytes); pad[bytes.length]=128;
  const block=new DataView(pad.buffer), bits=bytes.length*8;
  block.setUint32(pad.length-8,Math.floor(bits/0x100000000)); block.setUint32(pad.length-4,bits);
  const state=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const w=new Uint32Array(64);
  for(let offset=0;offset<pad.length;offset+=64){
    for(let i=0;i<16;i++) w[i]=block.getUint32(offset+4*i);
    for(let i=16;i<64;i++){
      const x=w[i-15],y=w[i-2];
      w[i]=w[i-16]+(rotate(x,7)^rotate(x,18)^(x>>>3))+w[i-7]+(rotate(y,17)^rotate(y,19)^(y>>>10));
    }
    let [a,b,c,d,e,f,g,h]=state;
    for(let i=0;i<64;i++){
      const t1=h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+roundConstants[i]+w[i];
      const t2=(rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c));
      h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
    }
    [a,b,c,d,e,f,g,h].forEach((v,i)=>{state[i]+=v;});
  }
  return 'sha256:'+Array.from(state,word=>word.toString(16).padStart(8,'0')).join('');
}
function canonicalLink(raw: unknown): string {
  if(typeof raw!=='string') throw Error('凭证关联格式已变化');
  const target=/^\[\[([^|#\]]+)(?:\|[^\]]*)?\]\]$/.exec(raw)?.[1]??raw;
  return target.replace(/\.md$/u,'').normalize('NFC');
}
export function checkLocalReceipt(spec: ReceiptSpec,row: Row,ctx: Context): string|undefined {
  const p=row.properties;
  if(p[spec.status]!==spec.posted)return;
  const registered=p[spec.path],seal=p[spec.seal],id=p[spec.key];
  if(typeof registered!=='string'||!registered||typeof id!=='string'||!id||typeof seal!=='string'||!/^sha256:[0-9a-f]{64}$/.test(seal))
    return '缺少已登记的执行凭据';
  const values=spec.fields.map(name=>{
    const v=p[name];
    if(spec.relations.includes(name))return (v==null?[]:Array.isArray(v)?v:[v]).map(canonicalLink).sort();
    if(typeof v==='string')return v.normalize('NFC');
    if(typeof v!=='boolean' && typeof v!=='number')throw Error('执行凭据字段不完整，请核对原件');
    return v;
  });
  if(receiptDigest(JSON.stringify([registered.normalize('NFC'),...values]))!==seal)
    throw Error('已登记凭证内容与执行时的摘要不符，请核对原件');
  const original=ctx.rows.find(r=>r.source===row.source && r.key.normalize('NFC')===registered.normalize('NFC'));
  if(original && original!==row){
    if(original.properties[spec.key]!==id)throw Error('登记文件与业务键不一致，请核对');
    return '凭证副本，未过账';
  }
  const candidates=ctx.rows.filter(r=>r.source===row.source && r.properties[spec.key]===id);
  if(candidates.length>1){
    if(candidates.some(r=>r.properties[spec.path]!==registered||r.properties[spec.seal]!==seal))
      throw Error('同一业务键有冲突的凭证，请核对原件');
    if(!candidates.some(r=>r.key.normalize('NFC')===registered.normalize('NFC')))
      throw Error('同一凭证存在多份且原件已移动，请核对');
    if(row.key.normalize('NFC')!==registered.normalize('NFC'))return '凭证副本，未过账';
  }
  const people=(p.nf_people as Record<string,{id:string;name:string}[]>|undefined)?.[spec.person];
  const names=p[spec.person];
  if(!Array.isArray(people)||people.length!==1||people[0].id!==p[spec.personId]||
    (Array.isArray(names)?names.length!==1||names[0]!==people[0].name:names!==people[0].name))
    throw Error('授权人身份与登记时的人员不符');
  for(const check of spec.references){
    const linked=ctx.linked(row,check.via);
    if(!linked.length)throw Error('登记凭证缺少来源关联');
    for(const target of linked){
      const value=target.properties[check.field];
      if(check.options&&!check.options.includes(value))throw Error('关联来源的核对状态已变化');
      if(check.numeric && (typeof value!=='number'||!Number.isFinite(value)||value<0))throw Error('关联来源的核算金额缺失或无效');
      if(check.sameLink){
        const expected=ctx.linked(row,check.sameLink),actual=ctx.linked(target,check.field);
        if(expected.length!==1||actual.length!==1||expected[0]!==actual[0])throw Error('来源关联与凭证登记的对象不符');
      }
    }
  }
}
