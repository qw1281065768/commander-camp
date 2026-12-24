import { createMatch, stepMatch, validateStrategy, RULESET_VERSION } from './engine.mjs?v=0.8.0';

const abortIfNeeded = signal => { if (signal?.aborted) throw new DOMException('已取消批量对战', 'AbortError'); };
const yieldTurn = () => new Promise(resolve => setTimeout(resolve, 0));

/** Independent seeded games. No mirrored duplication, outcome correction or altered stats. */
export async function evaluateDuel(strategies, { count = 100, firstSeed = 1, signal, onProgress, chunkTicks = 300 } = {}) {
  if (!Array.isArray(strategies) || strategies.length !== 2) throw new TypeError('需要双方策略。');
  const checked = strategies.map(validateStrategy);
  if (checked.some(item => !item.valid)) throw new TypeError(checked.flatMap(item => item.errors).join(' '));
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new RangeError('批量局数须为 1–1000。');
  if (!Number.isInteger(firstSeed) || firstSeed < 0 || firstSeed > 0xffffffff) throw new RangeError('种子须为 32 位非负整数。');
  if (!Number.isInteger(chunkTicks) || chunkTicks < 1 || chunkTicks > 1200) throw new RangeError('分段步数须为 1–1200。');
  const report = {
    rulesetVersion: RULESET_VERSION, names: checked.map(item => item.strategy.name), firstSeed,
    total: count, completed: 0, wins: [0, 0], draws: 0, knockouts: 0,
    damage: [0, 0], blocks: [0, 0], punishes: [0, 0], throws: [0, 0], matches: [],
  };
  abortIfNeeded(signal);
  onProgress?.(structuredClone(report));
  await yieldTurn();
  for (let index = 0; index < count; index++) {
    abortIfNeeded(signal);
    const seed = (firstSeed + index) >>> 0;
    const state = createMatch({ strategies: checked.map(item => item.strategy), seed, duration: 60 });
    let lastEvent = 0;
    while (state.status !== 'finished') {
      abortIfNeeded(signal);
      for (let tick = 0; tick < chunkTicks && state.status !== 'finished'; tick++) {
        if (state.tick >= 24000) throw new Error('对局超过模拟上限，未生成完整报告。');
        stepMatch(state);
        for (const event of state.events) {
          if (event.id <= lastEvent) continue;
          lastEvent = event.id;
          if (![0, 1].includes(event.actor) || !['hit', 'break'].includes(event.type)) continue;
          if (event.punish) report.punishes[event.actor]++;
          if (event.action === 'throw') report.throws[event.actor]++;
        }
      }
      if (state.status !== 'finished') await yieldTurn();
    }
    abortIfNeeded(signal);
    if (state.winner === 'draw') report.draws++;
    else report.wins[state.winner]++;
    if (state.finishReason === 'knockout') report.knockouts++;
    state.fighters.forEach((fighter, side) => {
      report.damage[side] += fighter.stats.damage;
      report.blocks[side] += fighter.stats.blocks;
    });
    report.matches.push({ seed, winner: state.winner, hp: state.fighters.map(fighter => fighter.hp), time: state.time, reason: state.finishReason });
    report.completed++;
    onProgress?.(structuredClone(report));
    await yieldTurn();
  }
  abortIfNeeded(signal);
  return report;
}
