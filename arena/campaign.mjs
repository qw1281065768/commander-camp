import { createMatch, PRESETS, RULESET_VERSION, validateStrategy } from './engine.mjs?v=0.8.1';
import { BOTS } from './bots.mjs?v=0.8.1';
import { BONUS_OPPONENT } from './bonus-bot.mjs?v=0.8.1';
import { createTeamSnapshot, teamKey } from './team.mjs?v=0.8.1';
import { createScenario } from './scenarios.mjs?v=0.8.1';

export const CAMPAIGN_SCHEMA_VERSION = 1;
export const MAX_CHALLENGERS = 8;
export const CAMPAIGN_STORAGE_KEY = 'circuit.local-campaign.v1';
// Eight accepted 300 KB teams, including their escaped local identity strings.
// Browser quota failures are reported by the UI rather than claimed as saves.
const MAX_SAVED_BYTES = 8_000_000;
const MAX_ATTEMPT = 0xffffffff - 42;
const clone = value => JSON.parse(JSON.stringify(value));
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const snapshot = value => freeze(clone(value));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const progress = value => Number.isInteger(value) && value >= 0 && value <= 3 ? value : 0;
export const STAGE_SCENES = Object.freeze(['standard', 'close', 'wide']);

export const STAGES = freeze([
  { id: 'rookie', botId: BOTS[0].id, title: '初阶陪练', subtitle: '先站稳，再出手', description: '对手会主动靠近，用轻拳持续进攻。', hint: '让你的策略兼顾有效距离和命中后的追击。' },
  { id: 'veteran', botId: BOTS[1].id, title: '进阶斗士', subtitle: '应对拳腿与必杀', description: '对手会组合拳腿、命中追击，并在能量满后使用必杀。', hint: '观察对手起手和收招，保留体力防守与还击。' },
  { id: 'master', botId: BOTS[2].id, title: '高手战术师', subtitle: '让打法经得住变化', description: '对手根据公开交手记录调整防守、投技和进退。', hint: '反复使用同一招可能被针对，尝试有目的地变化节奏。' },
]);

export const BONUS_STAGE = freeze({
  id: 'exhibition', title: '加赛 · 截锋', strategy: BONUS_OPPONENT,
  hint: '截锋会用突进拳截住中距离起手，轻拳打中就会追击。试着改变进攻节奏。',
});

function normalize(input) {
  const result = validateStrategy(input);
  if (!result.valid) throw new Error(result.errors.slice(0, 4).join(' '));
  return result.strategy;
}

/** Exact normalized data identity, not a cryptographic identifier. */
function strategyKey(strategy) {
  const { id, ...content } = strategy;
  return JSON.stringify(content);
}

const legacyTrial = normalize({ ...PRESETS[2], name: '体验挑战者', tagline: '已经准备好了，直接开始吧。' });
const legacyTrialKey = strategyKey(legacyTrial);
export const TRIAL_CHALLENGER = freeze(normalize({
  ...legacyTrial,
  id: 'circuit-trial-v2',
  // Keep distance for recovery, but stop giving up ground near either wall.
  rules: legacyTrial.rules.map(rule => rule.action === 'retreat' ? {
    ...rule, label: '体力不足且有退路，后撤恢复',
    when: { all: [rule.when, { field: 'edgeDistance', op: 'gt', value: 84 }] },
  } : rule),
}));

function readSaved(saved) {
  if (typeof saved === 'string') {
    if (new TextEncoder().encode(saved).length > MAX_SAVED_BYTES) return null;
    try { saved = JSON.parse(saved); } catch { return null; }
  }
  return object(saved) ? saved : null;
}

/**
 * Local practice progress only; this is not an authoritative competitive rank.
 * No browser storage, clock or random global state is read or written here.
 * Pass localStorage's JSON string to the constructor; persist serialize().
 * Active matches are deliberately never restored from storage.
 */
export class Campaign {
  #challengers = [];
  #selectedId = null;
  #active = null;
  #nextAttempt = 1;

