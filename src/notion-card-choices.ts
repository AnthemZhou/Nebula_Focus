import {setIcon,type App} from 'obsidian';
import {aliasNames,type CardField} from './notion-view-model';
import {distinguish,memberLabel,previewMembers,titleKey,type RelatedItem as Item} from './notion-related';
import {resolveRuleLink,type loadRuleWorkspace} from './notion-rule-workspace';
import {tag} from './notion-card-property';

type Workspace=Awaited<ReturnType<typeof loadRuleWorkspace>>;
const normalize=(s:string)=>s.normalize('NFKC').trim().toLocaleLowerCase();
let nextChoiceGroup=0;

export function choices(host:HTMLElement,items:Item[],active:string[],label:string,
  field:CardField,inspect?:(item:Item,results:Item[])=>Promise<void>) {
  const selected=new Set(active);
  const single=field.type==='select';
  const radioGroup='nf-choice-'+(++nextChoiceGroup);
  const placeholder=inspect?'搜索关联记录':'搜索标签';
  const filter=host.createDiv({cls:'nf-choice-filter'});
  const search=inspect || items.length>8 ? filter.createEl('input',{type:'search',placeholder,attr:{'aria-label':placeholder}}):undefined;
  const bar=filter.createDiv({cls:'nf-choice-controls'});
  const count=bar.createSpan({cls:'nf-choice-summary',attr:{'aria-live':'polite'}});
  const clear=single?bar.createEl('button',{cls:'nf-choice-toggle',text:'清除选择',attr:{type:'button'}}):undefined;
  const toggle=!single && items.length>6 ? bar.createEl('button',{cls:'nf-choice-toggle',attr:{'aria-pressed':'false',type:'button'}}):undefined;
  const list=host.createDiv({cls:'nf-choice-list',attr:{role:single?'radiogroup':'group','aria-label':label}});
  const hints=new Map(items.map(item=>[item,normalize([item.name,item.description,...(item.aliases ?? [])].join(' '))]));
  let selectedOnly=false;
  const update=()=>{
    if (clear) {
      const [name]=selected;
      clear.disabled=!name;
      count.setText(name?'已选 ':'未选择');
      if (name) tag(count,name,field);
      return;
    }
    const summary='已选 '+String(selected.size)+' 项';
    count.setText(summary);
    if (toggle) {
      const action=selectedOnly?'显示全部':'只看已选';
      toggle.empty();
      toggle.createSpan({cls:'nf-choice-full',text:action});
      toggle.createSpan({cls:'nf-choice-compact',text:selectedOnly?action:'已选 '+selected.size});
      toggle.setAttribute('aria-label',action);
      toggle.setAttribute('aria-description',summary);
      toggle.setAttribute('aria-pressed',String(selectedOnly));
      toggle.disabled=!selectedOnly && !selected.size;
    }
  };
  const draw=()=>{
    list.empty();
    const query=normalize(search?.value ?? '');
    const visible=query?items.filter(item=>hints.get(item)!.includes(query)):items;
    const ordered=visible.filter(v=>selected.has(v.id));
    if (!selectedOnly) ordered.push(...visible.filter(v=>!selected.has(v.id)));
    if (!ordered.length) list.setText(query?'没有匹配结果':selectedOnly?'暂未选择':'暂无可选项');
    let start=0;
    const append=()=>{
      for (const item of ordered.slice(start,start+60)) {
        const entry=list.createDiv({cls:'nf-choice-entry'});
        const row=entry.createEl('label',{cls:'nf-choice-row'});
        const box=row.createEl('input',{type:single?'radio':'checkbox'});
        if (single) box.name=radioGroup;
        box.checked=selected.has(item.id);
        box.onchange=()=>{
          if (single) selected.clear();
          if (box.checked) selected.add(item.id);else selected.delete(item.id);
          update();
          if (selectedOnly) {
            entry.remove();
            if (!list.childElementCount) list.setText('暂未选择');
          }
        };
        if (!inspect) tag(row,item.name,field);
        else {
          const title=row.createSpan({text:item.name});
          if (item.description) title.createEl('small',{text:item.description});
        }
        if (inspect) {
          const button=entry.createEl('button',{cls:'clickable-icon nf-choice-preview',
            attr:{'aria-label':'预览 · '+item.name+(item.description?' · '+item.description:''),type:'button'}});
          setIcon(button,'panel-top-open');
          button.onclick=()=>{void inspect(item,ordered).catch((e:unknown)=>{
            count.setText(e instanceof Error?e.message:'无法预览此记录');
          });};
        }
      }
      start+=60;
      if (start<ordered.length) {
        const more=list.createEl('button',{text:'显示更多'});
        more.onclick=()=>{more.remove();append();};
      }
    };
    append();
    list.scrollTop=0;
  };
  if (clear) clear.onclick=()=>{
    selected.clear();
    update();
    for (const input of list.querySelectorAll<HTMLInputElement>('input:checked')) input.checked=false;
  };
  if (toggle) toggle.onclick=()=>{selectedOnly=!selectedOnly;update();draw();};
  if (search) search.oninput=draw;
  update();draw();
  return {get:()=>[...selected],focus:()=>{
    if (!host.closest('body:is(.is-mobile,.is-phone)'))
      (search ?? list.querySelector<HTMLInputElement>('input:checked') ?? list.querySelector<HTMLInputElement>('input'))?.focus();
  }};
}

