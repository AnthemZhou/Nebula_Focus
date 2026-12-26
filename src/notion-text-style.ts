export const notionColors = {
  gray: '灰色', brown: '棕色', orange: '橙色', yellow: '黄色', green: '绿色',
  blue: '蓝色', purple: '紫色', pink: '粉色', red: '红色',
};
type Run = {text: string; marks: string[]; url?:string};
export type StyledText = {runs: Run[]};
export type RuleValue = string | number | boolean | null | StyledText | RuleValue[];
export const isStyled = (value: RuleValue): value is StyledText =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function displayRuleValue(value: RuleValue): string {
  if (Array.isArray(value)) return value.map(displayRuleValue).join(', ');
  if (isStyled(value)) return value.runs.map(run => run.text).join('');
  return value === null ? '' : String(value);
}
function runsOf(value: RuleValue): Run[] {
  if (isStyled(value)) return value.runs;
  if (Array.isArray(value)) return value.flatMap((item, i) => [...(i ? [{text:', ',marks:[]}] : []), ...runsOf(item)]);
  return [{text:displayRuleValue(value), marks:[]}];
}
function compact(runs: Run[]): StyledText | string {
  return runs.some(run => (run.url || run.marks.length) && run.text) ? {runs} : runs.map(run => run.text).join('');
}
function safeUrl(raw:string) {
  const value=raw.trim();
  if (!value || value.length>4096 || /[\p{Cc}\\]/u.test(value)) return;
  if (/^tel:\+?[0-9 ()-]{3,32}$/i.test(value) || /^mailto:[a-z0-9._+-]+@[a-z0-9.-]+$/i.test(value)) return value;
  if (!/^https?:\/\/[^/\s]/i.test(value)) return;
  try {
    const url=new URL(value);
    if (url.hostname && !url.username && !url.password) return url.href;
  } catch { /* Invalid links stay plain text. */ }
}
export function linkText(value:RuleValue,raw:string) {
  const url=safeUrl(raw);
  return compact(runsOf(value).map(run=>({...run,url})));
}
export function hasRuleLink(value:RuleValue):boolean {
  if (Array.isArray(value)) return value.some(hasRuleLink);
  return isStyled(value) && value.runs.some(run=>run.url && safeUrl(run.url));
}
export function joinText(a: RuleValue, b: RuleValue) {return compact([...runsOf(a), ...runsOf(b)]);}
function group(mark: string) {
  if (Object.hasOwn(notionColors,mark)) return 'color';
  if (mark.endsWith('_background') && Object.hasOwn(notionColors,mark.slice(0,-11))) return 'background';
  return ['b','i','u','s','c'].includes(mark) ? mark : undefined;
}
export function styleText(value: RuleValue, tokens: string[], remove: boolean) {
  if (remove && !tokens.length) return displayRuleValue(value);
  return compact(runsOf(value).map(run => {
    let marks = [...run.marks];
    for (const token of tokens) {
      const kind = group(token);
      if (!kind) continue;
      marks = marks.filter(mark => remove ? mark !== token : group(mark) !== kind);
      if (!remove) marks.push(token);
    }
    return {...run,marks};
  }));
}

export function renderRuleValue(el: HTMLElement, value: RuleValue, empty = '') {
  if (!isStyled(value) && !Array.isArray(value)) {el.setText(displayRuleValue(value) || empty); return;}
  el.empty();
  for (const run of runsOf(value)) {
    const url=run.url && safeUrl(run.url);
    const span=url && !el.closest('button') ? el.createEl('a',{text:run.text,cls:'bui-rule-link',
      attr:{href:url,target:'_blank',rel:'noopener noreferrer',title:url}}) : el.createSpan({text:run.text});
    if (url) span.onclick=span.onpointerdown=span.onmousedown=event=>event.stopPropagation();
    for (const mark of run.marks) span.classList.add('bui-notion-' + mark);
  }
}

// A link and the formula editor are distinct targets. Do not nest either
// interactive control inside the other, including in a virtualized table.
export function ruleTrigger(parent:HTMLElement,value:RuleValue,label:string,cls='bui-formula-trigger') {
  const wrapper=hasRuleLink(value)?parent.createSpan({cls:cls+' bui-linked-result'}):null;
  const output=wrapper?.createSpan({cls:'bui-linked-text'});
  const button=(wrapper??parent).createEl('button',{cls:wrapper?'bui-linked-edit':cls,
    attr:{'aria-label':label,title:label}});
  if (wrapper) button.setText('ƒ');
  renderRuleValue(output??button,value,'（空）');
  return {element:wrapper??button,button};
}
