const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {buildSync} = require('esbuild');
const compiled = buildSync({entryPoints:['src/local-receipt.ts'],bundle:true,write:false,platform:'node',format:'cjs'});
const moduleUnderTest = {exports:{}};
new Function('module','exports',compiled.outputFiles[0].text)(moduleUnderTest,moduleUnderTest.exports);
const {checkLocalReceipt,receiptDigest} = moduleUnderTest.exports;
const digest = text => 'sha256:'+createHash('sha256').update(text).digest('hex');
test('receipt digest agrees with Node across SHA-256 padding boundaries and Unicode',()=>{
  for(const value of ['', 'a'.repeat(55), 'b'.repeat(56), 'c'.repeat(64), 'e'.repeat(513),'test ✎ 记录']) {
    assert.equal(receiptDigest(value),digest(value));
  }
});
test('signed fields, signer and copies are checked without invalidating the only renamed receipt',()=>{
  const spec={status:'State',posted:'Done',path:'Registration',key:'Key',seal:'Digest',person:'Operator',personId:'ID',
    fields:['Amount','Label','Sources'],relations:['Sources'],references:[]};
  const props={State:'Done',Registration:'Folder/A.md',Key:'key',Amount:13,Label:'cafe\u0301',Sources:['[[B.md|Label]]','[[A]]'],ID:'u',Operator:['Editor'],nf_people:{Operator:[{id:'u',name:'Editor'}]}};
  props.Digest=digest(JSON.stringify(['Folder/A.md',13,'café',['A','B']]));
  const original={key:'Folder/A.md',source:'receipts',properties:props};
  const copy={...original,key:'Folder/Copy.md'};
  const ctx={rows:[original,copy],linked:()=>[]};
  assert.equal(checkLocalReceipt(spec,original,ctx),undefined);
  assert.match(checkLocalReceipt(spec,copy,ctx),/副本/);
  original.properties={...props,State:'Revoked'};
  assert.match(checkLocalReceipt(spec,copy,ctx),/副本/);
  original.properties=props;
  original.key='Folder/New.md';
  assert.throws(()=>checkLocalReceipt(spec,original,ctx),/多份/);
  ctx.rows.pop();
  assert.equal(checkLocalReceipt(spec,original,ctx),undefined);
  props.Amount++;
  assert.throws(()=>checkLocalReceipt(spec,original,ctx),/摘要/);
  props.Amount--;props.Operator=['Different'];
  assert.throws(()=>checkLocalReceipt(spec,original,ctx),/身份/);
  props.State='Draft';
  assert.equal(checkLocalReceipt(spec,original,ctx),undefined);
});
