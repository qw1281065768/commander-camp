import { RULESET_VERSION } from './engine.mjs?v=0.8.0';
export const REPLAY_RULESET = RULESET_VERSION;

export class ArenaApiError extends Error {
  constructor(message, status = 0, code = 'request_failed') {
    super(message); this.name = 'ArenaApiError'; this.status = status; this.code = code;
  }
}

/** Same-origin only. A role's private token is never added to a URL. */
export async function arenaRequest(path, { method = 'GET', body, token, signal, fetcher = fetch, timeout = 10000 } = {}) {
  if (!path.startsWith('/api/v1/') || path.includes('://')) throw new ArenaApiError('接口地址无效。');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once:true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, timeout);
  try {
    const response = await fetcher(path, {
      method, signal:controller.signal, cache:'no-store', credentials:'omit', redirect:'error',
      headers:{ Accept:'application/json', ...(body === undefined ? {} : {'Content-Type':'application/json'}), ...(token ? {Authorization:`Bearer ${token}`} : {}) },
      ...(body === undefined ? {} : {body:JSON.stringify(body)}),
    });
    let data;
    try { data = await response.json(); } catch { throw new ArenaApiError('未收到竞技场接口响应，请确认正在使用服务器版本。', response.status); }
    if (!response.ok) throw new ArenaApiError(data.error?.message || `请求未成功（${response.status}）`, response.status, data.error?.code);
    return data;
  } catch (error) {
    if (error instanceof ArenaApiError || signal?.aborted) throw error;
    if (controller.signal.aborted) throw new ArenaApiError('连接超时，可稍后重试。');
    throw new ArenaApiError('无法连接竞技场服务器，请检查连接后重试。');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}

export function replayAgrees(state, result) {
  return state.winner === result.winner && state.finishReason === result.finishReason &&
    Math.abs(state.time - result.time) < .0001 && state.fighters.every((fighter, index) => Math.abs(fighter.hp - result.hp[index]) < .0001);
}
