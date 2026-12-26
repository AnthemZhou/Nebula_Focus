const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const {JSDOM}=require('jsdom');
const src=buildSync({entryPoints:['src/notion-page.ts'],bundle:true,platform:'node',format:'cjs',write:false,external:['obsidian']}).outputFiles[0].text;
const m={exports:{}};
new Function('module','exports','require',src)(m,m.exports,require);
const {notionFolds,renderNotionPage}=m.exports;
function fixture(t){
 const dom=new JSDOM('<main></main>');
 t.after(()=>dom.window.close());
 const doc=dom.window.document,el=doc.querySelector('main'),proto=dom.window.HTMLElement.prototype;
 proto.createEl=function(tag,opt={}){
  const item=doc.createElement(tag);this.append(item);
  if (opt.cls)item.className=opt.cls;
  for (const [k,v] of Object.entries(opt.attr??{}))item.setAttribute(k,v);
  return item;
 };
 proto.createDiv=function(opt){return this.createEl('div',opt)};
 const opened=[];
 const body='**Hello** [[Parts/Example|Record]]\n- A\n- B\n### Nested {toggle="true"}\n\tDetail';
 const raw='# Main\n### Group {toggle="true"}\n'+body.split('\n').map(s=>'\t'+s).join('\n')+'\n\nOther\n';
 const file={path:'Generated.md'};
 const app={vault:{getName:()=>'Example',getFileByPath:()=>file,cachedRead:async()=>raw},
  metadataCache:{getFirstLinkpathDest:p=>({path:p+'.md'})},workspace:{getLeaf:()=>({openFile:f=>opened.push(f.path)})}};
 const ctx={sourcePath:file.path,frontmatter:{nf_source_id:'id'},getSectionInfo:()=>({lineStart:2,lineEnd:6})};
 el.innerHTML='<p>Ordinary {color="gray"}</p><h3>Group {toggle="true"}</h3><pre><code></code></pre><p><code>{color="gray"}</code></p><pre><code class="language-js">x</code></pre>';
 el.querySelector('pre code').textContent=body;
 return {el,raw,ctx,app,opened};
}
test('imported folds retain Markdown, nested toggles, local navigation and colors, without touching code examples',async t=>{
 const x=fixture(t);
 assert.equal(notionFolds(x.raw).length,1);
 assert.equal(notionFolds('```md\n'+x.raw+'\n```').length,0);
 await renderNotionPage(x.app,x.el,x.ctx);
 const body=x.el.querySelector('.nf-import-body');
 assert.equal(body.querySelector('strong').textContent,'Hello');
 assert.equal(body.querySelectorAll('li').length,2);assert.ok(body.querySelector('details summary').textContent.includes('Nested'));
 assert.equal(body.querySelector('details').open,false);
 body.querySelector('a').click();assert.deepEqual(x.opened,['Parts/Example.md']);
 assert.equal(x.el.querySelector('.bui-notion-gray').textContent,'Ordinary');
 assert.equal(x.el.querySelector('p code').textContent,'{color="gray"}');
 assert.equal(x.el.querySelector('pre code').textContent,'x');
 const trigger=x.el.querySelector('h3 button');
 trigger.click();assert.equal(trigger.getAttribute('aria-expanded'),'false');
 trigger.click();assert.equal(trigger.getAttribute('aria-expanded'),'true');
 await renderNotionPage(x.app,x.el,x.ctx);
 assert.equal(x.el.querySelectorAll('.nf-import-body').length,1);
 assert.equal(x.el.querySelectorAll('h3 button').length,1);
});
test('unmarked notes, unrelated code, native indicators and unknown colors are preserved',async t=>{
 const x=fixture(t),before=x.el.innerHTML;
 await renderNotionPage(x.app,x.el,{...x.ctx,frontmatter:{}});
 assert.equal(x.el.innerHTML,before);
 x.el.querySelector('h3').innerHTML='<i class="heading-collapse-indicator"></i>Group {toggle="true"}';
 x.el.querySelector('p').textContent='Keep {color="other"}';
 await renderNotionPage(x.app,x.el,{...x.ctx,getSectionInfo:()=>({lineStart:11,lineEnd:17})});
 assert.equal(x.el.querySelector('p').textContent,'Keep {color="other"}');
 assert.equal(x.el.querySelector('h3').textContent,'Group');
 assert.equal(x.el.querySelector('h3 button'),null);
 assert.equal(x.el.querySelector('.nf-import-body'),null);
});
