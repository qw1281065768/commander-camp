/** Read-only spectator copy derived from current simulation facts. */
const help = (title, summary, counter) => Object.freeze({ title, summary, counter });

export const ACTION_HELP = Object.freeze({
  idle: help('观察', '暂不出招，等待下一次判断；休息一会可恢复体力。', '对手靠近时，需要及时选择进攻或防守。'),
  move: help('前进', '向对手靠近，争取拳脚能够打到的距离。', '进入对手攻击范围时，可能被提前截住。'),
  retreat: help('后撤', '向后拉开距离，也给体力恢复留时间。', '退到场地边缘后，可用空间会变少。'),
  strafe: help('后撤步', '小步向后移动，调整与对手的距离。', '后撤本身没有无敌效果，仍可能被追上。'),
  jab: help('轻拳', '近身快速出拳，打中后可以提前接重拳、升龙或必杀。', '站防、蹲防可挡住；及时下蹲可让上身轻拳落空。'),
  heavy: help('重拳', '起手较慢，但伤害较高；能打穿蹲防的上方。', '站防可以挡住，落空后也有较长的恢复时间。'),
  kick: help('踢击', '攻击距离比轻拳长，打中后可以提前接下一招。', '站防和蹲防都能挡住；起手或收招时有被打中的风险。'),
  sweep: help('扫堂腿', '攻击下盘，打中可让对手倒地。', '蹲防可挡住，跳起可避开；站防护不住下盘。'),
  dash: help('突进拳', '一边快速向前，一边出拳缩短距离。', '站防和蹲防都能挡住，起手也可能被截住。'),
  guard: help('站防', '护住上身，可挡拳脚、空中攻击和必杀，仍会损失少量血量。', '低扫和近身投能突破站防；体力不足时可能被打破。'),
  crouchGuard: help('蹲防', '蹲下防守，可挡轻拳、踢击和低扫，仍会损失少量血量。', '重拳、飞踢和近身投能突破蹲防。'),
  throw: help('近身投', '贴得很近时抓住对手，绕过站防和蹲防并摔倒。', '可以拉开距离或跳起；双方同时投技会互相拆开。'),
  duck: help('下蹲', '压低身体，可让上身轻拳打空；这不是格挡。', '低扫、踢击和重拳仍可能打中。'),
  dodge: help('闪避步', '消耗体力，快速后退拉开距离。', '没有无敌效果，距离不够仍会被打中。'),
  jump: help('前跳', '跳向对手，可在空中接飞踢，也能避开低扫。', '落点可能被站防或升龙拳迎击。'),
  airkick: help('飞踢', '在空中向前踢击，可以突破蹲防。', '站防可挡住，也可能被升龙拳截住。'),
  uppercut: help('升龙拳', '向上出拳，能打向空中，并把命中的对手击飞。', '起手仍可能被打断；站防或拉开距离可以应对。'),
  special: help('超必杀', '消耗满格能量，连续攻击三次；确认打中后接入更稳妥。', '起手可以被打断；站防或蹲防可抵挡，但会消耗较多体力。'),
});

const sideName = index => index === 0 ? 'A苍蓝' : index === 1 ? 'B赤焰' : '双方';
const actionName = action => ACTION_HELP[action]?.title || '招式';
const defensive = action => action === 'guard' || action === 'crouchGuard';
const finite = value => typeof value === 'number' && Number.isFinite(value);
const damageText = value => finite(value) ? `${Math.round(value * 100) / 100} 点血量` : '血量';

function currentReason(fighter) {
  const decision = fighter.lastDecision;
  if (!decision || fighter.actionDuration <= 0 || decision.action !== fighter.action || fighter.lastAction !== fighter.action) return '';
  if (decision.time < fighter.lastActionAt - 1e-8) return '';
  if (fighter.actionId !== null && fighter.actionId !== undefined && decision.actionId !== fighter.actionId) return '';
  return typeof decision.label === 'string' ? decision.label : '';
}

