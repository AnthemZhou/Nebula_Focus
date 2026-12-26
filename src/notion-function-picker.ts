import {isImeKey} from './ime-key';
import {Modal,type App} from 'obsidian';
import {fitMobileSheet} from './mobile-sheet';
import {callTemplate,findHelp,formulaHelp,type FormulaHelp} from './notion-formula-help';
import type {RuleProperty} from './notion-rule-model';

let sequence=0;
export class FunctionPicker extends Modal {
  private release?:()=>void;
  constructor(app:App,private fields:Record<string,RuleProperty>,private exclude:string,
    private selected:string,private choose:(fn:FormulaHelp)=>void) {super(app);}
  onOpen() {
    const host=this.contentEl,items=formulaHelp(this.fields,this.exclude);
    this.release=fitMobileSheet(host);
    this.modalEl.addClass('nf-function-sheet');
    this.setTitle('插入函数');
    const controls=host.createDiv({cls:'nf-function-controls'});
    const id='nf-functions-'+(++sequence);
    const search=controls.createEl('input',{type:'search',placeholder:'搜函数',
      attr:{'aria-label':'搜索函数或用途',autocapitalize:'off',autocorrect:'off',spellcheck:'false',
        role:'combobox','aria-expanded':'true','aria-controls':id,'aria-autocomplete':'list'}});
    const category=controls.createEl('select',{attr:{'aria-label':'函数分类'}});
    category.createEl('option',{value:'',text:'全部'});
    for (const group of new Set(items.map(item=>item.group)))
      category.createEl('option',{value:group,text:group==='成员与页面'?'引用':group});
    const hint=host.createDiv({cls:'nf-function-caption',attr:{role:'status'}});
    const list=host.createDiv({cls:'nf-function-list',attr:{id,role:'listbox','aria-label':'可用函数'}});
    let buttons:HTMLButtonElement[]=[],active=-1;
    const point=(index:number)=>{
      buttons[active]?.setAttribute('aria-selected','false');
      active=index;
      if (index<0) {search.removeAttribute('aria-activedescendant');return;}
      const item=buttons[active];
      item.setAttribute('aria-selected','true');
      search.setAttribute('aria-activedescendant',item.id);
      const top=item.offsetTop,bottom=top+item.offsetHeight;
      if (!index || top<list.scrollTop || item.offsetHeight>list.clientHeight) list.scrollTop=top;
      else if (bottom>list.scrollTop+list.clientHeight) list.scrollTop=bottom-list.clientHeight;
    };
    const show=()=>{
      const visible=findHelp(items,search.value,category.value);
      hint.setText(!visible.length?'没有匹配项。换个关键词或切换分类试试。':
        visible.length+' 个函数 · '+(this.selected?'可用选中文字作为第一个参数':'点选插入示例，可编辑参数'));
      list.empty();
      active=-1;
      buttons=visible.map((fn,i)=>{
        const button=list.createEl('button',{cls:'nf-function-item',attr:{
          id:id+'-'+i,type:'button',role:'option','aria-selected':'false',tabindex:'-1'}});
        const line=button.createSpan({cls:'nf-function-name'});
        line.createEl('code',{text:fn.name});
        line.createSpan({text:fn.description});
        const selection=this.selected.length>36?this.selected.slice(0,35)+'…':this.selected;
        button.createEl('code',{cls:'nf-function-example',text:callTemplate(fn,selection).text});
        button.onclick=()=>{this.close();this.choose(fn);};
        return button;
      });
      list.scrollTop=0;
      point(search.value.trim() && buttons.length?0:-1);
    };
    search.oninput=category.onchange=show;
    search.onkeydown=event=>{
      if (isImeKey(event) || !buttons.length) return;
      const count=buttons.length;
      if (event.key==='ArrowDown' || event.key==='ArrowUp') {
        event.preventDefault();
        point(event.key==='ArrowDown'?(active+1)%count:(active<=0?count-1:active-1));
      } else if (event.key==='Enter' && (active>=0 || count===1)) {
        event.preventDefault();
        buttons[Math.max(0,active)].click();
      }
    };
    show();
    if (!host.ownerDocument.body.matches('.is-mobile,.is-phone')) search.focus();
  }
  onClose() {this.release?.();this.contentEl.empty();}
}
