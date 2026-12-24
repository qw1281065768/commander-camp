/** CIRCUIT / classic fighter: deterministic 60 Hz simulation, 10 Hz strategies. */
import { validateScenario } from './scenarios.mjs?v=0.8.0';

export const STEP = 1 / 60;
export const RULESET_VERSION = '0.4.0';
export const REACTION_DELAY = .1;
export const HISTORY_WINDOW = 4;
export const GRAVITY = 1350;
export const BOUNDS = Object.freeze({ left: 112, right: 888, top: 320, bottom: 320 });
export const ACTIONS = Object.freeze({
  idle:    { label: '观察',   windup: 0,    active: .1,  recovery: 0,   range: 0,   damage: 0, cost: 0 },
  move:    { label: '前进',   windup: 0,    active: .1,  recovery: 0,   range: 0,   damage: 0, cost: 0, speed: 175 },
  retreat: { label: '后撤',   windup: 0,    active: .1,  recovery: 0,   range: 0,   damage: 0, cost: 0, speed: 125 },
  strafe:  { label: '后撤步', windup: 0,    active: .1,  recovery: 0,   range: 0,   damage: 0, cost: 0, speed: 125 },
  jab:     { label: '轻拳',   windup: .12,  active: .1,  recovery: .32, range: 108, damage: 4, cost: 5, height: 'high', hitstun: .45, push: 85, hitstop: 3, cancel: true },
  heavy:   { label: '重拳',   windup: .32,  active: .12, recovery: .45, range: 122, damage: 12, cost: 14, height: 'overhead', hitstun: .48, push: 180, hitstop: 5 },
  kick:    { label: '踢击',   windup: .28,  active: .1,  recovery: .48, range: 164, damage: 6, cost: 11, height: 'mid', hitstun: .4, push: 100, hitstop: 4, cancel: true },
  sweep:   { label: '扫堂腿', windup: .23,  active: .12, recovery: .36, range: 130, damage: 5, cost: 10, height: 'low', hitstun: .3, push: 190, hitstop: 4, knockdown: .75 },
  dash:    { label: '突进拳', windup: .18,  active: .12, recovery: .34, range: 126, damage: 7, cost: 14, height: 'mid', hitstun: .4, push: 180, hitstop: 4 },
  guard:   { label: '站防',   windup: .05,  active: .55, recovery: .05, range: 0,   damage: 0, cost: 0 },
  crouchGuard: { label: '蹲防', windup: .05, active: .55, recovery: .05, range: 0, damage: 0, cost: 0 },
  throw:   { label: '近身投', windup: .18,  active: .1, recovery: .72, range: 76, damage: 12, cost: 18, height: 'throw', hitstun: .45, push: 180, knockdown: .85, hitstop: 6 },
  duck:    { label: '下蹲',   windup: .04,  active: .28, recovery: .08, range: 0,   damage: 0, cost: 1 },
  dodge:   { label: '闪避步', windup: .03,  active: .18, recovery: .25, range: 0,   damage: 0, cost: 12 },
  jump:    { label: '前跳',   windup: .05,  active: .54, recovery: .12, range: 0,   damage: 0, cost: 12 },
  airkick: { label: '飞踢',   windup: .1,   active: .2,  recovery: .26, range: 146, damage: 8, cost: 9, height: 'air', hitstun: .42, push: 180, hitstop: 5 },
  uppercut:{ label: '升龙拳', windup: .12,  active: .24, recovery: .4,  range: 116, damage: 10,cost: 17, height: 'antiAir', hitstun: .5, push: 210, launch: 360, knockdown: .8, hitstop: 6 },
  special: { label: '超必杀', windup: .28,  active: .62, recovery: .65, range: 185, damage: 36,cost: 0, height: 'special', hitstun: .4, push: 50, hitstop: 5,
    hits: [{ at: .28, damage: 8 }, { at: .53, damage: 10 }, { at: .78, damage: 18, push: 420, launch: 450, knockdown: 1.2, hitstop: 10 }] },
});

const condition = (field, op, value) => ({ field, op, value });
const all = (...conditions) => ({ all: conditions });
const any = (...conditions) => ({ any: conditions });
const rule = (label, when, action) => ({ label, when, action });
const airRule = () => rule('跃至空中，以飞踢切入', all(condition('self.z', 'gt', 18), condition('distance', 'lte', 165)), 'airkick');
const antiAirRule = () => rule('对手跃起，升龙拳迎击', all(condition('opponent.z', 'gt', 28), condition('distance', 'lte', 112)), 'uppercut');
export const PRESETS = [
  {
    id: 'aggressive', name: '强攻流', tagline: '拳腿压制 · 命中追击',
    description: '突进贴身，以轻拳接重拳持续压迫；满能量后抓命中确认或收招破绽释放超必杀。',
    rules: [
      rule('命中确认或收招破绽，超必杀追击', all(condition('self.meter', 'gte', 100), condition('distance', 'lte', 180), any(condition('self.canCancel', 'eq', 1), condition('opponent.phase', 'eq', 'recovery'), condition('self.hp', 'lt', 70))), 'special'),
      rule('命中确认，轻拳接重拳', all(condition('self.canCancel', 'eq', 1), condition('distance', 'lte', 122)), 'heavy'),
      antiAirRule(), airRule(),
      rule('体力不足，后撤恢复', condition('self.stamina', 'lt', 16), 'retreat'),
      rule('对手防守，以扫堂腿破局', all(condition('distance', 'lte', 126), any(condition('opponent.action', 'eq', 'guard'), condition('opponent.action', 'eq', 'duck'))), 'sweep'),
      rule('近身轻拳，寻找连段', condition('distance', 'lte', 104), 'jab'),
      rule('距离较远，以突进拳接近', all(condition('distance', 'gt', 175), condition('distance', 'lt', 330), condition('self.stamina', 'gt', 42)), 'dash'),
      rule('踢击惩罚收招', all(condition('distance', 'lte', 159), condition('opponent.phase', 'eq', 'recovery')), 'kick'),
      rule('前进压迫', null, 'move'),
    ],
  },
  {
    id: 'counter', name: '反击流', tagline: '格挡读招 · 升龙反击',
    description: '后闪留距，以格挡、低扫和升龙迎击进攻；满能量后抓对手起手释放超必杀。',
    rules: [
      rule('抓住对手起手，超必杀迎击', all(condition('self.meter', 'gte', 100), condition('distance', 'lte', 235), any(condition('opponent.phase', 'eq', 'windup'), condition('self.hp', 'lt', 85))), 'special'),
      rule('命中确认，接升龙拳', all(condition('self.canCancel', 'eq', 1), condition('distance', 'lte', 115)), 'uppercut'),
      antiAirRule(), airRule(),
      rule('体力不足，后撤恢复', condition('self.stamina', 'lt', 18), 'retreat'),
      rule('对手贴身，后闪保持距离', all(condition('distance', 'lt', 105), condition('self.stamina', 'gt', 40)), 'dodge'),
      rule('低扫截击近身进攻', condition('distance', 'lte', 125), 'sweep'),
      rule('读到上身起手，格挡迎击', all(condition('distance', 'lt', 167), condition('opponent.phase', 'eq', 'windup'), any(condition('opponent.action', 'eq', 'jab'), condition('opponent.action', 'eq', 'heavy'), condition('opponent.action', 'eq', 'kick'), condition('opponent.action', 'eq', 'dash'))), 'guard'),
      rule('中距离踢击截击', condition('distance', 'lte', 159), 'kick'),
      rule('向对手接近', null, 'move'),
    ],
  },
  {
    id: 'zoning', name: '空战流', tagline: '跳跃飞踢 · 空地转换',
    description: '前跳飞踢突破地面防守，地面踢击只惩罚收招；满能量时锁定地面目标释放超必杀。',
    rules: [
      rule('锁定地面目标，释放超必杀', all(condition('self.meter', 'gte', 100), condition('distance', 'lte', 230), condition('opponent.grounded', 'eq', 1)), 'special'),
      rule('命中确认，接升龙追击', all(condition('self.canCancel', 'eq', 1), condition('distance', 'lte', 115)), 'uppercut'),
      antiAirRule(), airRule(),
      rule('体力不足，后撤恢复', condition('self.stamina', 'lt', 20), 'retreat'),
      rule('前跳抢占空中攻势', all(condition('distance', 'lt', 290), condition('self.stamina', 'gt', 36)), 'jump'),
      rule('近身轻拳，衔接连段', condition('distance', 'lte', 104), 'jab'),
      rule('地面踢击只惩罚收招', all(condition('distance', 'lte', 159), condition('opponent.phase', 'eq', 'recovery')), 'kick'),
      rule('接近飞踢距离', null, 'move'),
    ],
  },
];

