import {requestUrl} from 'obsidian';
import {object} from './record-rules';

// Accept a copied header as well as a bare token. Also normalize existing
// SecretStorage entries at use time, without silently rewriting them.
export function apiKey(value?: string) {
  if (!value?.trim()) return undefined;
  const unquote = (s: string) => s.replace(/^(["'`])(.+)\1$/, '$2').trim();
  const raw = unquote(value.replace(/[\u200b\u2060\ufeff]/gu, '').trim());
  const key = unquote(raw.replace(/^(?:authorization\s*:\s*)?(?:bearer\s+)+/i, ''));
  if (!key || /^bearer$/i.test(key) || /[^!-~]|["'`]|\*{3}|\.{3}/.test(key)) {
    throw Error('密钥格式不完整或含有无效字符，请从服务商控制台复制完整的 API 密钥。');
  }
  return key;
}

function serviceName(url: string) {
  const origin = new URL(url).origin;
  return origin === 'https://api.deepseek.com' ? 'DeepSeek' : origin === 'https://api.openai.com' ? 'OpenAI' : '当前服务商';
}

function httpError(url: string, status: number, checking: boolean) {
  const service = serviceName(url);
  if (status === 401) {
    const action = checking ? '请从该服务商控制台重新复制完整密钥。' : '请在「AI 设置」中验证密钥。';
    return Error(`${service} 认证失败（HTTP 401）。${action}`);
  }
  if (status === 402 && service === 'DeepSeek') return Error('DeepSeek API 余额不足（HTTP 402），请检查开放平台账户余额。');
  if (checking && [403, 404, 405].includes(status)) return Error(`无法读取模型列表（HTTP ${status}）。请检查接口地址和读取权限，暂时无法判断密钥是否有效。`);
  if (status === 403) return Error(`${service} 拒绝访问（HTTP 403），请检查账号和模型权限。`);
  if (status === 429) return Error('请求受限（HTTP 429），请稍后重试或检查服务商用量限制。');
  return Error(`AI 请求失败（HTTP ${status}）。请检查接口地址和服务商配置。`);
}

// Verification uses the same authentication as chat, but never builds a
// message, calls a tool, or includes any vault context.
export async function assistantRequest(url: string, key: string | undefined, signal: AbortSignal, body?: Record<string, unknown>): Promise<unknown> {
  if (signal.aborted) throw Error('已停止');
  const checking = body === undefined;
  const headers: Record<string, string> = key ? {Authorization: `Bearer ${key}`} : {};
  if (!checking) headers['Content-Type'] = 'application/json';
  let timer: number | undefined;
  let stop: (() => void) | undefined;
  const send = async () => {
    try {
      return await requestUrl({url, headers, throw: false, ...(checking ? {method: 'GET'} : {method: 'POST', body: JSON.stringify(body)})});
    } catch {
      // The HTTP client's error and API response may echo the credential.
      throw Error('无法连接 AI 服务，请检查网络和 API 地址。');
    }
  };
  try {
    const response = await Promise.race([
      send(),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error(checking ? '验证超时，请检查网络后重试。' : '请求超过 90 秒，请检查网络；已保存的记录会保留')), checking ? 15_000 : 90_000);
        stop = () => reject(Error('已停止；已保存的记录会保留'));
        signal.addEventListener('abort', stop, {once: true});
      }),
    ]);
    if (signal.aborted) throw Error('已停止');
    if (response.status < 200 || response.status >= 300) throw httpError(url, response.status, checking);
    try {return response.json as unknown;}
    catch {throw Error('服务未返回有效的 JSON 数据，请检查 API 地址。');}
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
    if (stop) signal.removeEventListener('abort', stop);
  }
}

export async function checkApiKey(chatUrl: string, key: string, model: string, signal: AbortSignal) {
  const url = chatUrl.replace(/\/chat\/completions$/, '/models');
  const result = await assistantRequest(url, key, signal);
  if (!object(result) || !Array.isArray(result.data) || !result.data.every(item => object(item) && typeof item.id === 'string')) {
    throw Error('未收到有效的模型列表，无法确认认证结果。请检查 API 地址。');
  }
  const service = serviceName(url);
  const message = service === '当前服务商' ? '模型列表可访问。' : `${service} 密钥验证通过。`;
  if (model && !result.data.some(item => object(item) && item.id === model)) return message + '列表中未找到当前模型，请核对模型 ID。';
  return message;
}
