export const notionColors = {
  gray: '灰色', brown: '棕色', orange: '橙色', yellow: '黄色', green: '绿色',
  blue: '蓝色', purple: '紫色', pink: '粉色', red: '红色',
};
type Run = {text: string; marks: string[]};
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
  return runs.some(run => run.marks.length && run.text) ? {runs} : runs.map(run => run.text).join('');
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
    return {text:run.text, marks};
  }));
}

export function renderRuleValue(el: HTMLElement, value: RuleValue, empty = '') {
  if (!isStyled(value) && !Array.isArray(value)) {el.setText(displayRuleValue(value) || empty); return;}
  el.empty();
  for (const run of runsOf(value)) {
    const span = el.createSpan({text:run.text});
    for (const mark of run.marks) span.classList.add('bui-notion-' + mark);
  }
}
