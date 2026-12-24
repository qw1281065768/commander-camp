import { ACTIONS } from './engine.mjs?v=0.8.1';

const sideName = side => side === 0 ? 'A苍蓝' : 'B赤焰';
const side = value => value === 0 || value === 1;
const attackId = value => Number.isInteger(value) && value > 0;
const round = value => Math.round(value * 10000) / 10000;
const damageOf = event => typeof event.damage === 'number' && Number.isFinite(event.damage) && event.damage >= 0 ? event.damage : 0;
const contact = event => ['hit', 'block', 'break'].includes(event.type) && side(event.actor) && event.target === 1 - event.actor && attackId(event.actionId);

/**
 * Read the retained event window without changing combat state or keeping hidden
 * mutable history. Only confirmed exceptional outcomes become highlights.
 *
 * IDs are stable across updates: one combo becomes visible at 3 hits, then its
 * count, damage, eventId and time update in place. The caller should keep a Map
 * by id to retain earlier highlights when the engine's 120-event ring expires.
 * Missing combo starts or super segments are deliberately not reconstructed.
 * A new id can stop "next highlight" playback; an existing id updates its card.
 *
 * @returns {Array<{id:string,eventId:number,time:number,kind:string,title:string,
 * detail:string,actor:number,priority:number,combo?:number,damage?:number}>}
 */
export function collectHighlights(state) {
  const seen = new Set();
  const events = (state?.events || []).filter(event => {
    if (!Number.isInteger(event.id) || !Number.isFinite(event.time) || seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  }).sort((a, b) => a.id - b.id);
  const highlights = new Map();
  const superContacts = new Map();
  const pendingCancel = [null, null];
  const confirmedSupers = new Set();
  const combos = [null, null];
  const firstSpecialSegment = new Map();

  for (const event of events) {
    if (event.type === 'cancel' && side(event.actor)) {
      pendingCancel[event.actor] = event;
    }
    if (event.type === 'attack' && side(event.actor)) {
      const cancel = pendingCancel[event.actor];
      if (event.action === 'special' && attackId(event.actionId) && cancel?.action === 'special' && cancel.time === event.time && cancel.id < event.id) {
        confirmedSupers.add(`${event.actor}:${event.actionId}`);
      }
      pendingCancel[event.actor] = null;
    }

    if (!contact(event)) continue;
    const actionKey = `${event.actor}:${event.actionId}`;
    if (event.action === 'special') {
      const group = superContacts.get(actionKey) || { actor: event.actor, target: event.target, segments: new Map(), failed: false };
      if (event.type !== 'block') group.failed = true;
      // A repeated segment is not another part of the three-hit super.
      if ([0, 1, 2].includes(event.hitIndex) && !group.segments.has(event.hitIndex)) group.segments.set(event.hitIndex, event);
      superContacts.set(actionKey, group);
      if (!firstSpecialSegment.has(actionKey)) firstSpecialSegment.set(actionKey, event);
    }

    if (event.type === 'block') {
      combos[event.actor] = null;
      continue;
    }
    if (!Number.isInteger(event.combo) || event.combo < 1) {
      combos[event.actor] = null;
      continue;
    }
    const previous = combos[event.actor];
    const hitKey = `${event.actionId}:${event.hitIndex ?? 0}`;
    if (event.combo === 1) {
      combos[event.actor] = { first: event, last: event, hits: [event], contacts: new Set([hitKey]), confirmed: false };
    } else if (previous && event.combo === previous.last.combo + 1 && event.time >= previous.last.time && event.time - previous.last.time <= 1.1 + 1e-8 && !previous.contacts.has(hitKey)) {
      previous.last = event;
      previous.hits.push(event);
      previous.contacts.add(hitKey);
    } else {
      // An orphaned suffix in a truncated ring is not a new complete combo.
      combos[event.actor] = null;
    }
    const combo = combos[event.actor];
    if (!combo) continue;
    if (event.action === 'special' && confirmedSupers.has(actionKey)) combo.confirmed = true;
    if (combo.hits.length < 3) continue;
    const id = `combo:${event.actor}:${combo.first.id}`;
    const count = combo.hits.length;
    const damage = round(combo.hits.reduce((sum, hit) => sum + damageOf(hit), 0));
    highlights.set(id, {
      id, eventId: event.id, time: event.time, kind: 'combo', actor: event.actor,
      priority: combo.confirmed ? 90 : 70, combo: count, damage,
      title: `${sideName(event.actor)} · ${combo.confirmed ? '确认必杀 · ' : ''}${count} 连击`,
      detail: `${combo.confirmed ? '先打中再接入必杀，' : ''}连续命中${sideName(event.target)} ${count} 次，共造成 ${damage} 点伤害。`,
    });
  }

  for (const [key, group] of superContacts) {
    if (group.failed || group.segments.size !== 3) continue;
    const parts = [0, 1, 2].map(index => group.segments.get(index));
    if (parts.some(part => part?.type !== 'block') || !(parts[0].id < parts[1].id && parts[1].id < parts[2].id)) continue;
    const last = parts[2];
    const damage = round(parts.reduce((sum, part) => sum + damageOf(part), 0));
    const id = `super-block:${key}`;
    highlights.set(id, {
      id, eventId: last.id, time: last.time, kind: 'super-block', actor: group.target,
      priority: 100, damage, title: `${sideName(group.target)} · 挡住整套必杀`,
      detail: `连续挡住${sideName(group.actor)}同一次必杀的三段攻击，仍损失 ${damage} 点血量。`,
    });
  }

  for (const event of events) {
    if (event.type !== 'interrupted' || event.action !== 'special' || !side(event.actor) || event.target !== 1 - event.actor || !attackId(event.actionId)) continue;
    const impact = events.find(candidate => candidate.id > event.id && candidate.time === event.time && ['hit', 'break'].includes(candidate.type) && candidate.actor === event.target && candidate.target === event.actor && candidate.counterHit === true);
    // interrupted alone can also mean an active attack was stopped. counterHit
    // is the separate engine fact proving this happened during startup.
    if (!impact || firstSpecialSegment.has(`${event.actor}:${event.actionId}`)) continue;
    const id = `super-interrupt:${event.actor}:${event.actionId}`;
    highlights.set(id, {
      id, eventId: impact.id, time: impact.time, kind: 'super-interrupt', actor: impact.actor,
      priority: 95, damage: round(damageOf(impact)), title: `${sideName(impact.actor)} · 打断必杀起手`,
      detail: `${sideName(event.actor)}的必杀刚起手，就被${ACTIONS[impact.action]?.label || '攻击'}打断，尚未打出第一段。`,
    });
  }
  return [...highlights.values()].sort((a, b) => a.time - b.time || a.eventId - b.eventId || b.priority - a.priority);
}
