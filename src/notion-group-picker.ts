import {Modal,setIcon,type App} from 'obsidian';
import {fitMobileSheet} from './mobile-sheet';
import {tag} from './notion-card-property';
import {cleanLink,type CardGroup,type CardField} from './notion-view-model';

interface Options {
  groups: CardGroup[];
  current: string;
  field?: CardField;
  choose:(name:string)=>void;
  card?: {
    title:string;
    peek?:()=>void;
    open?:(tab:boolean)=>void;
    clearsAll?:boolean;
  };
  closed():void;
}

export function groupLabel(name:string) {return name ? cleanLink(name) : '未分组';}

const normalize = (text:string) => text.trim().normalize('NFKC').toLocaleLowerCase();

/** Show just the visible caption and count. A relation may have a private
 * path in its value; retain it as an opaque selection key, never as an ID. */
export class GroupPicker extends Modal {
  private release?:()=>void;
  constructor(app:App,private options:Options) {super(app);}

  onOpen() {
    this.release=fitMobileSheet(this.contentEl);
    this.modalEl.addClass('nf-group-sheet');
    const {current,field,groups,card,choose}=this.options;
    this.setTitle(card?.open ? '卡片操作' : card ? '移至分组' : '切换分组');
    const host=this.contentEl;
    if (card) {
      host.createDiv({cls:'nf-group-source',text:card.title});
      if (card.open) {
        const bar=host.createDiv({cls:'nf-group-commands'});
        const add=(label:string,icon:string,run:()=>void) => {
          const button=bar.createEl('button',{attr:{type:'button'}});
          setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),icon);
          button.createSpan({text:label});
          button.onclick=()=>{this.close();run();};
        };
        if (card.peek) add('预览','panel-top-open',card.peek);
        add('打开','file-text',()=>card.open!(false));
        add('新标签','external-link',()=>card.open!(true));
      }
      host.createDiv({cls:'nf-group-hint',text:'从「'+groupLabel(current)+'」移至'});
    }
    const search=groups.length>6 ? host.createEl('input',{type:'search',placeholder:'搜索分组',attr:{'aria-label':'搜索分组'}}) : undefined;
    const list=host.createDiv({cls:'nf-group-options',attr:{role:'group','aria-label':card?'移至分组':'切换分组'}});
    const choices=groups.map(group=>({group,label:groupLabel(group.name)}));
    const render=()=>{
      const query=normalize(search?.value ?? '');
      const matching=query?choices.filter(item=>normalize(item.label).includes(query)):choices;
      list.empty();
      if (!matching.length) {list.createDiv({cls:'nf-group-hint',text:'没有匹配的分组',attr:{role:'status'}});return;}
      let index=0;
      const append=()=>{
        const end=Math.min(matching.length,index+60);
        for (;index<end;index++) {
          const {group:{name,rows},label}=matching[index], selected=name===current;
          const clear=card?.clearsAll && !name;
          const action=clear?'清除全部分组':selected?'当前分组':card?'移至':'切换到';
          const button=list.createEl('button',{cls:'nf-group-option',attr:{type:'button','aria-label':action+' · '+label}});
          if (selected) {
            button.setAttribute('aria-current','true');
            if (card) button.disabled=true;
          }
          if (name) tag(button,label,field);
          else button.createSpan({text:clear?'未分组（清除全部分组）':label});
          button.createSpan({cls:'nf-group-count',text:String(rows.length)});
          if (selected) setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),'check');
          button.onclick=()=>{this.close();choose(name);};
        }
        if (index<matching.length) {
          const more=list.createEl('button',{text:'更多分组',attr:{type:'button'}});
          more.onclick=()=>{
            more.remove();
            const first=list.childElementCount;
            append();
            (list.children[first] as HTMLButtonElement)?.focus();
          };
        }
      };
      append();
      list.scrollTop=0;
    };
    if (search) {
      // Keep the search and its matches in place through pointer-up. A :focus
      // rule alone would reveal the commands under the user's finger on blur.
      search.onfocus=()=>this.modalEl.classList.add('is-searching');
      search.oninput=render;
      search.onkeydown=e=>{
        if (e.isComposing) return;
        if (e.key==='Escape' && search.value) {
          e.preventDefault(); e.stopPropagation();
          search.value=''; render();
        }
        if (e.key==='ArrowDown') {
          e.preventDefault();
          list.querySelector<HTMLButtonElement>('button:enabled')?.focus();
        }
      };
    }
    render();
  }
  onClose() {
    this.release?.();
    this.contentEl.empty();
    this.options.closed();
  }
}