/**
 * Current state wins over the previous decision. `action` is always the real
 * engine action; title/phase explain hurt and knockdown even after it becomes idle.
 * `reason` quotes the selected rule only while that same action is still running.
 */
export function describeFighter(state, index) {
  const fighter = state?.fighters?.[index];
  if (!fighter || (index !== 0 && index !== 1)) throw new RangeError('需要有效的 A 或 B 角色。');
  const action = fighter.action;
  const name = sideName(index);
  const result = (title, phase, detail, reason = '') => ({ action, title: `${name} · ${title}`, phase, detail, reason });
  if (fighter.hp <= 0) return result('已倒下', '无法继续', '血量已经耗尽，无法继续行动。');
  if (fighter.knockdownRemaining > 0) {
    return fighter.z > 12
      ? result('被击飞', '等待落地', '受到击倒攻击，尚未落地，现在无法行动。')
      : result('倒地', '等待起身', '还在倒地恢复中，需要等起身后才能行动。');
  }
  if (fighter.hurtRemaining > 0) {
    const impact = state.events?.findLast(event => (['hit', 'block', 'break'].includes(event.type) && event.target === index) || event.type === 'tech');
    if (impact?.type === 'tech' && state.time - impact.time <= .2) return result('拆投后停顿', '暂不能行动', '双方投技互相拆开，正在短暂恢复。');
    if (defensive(action)) return result(actionName(action), '格挡后停顿', '正在承受格挡冲击，暂时不能放开防守或出招。');
    return result('受击', '暂不能行动', '被打中后的停顿尚未结束，暂时不能出招或移动。');
  }
  if (fighter.z > 0 && action === 'idle') return result('空中', '等待落地', '还在空中，尚未落地。');
  const info = ACTION_HELP[action] || ACTION_HELP.idle;
  const reason = currentReason(fighter);
  if (action === 'jump') return result(info.title, '正在跃起', '正在向前跳跃，可在空中选择飞踢。', reason);
  if (fighter.phase === 'windup') return result(info.title, '起手中', `正在起手，招式尚未生效。${info.summary}`, reason);
  if (fighter.phase === 'recovery') {
    const detail = fighter.canCancel
      ? '已经打中，资源足够时可以提前接重拳、升龙或必杀。'
      : defensive(action) ? '正在收回防御，可以重新选择动作。' : '出招后尚未恢复，暂时不能重新出招，这段时间容易被打中。';
    return result(info.title, '出招后恢复', detail, reason);
  }
  if (fighter.canCancel) return result(info.title, '命中可接招', '已经打中，资源足够时可以提前接重拳、升龙或必杀。', reason);
  return result(info.title, fighter.phase === 'active' ? '招式生效' : '观察', info.summary, reason);
}

