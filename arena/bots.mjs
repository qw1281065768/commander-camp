/**
 * Three public, portable CPU strategies. Difficulty is expressed only in rules:
 * bots use createMatch's normal body, observation and 10 Hz decision schedule.
 */
const condition = (field, op, value) => ({ field, op, value });
const all = (...conditions) => ({ all: conditions });
const any = (...conditions) => ({ any: conditions });
const rule = (label, when, action) => ({ label, when, action });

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
    description: '利用踢击射程控制距离，识别空中目标和必杀起手，并结合资源、破防与命中追击。',
    skills: ['射程管理', '升龙对空', '读必杀格挡', '命中确认连段', '低扫破防', '体力管理', '必杀压制'],
    strategy: {
      id: 'bot-master', name: '高手 · 战术师', tagline: '读招对空 · 资源与射程',
      description: '以长距离踢击争夺主动，命中后接重拳；读到跳跃用升龙，读到必杀起手则格挡，遇防守以低扫破解。',
      rules: [
        rule('能量满格，三段必杀覆盖有效射程', all(condition('self.meter', 'gte', 100), condition('distance', 'lte', 248)), 'special'),
        rule('对手升至空中，升龙拳迎击', all(condition('opponent.z', 'gt', 35), condition('distance', 'lte', 140)), 'uppercut'),
        rule('身处空中且目标接近，以飞踢追击', all(condition('self.z', 'gt', 18), condition('distance', 'lte', 140)), 'airkick'),
        rule('命中确认，取消接重拳', all(condition('self.canCancel', 'eq', 1), condition('distance', 'lte', 122)), 'heavy'),
        rule('读到必杀起手，保留体力格挡', all(condition('opponent.action', 'eq', 'special'), condition('opponent.phase', 'eq', 'windup'), condition('distance', 'lte', 250), condition('self.stamina', 'gte', 45)), 'guard'),
        rule('体力不足，后撤恢复', condition('self.stamina', 'lt', 15), 'retreat'),
        rule('对手格挡或下蹲，低扫破局', all(condition('distance', 'lte', 128), any(condition('opponent.action', 'eq', 'guard'), condition('opponent.action', 'eq', 'duck'))), 'sweep'),
        rule('近身轻拳，争夺先手', condition('distance', 'lte', 105), 'jab'),
        rule('保持踢击射程，提前截击', condition('distance', 'lte', 160), 'kick'),
        rule('向有效攻击距离压进', null, 'move'),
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
