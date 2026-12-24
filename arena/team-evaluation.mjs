import { createMatch, stepMatch, RULESET_VERSION, validateStrategy } from './engine.mjs?v=0.8.1';
import { createScenario, SCENARIOS, SCENARIO_VERSION } from './scenarios.mjs?v=0.8.1';
import { createTeamSnapshot, TEAM_SCENES } from './team.mjs?v=0.8.1';

export const TEAM_EVALUATION_VERSION = 'circuit-team-evaluation-v1';
export const DEFAULT_SEEDS_PER_SCENE = 3;
const MATCH_DURATION = 60;
const MAX_TICKS = 24000;
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const round = value => Math.round(value * 10000) / 10000;
const points = outcome => outcome === 'win' ? 1 : outcome === 'draw' ? .5 : 0;

function checkAbort(signal) {
  if (signal?.aborted) {
    const error = new Error('队伍评测已取消，未生成完整评分。');
    error.name = 'AbortError';
    throw error;
  }
}

function yieldToUI(signal) {
  checkAbort(signal);
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const abort = () => {
      clearTimeout(timer);
      cleanup();
      try { checkAbort(signal); } catch (error) { reject(error); }
    };
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => { cleanup(); resolve(); }, 0);
    if (signal?.aborted) abort();
  });
}

function executionKey(strategy) {
  return JSON.stringify(strategy.rules.map(rule => ({ when: rule.when, action: rule.action, chance: rule.chance ?? 1, cooldown: rule.cooldown ?? 0 })));
}

function captureOpponents(opponents) {
  if (!Array.isArray(opponents) || opponents.length !== 3) throw new TypeError('评测需要 3 个不同的固定对手策略。');
  const captured = [...opponents].map((strategy, index) => {
    // The team snapshot also rejects sparse/non-data structures before engine validation.
    const normalized = createTeamSnapshot(strategy);
    if (normalized.strategies.length !== 1 || Object.hasOwn(strategy, 'format')) throw new TypeError(`对手 ${index + 1} 必须是单个策略。`);
    const checked = validateStrategy(normalized.strategies[0]);
    return checked.strategy;
  });
  if (new Set(captured.map(executionKey)).size !== 3) throw new TypeError('3 个固定对手必须使用不同的规则，改名不算不同打法。');
  return freeze(captured);
}

function summary(identity = {}) {
  return { ...identity, totalGames: 0, independentPairs: 0, wins: 0, draws: 0, losses: 0, score: 0, mirrorConsistentPairs: 0, mirrorConsistency: 0, pointSum: 0 };
}

function addPair(target, pair, consistent) {
  target.independentPairs++;
  target.mirrorConsistentPairs += Number(consistent);
  target.pointSum += (points(pair[0].outcome) + points(pair[1].outcome)) / 2;
  for (const game of pair) {
    target.totalGames++;
    target[{ win: 'wins', draw: 'draws', loss: 'losses' }[game.outcome]]++;
  }
}

function finishSummary(target) {
  target.score = round(target.pointSum / target.independentPairs * 100);
  target.mirrorConsistency = target.mirrorConsistentPairs / target.independentPairs;
  delete target.pointSum;
  return target;
}

/**
 * A local reproducible benchmark against three PUBLIC benchmark strategies.
 * Opponents are included in the replay report; private entrants are never copied
 * into it. Keep the original team snapshot locally to replay its recorded slot.
 * Inputs are captured before the first callback.
 * Each seed schedules two real games; mirrored streams follow their entrants.
 * onProgress is synchronous and contains counts, never a partial final score.
 * Aborting (including in the final callback) rejects instead of returning a report.
 */
