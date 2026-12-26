import {object} from './record-rules';
import type {Transport} from './assistant-engine';

export type Bubble = {
  kind: 'user' | 'assistant' | 'error' | 'record';
  text: string;
  path?: string;
  changed?: boolean;
  activity?: {seconds: number; steps: string[]};
  vote?: 'up' | 'down';
  savedPath?: string;
};
export type DockNotice = {kind: 'question' | 'success' | 'error' | 'reply'; text: string; path?: string};

export const QUICK_PROMPT = '\n当前是页面快捷指令。仅当需要用户判断、授权或补充信息才能继续时，请在回复第一行写「【请确认】」后紧跟一个简短完整的问题（含选项，最多 90 字），详细说明另起一段。可直接完成时无需询问。不要在问题里放执行过程、链接、代码或内部参数。';

export function quickReply(text: string) {
  const clean = text.trim().replace(/^「?【请确认】」?\s*/, '');
  const lines = clean.split('\n').map(line => line.trim()).filter(Boolean);
  const last = lines.at(-1) ?? '';
  // Some models omit the marker. Only surface a short question, never the
  // preceding explanation, raw links, scratch work or a multi-paragraph reply.
  const marked = clean !== text.trim();
  const options = lines.filter(line => /^\d+[.、)]\s*/.test(line));
  const trailingQuestion = last.replace(/[。！!]+$/, '').split(/[。！!]/).at(-1)?.trim();
  let question = marked ? lines[0] : trailingQuestion;
  if (!marked && options.length > 1 && options.length <= 4 && (options.includes(last) || /[？?]$/.test(last))) {
    const prompt = lines.find(line => /[？?]$|请(?:选择|确认)/.test(line));
    if (prompt) question = prompt + ' ' + options.join('  ');
  }
  const needsAnswer = marked || question !== trailingQuestion || /[？?]$|^(请(?:问|确认|补充|提供|选择|指定)|需要你)/.test(question ?? '');
  if (!needsAnswer) return {text: clean};
  const brief = question?.replace(/\*\*|__|`/g, '').trim();
  return {text: clean, question: brief && brief.length <= 120 && !/(?:https?:|obsidian:|<|\[\[|tool_calls|\bschema\b)/i.test(brief)
    ? brief : '需要你补充信息，请点气泡查看问题。'};
}

export function dockResult(turn: Bubble[], question?: string, failed = false): DockNotice {
  const records = turn.filter(row => row.kind === 'record');
  const changed = records.filter(row => row.changed);
  const last = turn.at(-1);
  if (last?.kind === 'error') {
    const text = last.text.startsWith('已停止') ? '已停止' : '处理遇到问题，点气泡查看';
    return {kind: 'error', text: changed.length ? `已写入 ${changed.length} 条，${text}` : text};
  }
  if (last?.text === '已取消本次操作。' && !records.length) return {kind:'reply', text:'已取消'};
  if (question) return {kind: 'question', text: question};
  if (failed) return {kind: 'error', text: '有操作未完成，点气泡查看'};
  if (records.length === 1) return {kind: 'success', text: records[0].text, path: records[0].path};
  if (records.length) return {kind: 'success', text: `已写入 ${changed.length} 条` +
    (changed.length < records.length ? `，${records.length - changed.length} 条无需更改` : '')};
  return {kind: 'reply', text: '有新回复'};
}

export function chatFeatures(endpoint: string, model: string) {
  const deepseek = /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(endpoint.trim());
  return {thinking: deepseek, search: deepseek && model.trim() === 'deepseek-flash'};
}

// These are intentionally isolated from the record loop. A fresh answer
// must not retry a write; web queries get no vault context or conversation.
export async function readOnlyAnswer(transport: Transport, signal: AbortSignal, model: string,
  input: {query: string} | {prompt: string; answer: string}, thinking?: boolean) {
  const search = 'query' in input;
  const raw = await transport({
    model, stream: false,
    ...(thinking === undefined ? {} : {thinking: {type: thinking ? 'enabled' : 'disabled'}}),
    ...(search ? {tools: [{type: 'deepseek_web_search'}]} : {}),
    messages: [
      {role: 'system', content: search
        ? '使用联网搜索回答当前问题。无法访问用户的笔记库，不执行任何写入。'
        : '根据用户问题与上次答复重新生成更清晰的回答。只使用已有事实与操作结果，不能再次执行操作，不得声称发生了新写入。'},
      {role: 'user', content: search ? input.query : JSON.stringify(input)},
    ],
  }, signal);
  if (signal.aborted) throw Error('已停止');
  const choice: unknown = object(raw) && Array.isArray(raw.choices) ? raw.choices[0] : undefined;
  const message = object(choice) && object(choice.message) ? choice.message : undefined;
  if (!message || typeof message.content !== 'string' || !message.content.trim()) throw Error('没有收到有效答复，请重试');
  const sources = new Map<string, string>();
  if (search && Array.isArray(message.annotations)) for (const entry of message.annotations) {
    if (!object(entry) || !object(entry.url_citation)) continue;
    const {url, title} = entry.url_citation;
    if (typeof url !== 'string' || !/^https?:\/\/[^\s<>]+$/i.test(url)) continue;
    sources.set(url, typeof title === 'string' ? title.replace(/[[\]\\\r\n]/g, ' ') : url);
  }
  const links = [...sources].map(([url, title]) => '- [' + title + '](<' + url + '>)');
  return message.content + (links.length ? '\n\n**参考来源**\n\n' + links.join('\n') : '');
}
