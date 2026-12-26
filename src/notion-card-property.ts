import {setIcon} from 'obsidian';
import {calendarParts} from './notion-datetime-cell';
import {numberText} from './notion-number';
import {cleanLink,type CardField} from './notion-view-model';

export function tag(host:HTMLElement,value:string,spec?:CardField) {
  const label = host.createSpan({cls:'nf-card-tag bui-native-tag',text:value});
  const tone = spec?.optionColors?.[value];
  label.dataset.buiTone = typeof tone === 'string' ? tone : 'default';
}
export function property(host:HTMLElement,value:unknown,spec:CardField|undefined,openRef:(path:string,tab:boolean)=>void,end?:string) {
  const values = Array.isArray(value) ? value : [value];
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
      } else if (!ref) host.createSpan({cls:'nf-card-value',text:visible,attr:typeof raw==='number'?{title:text}:{}});
      else {
        const link=host.createEl('button',{cls:'nf-card-ref',text:visible});
        link.onclick=event=>{event.stopPropagation();openRef(ref[1],event.metaKey||event.ctrlKey);};
      }
    }
  }
}
