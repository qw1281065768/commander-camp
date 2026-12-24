import { PRESETS, validateStrategy } from './engine.mjs?v=0.8.0';
import { BOTS } from './bots.mjs?v=0.8.0';
import { BONUS_OPPONENT } from './bonus-bot.mjs?v=0.8.0';

const condition = (field, op, value) => ({ field, op, value });
const all = (...items) => ({ all: items });
const any = (...items) => ({ any: items });
const rule = (label, when, action) => ({ label, when, action });
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const canonical = input => {
  const checked = validateStrategy(input);
  if (!checked.valid) throw new TypeError(checked.errors.join(' '));
  return checked.strategy;
};

const pressure = canonical({
  ...BONUS_OPPONENT, id: 'team-pressure-v1', name: '截锋',
  tagline: '中距突进 · 对空截击 · 命中追击',
  description: '用突进拳截住中距离起手，近身轻拳打中再接重拳或必杀。持续逼近会承担被提前防守反击的风险。',
});

// Our public iron-wall candidate: the original master with an early standing
// guard branch. Its low/throw weakness is part of this opponent's tradeoff.
const master = BOTS[2].strategy;
const counter = canonical({
  ...master, id: 'team-counter-v1', name: '铁壁',
  tagline: '提前站防 · 收招还击',
  description: '地面对手进入交锋范围就提前站防，等收招再轻拳或踢击还手。擅长挡住直接的进攻，低段和投技会考验防线。',
  rules: [
    ...master.rules.slice(0, 5),
    rule('地面对手在可交手距离，提前护住上身', all(
      all(condition('distance', 'gte', 0), condition('distance', 'lte', 182)),
      condition('opponent.grounded', 'eq', 1), condition('opponent.phase', 'neq', 'recovery'), condition('self.stamina', 'gte', 24),
    ), 'guard'),
    ...master.rules.slice(5),
  ],
});

const aerial = canonical({
  ...PRESETS[2], id: 'team-aerial-v1', name: '凌空',
  tagline: '前跳飞踢 · 地面确认 · 留力再进',
  description: '先防住可见的突进和拳击，在地面空当起跳飞踢；近身轻拳命中后追击。低体力且有退路才后撤，靠近场边会留在原地恢复。',
  rules: [
    rule('命中确认且能量满，必杀追击', all(condition('self.canCancel', 'eq', 1), condition('self.meter', 'gte', 100), condition('distance', 'lte', 180)), 'special'),
    rule('对手长收招，必杀兑现', all(condition('self.meter', 'gte', 100), condition('opponent.recoveryRemaining', 'gte', 0.43), condition('opponent.grounded', 'eq', 1), condition('distance', 'lte', 178)), 'special'),
    rule('地面命中后，前踏重拳衔接', all(condition('self.canCancel', 'eq', 1), condition('distance', 'lte', 146)), 'heavy'),
    rule('进入飞踢有效距离，空中切入', all(condition('self.z', 'gt', 18), condition('distance', 'lte', 150)), 'airkick'),
    PRESETS[2].rules[2],
    rule('必杀已起手，站防守住三段', all(condition('opponent.action', 'eq', 'special'), condition('opponent.phase', 'neq', 'recovery'), condition('distance', 'lte', 185)), 'guard'),
    rule('看到低扫起手，蹲防应对', all(condition('opponent.action', 'eq', 'sweep'), condition('opponent.phase', 'eq', 'windup'), condition('distance', 'lte', 134)), 'crouchGuard'),
    rule('近身起投，前跳脱离', all(condition('opponent.action', 'eq', 'throw'), condition('opponent.phase', 'eq', 'windup'), condition('distance', 'lte', 85)), 'jump'),
    rule('体力不足且有退路，后撤恢复', all(condition('self.stamina', 'lt', 24), condition('edgeDistance', 'gt', 84)), 'retreat'),
    rule('体力不足且靠近边界，停步回体', all(condition('self.stamina', 'lt', 24), condition('edgeDistance', 'lte', 84)), 'idle'),
    rule('地面看到突进或拳击，先防再起跳', all(
      condition('distance', 'lte', 182), condition('self.grounded', 'eq', 1), condition('self.stamina', 'gte', 24),
      condition('opponent.phase', 'neq', 'recovery'),
      any(...['dash', 'jab', 'heavy', 'uppercut'].map(action => condition('opponent.action', 'eq', action))),
    ), 'guard'),
    PRESETS[2].rules[6],
    PRESETS[2].rules[7],
    rule('地面空当，前跳抢占高度', all(
      condition('distance', 'gt', 106), condition('distance', 'lt', 260), condition('self.stamina', 'gt', 40),
      condition('opponent.phase', 'neq', 'windup'), condition('opponent.action', 'neq', 'uppercut'),
    ), 'jump'),
    PRESETS[2].rules[8],
  ],
});

/** Fixed, public sparring opponents; never read from a submitted player or live champion. */
export const BENCHMARK_OPPONENTS = freeze([pressure, counter, aerial]);

export const TRIAL_TEAM = freeze({
  format: 'circuit-team-v1', name: '三式试炼队',
  strategies: BENCHMARK_OPPONENTS,
  lineup: { standard: 0, close: 1, wide: 2 },
});