export async function evaluateTeam(input, { opponents, seedsPerScene = DEFAULT_SEEDS_PER_SCENE, seed = 42, signal, onProgress, yieldEvery = 600 } = {}) {
  checkAbort(signal);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('评测 seed 必须是 0–4294967295 的整数。');
  if (!Number.isInteger(seedsPerScene) || seedsPerScene < 1 || seedsPerScene > 100) throw new RangeError('seedsPerScene 必须是 1–100 的整数。');
  if (!Number.isInteger(yieldEvery) || yieldEvery < 1 || yieldEvery > MAX_TICKS) throw new RangeError('yieldEvery 必须是 1–24000 的整数。');
  if (onProgress !== undefined && typeof onProgress !== 'function') throw new TypeError('onProgress 必须是函数。');
  const team = createTeamSnapshot(input);
  const rivals = captureOpponents(opponents);
  const perScene = TEAM_SCENES.map(id => summary({ id, label: SCENARIOS.find(scene => scene.id === id).label }));
  const perOpponent = rivals.map((opponent, index) => summary({ index, id: opponent.id, name: opponent.name }));
  const totals = summary();
  const records = [];
  const schedule = [];
  let randomState = seed;
  // A full-period uint32 permutation yields distinct scheduled seeds. This is
  // simulation randomness only and is separate from both fighter streams.
  const nextSeed = () => (randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0);
  for (const sceneId of TEAM_SCENES) {
    for (let opponentIndex = 0; opponentIndex < rivals.length; opponentIndex++) {
      for (let sample = 0; sample < seedsPerScene; sample++) {
        const sceneSeed = nextSeed();
        schedule.push(freeze({ pairId: schedule.length, sceneId, sceneSeed, seed: nextSeed(), opponentIndex, sample, slot: team.lineup[sceneId], scenario: createScenario(sceneId, sceneSeed) }));
      }
    }
  }
  const totalGames = schedule.length * 2;
  function progress(entry, entrantSeat) {
    onProgress?.(Object.freeze({ completed: records.length, total: totalGames, sceneId: entry.sceneId, opponentIndex: entry.opponentIndex, opponentName: rivals[entry.opponentIndex].name, entrantSeat, pairId: entry.pairId }));
    checkAbort(signal);
  }
  progress(schedule[0], 0);
  await yieldToUI(signal);

  for (const entry of schedule) {
    const pair = [];
    for (const entrantSeat of [0, 1]) {
      checkAbort(signal);
      const candidate = team.strategies[entry.slot];
      const opponent = rivals[entry.opponentIndex];
      const streamIds = entrantSeat === 0 ? [0, 1] : [1, 0];
      const strategies = entrantSeat === 0 ? [candidate, opponent] : [opponent, candidate];
      const state = createMatch({ strategies, scenario: entry.scenario, seed: entry.seed, streamIds, duration: MATCH_DURATION });
      let ticks = 0;
      while (state.status !== 'finished') {
        checkAbort(signal);
        for (let count = 0; count < yieldEvery && state.status !== 'finished'; count++) {
          if (++ticks > MAX_TICKS) throw new Error('对局超过模拟步数上限，未生成完整评测结果。');
          stepMatch(state);
        }
        if (state.status !== 'finished') await yieldToUI(signal);
      }
      if (![0, 1, 'draw'].includes(state.winner) || !Number.isFinite(state.time) || state.time < 0 || state.time > MATCH_DURATION || state.fighters.some(fighter => !Number.isFinite(fighter.hp))) throw new Error('引擎返回了无效结果，未生成完整评测评分。');
      const outcome = state.winner === 'draw' ? 'draw' : state.winner === entrantSeat ? 'win' : 'loss';
      const record = freeze({
        index: records.length, pairId: entry.pairId, sceneId: entry.sceneId, sceneSeed: entry.sceneSeed, scenario: entry.scenario,
        seed: entry.seed, opponentIndex: entry.opponentIndex, entrantSeat, slot: entry.slot, winner: state.winner, outcome,
        hp: state.fighters[entrantSeat].hp, opponentHp: state.fighters[1 - entrantSeat].hp, time: state.time,
        streamIds, matchDuration: MATCH_DURATION,
      });
      records.push(record);
      pair.push(record);
      progress(entry, entrantSeat);
      // Also yield between mirrors and after the final completed game.
      await yieldToUI(signal);
    }
    const [first, mirror] = pair;
    const consistent = first.outcome === mirror.outcome && first.hp === mirror.hp && first.opponentHp === mirror.opponentHp && first.time === mirror.time;
    addPair(totals, pair, consistent);
    addPair(perScene[TEAM_SCENES.indexOf(entry.sceneId)], pair, consistent);
    addPair(perOpponent[entry.opponentIndex], pair, consistent);
  }
  checkAbort(signal);
  return freeze({
    status: 'complete', protocolVersion: TEAM_EVALUATION_VERSION, rulesetVersion: RULESET_VERSION, scenarioVersion: SCENARIO_VERSION,
    seed, seedsPerScene, matchDuration: MATCH_DURATION, teamName: team.name, lineup: { ...team.lineup },
    ...finishSummary(totals), perScene: perScene.map(finishSummary), perOpponent: perOpponent.map(finishSummary), opponents: rivals, records,
  });
}