const NUMERIC_FIELDS = new Set(['distance', 'self.hp', 'self.stamina', 'self.meter', 'self.z', 'self.combo', 'self.canCancel', 'self.grounded', 'self.hpLead', 'self.lastActionAge', 'self.lastAttackAge', 'self.lastAttackResultAge', 'self.attackStreak', 'opponent.hp', 'opponent.stamina', 'opponent.meter', 'opponent.z', 'opponent.grounded', 'opponent.actionAge', 'opponent.hurtRemaining', 'opponent.knockdownRemaining', 'opponent.recoveryRemaining', 'opponent.recentJumps', 'opponent.recentGuards', 'opponent.recentLows', 'opponent.recentThrows', 'opponent.recentWhiffs', 'opponent.recentAttacks', 'opponent.lastAttackAge', 'time', 'edgeDistance', 'observationDelay']);
const STRING_FIELDS = new Set(['self.action', 'self.phase', 'self.lastAction', 'self.lastAttack', 'self.lastAttackResult', 'opponent.action', 'opponent.phase', 'opponent.lastAttack']);
const ATTACK_RESULTS = new Set(['none', 'pending', 'hit', 'blocked', 'miss', 'interrupted']);
const OPS = new Set(['lt', 'lte', 'gt', 'gte', 'eq', 'neq']);
const PHASES = new Set(['idle', 'windup', 'active', 'recovery']);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Invalid JSON values may shadow toString/valueOf. Never coerce objects merely
// to explain a validation error, and only use validated strings as action keys.
const describeValue = value => {
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'undefined') return String(value);
  return Array.isArray(value) ? '数组' : typeof value === 'object' ? '对象' : '非 JSON 值';
};

/** Validate data only: arbitrary code and expressions are never executed. */
export function validateStrategy(input) {
  const errors = [];
  if (!isObject(input)) return { valid: false, errors: ['策略必须是一个 JSON 对象。'], strategy: null };
  if (!Array.isArray(input.rules) || input.rules.length < 1 || input.rules.length > 64) {
    return { valid: false, errors: ['rules 必须包含 1–64 条规则。'], strategy: null };
  }
  let nodeCount = 0;
  function checkCondition(test, label, depth = 0) {
    if (test === null || test === undefined) return null;
    if (++nodeCount > 512 || depth > 4) { errors.push(`${label}：条件过于复杂（最多 4 层、共 512 个条件）。`); return null; }
    if (!isObject(test)) { errors.push(`${label}：when 必须是条件对象或 null。`); return null; }
    const groups = ['all', 'any'].filter(key => own(test, key));
    if (groups.length) {
      if (groups.length !== 1 || own(test, 'field')) { errors.push(`${label}：all、any 和 field 不能混用。`); return null; }
      const key = groups[0];
      if (!Array.isArray(test[key]) || test[key].length < 1 || test[key].length > 12) { errors.push(`${label}：${key} 必须有 1–12 个条件。`); return null; }
      return { [key]: test[key].map(item => checkCondition(item, label, depth + 1)) };
    }
    if (!NUMERIC_FIELDS.has(test.field) && !STRING_FIELDS.has(test.field)) errors.push(`${label}：不支持字段 ${describeValue(test.field)}。`);
    if (!OPS.has(test.op)) errors.push(`${label}：不支持比较符 ${describeValue(test.op)}。`);
    if (NUMERIC_FIELDS.has(test.field) && (typeof test.value !== 'number' || !Number.isFinite(test.value))) errors.push(`${label}：${test.field} 需要有限数值。`);
    if (STRING_FIELDS.has(test.field)) {
      if (!['eq', 'neq'].includes(test.op)) errors.push(`${label}：动作和阶段只能使用 eq / neq。`);
      const allowed = test.field === 'self.lastAttackResult' ? ATTACK_RESULTS.has(test.value) : test.field.endsWith('.phase') ? PHASES.has(test.value) : typeof test.value === 'string' && own(ACTIONS, test.value);
      if (!allowed) errors.push(`${label}：动作或阶段名称无效。`);
    }
    return { field: test.field, op: test.op, value: test.value };
  }
  const rules = input.rules.map((entry, i) => {
    const label = `第 ${i + 1} 条规则`;
    if (!isObject(entry)) { errors.push(`${label}必须是对象。`); return null; }
    const knownAction = typeof entry.action === 'string' && own(ACTIONS, entry.action);
    if (!knownAction) errors.push(`${label}：未知动作 ${describeValue(entry.action)}。`);
    if (entry.label !== undefined && (typeof entry.label !== 'string' || entry.label.length > 80)) errors.push(`${label}：label 最多 80 个字符。`);
    if (entry.chance !== undefined && (typeof entry.chance !== 'number' || !Number.isFinite(entry.chance) || entry.chance < 0 || entry.chance > 1)) errors.push(`${label}：chance 必须为 0–1 的有限数值。`);
    if (entry.cooldown !== undefined && (typeof entry.cooldown !== 'number' || !Number.isFinite(entry.cooldown) || entry.cooldown < 0 || entry.cooldown > 60)) errors.push(`${label}：cooldown 必须为 0–60 秒的有限数值。`);
    return { label: typeof entry.label === 'string' ? entry.label : (knownAction ? ACTIONS[entry.action].label : label), when: checkCondition(entry.when, label), action: entry.action,
      ...(entry.chance === undefined ? {} : { chance: entry.chance }), ...(entry.cooldown === undefined ? {} : { cooldown: entry.cooldown }) };
  });
  if (input.name !== undefined && (typeof input.name !== 'string' || input.name.trim().length === 0 || input.name.length > 30)) errors.push('name 必须是 1–30 个字符的名称。');
  const strategy = errors.length ? null : {
    id: typeof input.id === 'string' ? input.id.slice(0, 64) : 'custom',
    name: input.name || '自定义策略',
    tagline: typeof input.tagline === 'string' ? input.tagline.slice(0, 80) : '自定义规则 · 自动执行',
    description: typeof input.description === 'string' ? input.description.slice(0, 240) : '按优先级依次匹配规则，执行第一条合法动作。',
    rules,
  };
  return { valid: errors.length === 0, errors, strategy };
}


