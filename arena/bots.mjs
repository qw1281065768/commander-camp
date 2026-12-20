/**
 * Three public, portable CPU strategies. Difficulty is expressed only in rules:
 * bots use createMatch's normal body, observation and 10 Hz decision schedule.
 */
const condition = (field, op, value) => ({ field, op, value });
const all = (...conditions) => ({ all: conditions });
const any = (...conditions) => ({ any: conditions });
const rule = (label, when, action, options = {}) => ({ label, when, action, ...options });

const definitions = [
  {
    id: 'bot-rookie', tier: 'easy', name: '初阶 · 陪练机',
    description: '会主动接近并连续出轻拳，进攻直接，适合验证第一份策略。',
    skills: ['主动接近', '近身轻拳'],
    strategy: {
      id: 'bot-rookie', name: '初阶 · 陪练机', tagline: '主动接近 · 基础拳击',
      description: '进入轻拳距离后出拳；不主动防守、连段或使用必杀。',
      rules: [
        rule('进入拳击距离，出轻拳', condition('distance', 'lte', 100), 'jab'),
        rule('向对手接近', null, 'move'),
      ],
    },
  },
  {
    id: 'bot-veteran', tier: 'normal', name: '进阶 · 斗士',
    description: '组合拳腿距离、命中追击和体力恢复；能量满后会主动释放必杀。',
    skills: ['拳腿控距', '轻拳接重拳', '体力管理', '满能量必杀'],
    strategy: {
      id: 'bot-veteran', name: '进阶 · 斗士', tagline: '拳腿组合 · 命中追击',
      description: '贴身轻拳接重拳，稍远时踢击；低体力后撤恢复，满能量释放三段必杀。',
      rules: [
        rule('能量满格且目标在范围内，释放必杀', all(condition('self.meter', 'gte', 100), condition('distance', 'lte', 225)), 'special'),
        rule('命中确认，轻拳接重拳', all(condition('self.canCancel', 'eq', 1), condition('distance', 'lte', 122)), 'heavy'),
        rule('体力不足，后撤恢复', condition('self.stamina', 'lt', 18), 'retreat'),
        rule('贴身轻拳，寻找连段', condition('distance', 'lte', 102), 'jab'),
        rule('近中距离，以踢击压制', condition('distance', 'lte', 125), 'kick'),
        rule('向有效攻击距离接近', null, 'move'),
      ],
    },
  },
  {
    id: 'bot-master', tier: 'hard', name: '高手 · 战术师',
    description: '根据最近四秒的公开交手调整高低防、投打和进退，命中确认后再交出必杀；混合决策使用与玩家相同的独立随机流。',
    skills: ['短期习惯判断', '站防与蹲防', '防守后反击', '投打混合', '命中确认必杀', '空挥惩罚', '资源与风险管理'],
    strategy: {
      id: 'bot-master', name: '高手 · 战术师', tagline: '观察习惯 · 混合博弈',
      description: '用公开短期记录调整高低防、投打与诱招。确认命中或足够长的收招才释放必杀；对方爱防就逼近投打，上次被挡则混合跳入。',
      rules: [
        rule('确认命中，必杀完成追击', all(condition('self.canCancel', 'eq', 1), condition('self.meter', 'gte', 100), condition('distance', 'lte', 180)), 'special'),
        rule('抓长收招，保留过的必杀兑现', all(condition('self.meter', 'gte', 100), condition('opponent.recoveryRemaining', 'gte', .43), condition('opponent.grounded', 'eq', 1), condition('distance', 'lte', 178)), 'special'),
        rule('确认命中，混合快速升龙收尾', all(condition('self.canCancel', 'eq', 1), condition('distance', 'lte', 108), condition('self.stamina', 'gte', 28)), 'uppercut', { chance: .08, cooldown: 2 }),
        // A canceled heavy advances during startup, including after a long-range kick.
        rule('确认命中，重拳前踏完成连段', condition('self.canCancel', 'eq', 1), 'heavy'),
        rule('空中目标可及，飞踢压落', all(condition('self.z', 'gt', 20), condition('distance', 'lte', 138)), 'airkick'),
        rule('空中来袭，站防等待落点', all(condition('opponent.z', 'gt', 25), condition('distance', 'lte', 175), condition('self.stamina', 'gte', 20), any(condition('opponent.action', 'eq', 'jump'), all(condition('opponent.action', 'eq', 'airkick'), condition('opponent.phase', 'neq', 'recovery')))), 'guard'),
        rule('必杀已经起手，站防守住三段', all(condition('opponent.action', 'eq', 'special'), condition('distance', 'lte', 185), any(condition('opponent.phase', 'eq', 'windup'), condition('opponent.phase', 'eq', 'active'))), 'guard'),
        rule('近身起投，后闪脱离', all(condition('opponent.action', 'eq', 'throw'), condition('opponent.phase', 'eq', 'windup'), condition('distance', 'lte', 85)), 'dodge'),
        rule('低扫起手，蹲防应对', all(condition('opponent.action', 'eq', 'sweep'), condition('opponent.phase', 'eq', 'windup'), condition('distance', 'lte', 134)), 'crouchGuard'),
        rule('看到重拳起手，站防应对', all(condition('opponent.action', 'eq', 'heavy'), condition('opponent.phase', 'eq', 'windup'), condition('distance', 'lte', 132)), 'guard'),
        rule('读到踢击起手，站防迎击', all(condition('opponent.action', 'eq', 'kick'), condition('distance', 'lte', 175), condition('self.stamina', 'gte', 22), any(condition('opponent.phase', 'eq', 'windup'), condition('opponent.phase', 'eq', 'active'))), 'guard'),
        rule('已经预判地面进攻，保持防御覆盖起手', all(condition('self.action', 'eq', 'guard'), condition('self.lastActionAge', 'lt', .5), condition('opponent.phase', 'neq', 'recovery'), condition('distance', 'lte', 180)), 'guard'),
        rule('近身防守明显，投技拆防', all(condition('distance', 'lte', 72), condition('opponent.grounded', 'eq', 1), condition('opponent.hurtRemaining', 'lte', 0), any(condition('opponent.action', 'eq', 'guard'), condition('opponent.action', 'eq', 'crouchGuard'), condition('opponent.recentGuards', 'gte', 2))), 'throw', { chance: .75, cooldown: 1.4 }),
        rule('蹲防露出上段，重拳择中', all(condition('opponent.action', 'eq', 'crouchGuard'), condition('distance', 'lte', 116)), 'heavy'),
        rule('对手收招，轻拳夺回主动', all(condition('opponent.recoveryRemaining', 'gte', .18), condition('distance', 'lte', 108)), 'jab'),
        rule('对手长招落空，踢击惩罚', all(condition('opponent.recoveryRemaining', 'gte', .36), condition('distance', 'lte', 163)), 'kick'),
        rule('站防露出下段，低扫破局', all(condition('opponent.action', 'eq', 'guard'), condition('distance', 'lte', 122)), 'sweep'),
        rule('看到近身轻拳，下蹲使其落空', all(condition('opponent.action', 'eq', 'jab'), condition('distance', 'lte', 112), condition('opponent.phase', 'eq', 'windup')), 'duck'),
        rule('体力告急，后撤恢复', condition('self.stamina', 'lt', 18), 'retreat'),
        rule('近期频繁地面踢击，预判站防再还击', all(condition('opponent.recentAttacks', 'gte', 2), condition('opponent.lastAttack', 'eq', 'kick'), condition('opponent.recentJumps', 'eq', 0), condition('distance', 'lte', 175), condition('distance', 'gt', 112), condition('self.stamina', 'gte', 25)), 'guard', { chance: .35, cooldown: 1.2 }),
        rule('近期爱防，进一步逼近投打距离', all(condition('opponent.recentGuards', 'gte', 1), condition('distance', 'gt', 70), condition('distance', 'lte', 168), condition('self.stamina', 'gt', 28)), 'move', { chance: .9, cooldown: .1 }),
        rule('上次攻击被挡，前跳换层进攻', all(condition('self.lastAttackResult', 'eq', 'blocked'), condition('distance', 'gt', 135), condition('distance', 'lte', 210), condition('self.stamina', 'gte', 42)), 'jump', { chance: .3, cooldown: 3 }),
        rule('近期只顾轻拳，在接近路线上提前截击', all(condition('opponent.recentAttacks', 'gte', 3), condition('opponent.lastAttack', 'eq', 'jab'), condition('opponent.recentLows', 'eq', 0), condition('distance', 'lte', 112), any(condition('opponent.action', 'eq', 'move'), condition('opponent.phase', 'eq', 'idle'))), 'jab'),
        rule('近期低段频繁，预判蹲防', all(condition('opponent.recentLows', 'gte', 2), condition('distance', 'lte', 130)), 'crouchGuard', { chance: .12, cooldown: 1.5 }),
        rule('近期常投，提前跳出近身', all(condition('opponent.recentThrows', 'gte', 2), condition('distance', 'lte', 80), condition('self.stamina', 'gte', 32)), 'jump', { chance: .6, cooldown: 2.4 }),
        rule('近期多次轻拳，混合下蹲预判', all(condition('opponent.recentAttacks', 'gte', 3), condition('opponent.lastAttack', 'eq', 'jab'), condition('distance', 'lte', 108), condition('opponent.phase', 'neq', 'recovery')), 'duck', { chance: .12, cooldown: 1.2 }),
        rule('踢击远端提前出手，混合空挥风险', all(condition('distance', 'gt', 163), condition('distance', 'lte', 175), condition('self.stamina', 'gte', 30), condition('opponent.z', 'lte', 18)), 'kick', { chance: .45, cooldown: .7 }),
        rule('贴身轻拳，争取命中确认', condition('distance', 'lte', 100), 'jab'),
        rule('远端踢击，截住接近路线', condition('distance', 'lte', 163), 'kick'),
        rule('前进争取有效距离', null, 'move'),
      ],
    },
  },
];

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

/** Consumers may clone a strategy to edit it; the shipped roster is immutable. */
export const BOTS = freeze(definitions);