export function relations(app:App,host:HTMLElement,workspace:Workspace,path:string,field:CardField,key:string,raw:unknown) {
  const target=field.targetCollection!,title=titleKey(workspace.sources,target);
  const items=new Map<string,Item>(),links=new Map<string,string>();
  for (const row of workspace.rows.values()) {
    if (row.source!==target || !row.key.startsWith(field.targetFolder!+'/') || /[[\]|#\r\n]/.test(row.key)) continue;
    const name=memberLabel(row,title);
    items.set(row.key,{id:row.key,name,aliases:aliasNames(row.properties.aliases)});
  }
  distinguish([...items.values()]);
  const row=workspace.rows.get(path)!;
  for (const ref of raw==null || raw===''?[]:Array.isArray(raw)?raw:[raw]) {
    const id=typeof ref==='string' && resolveRuleLink(app,ref,row);
    if (!id || !items.has(id) || links.has(id)) throw Error('原关联有缺失或重复，已保留原值。请打开笔记核对后再修改。');
    links.set(id,ref);
  }
  const inverse=workspace.sources[row.source].properties[key].relation?.dual_property?.synced_property_name;
  const current=[...links.keys()];
  if (inverse) {
    for (const member of workspace.model.members(row,key)) if (!links.has(member.key)) {
      if (inverse!==field.inverseProperty || !items.has(member.key))
        throw Error('这条关联由对端维护，请在来源记录中修改。');
      current.push(member.key);
    }
  }
  const files=new Map([...items.keys()].map(id=>[id,app.vault.getFileByPath(id)]));
  const picker=choices(host,[...items.values()].sort((a,b)=>a.name.localeCompare(b.name)),current,key,field,
    (item,visible)=>previewMembers(app,host,files,visible.map(v=>v.id),visible.indexOf(item),workspace.sources,target));
  return {focus:picker.focus,get:()=>{
    const ids=picker.get();
    if (ids.length===current.length && ids.every((id,i)=>current[i]===id)) return raw;
    return ids.map(id=>{
      if (!files.get(id) || app.vault.getFileByPath(id)!==files.get(id)) throw Error('关联记录已移动或删除，请重新打开。');
      const name=items.get(id)!.name.replace(/[[\]|\r\n]/g,' ').trim();
      return links.get(id) ?? '[['+id.slice(0,-3)+(name?'|'+name:'')+']]';
    });
  }};
}