  constructor(saved = null) {
    const data = readSaved(saved);
    if (!data || data.schemaVersion !== CAMPAIGN_SCHEMA_VERSION || data.rulesetVersion !== RULESET_VERSION || !Array.isArray(data.challengers)) return;
    if (Number.isInteger(data.nextAttempt) && data.nextAttempt >= 1 && data.nextAttempt <= MAX_ATTEMPT + 1) this.#nextAttempt = data.nextAttempt;
    const known = new Set(), ids = new Set();
    // A normal document has at most eight entries. Inspect a bounded extra
    // margin so one corrupt record does not discard its healthy neighbors.
    for (const entry of data.challengers.slice(0, 64)) {
      if (this.#challengers.length >= MAX_CHALLENGERS) break;
      if (!object(entry)) continue;
      let strategy, team = null;
      try {
        if (entry.team) { team = createTeamSnapshot(entry.team); strategy = team.strategies[team.lineup.standard]; }
        else strategy = normalize(entry.strategy);
      } catch { continue; }
      let key = team ? teamKey(team) : strategyKey(strategy);
      const completedCount = (team ? entry.teamKey : entry.strategyKey) === key ? progress(entry.completedCount) : 0;
      // Upgrade only the old built-in trial, keeping the progress bound to it.
      if (!team && strategy.id === legacyTrial.id && key === legacyTrialKey) {
        strategy = TRIAL_CHALLENGER;
        key = strategyKey(strategy);
      }
      if (known.has(key)) continue;
      const id = typeof entry.id === 'string' && /^challenger-[1-9]\d{0,7}$/.test(entry.id) && !ids.has(entry.id) ? entry.id : this.#newChallengerId(ids);
      ids.add(id); known.add(key);
      this.#challengers.push({ id, name: team?.name || strategy.name, strategy: freeze(strategy), ...(team ? { team } : {}), key, completedCount });
    }
    this.#selectedId = this.#challengers.some(entry => entry.id === data.selectedId) ? data.selectedId : this.#challengers[0]?.id || null;
  }

  #newChallengerId(extraIds = new Set()) {
    let index = 1;
    while (this.#challengers.some(entry => entry.id === `challenger-${index}`) || extraIds.has(`challenger-${index}`)) index++;
    return `challenger-${index}`;
  }

  #publicChallenger(entry) {
    if (!entry) return null;
    const { key, ...publicEntry } = entry;
    return snapshot(publicEntry);
  }

  get state() {
    const selected = this.#challengers.find(entry => entry.id === this.#selectedId);
    const completed = selected?.completedCount || 0;
    return snapshot({
      challengers: this.#challengers.map(entry => this.#publicChallenger(entry)),
      selectedId: this.#selectedId,
      selectedChallenger: this.#publicChallenger(selected),
      stages: STAGES.map((stage, index) => ({ ...stage, index, unlocked: index <= completed, completed: index < completed })),
      currentAttempt: this.#active ? this.#active.snapshot : null,
    });
  }