const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const rounded = value => Math.round(value * 10000) / 10000;
const distance = (a, b) => Math.abs(a.x - b.x);
// Scene v1 keeps the approach direction when fighters overlap horizontally
// (for example, a jumper directly above a cornered opponent). Choosing right
// at that tie made mirrored scene fights diverge. Legacy matches retain their
// original tie behavior so existing deterministic match records stay valid.
const direction = (state, from, to) => state.scenario && from.x === to.x ? from.facing : to.x >= from.x ? 0 : Math.PI;
const facingSign = fighter => fighter.facing === 0 ? 1 : -1;
const grounded = fighter => fighter.z <= .001 && fighter.vz <= 0;
const CANCEL_ACTIONS = new Set(['heavy', 'uppercut', 'special']);
const LOCOMOTION = new Set(['idle', 'move', 'retreat', 'strafe']);
const DEFENSES = new Set(['guard', 'crouchGuard']);

// Non-cryptographic simulation randomness, local to each participant. It never
// depends on health, results or the other player's number of random choices.
function initialRandomState(seed, streamId) {
  let value = (seed ^ Math.imul((streamId + 1) >>> 0, 0x9e3779b9)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
  value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
  return (value ^ (value >>> 15)) >>> 0;
}
function randomChoice(fighter) {
  fighter.randomState = (fighter.randomState + 0x6d2b79f5) >>> 0;
  let value = fighter.randomState;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
}

function publicFrame(state) {
  return {
    time: state.time, tick: state.combatTick,
    fighters: state.fighters.map(fighter => ({
      x: fighter.x, z: fighter.z, hp: fighter.hp, stamina: fighter.stamina, meter: fighter.meter,
      grounded: grounded(fighter) ? 1 : 0, action: fighter.action, phase: fighter.phase,
      actionAge: fighter.actionElapsed, hurtRemaining: fighter.hurtRemaining,
      knockdownRemaining: fighter.knockdownRemaining,
      recoveryRemaining: fighter.phase === 'recovery' ? Math.max(0, fighter.actionDuration - fighter.actionElapsed) : 0,
    })),
  };
}
function rememberPublic(state, actor, kind, action) {
  state.publicHistory.push({ time: state.time, tick: state.combatTick + 1, actor, kind, action });
  if (state.publicHistory.length > 128) state.publicHistory.splice(0, state.publicHistory.length - 128);
}
function rememberAttackResult(state, fighter, result) {
  fighter.lastAttackResult = result;
  fighter.lastAttackResultAt = state.time;
}

function emit(state, type, actor, target, text, extras = {}) {
  const who = state.fighters[typeof target === 'number' ? target : actor];
  state.events.push({ id: ++state.eventId, time: state.time, visualTime: state.visualTime, type, actor, target, text, x: who?.x ?? 500, y: 320, z: who?.z ?? 0, ...extras });
  if (state.events.length > 120) state.events.splice(0, state.events.length - 120);
}

export function createMatch({ strategies = [PRESETS[0], PRESETS[1]], seed = 42, duration = 60, streamIds = [0, 1], scenario } = {}) {
  if (!Array.isArray(strategies) || strategies.length !== 2) throw new Error('需要两套策略。');
  const checked = strategies.map(validateStrategy);
  if (checked.some(result => !result.valid)) throw new Error(checked.flatMap(result => result.errors).join('\n'));
  if (!Array.isArray(streamIds) || streamIds.length !== 2 || streamIds.some(id => !Number.isInteger(id) || id < 0 || id > 0xffffffff)) throw new Error('streamIds 需要两个 0–4294967295 的整数。');
  const scene = scenario === undefined ? null : validateScenario(scenario);
  const safeSeed = Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 42;
  const state = {
    tick: 0, combatTick: 0, time: 0, visualTime: 0, hitstop: 0,
    duration: Number.isFinite(duration) ? clamp(duration, 1, 300) : 60,
    status: 'running', winner: null, seed: safeSeed, streamIds: [...streamIds], rulesetVersion: RULESET_VERSION,
    observationFrames: [], publicHistory: [],
    strategies: checked.map(result => result.strategy), eventId: 0, attackId: 0, decisionId: 0, events: [],
    fighters: checked.map((result, id) => ({
      id, name: result.strategy.name, x: scene ? scene.spawn[id] : id === 0 ? 300 : 700, y: 320, z: 0, vz: 0, radius: 25,
      facing: id === 0 ? 0 : Math.PI, hp: 240, maxHp: 240, stamina: 100, meter: scene?.initialMeter ?? 0,
      action: 'idle', actionId: null, phase: 'idle', actionElapsed: 0, actionDuration: 0,
      actionProgress: 0, phaseProgress: 0, ruleIndex: -1, ruleLabel: '等待策略执行',
      lastDecision: null, decisionTrace: null,
      streamId: streamIds[id], randomState: initialRandomState(safeSeed, streamIds[id]), ruleReadyAt: result.strategy.rules.map(() => 0),
      lastAction: 'idle', lastActionAt: 0, lastAttack: 'idle', lastAttackAt: -100,
      lastAttackResult: 'none', lastAttackResultAt: -100, attackStreak: 0,
      lastExertionTime: -10, hasHit: false, hitMask: 0, wasAvoided: false, evasionCandidate: null, attackResolved: false,
      stunRemaining: 0, hurtRemaining: 0, knockdownRemaining: 0, invulnerableRemaining: 0,
      knockbackV: 0, airVelocityX: 0, jumpCooldown: 0,
      combo: 0, comboTimer: 0, lastHitAt: -10, canCancel: false, cancelRemaining: 0,
      stats: { damage: 0, hits: 0, attacks: 0, blocks: 0, dodges: 0, jumps: 0, specials: 0, maxCombo: 0, throws: 0, throwTechs: 0, punishes: 0, counterHits: 0 },
    })),
  };
  if (scene) { state.scenario = scene; state.bounds = scene.bounds; }
  state.observationFrames.push(publicFrame(state));
  emit(state, 'start', null, null, 'ROUND 1 · FIGHT');
  return state;
}

export function observe(state, index) {
  const self = state.fighters[index];
  const bounds = state.bounds ?? BOUNDS;
  const cutoffTick = Math.max(0, state.combatTick - Math.round(REACTION_DELAY / STEP));
  const frame = state.observationFrames.findLast(item => item.tick <= cutoffTick) || state.observationFrames[0];
  const opponent = frame.fighters[1 - index];
  const recent = state.publicHistory.filter(event => event.actor === 1 - index && event.tick <= frame.tick && event.time > frame.time - HISTORY_WINDOW);
  const lastAttack = recent.findLast(event => event.kind === 'action' && ACTIONS[event.action].damage > 0);
  const count = predicate => recent.filter(predicate).length;
  return {
    distance: distance(frame.fighters[index], opponent), 'self.hp': self.hp, 'self.stamina': self.stamina,
    'self.meter': self.meter, 'self.z': self.z, 'self.combo': self.combo,
    'self.canCancel': self.canCancel ? 1 : 0, 'self.grounded': grounded(self) ? 1 : 0,
    'self.action': self.action, 'self.phase': self.phase,
    'self.hpLead': self.hp - opponent.hp,
    'self.lastAction': self.lastAction, 'self.lastActionAge': state.time - self.lastActionAt,
    'self.lastAttack': self.lastAttack, 'self.lastAttackAge': state.time - self.lastAttackAt,
    'self.lastAttackResult': self.lastAttackResult, 'self.lastAttackResultAge': state.time - self.lastAttackResultAt,
    'self.attackStreak': self.attackStreak,
    'opponent.hp': opponent.hp, 'opponent.stamina': opponent.stamina,
    'opponent.meter': opponent.meter, 'opponent.z': opponent.z, 'opponent.grounded': opponent.grounded,
    'opponent.action': opponent.action, 'opponent.phase': opponent.phase,
    'opponent.actionAge': opponent.actionAge,
    'opponent.hurtRemaining': opponent.hurtRemaining,
    'opponent.knockdownRemaining': opponent.knockdownRemaining,
    'opponent.recoveryRemaining': opponent.recoveryRemaining,
    'opponent.recentJumps': count(event => event.kind === 'action' && event.action === 'jump'),
    'opponent.recentGuards': count(event => event.kind === 'action' && DEFENSES.has(event.action)),
    'opponent.recentLows': count(event => event.kind === 'action' && ACTIONS[event.action].height === 'low'),
    'opponent.recentThrows': count(event => event.kind === 'action' && event.action === 'throw'),
    'opponent.recentWhiffs': count(event => event.kind === 'miss'),
    'opponent.recentAttacks': count(event => event.kind === 'action' && ACTIONS[event.action].damage > 0),
    'opponent.lastAttack': lastAttack?.action || 'idle',
    'opponent.lastAttackAge': lastAttack ? state.time - lastAttack.time : 100,
    time: state.time, edgeDistance: Math.min(self.x - bounds.left, bounds.right - self.x), observationDelay: state.time - frame.time,
  };
}

function matches(test, observation) {
  if (!test) return true;
  if (test.all) return test.all.every(entry => matches(entry, observation));
  if (test.any) return test.any.some(entry => matches(entry, observation));
  const value = observation[test.field];
  switch (test.op) {
    case 'lt': return value < test.value;
    case 'lte': return value <= test.value;
    case 'gt': return value > test.value;
    case 'gte': return value >= test.value;
    case 'eq': return value === test.value;
    case 'neq': return value !== test.value;
    default: return false;
  }
}

function unavailableReason(fighter, action) {
  if (fighter.stamina + 1e-8 < ACTIONS[action].cost) return `体力不足：需要 ${ACTIONS[action].cost}，当前 ${rounded(fighter.stamina)}`;
  if (action === 'special' && fighter.meter < 100) return `必杀能量不足：需要 100，当前 ${rounded(fighter.meter)}`;
  if (action === 'jump' && fighter.jumpCooldown > 0) return `跳跃冷却：剩余 ${rounded(fighter.jumpCooldown)} 秒`;
  if (action === 'airkick') return fighter.z > 18 ? null : '飞踢需要离地高度大于 18';
  if (!grounded(fighter) && action !== 'idle') return '空中不能执行地面动作';
  return null;
}

function lockedReason(fighter) {
  if (fighter.knockdownRemaining > 0) return '倒地 · 等待起身';
  if (fighter.hurtRemaining > 0) return '受击硬直 · 暂不能行动';
  const phase = { windup: '前摇', active: '生效', recovery: '恢复', idle: '观察' }[fighter.phase];
  return `${ACTIONS[fighter.action].label}${phase}锁定 · 仅允许合法的命中取消或跳跃接飞踢`;
}

function choose(state, index, observation) {
  const fighter = state.fighters[index];
  const trace = {
    id: null, actionId: null, time: state.time, visualTime: state.visualTime, observation: { ...observation },
    selectedRuleIndex: null, action: null, label: null, checks: [], blockedReason: null,
    currentAction: fighter.action, currentPhase: fighter.phase, fallback: false,
  };
  fighter.decisionTrace = trace;
  if (fighter.hurtRemaining > 0 || fighter.knockdownRemaining > 0) {
    trace.blockedReason = lockedReason(fighter);
    return null;
  }
  const busy = fighter.actionDuration > 0;
  const canReleaseGuard = busy && DEFENSES.has(fighter.action) && fighter.actionElapsed >= .15 - 1e-8;
  const rules = state.strategies[index].rules;
  let selected = null;
  for (let i = 0; i < rules.length; i++) {
    const candidate = rules[i];
    const matched = matches(candidate.when, observation);
    const hitCancel = fighter.canCancel && CANCEL_ACTIONS.has(candidate.action);
    const jumpAttack = fighter.action === 'jump' && fighter.z > 18 && candidate.action === 'airkick';
    const unavailable = unavailableReason(fighter, candidate.action) || (busy && !hitCancel && !jumpAttack && !canReleaseGuard ? lockedReason(fighter) : null);
    const cooldownRemaining = Math.max(0, fighter.ruleReadyAt[i] - state.time);
    const chance = candidate.chance ?? 1;
    const check = { ruleIndex: i, label: candidate.label, action: candidate.action, matched, legal: !unavailable && cooldownRemaining <= 1e-8, reason: '', status: 'condition-failed', chance, roll: null, cooldownRemaining };
    if (selected) {
      check.status = 'lower-priority'; check.reason = `更高优先级规则 ${selected.ruleIndex + 1} 已选中`;
    } else if (!matched) {
      check.reason = '条件不满足';
    } else if (unavailable) {
      check.status = 'unavailable'; check.reason = unavailable;
    } else if (cooldownRemaining > 1e-8) {
      check.status = 'cooldown'; check.reason = `本条规则冷却中：剩余 ${rounded(cooldownRemaining)} 秒`;
    } else {
      check.roll = chance > 0 && chance < 1 ? randomChoice(fighter) : null;
      if (chance === 0 || (check.roll !== null && check.roll >= chance)) {
        check.status = 'chance-skipped'; check.reason = `混合策略本次跳过（执行概率 ${Math.round(chance * 100)}%）`;
      } else {
        const held = canReleaseGuard && candidate.action === fighter.action;
        check.status = 'selected'; check.reason = held ? '持续防守 · 保持生效且不重启前摇' : canReleaseGuard ? '防守已生效 · 无格挡硬直，允许放开或切换' : busy && hitCancel ? '命中确认 · 允许取消接招' : jumpAttack ? '跳跃中 · 允许接飞踢' : '首条条件满足且动作可用的规则';
        selected = { ...candidate, ruleIndex: i, canceled: busy && hitCancel, held };
      }
    }
    trace.checks.push(check);
  }
  if (!selected && busy && !canReleaseGuard) {
    trace.blockedReason = lockedReason(fighter);
    return null;
  }
  if (!selected) {
    selected = { action: 'idle', ruleIndex: -1, label: '观察局势 · 恢复体力' };
    trace.fallback = true;
  }
  trace.selectedRuleIndex = selected.ruleIndex; trace.action = selected.action; trace.label = selected.label;
  trace.id = ++state.decisionId;
  fighter.lastDecision = trace;
  return selected;
}

function updatePhase(fighter) {
  if (fighter.actionDuration <= 0 || fighter.action === 'idle') {
    fighter.phase = 'idle'; fighter.actionProgress = 0; fighter.phaseProgress = 0; return;
  }
  const definition = ACTIONS[fighter.action], elapsed = fighter.actionElapsed;
  const activeEnd = DEFENSES.has(fighter.action) ? fighter.actionDuration - definition.recovery : definition.windup + definition.active;
  fighter.actionProgress = clamp(elapsed / fighter.actionDuration, 0, 1);
  if (elapsed < definition.windup - 1e-8) {
    fighter.phase = 'windup'; fighter.phaseProgress = elapsed / definition.windup;
  } else if (elapsed < activeEnd - 1e-8) {
    fighter.phase = 'active'; fighter.phaseProgress = (elapsed - definition.windup) / (activeEnd - definition.windup);
  } else {
    fighter.phase = 'recovery'; fighter.phaseProgress = definition.recovery ? (elapsed - activeEnd) / definition.recovery : 1;
  }
}

function clearAction(fighter) {
  fighter.action = 'idle'; fighter.actionDuration = 0; fighter.actionElapsed = 0;
  fighter.canCancel = false; fighter.cancelRemaining = 0;
  updatePhase(fighter);
}

function beginAction(state, fighter, selection) {
  const definition = ACTIONS[selection.action];
  if (selection.held) {
    // Holding the same defense is a real decision, but not a fresh action: do
    // not replay startup, history, action age or the rule's activation cooldown.
    fighter.ruleIndex = selection.ruleIndex; fighter.ruleLabel = selection.label;
    fighter.actionDuration = Math.max(fighter.actionDuration, fighter.actionElapsed + .1 + STEP + definition.recovery);
    updatePhase(fighter);
    return;
  }
  if (selection.canceled) emit(state, 'cancel', fighter.id, null, `${fighter.name} 命中确认 → ${definition.label}`, { fromAction: fighter.action, action: selection.action });
  fighter.action = selection.action;
  fighter.actionId = definition.damage > 0 ? ++state.attackId : null;
  fighter.lastDecision.actionId = fighter.actionId;
  fighter.actionElapsed = 0;
  fighter.actionDuration = definition.windup + definition.active + definition.recovery;
  fighter.facing = direction(state, fighter, state.fighters[1 - fighter.id]);
  fighter.ruleIndex = selection.ruleIndex; fighter.ruleLabel = selection.label;
  if (selection.ruleIndex >= 0) fighter.ruleReadyAt[selection.ruleIndex] = state.time + (selection.cooldown ?? 0);
  fighter.lastAction = selection.action; fighter.lastActionAt = state.time;
  fighter.hasHit = false; fighter.hitMask = 0; fighter.wasAvoided = false;
  fighter.evasionCandidate = null; fighter.attackResolved = false;
  fighter.canCancel = false; fighter.cancelRemaining = 0;
  fighter.canceledInto = Boolean(selection.canceled);
  fighter.stamina = Math.max(0, fighter.stamina - definition.cost);
  if (definition.cost > 0) fighter.lastExertionTime = state.time;
  if (definition.damage > 0 || DEFENSES.has(selection.action) || selection.action === 'jump') rememberPublic(state, fighter.id, 'action', selection.action);
  if (selection.action === 'jump') {
    fighter.vz = 540; fighter.airVelocityX = facingSign(fighter) * 190; fighter.jumpCooldown = 2.2;
    fighter.stats.jumps++;
    emit(state, 'jump', fighter.id, null, `${fighter.name} 前跳切入`);
  }
  if (selection.action === 'uppercut') {
    fighter.vz = 470; fighter.airVelocityX = facingSign(fighter) * 80;
    emit(state, 'jump', fighter.id, null, `${fighter.name} 升龙迎击`, { action: 'uppercut' });
  }
  if (selection.action === 'airkick') fighter.airVelocityX = facingSign(fighter) * 210;
  if (selection.action === 'special') {
    fighter.meter = 0; fighter.stats.specials++;
    state.hitstop = Math.max(state.hitstop, 10);
    emit(state, 'special', fighter.id, 1 - fighter.id, `${fighter.name} · 超必杀！`, { action: 'special', actionId: fighter.actionId });
  }
  if (definition.damage > 0) {
    fighter.attackStreak = fighter.lastAttack === selection.action ? fighter.attackStreak + 1 : 1;
    fighter.lastAttack = selection.action; fighter.lastAttackAt = state.time;
    rememberAttackResult(state, fighter, 'pending');
    fighter.stats.attacks++;
    emit(state, 'attack', fighter.id, 1 - fighter.id, `${fighter.name} · ${definition.label}`, { action: fighter.action, actionId: fighter.actionId });
  } else if (selection.action === 'dodge') emit(state, 'dodge', fighter.id, null, `${fighter.name} · 后闪`);
  updatePhase(fighter);
}

function attackGeometry(attacker, target, definition) {
  if (distance(attacker, target) > definition.range) return false;
  if ((target.x - attacker.x) * facingSign(attacker) < -10) return false;
  switch (definition.height) {
    case 'low': return target.z < 22 && attacker.z < 15;
    case 'high': return Math.abs(attacker.z - target.z) <= 68;
    case 'overhead': return Math.abs(attacker.z - target.z) <= 68;
    case 'mid': return Math.abs(attacker.z - target.z) <= 58;
    case 'air': return attacker.z > 8 && attacker.z - target.z < 105 && target.z - attacker.z < 70;
    case 'antiAir': return target.z <= attacker.z + 140 && target.z + 80 >= attacker.z - 25;
    case 'special': return target.z < 150;
    case 'throw': return grounded(attacker) && target.z < 12 && target.hurtRemaining <= 0 && target.knockdownRemaining <= 0;
    default: return false;
  }
}

function recordEvasionCandidate(state, attacker) {
  const definition = ACTIONS[attacker.action];
  if (!definition.damage || !['windup', 'active'].includes(attacker.phase) || attacker.hasHit) return;
  const target = state.fighters[1 - attacker.id];
  if (target.action === 'dodge' && target.phase === 'active' && attackGeometry(attacker, target, definition)) attacker.evasionCandidate = 'dodge';
  if (definition.height === 'low' && target.action === 'jump' && target.z < 22 && distance(attacker, target) <= definition.range) attacker.evasionCandidate = 'jump';
}

function resolveAttack(state, attacker) {
  const definition = ACTIONS[attacker.action];
  if (!definition.damage || attacker.attackResolved) return;
  attacker.attackResolved = true;
  if (attacker.hasHit) return;
  rememberAttackResult(state, attacker, 'miss');
  rememberPublic(state, attacker.id, 'miss', attacker.action);
  emit(state, 'miss', attacker.id, null, `${attacker.name} ${definition.label}落空`, { action: attacker.action, actionId: attacker.actionId });
  if (!attacker.evasionCandidate) return;
  const target = state.fighters[1 - attacker.id];
  attacker.wasAvoided = true; target.stats.dodges++;
  const label = { duck: '下蹲', dodge: '闪避步', jump: '跳跃' }[attacker.evasionCandidate];
  emit(state, 'avoid', target.id, attacker.id, `${target.name} ${label}避开${definition.label}`, { action: attacker.action, defense: attacker.evasionCandidate });
}

function moveFighter(state, fighter) {
  const target = state.fighters[1 - fighter.id];
  const bounds = state.bounds ?? BOUNDS;
  let inputV = 0;
  const free = fighter.hurtRemaining <= 0 && fighter.knockdownRemaining <= 0;
  if (LOCOMOTION.has(fighter.action) && free) fighter.facing = direction(state, fighter, target);
  if (grounded(fighter) && free) {
    if (fighter.phase === 'active' && ['move', 'retreat', 'strafe'].includes(fighter.action)) inputV = facingSign(fighter) * ACTIONS[fighter.action].speed * (fighter.action === 'move' ? 1 : -1);
    if (fighter.action === 'dash' && ['windup', 'active'].includes(fighter.phase)) inputV = facingSign(fighter) * 370;
    if (fighter.action === 'dodge' && fighter.phase === 'active') inputV = -facingSign(fighter) * 450;
    if (fighter.canceledInto && fighter.action === 'heavy' && fighter.phase === 'windup') inputV = facingSign(fighter) * 160;
  }
  if (!grounded(fighter)) inputV += fighter.airVelocityX;
  fighter.x = rounded(clamp(fighter.x + (inputV + fighter.knockbackV) * STEP, bounds.left, bounds.right));
  fighter.knockbackV *= .86;
  if (Math.abs(fighter.knockbackV) < .5) fighter.knockbackV = 0;
  if (fighter.z > 0 || fighter.vz > 0) {
    fighter.z += fighter.vz * STEP;
    fighter.vz -= GRAVITY * STEP;
    if (fighter.z <= 0) {
      fighter.z = 0; fighter.vz = 0; fighter.airVelocityX = 0;
      emit(state, 'land', fighter.id, null, `${fighter.name} 落地`, { knockdown: fighter.knockdownRemaining > 0 });
      if (fighter.action === 'jump') clearAction(fighter);
    }
  }
  fighter.y = 320;
}

function separateFighters(state) {
  const [a, b] = state.fighters;
  const bounds = state.bounds ?? BOUNDS;
  if (Math.abs(a.z - b.z) > 74) return;
  const gap = Math.abs(b.x - a.x), minimum = a.radius + b.radius;
  if (gap >= minimum) return;
  const sign = b.x >= a.x ? 1 : -1;
  const push = (minimum - gap) / 2;
  a.x = rounded(clamp(a.x - sign * push, bounds.left, bounds.right));
  b.x = rounded(clamp(b.x + sign * push, bounds.left, bounds.right));
}

function impactFor(state, attacker) {
  const definition = ACTIONS[attacker.action];
  if (!definition.damage || attacker.phase !== 'active' || attacker.hurtRemaining > 0) return null;
  let hitIndex = 0, hit = definition;
  if (definition.hits) {
    hitIndex = definition.hits.findIndex((entry, index) => !(attacker.hitMask & (1 << index)) && attacker.actionElapsed + 1e-8 >= entry.at && attacker.actionElapsed < entry.at + .12);
    if (hitIndex < 0) return null;
    hit = { ...definition, ...definition.hits[hitIndex] };
  } else if (attacker.hasHit) return null;
  const target = state.fighters[1 - attacker.id];
  if (target.invulnerableRemaining > 0 || (target.knockdownRemaining > 0 && target.z < 12)) return null;
  if (!attackGeometry(attacker, target, definition)) return null;
  if (definition.height === 'high' && target.action === 'duck' && target.phase === 'active') { attacker.evasionCandidate = 'duck'; return null; }
  const frontal = (attacker.x - target.x) * facingSign(target) >= -10;
  const guardCovers = target.action === 'guard' ? !['low', 'throw'].includes(definition.height)
    : target.action === 'crouchGuard' && !['overhead', 'air', 'throw'].includes(definition.height);
  const guarding = guardCovers && target.phase === 'active' && frontal;
  const strain = hit.damage * (attacker.action === 'heavy' || attacker.action === 'special' ? 2 : 1.4);
  const breaks = guarding && target.stamina < strain;
  const targetAttacking = ACTIONS[target.action].damage > 0;
  const counterHit = !guarding && targetAttacking && target.phase === 'windup';
  const punish = !guarding && targetAttacking && target.phase === 'recovery';
  const bonus = punish ? 1.2 : counterHit ? 1.1 : 1;
  return {
    actor: attacker.id, target: target.id, action: attacker.action, actionId: attacker.actionId, hitIndex,
    damage: guarding && !breaks ? Math.max(1, hit.damage * .12) : rounded(hit.damage * bonus),
    strain: guarding ? strain : 0, type: breaks ? 'break' : guarding ? 'block' : 'hit',
    hitstun: guarding && !breaks ? .14 : hit.hitstun + (punish ? .08 : 0),
    push: guarding && !breaks ? hit.push * .4 : hit.push,
    launch: guarding && !breaks ? 0 : hit.launch || 0,
    knockdown: guarding && !breaks ? 0 : hit.knockdown || 0,
    hitstop: guarding && !breaks ? 2 : hit.hitstop,
    sign: facingSign(attacker), cancel: Boolean(definition.cancel && !guarding),
    counterHit, punish, defense: guarding ? target.action : null,
  };
}

function addMeter(fighter, amount) { fighter.meter = Math.min(100, fighter.meter + amount); }

function applyImpact(state, impact) {
  const attacker = state.fighters[impact.actor], target = state.fighters[impact.target];
  const continuation = target.hurtRemaining > 0 || (target.knockdownRemaining > 0 && target.z > 12);
  attacker.hasHit = true; attacker.hitMask |= 1 << impact.hitIndex;
  const damage = Math.min(target.hp, impact.damage);
  target.hp = rounded(Math.max(0, target.hp - impact.damage));
  target.stamina = Math.max(0, target.stamina - impact.strain);
  target.lastExertionTime = state.time;
  attacker.stats.hits++; attacker.stats.damage = rounded(attacker.stats.damage + damage);
  if (impact.action === 'throw') attacker.stats.throws++;
  if (impact.punish) attacker.stats.punishes++;
  if (impact.counterHit) attacker.stats.counterHits++;
  rememberAttackResult(state, attacker, impact.type === 'block' ? 'blocked' : 'hit');
  attacker.combo = impact.type === 'block' ? 0 : continuation && attacker.comboTimer > 0 ? attacker.combo + 1 : 1;
  attacker.comboTimer = 1.1; attacker.lastHitAt = state.time;
  attacker.stats.maxCombo = Math.max(attacker.stats.maxCombo, attacker.combo);
  if (impact.action !== 'special') addMeter(attacker, 3 + damage * .55);
  addMeter(target, 2 + damage * .65);
  target.knockbackV = impact.sign * impact.push;
  target.hurtRemaining = Math.max(target.hurtRemaining, impact.type === 'break' ? .7 : impact.hitstun);
  target.stunRemaining = target.hurtRemaining;
  if (impact.type === 'block') {
    target.stats.blocks++;
    // A held guard keeps its coverage through blockstun and until the next
    // decision. Switching or attacking is still prohibited by hurtRemaining.
    target.actionDuration = Math.max(target.actionDuration, target.actionElapsed + impact.hitstun + .1 + STEP + ACTIONS[target.action].recovery);
  } else {
    if (ACTIONS[target.action].damage > 0 && !target.hasHit && !target.attackResolved) {
      rememberAttackResult(state, target, 'interrupted');
      emit(state, 'interrupted', target.id, attacker.id, `${target.name} ${ACTIONS[target.action].label}被打断`, { action: target.action, actionId: target.actionId });
    }
    clearAction(target);
    target.ruleLabel = impact.type === 'break' ? '防守被击破' : '受到攻击 · 硬直';
    target.ruleIndex = -1;
    if (impact.launch > 0) { target.vz = impact.launch; target.airVelocityX = impact.sign * 90; }
    if (impact.knockdown > 0) target.knockdownRemaining = Math.max(target.knockdownRemaining, impact.knockdown);
  }
  if (impact.cancel && attacker.action === impact.action && attacker.hurtRemaining <= 0) { attacker.canCancel = true; attacker.cancelRemaining = .25; }
  state.hitstop = Math.max(state.hitstop, impact.hitstop);
  const suffix = impact.type === 'block' ? '被格挡' : impact.type === 'break' ? '击破防守' : '命中';
  emit(state, impact.type, attacker.id, target.id, `${attacker.name} ${ACTIONS[impact.action].label}${suffix} · −${rounded(damage)} HP`, { damage: rounded(damage), action: impact.action, actionId: impact.actionId, hitIndex: impact.hitIndex, combo: attacker.combo, knockdown: impact.knockdown > 0, counterHit: impact.counterHit, punish: impact.punish, defense: impact.defense });
}

function techThrows(state, impacts) {
  const actionIds = impacts.map(impact => impact.actionId);
  for (const fighter of state.fighters) {
    fighter.hasHit = true; fighter.hitMask = 1; fighter.stats.throwTechs++;
    rememberAttackResult(state, fighter, 'blocked');
    fighter.knockbackV = -facingSign(fighter) * 130;
    fighter.hurtRemaining = .18; fighter.stunRemaining = .18;
    clearAction(fighter);
  }
  state.hitstop = Math.max(state.hitstop, 4);
  emit(state, 'tech', 0, 1, '双方同时近身投 · 拆投', { action: 'throw', actionIds });
}

function finish(state, reason) {
  state.status = 'finished';
  const [a, b] = state.fighters;
  state.winner = a.hp === b.hp ? 'draw' : a.hp > b.hp ? 0 : 1;
  state.finishReason = reason;
  emit(state, 'finish', typeof state.winner === 'number' ? state.winner : null, null,
    state.winner === 'draw' ? `${reason === 'knockout' ? 'DOUBLE KO' : 'DRAW'} · 双方战平` : `${state.fighters[state.winner].name} 获胜 · ${reason === 'knockout' ? 'K.O.' : 'TIME UP'}`);
}

/** hitstop counts remaining 60 Hz frames; visualTime advances while combat time freezes. */
export function stepMatch(state) {
  if (state.status !== 'running') return state;
  state.tick++; state.visualTime = state.tick * STEP;
  if (state.hitstop > 0) { state.hitstop--; return state; }
  if (state.combatTick === 0) state.observationFrames[0] = publicFrame(state);
  if (state.combatTick % 6 === 0) {
    const observations = [observe(state, 0), observe(state, 1)];
    const selections = observations.map((observation, index) => choose(state, index, observation));
    selections.forEach((selection, index) => { if (selection) beginAction(state, state.fighters[index], selection); });
  }
  state.fighters.forEach(fighter => recordEvasionCandidate(state, fighter));
  // Each movement calculation reads the same pre-movement positions.
  const positions = state.fighters.map(fighter => ({ x: fighter.x, y: fighter.y, z: fighter.z }));
  const moved = state.fighters.map((fighter, index) => {
    moveFighter(state, fighter);
    const next = { x: fighter.x, y: fighter.y, z: fighter.z };
    Object.assign(fighter, positions[index]);
    return next;
  });
  moved.forEach((position, index) => Object.assign(state.fighters[index], position));
  separateFighters(state);
  // Collect every impact before applying hit reactions, so trades remain possible.
  const impacts = state.fighters.map(fighter => impactFor(state, fighter)).filter(Boolean);
  if (impacts.length === 2 && impacts.every(impact => impact.action === 'throw')) techThrows(state, impacts);
  else {
    // Commit contact flags together: a trade must not report the second attack
    // as interrupted merely because the first reaction was applied first.
    for (const impact of impacts) {
      state.fighters[impact.actor].hasHit = true;
      state.fighters[impact.actor].hitMask |= 1 << impact.hitIndex;
    }
    impacts.forEach(impact => applyImpact(state, impact));
  }
  state.combatTick++; state.time = Math.min(state.duration, state.combatTick * STEP);
  for (const fighter of state.fighters) {
    const wasDown = fighter.knockdownRemaining > 0;
    fighter.hurtRemaining = Math.max(0, fighter.hurtRemaining - STEP);
    fighter.stunRemaining = fighter.hurtRemaining;
    fighter.knockdownRemaining = Math.max(0, fighter.knockdownRemaining - STEP);
    fighter.invulnerableRemaining = Math.max(0, fighter.invulnerableRemaining - STEP);
    if (wasDown && fighter.knockdownRemaining === 0) {
      fighter.invulnerableRemaining = .22;
      emit(state, 'rise', fighter.id, null, `${fighter.name} 起身`);
    }
    fighter.jumpCooldown = Math.max(0, fighter.jumpCooldown - STEP);
    fighter.cancelRemaining = Math.max(0, fighter.cancelRemaining - STEP);
    fighter.canCancel = fighter.cancelRemaining > 0 && fighter.hurtRemaining <= 0;
    fighter.comboTimer = Math.max(0, fighter.comboTimer - STEP);
    if (fighter.comboTimer === 0) fighter.combo = 0;
    addMeter(fighter, STEP * 2.8);
    if (fighter.actionDuration > 0) {
      fighter.actionElapsed += STEP;
      const definition = ACTIONS[fighter.action];
      if (fighter.actionElapsed + 1e-8 >= definition.windup + definition.active) resolveAttack(state, fighter);
      if (fighter.actionElapsed + 1e-8 >= fighter.actionDuration) clearAction(fighter);
    }
    if (DEFENSES.has(fighter.action)) {
      fighter.stamina = Math.max(0, fighter.stamina - STEP * 3);
      fighter.lastExertionTime = state.time;
    } else if ((LOCOMOTION.has(fighter.action) || fighter.hurtRemaining > 0 || fighter.knockdownRemaining > 0) && state.time - fighter.lastExertionTime >= .4) {
      fighter.stamina = Math.min(100, fighter.stamina + STEP * 25);
    }
    updatePhase(fighter);
  }
  state.observationFrames.push(publicFrame(state));
  if (state.observationFrames.length > 9) state.observationFrames.shift();
  state.publicHistory = state.publicHistory.filter(event => event.time > state.time - HISTORY_WINDOW - REACTION_DELAY - .2);
  if (state.fighters.some(fighter => fighter.hp <= 0)) finish(state, 'knockout');
  else if (state.time >= state.duration - 1e-8) finish(state, 'timeout');
  return state;
}
