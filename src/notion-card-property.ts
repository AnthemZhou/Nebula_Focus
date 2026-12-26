import {setIcon} from 'obsidian';
import {ideaTone} from './idea-table';
import {calendarParts} from './notion-datetime-cell';
import {numberText} from './notion-number';
import {cleanLink,type CardField} from './notion-view-model';

export function tag(host:HTMLElement,value:string,spec?:CardField) {
  const label = host.createSpan({cls:'nf-card-tag bui-native-tag',text:value});
  const tone = spec?.optionColors?.[value];
  label.dataset.buiTone = typeof tone === 'string' ? tone : spec ? ideaTone(value,'') : 'default';
}
export function property(host:HTMLElement,value:unknown,spec:CardField|undefined,openRef:(path:string,tab:boolean)=>void,end?:string) {
  const values = Array.isArray(value) ? value : [value];
  // Do not lay out hundreds of back-links in one gallery card. Expansion
  // stays in this field, so the first tap doesn't also open the parent card.
  if (values.length>4 && (spec?.type==='relation' || values.every(v=>typeof v==='string' && v.startsWith('[[')))) {
    values.slice(0,3).forEach(v=>property(host,v,spec,openRef));
    const expanded=host.createSpan({cls:'nf-links-expanded'});
    const more=host.createEl('button',{cls:'nf-links-more',attr:{type:'button'}});
    const collapse=host.createEl('button',{cls:'nf-links-more',text:'收起',attr:{type:'button'}});
    let shown=3;
    const paint=()=>{
      const remaining=values.length-shown;
      collapse.hidden=shown===3;
      more.hidden=remaining===0;
      more.setAttribute('aria-expanded',String(shown>3));
      more.setText('另 '+remaining+' 条');
      more.setAttribute('aria-label','显示更多关联 · 剩余 '+remaining+' 条');
    };
    more.onclick=e=>{
      e.stopPropagation();
      const batch=values.slice(shown,shown+30);
      for (const raw of batch) property(expanded,raw,spec,openRef);
      shown+=batch.length;
      paint();
      if (more.hidden) collapse.focus({preventScroll:true});
    };
    collapse.onclick=e=>{
      e.stopPropagation();
      expanded.empty();shown=3;paint();more.focus({preventScroll:true});
    };
    paint();
    return;
  }
  for (const raw of values) {
    if (raw == null || raw === '') continue;
    if (spec?.type === 'select' || spec?.type === 'multi-select' || spec?.type === 'status') tag(host,String(raw),spec);
    else if (typeof raw === 'boolean') {
      const icon = host.createSpan({cls:'nf-card-check',attr:{'aria-label':raw?'已勾选':'未勾选'}});
      setIcon(icon,raw?'square-check':'square');
    } else if (typeof raw === 'number' || typeof raw === 'string') {
      const text = String(raw);
      const date = calendarParts(text);
      const dateText = (d:NonNullable<ReturnType<typeof calendarParts>>) => d.day.replace(/-/g,'/')+(d.time?' '+d.time:'');
      const until = end && calendarParts(end);
      const visible = date ? dateText(date)+(until?' → '+dateText(until):'') :
        typeof raw==='number' ? numberText(raw,'number')! : cleanLink(text);
      const ref = /^!?\[\[([^|#\]]+)(?:#[^|\]]*)?(?:\|[^\]]*)?\]\]$/.exec(text);
      if (/^https?:\/\/[^\s]+$/i.test(text)) {
        const link=host.createEl('a',{cls:'nf-card-url',text,attr:{href:text,rel:'noopener noreferrer',target:'_blank'}});
        link.onclick=e=>e.stopPropagation();
      } else if (!ref) {
        const value=host.createSpan({cls:'nf-card-value',text:visible,attr:typeof raw==='number'?{title:text}:{}});
        if (date) value.dataset.kind='date';
        else if (typeof raw==='number') value.dataset.kind='number';
      }
      else {
        const link=host.createEl('button',{cls:'nf-card-ref',text:visible});
        link.onclick=event=>{event.stopPropagation();openRef(ref[1],event.metaKey||event.ctrlKey);};
      }
    }
  }
}
