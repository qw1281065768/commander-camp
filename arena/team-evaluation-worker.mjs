import { evaluateTeam } from './team-evaluation.mjs?v=0.8.1';
import { BENCHMARK_OPPONENTS } from './roster.mjs?v=0.8.1';

// A dedicated worker keeps all 54 complete simulations off the drawing thread.
self.onmessage = async ({ data }) => {
  try {
    const report = await evaluateTeam(data.team, {
      opponents: BENCHMARK_OPPONENTS, seed: data.seed, seedsPerScene: 3,
      onProgress: progress => self.postMessage({ type: 'progress', progress }),
    });
    self.postMessage({ type: 'complete', report });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || '测试未完成，请重新挑战。' });
  }
};
