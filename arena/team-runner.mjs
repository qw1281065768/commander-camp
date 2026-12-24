import { createTeamSnapshot } from './team.mjs?v=0.8.1';

export const PRACTICE_SEED = 80501;
export function runTeamEvaluation(input, { signal, onProgress, seed = PRACTICE_SEED } = {}) {
  const team = createTeamSnapshot(input);
  return new Promise((resolve, reject) => {
    let worker;
    const aborted = () => new DOMException('测试已取消，不计入完整成绩。', 'AbortError');
    if (signal?.aborted) { reject(aborted()); return; }
    try { worker = new Worker(new URL('./team-evaluation-worker.mjs?v=0.8.1', import.meta.url), { type: 'module' }); }
    catch { reject(new Error('此浏览器未能启动综合测试。当前格斗与闯关仍可继续。')); return; }
    let finished = false;
    const finish = (error, value) => {
      if (finished) return;
      finished = true;
      worker.terminate();
      signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(value);
    };
    const abort = () => finish(aborted());
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (finished) return;
      if (data.type === 'progress') onProgress?.(data.progress);
      else if (data.type === 'complete') finish(null, data.report);
      else if (data.type === 'error') finish(new Error(data.message));
    };
    worker.onerror = () => finish(new Error('综合测试被中断，未生成成绩。可以重新挑战。'));
    worker.postMessage({ team, seed });
  });
}
