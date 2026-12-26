import type {App} from 'obsidian';
import {memberLabel,previewMembers,titleKey} from './notion-related';
import type {NotionRuleModel,Rollup,RuleRow} from './notion-rule-model';
import {displayRuleValue,renderRuleValue,type RuleValue} from './notion-text-style';
import {formattedResult} from './notion-number';
const normalized=(value:string)=>value.trim().normalize('NFKC').toLocaleLowerCase();

// The editor's draft and its preview remain untouched while peeking at the
// inputs. The source list never constructs a vault path from rendered text.
export function rollupDetail(app:App,host:HTMLElement,model:NotionRuleModel,parent:RuleRow,spec:Rollup) {
  const {rollup_property_name:key,relation_property_name:relation}=spec;
  const members=model.members(parent,relation);
  if (!members.length) {
    host.empty();
    host.createSpan({cls:'setting-item-description',text:'这条记录还没有关联的来源'});
    return;
  }
  const source=members[0].source;
  const schema=model.sources[source].properties;
  const title=titleKey(model.sources,source);
  const visible=host.querySelector<HTMLDetailsElement>('.nf-source-list[open]');
  if (!visible) host.empty();
  const details=visible ?? host.createEl('details',{cls:'nf-source-list'});
  const summary=details.querySelector('summary') ?? details.createEl('summary');
  const label=summary.querySelector('span') ?? summary.createSpan({text:'查看来源'});
  const count=summary.querySelector<HTMLElement>('.nf-source-count') ?? summary.createSpan({cls:'nf-source-count'});
  count.setText(members.length+' 条');
  const form=host.closest<HTMLElement>('.bui-rollup-editor');
  const phone=!!host.closest('body:is(.is-phone,.is-mobile)');
  summary.onclick=()=>{if (form && !details.open) details.dataset.top=String(form.scrollTop);};
  const files=new Map(members.map(row=>[row.key,app.vault.getFileByPath(row.key)]));
  const sample=(row:RuleRow,i:number)=>{
    const name=memberLabel(row,title);
    let value:RuleValue=null,error=false;
    try {
      if (schema[key]?.relation) {
        const related=model.members(row,key);
        value=related.map(m=>memberLabel(m,titleKey(model.sources,m.source)));
      } else {
        const input=model.get(row,key);
        value=typeof input==='boolean'?(input?'已勾选':'未勾选'):formattedResult(input,schema[key]);
      }
    } catch (e) {
      error=true;
      value=e instanceof Error?e.message:'未取得';
    }
    const shown=displayRuleValue(value);
    if (!shown) value='空';
    return {name,value,error,search:normalized(name+' '+shown),i};
  };
  let mounted=false;
  const mount=()=>{
    if (phone && form) {
      if (!details.open) form.scrollTop=Number(details.dataset.top ?? 0);
      else if (!visible) form.scrollTop=0;
      label.setText(details.open?'返回汇总':'查看来源');
      count.setText(members.length+(details.open?' 条来源':' 条'));
    }
    if (mounted || !details.open) return;
    mounted=true;
    const available=details.querySelectorAll('.nf-source-row').length;
    const offset=form?.scrollTop;
    details.querySelector('.nf-source-rows')?.remove();
    details.querySelector('.nf-source-status')?.remove();
    const search=details.querySelector('input') ?? (members.length>6 ?
      details.createEl('input',{type:'search',placeholder:'搜索名称或数值',attr:{'aria-label':'搜索汇总来源'}}):undefined);
    const list=details.createDiv({cls:'nf-source-rows',attr:{role:'group','aria-label':'汇总来源 · '+key}});
    const status=details.createDiv({cls:'nf-source-status',attr:{role:'status'}});
    const items=members.map(sample);
    const render=(keep=0)=>{
      const query=normalized(search?.value ?? '');
      const matches=query ? items.filter(item=>item.search.includes(query)):items;
      list.empty();
      status.setText(!matches.length?'未找到匹配的来源':query?'匹配 '+matches.length+' 条':'');
      const open=(index:number)=>previewMembers(app,details,files,matches.map(({i})=>members[i].key),index,model.sources,source,key);
      let start=0;
      const more=()=>{
        const end=Math.min(start+(start?40:Math.max(40,keep)),matches.length);
        for (let index=start;index<end;index++) {
          const {name,value,error}=matches[index];
          const button=list.createEl('button',{cls:'nf-source-row',attr:{type:'button',title:'预览来源 · '+name}});
          button.createSpan({cls:'nf-source-name',text:name});
          const cell=button.createSpan({cls:error?'nf-source-value is-error':'nf-source-value'});
          renderRuleValue(cell,value);
          button.onclick=()=>{void open(index).catch((e:unknown)=>status.setText(e instanceof Error?e.message:'无法预览来源，请稍后重试。'));};
        }
        start=end;
        if (start<matches.length) {
          const next=list.createEl('button',{cls:'nf-source-more',text:'显示更多来源 · 剩余 '+(matches.length-start)});
          next.onclick=()=>{next.remove();more();};
        }
      };
      more();
    };
    if (search) search.oninput=()=>render();
    render(available);
    if (form && offset!==undefined) form.scrollTop=offset;
  };
  details.ontoggle=mount;
  if (visible) mount();
}
