import { PRESETS, createMatch, stepMatch, validateStrategy, RULESET_VERSION } from './engine.mjs?v=0.8.0';

export const BENCHMARK_VERSION = 'circuit-lab-v2';
export { RULESET_VERSION };

const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

/** A captured roster: callers cannot mutate the opponents between matches. */
export const benchmarkStrategies = freeze(JSON.parse(JSON.stringify(PRESETS)));

const round = value => Math.round(value * 10000) / 10000;
const score = (wins, draws, total) => Math.round((wins + draws * .5) / total * 100);
const tickLimit = 24000;
const chunkTicks = 180;
const connectedTypes = new Set(['hit', 'block', 'break']);

function checkAbort(signal) {
  if (!signal?.aborted) return;
  const error = new Error('基准评测已取消。');
  error.name = 'AbortError';
  throw error;
}

function yieldToUI(signal) {
  checkAbort(signal);
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const abort = () => {
      clearTimeout(timer);
      cleanup();
      const error = new Error('基准评测已取消。');
      error.name = 'AbortError';
      reject(error);
    };
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => { cleanup(); resolve(); }, 0);
    if (signal?.aborted) abort();
  });
}

function diagnosticsFor(report) {
  const diagnostics = [];
  if (report.metrics.damageDealt === 0) {
    diagnostics.push({ title: '六局均未造成伤害', detail: '本轮记录的造成伤害合计为 0；可结合出招次数和未执行规则检查这套脚本。', tone: 'warn' });
  }
  if (report.metrics.attackAttempts === 0) {
    diagnostics.push({ title: '没有攻击起手', detail: '六局中没有记录到攻击动作起手，有效触达率无数据，显示为 --。', tone: 'neutral' });
  } else if (report.metrics.accuracy < 35) {
    diagnostics.push({ title: '有效触达率偏低', detail: `${report.metrics.attackAttempts} 次攻击起手中，${report.metrics.connectedAttacks} 次至少产生一次命中、格挡或破防，有效触达率为 ${report.metrics.accuracy}%。比赛结束前尚未触达的起手也计入分母。`, tone: 'warn' });
  }
  const unused = report.rules.filter(rule => rule.selections === 0);
  if (unused.length) {
    const names = unused.slice(0, 4).map(rule => `${rule.index + 1}. ${rule.label}`).join('、');
    diagnostics.push({ title: `${unused.length} 条规则未被选用`, detail: `这六局没有执行：${names}${unused.length > 4 ? '等' : ''}。这不代表它们在其他对局中不会满足条件。`, tone: 'neutral' });
  }
  const highest = Math.max(...report.opponents.map(opponent => opponent.score));
  const lowest = Math.min(...report.opponents.map(opponent => opponent.score));
  if (highest === lowest) {
    diagnostics.push({ title: '对三类对手的积分相同', detail: `每类对手换边两局，积分均为 ${highest}/100。这是固定对局的结果，不能据此推断对其他脚本的胜率。`, tone: highest > 50 ? 'good' : 'neutral' });
  } else {
    const strongest = report.opponents.filter(opponent => opponent.score === highest).map(opponent => opponent.name).join('、');
    const weakest = report.opponents.filter(opponent => opponent.score === lowest).map(opponent => opponent.name).join('、');
    diagnostics.push({ title: '本轮最好与最弱对局', detail: `对 ${strongest} 的积分最高（${highest}/100）；对 ${weakest} 最低（${lowest}/100）。每类仅包含固定条件下的换边两局。`, tone: 'neutral' });
  }
  return diagnostics;
}

/**
 * Run six real, deterministic matches: each fixed opponent, once on each side.
 * onProgress receives { completed, total, opponentName, side } at zero and after
 * each match. Abort rejects with an AbortError and never returns a partial score.
 */