function explainEvent(state, event) {
  const actor = sideName(event.actor), target = sideName(event.target), action = actionName(event.action);
  const output = (title, detail, tone, priority = 30, actorIndex = event.actor) => ({
    eventId: event.id, time: event.time, title, detail,
    actor: actorIndex === 0 || actorIndex === 1 ? actorIndex : null, tone, priority,
  });
  switch (event.type) {
    case 'hit': {
      let title = `${actor} · ${action}命中`;
      let detail = `${target}损失 ${damageText(event.damage)}。`;
      if (event.action === 'throw') {
        title = `${actor} · 近身投成功`;
        detail = `贴身抓住${target}，造成 ${damageText(event.damage)}损失。`;
      } else if (event.punish) {
        title = `${actor} · 抓住收招空隙`;
        detail = `${target}出招后尚未恢复，被${action}打中，损失 ${damageText(event.damage)}。`;
      } else if (event.counterHit) {
        title = `${actor} · 截住起手`;
        detail = `${target}正在起手，被${action}抢先打中，损失 ${damageText(event.damage)}。`;
      }
      if (event.combo > 1) detail += ` 已连续命中 ${event.combo} 次。`;
      if (event.knockdown) detail += ` ${target}被击倒。`;
      return output(title, detail, event.punish || event.counterHit ? 'advantage' : 'hit', 50);
    }
    case 'block':
      return output(`${target} · ${actionName(event.defense)}挡住${action}`, `${actor}的攻击被挡住，${target}仍损失 ${damageText(event.damage)}，并消耗防守体力。`, 'defense', 50, event.target);
    case 'break':
      return output(`${actor} · 打破防守`, `${target}体力不足，防守被${action}打破，损失 ${damageText(event.damage)}。`, 'advantage', 55);
    case 'interrupted':
      return output(`${actor} · ${action}被打断`, `${target}的攻击让这次${action}中断，未能完成出手。`, 'advantage', 40, event.target);
    case 'miss':
      return output(`${actor} · ${action}落空`, '这一招没有碰到对手，之后还需要恢复。', 'miss', 20);
    case 'avoid':
      return output(`${actor} · ${actionName(event.defense)}避开攻击`, `${target}的${action}落空，这次避让已经成功。`, 'defense', 45);
    case 'cancel':
      return output(`${actor} · 打中后接招`, `${actionName(event.fromAction)}已经打中，提前接出${action}；下一招是否命中还要看交手结果。`, 'advantage', 40);
    case 'tech':
      return output('双方同时投技 · 互相拆开', 'A苍蓝与B赤焰同时近身投，彼此拆开，这次没有造成伤害。', 'defense', 55, null);
    case 'rise':
      return output(`${actor} · 起身`, '倒地恢复结束，重新回到交手中。', 'info', 10);
    case 'finish': {
      if (state.winner === 'draw') return output(state.finishReason === 'knockout' ? '双方同时倒下 · 平局' : '时间到 · 双方战平', state.finishReason === 'knockout' ? 'A苍蓝与B赤焰的血量同时耗尽。' : '时间结束时双方剩余血量相同。', 'info', 100, null);
      return output(`${sideName(state.winner)}获胜`, state.finishReason === 'knockout' ? `${sideName(1 - state.winner)}的血量耗尽，比赛结束。` : '时间结束，以剩余血量判定胜负。', 'info', 100, state.winner);
    }
    default:
      // Starting a dodge/jump/attack is not evidence that it worked. Current
      // intentions are already shown by describeFighter; do not narrate success.
      return null;
  }
}

/** Latest important exchange after the caller's event cursor, or null.
 * Events sharing one simulation instant prefer the observed outcome: avoid
 * over miss, hit over interrupted, and finish over the final hit.
 */
export function describeExchange(state, { afterEventId = 0 } = {}) {
  let latest = null;
  for (const event of state?.events || []) {
    if (event.id <= afterEventId) continue;
    const description = explainEvent(state, event);
    if (!description) continue;
    if (!latest || description.time > latest.time || (description.time === latest.time && (description.priority > latest.priority || (description.priority === latest.priority && description.eventId > latest.eventId)))) latest = description;
  }
  if (!latest) return null;
  // Both impacts can be resolved on one frame. Do not let event insertion
  // order make the second seat appear to be the only fighter who connected.
  const trades = (state.events || []).filter(event => event.id > afterEventId && event.time === latest.time && ['hit', 'break'].includes(event.type));
  if (latest.priority < 100 && [0, 1].every(side => trades.some(event => event.actor === side))) {
    const dealt = side => trades.filter(event => event.actor === side).reduce((sum, event) => sum + (finite(event.damage) ? event.damage : 0), 0);
    return { eventId: Math.max(...trades.map(event => event.id)), time: latest.time, title: '双方同时命中 · 互换伤害', detail: `A苍蓝打中B赤焰，造成 ${damageText(dealt(0))}损失；B赤焰也打中A苍蓝，造成 ${damageText(dealt(1))}损失。`, actor: null, tone: 'hit' };
  }
  const { priority, ...description } = latest;
  return description;
}