  addChallenger(input) {
    const team = input?.format === 'circuit-team-v1' ? createTeamSnapshot(input) : null;
    const strategy = team ? team.strategies[team.lineup.standard] : normalize(input);
    const key = team ? teamKey(team) : strategyKey(strategy);
    let entry = this.#challengers.find(challenger => challenger.key === key);
    if (!entry) {
      if (this.#challengers.length >= MAX_CHALLENGERS) throw new Error('最多保留 8 位挑战者，请先移除一位再导入。');
      entry = { id: this.#newChallengerId(), name: team?.name || strategy.name, strategy: freeze(strategy), ...(team ? { team } : {}), key, completedCount: 0 };
      this.#challengers.push(entry);
    }
    return this.select(entry.id);
  }

  select(id) {
    const entry = this.#challengers.find(challenger => challenger.id === id);
    if (!entry) throw new Error('找不到这位挑战者，请重新选择或导入。');
    if (id !== this.#selectedId) this.cancel();
    this.#selectedId = id;
    return this.#publicChallenger(entry);
  }

  remove(id) {
    const index = this.#challengers.findIndex(entry => entry.id === id);
    if (index < 0) return false;
    this.cancel();
    this.#challengers.splice(index, 1);
    if (this.#selectedId === id) this.#selectedId = this.#challengers[0]?.id || null;
    return true;
  }

  start(stageIndex) {
    if (!Number.isInteger(stageIndex) || stageIndex < 0 || stageIndex >= STAGES.length) throw new Error('关卡不存在，请选择第一至第三关。');
    return this.#start(stageIndex, STAGES[stageIndex]);
  }

  startBonus() {
    return this.#start(STAGES.length, BONUS_STAGE);
  }

  #start(stageIndex, stage) {
    const challenger = this.#challengers.find(entry => entry.id === this.#selectedId);
    if (!challenger) throw new Error('请先导入并选择一位挑战者。');
    if (stageIndex > challenger.completedCount) throw new Error(stage === BONUS_STAGE ? '加赛尚未解锁，请先打通前三关。' : '这一关尚未解锁，请先赢下前一关。');
    if (this.#nextAttempt > MAX_ATTEMPT) throw new Error('本地尝试编号已用完，请重新建立闯关记录。');
    const number = this.#nextAttempt;
    const seed = 41 + number;
    const { strategy: bonusStrategy, ...stageInfo } = stage;
    const opponent = bonusStrategy || BOTS.find(bot => bot.id === stage.botId).strategy;
    // Legacy single challengers retain their original campaign. Teams commit
    // the complete lineup at import; scene selection never reads the opponent.
    const sceneId = STAGE_SCENES[stageIndex % STAGE_SCENES.length];
    const slot = challenger.team ? challenger.team.lineup[sceneId] : 0;
    const strategy = challenger.team ? challenger.team.strategies[slot] : challenger.strategy;
    const scenario = challenger.team ? createScenario(sceneId, seed) : null;
    const match = createMatch({ strategies: [strategy, opponent], seed, ...(scenario ? { scenario } : {}) });
    // The engine only reads strategies. Freeze this match's own normalized
    // copies so the in-progress script cannot drift from its captured entrant.
    freeze(match.strategies);
    const attempt = snapshot({ id: `attempt-${number}`, challengerId: challenger.id, stageIndex, stageId: stage.id, stage: stageInfo, seed, strategy, slot, ...(scenario ? { scenario, team: challenger.team } : {}) });
    this.#nextAttempt++;
    this.#active = { match, snapshot: attempt, strategies: JSON.stringify(match.strategies), scenario: JSON.stringify(match.scenario), bounds: JSON.stringify(match.bounds) };
    return match;
  }

  cancel() {
    const existed = this.#active !== null;
    this.#active = null;
    return existed;
  }

  finish(match) {
    const active = this.#active;
    const rejected = reason => ({ accepted: false, won: false, newlyCompleted: false, challengerId: active?.snapshot.challengerId || null, stageIndex: active?.snapshot.stageIndex ?? null, completedCount: this.#challengers.find(entry => entry.id === active?.snapshot.challengerId)?.completedCount || 0, reason });
    if (!active || match !== active.match) return rejected('这不是当前对局，或该对局已经结算、取消。');
    if (match.status !== 'finished') return rejected('对局尚未结束。');
    const challenger = this.#challengers.find(entry => entry.id === active.snapshot.challengerId);
    if (!challenger || challenger.id !== this.#selectedId) { this.cancel(); return rejected('挑战者已切换，请开始新的对局。'); }
    const fighters = match.fighters;
    const finish = match.events?.findLast(event => event.type === 'finish');
    const validFighters = Array.isArray(fighters) && fighters.length === 2 && fighters.every((fighter, index) => fighter.id === index && Number.isFinite(fighter.hp) && fighter.hp >= 0 && fighter.hp <= fighter.maxHp);
    const expectedWinner = validFighters ? fighters[0].hp === fighters[1].hp ? 'draw' : fighters[0].hp > fighters[1].hp ? 0 : 1 : null;
    const terminal = validFighters && (match.finishReason === 'knockout' ? fighters.some(fighter => fighter.hp === 0) : match.finishReason === 'timeout' && match.time >= match.duration && fighters.every(fighter => fighter.hp > 0));
    if (!validFighters || !terminal || match.winner !== expectedWinner || !finish || finish.actor !== (expectedWinner === 'draw' ? null : expectedWinner) || finish.time !== match.time || match.seed !== active.snapshot.seed || match.rulesetVersion !== RULESET_VERSION || JSON.stringify(match.strategies) !== active.strategies || JSON.stringify(match.scenario) !== active.scenario || JSON.stringify(match.bounds) !== active.bounds) {
      this.cancel();
      return rejected('对局结果不完整或与开始时不一致，请重新挑战。');
    }
    const won = match.winner === 0;
    const newlyCompleted = won && active.snapshot.stageIndex < STAGES.length && active.snapshot.stageIndex === challenger.completedCount;
    if (newlyCompleted) challenger.completedCount++;
    this.cancel();
    return { accepted: true, won, newlyCompleted, challengerId: challenger.id, stageIndex: active.snapshot.stageIndex, completedCount: challenger.completedCount, reason: won ? '挑战成功。' : match.winner === 'draw' ? '本局平局，尚未通关。' : '本局落败，可以再次挑战。' };
  }

  serialize() {
    return {
      schemaVersion: CAMPAIGN_SCHEMA_VERSION, rulesetVersion: RULESET_VERSION,
      selectedId: this.#selectedId, nextAttempt: this.#nextAttempt,
      challengers: this.#challengers.map(entry => ({ id: entry.id, ...(entry.team ? { team: clone(entry.team), teamKey: entry.key } : { strategy: clone(entry.strategy), strategyKey: entry.key }), completedCount: entry.completedCount })),
    };
  }
}