export async function evaluateStrategy(strategy, { onProgress, signal } = {}) {
  checkAbort(signal);
  const validated = validateStrategy(strategy);
  if (!validated.valid) throw new TypeError(validated.errors.join(' '));
  const candidate = validated.strategy;
  const totalMatches = benchmarkStrategies.length * 2;
  const report = {
    strategyName: candidate.name,
    benchmarkVersion: BENCHMARK_VERSION,
    rulesetVersion: RULESET_VERSION,
    generatedAt: '',
    totalMatches,
    wins: 0, draws: 0, losses: 0, score: 0,
    opponents: [],
    matches: [],
    metrics: { attackAttempts: 0, connectedAttacks: 0, accuracy: null, damageDealt: 0, damageTaken: 0, blocks: 0, dodges: 0, jumps: 0, specials: 0, maxCombo: 0 },
    rules: candidate.rules.map((rule, index) => ({ index, label: rule.label, action: rule.action, selections: 0 })),
    diagnostics: [],
    methodology: '固定三个预设对手各换边一局，共六局；规则、出生位置和种子固定，概率选择由固定种子驱动，不提供统计置信度。积分=(胜场+0.5×平局)/6×100。伤害数据为各局合计。有效触达率按唯一攻击起手计数，产生过命中、格挡或破防即算触达；三段必杀仅算一次，结束前已起手但未触达的攻击仍计入分母。规则执行次数按真实起手计，不重复计每帧观察。',
  };
  onProgress?.({ completed: 0, total: totalMatches, opponentName: benchmarkStrategies[0].name, side: 0 });
  await yieldToUI(signal);

  for (const opponent of benchmarkStrategies) {
    const opponentReport = { id: opponent.id, name: opponent.name, wins: 0, draws: 0, losses: 0, score: 0, damageDealt: 0, damageTaken: 0 };
    for (const side of [0, 1]) {
      checkAbort(signal);
      const strategies = side === 0 ? [candidate, opponent] : [opponent, candidate];
      const state = createMatch({ strategies, seed: 42, duration: 60, streamIds: side === 0 ? [0, 1] : [1, 0] });
      const attempts = new Set();
      const connected = new Set();
      let eventId = 0;
      let lastDecision = null;
      let steps = 0;
      while (state.status !== 'finished') {
        checkAbort(signal);
        for (let count = 0; count < chunkTicks && state.status !== 'finished'; count++) {
          if (++steps > tickLimit) throw new Error('基准对局未在模拟步数上限内结束，未生成评测结果。');
          stepMatch(state);
          for (const event of state.events) {
            if (event.id <= eventId) continue;
            eventId = event.id;
            if (event.actor !== side || (event.type !== 'attack' && !connectedTypes.has(event.type))) continue;
            if (!Number.isInteger(event.actionId)) throw new Error('引擎缺少攻击编号，无法可靠计算有效触达率。');
            if (event.type === 'attack') attempts.add(event.actionId);
            else connected.add(event.actionId);
          }
          const decision = state.fighters[side].lastDecision;
          const decisionKey = decision?.id ?? decision?.decisionId ?? decision;
          if (decision && decisionKey !== lastDecision) {
            lastDecision = decisionKey;
            const index = decision.selectedRuleIndex;
            if (Number.isInteger(index) && index >= 0 && report.rules[index]) report.rules[index].selections++;
          }
        }
        if (state.status !== 'finished') await yieldToUI(signal);
      }
      const fighter = state.fighters[side];
      const rival = state.fighters[1 - side];
      const outcome = state.winner === 'draw' ? 'draw' : state.winner === side ? 'win' : 'loss';
      const counter = { win: 'wins', draw: 'draws', loss: 'losses' }[outcome];
      const damageDealt = round(fighter.stats.damage);
      const damageTaken = round(rival.stats.damage);
      report[counter]++;
      opponentReport[counter]++;
      opponentReport.damageDealt = round(opponentReport.damageDealt + damageDealt);
      opponentReport.damageTaken = round(opponentReport.damageTaken + damageTaken);
      report.matches.push({ opponentId: opponent.id, opponentName: opponent.name, side, outcome, hp: round(fighter.hp), opponentHp: round(rival.hp), duration: round(state.time), damageDealt, damageTaken });
      report.metrics.attackAttempts += attempts.size;
      report.metrics.connectedAttacks += [...connected].filter(id => attempts.has(id)).length;
      report.metrics.damageDealt = round(report.metrics.damageDealt + damageDealt);
      report.metrics.damageTaken = round(report.metrics.damageTaken + damageTaken);
      for (const metric of ['blocks', 'dodges', 'jumps', 'specials']) report.metrics[metric] += fighter.stats[metric];
      report.metrics.maxCombo = Math.max(report.metrics.maxCombo, fighter.stats.maxCombo);
      onProgress?.({ completed: report.matches.length, total: totalMatches, opponentName: opponent.name, side });
      // Give a progress render and cancellation a turn even at match boundaries.
      await yieldToUI(signal);
    }
    opponentReport.score = score(opponentReport.wins, opponentReport.draws, 2);
    report.opponents.push(opponentReport);
  }
  checkAbort(signal);
  report.score = score(report.wins, report.draws, totalMatches);
  report.metrics.accuracy = report.metrics.attackAttempts ? Math.round(report.metrics.connectedAttacks / report.metrics.attackAttempts * 1000) / 10 : null;
  report.generatedAt = new Date().toISOString();
  report.diagnostics = diagnosticsFor(report);
  return report;
}
