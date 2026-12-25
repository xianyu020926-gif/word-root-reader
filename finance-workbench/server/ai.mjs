// AI 代理：把对话转给 DeepSeek（OpenAI 兼容接口），把流式结果简化成 data: {"text": "增量"}。密钥只用于这一次转发，不记录、不保存。
import { baseHeaders, HttpError, readJson } from './http.mjs';

const API = 'https://api.deepseek.com/chat/completions';
const BODY_LIMIT = 1e6;
const FIRST_BYTE = 60000;
const ROLES = new Set(['system', 'user', 'assistant']);
export const DEFAULT_MODEL = 'deepseek-v4-flash';

const upstreamError = (status, model) => ({
  400: new HttpError(502, `DeepSeek 不接受这个请求，请检查模型名（当前为 ${model}，用 DEEPSEEK_MODEL 修改）或缩短内容`),
  401: new HttpError(401, 'DeepSeek 密钥无效，请检查后重新填写'),
  402: new HttpError(402, 'DeepSeek 账户余额不足'),
  404: new HttpError(502, `DeepSeek 没有 ${model} 这个模型，用 DEEPSEEK_MODEL 修改`),
  429: new HttpError(429, '请求太频繁，请稍等一会儿再试'),
}[status] ?? new HttpError(502, `DeepSeek 服务异常（${status}），请稍后再试`));

function checkMessages(messages) {
  const ok = Array.isArray(messages) && messages.length > 0 && messages.length <= 200
    && messages.every(m => ROLES.has(m?.role) && typeof m.content === 'string' && m.content.trim());
  if (!ok) throw new HttpError(400, '对话内容格式不对');
  return messages.map(({ role, content }) => ({ role, content }));
}

/** 解析上游的事件流，逐段给出新增文字 */
async function* deltas(body) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of body) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      let text;
      try { text = JSON.parse(data).choices?.[0]?.delta?.content; } catch { continue; }
      if (text) yield text;
    }
  }
}

export async function handleAi(req, res, { env, fetch }) {
  const { messages } = (await readJson(req, BODY_LIMIT)) ?? {};
  const payload = checkMessages(messages);
  const key = String(req.headers['x-api-key'] || env.DEEPSEEK_API_KEY || '').trim();
  if (!key) throw new HttpError(401, '还没有配置 DeepSeek 密钥，可以在「偏好设置」里填写，或启动时设置 DEEPSEEK_API_KEY');
  if (!/^[\x21-\x7e]{8,200}$/.test(key)) throw new HttpError(401, 'DeepSeek 密钥格式不对');
  const model = env.DEEPSEEK_MODEL?.trim() || DEFAULT_MODEL;

  const abort = new AbortController();
  res.on('close', () => abort.abort()); // 浏览器停止或关闭页面时，同时停掉上游请求
  const timer = setTimeout(() => abort.abort(), FIRST_BYTE);
  let upstream;
  try {
    upstream = await fetch(API, {
      method: 'POST',
      redirect: 'error',
      signal: abort.signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: payload, stream: true, thinking: { type: 'disabled' } }),
    });
  } catch {
    throw new HttpError(502, '连不上 DeepSeek，请检查网络后再试');
  } finally {
    clearTimeout(timer);
  }
  if (!upstream.ok || !upstream.body) throw upstreamError(upstream.status, model);

  res.writeHead(200, { ...baseHeaders(), 'Content-Type': 'text/event-stream; charset=utf-8' });
  const emit = data => res.write(`data: ${JSON.stringify(data)}\n\n`);
  let any = false;
  try {
    for await (const text of deltas(upstream.body)) {
      any = true;
      emit({ text });
    }
    if (!any) emit({ error: 'DeepSeek 没有返回内容，请再试一次' });
  } catch {
    if (!abort.signal.aborted) emit({ error: '连接中断，回答不完整' });
  }
  res.end('data: [DONE]\n\n');
}
