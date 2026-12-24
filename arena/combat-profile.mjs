import { ACTIONS } from './engine.mjs?v=0.8.1';

const attackActions = Object.keys(ACTIONS).filter(action => ACTIONS[action].damage > 0);
const side = value => value === 0 || value === 1;
const positiveId = value => Number.isInteger(value) && value > 0;
const internal = new WeakMap();
const fighterProfile = () => ({
  attacks: 0,
  actions: Object.fromEntries(attackActions.map(action => [action, 0])),
  jumps: 0, blocks: 0, avoids: 0, punishes: 0, combos: 0, maxCombo: 0,
});

/**
 * One observed round, independent of render rate and playback speed.
 * Create before the round and update after EVERY stepMatch (including steps
 * between renders). Repeated updates are safe. Create a fresh profile next round.
 * Passing a round already in progress records only its retained events; missing
 * history is marked partial, never filled from potentially ambiguous hit stats.
 */
export function createCombatProfile(state) {
  const profile = { fighters: [fighterProfile(), fighterProfile()], partial: false };
  internal.set(profile, {
    lastEventId: 0, attacks: new Set(), contacts: new Set(), chains: [null, null],
  });
  if (state) updateCombatProfile(profile, state);
  return profile;
}

/** Mutates only profile. The engine state and all its events are read-only. */
export function updateCombatProfile(profile, state) {
  const seen = internal.get(profile);
  if (!seen) throw new TypeError('请用 createCombatProfile 创建本局动作记录。');
  const events = (state?.events || []).filter(event =>
    positiveId(event?.id) && event.id > seen.lastEventId && Number.isFinite(event.time)
  ).slice().sort((a, b) => a.id - b.id);
  for (const event of events) {
    if (event.id <= seen.lastEventId) continue;
    if (event.id !== seen.lastEventId + 1) {
      profile.partial = true;
      // An unseen section must not join two unrelated combo fragments.
      seen.chains = [null, null];
    }
    seen.lastEventId = event.id;
    if (!side(event.actor)) continue;
    const fighter = profile.fighters[event.actor];
    if (event.type === 'attack' && positiveId(event.actionId) && Object.hasOwn(fighter.actions, event.action)) {
      const key = `${event.actor}:${event.actionId}`;
      if (!seen.attacks.has(key)) {
        seen.attacks.add(key);
        fighter.attacks++;
        fighter.actions[event.action]++;
      }
    } else if (event.type === 'jump' && (event.action === undefined || event.action === 'jump')) {
      // Uppercuts also emit jump events, but are not deliberate forward jumps.
      fighter.jumps++;
    } else if (event.type === 'avoid' && event.target === 1 - event.actor) {
      fighter.avoids++;
    } else if (['hit', 'break', 'block'].includes(event.type) && event.target === 1 - event.actor && positiveId(event.actionId)) {
      const hitIndex = event.hitIndex ?? 0;
      if (!Number.isInteger(hitIndex) || hitIndex < 0) continue;
      const key = `${event.actor}:${event.actionId}:${hitIndex}`;
      if (seen.contacts.has(key)) continue;
      seen.contacts.add(key);
      if (event.type === 'block') {
        profile.fighters[event.target].blocks++;
        seen.chains[event.actor] = null;
        continue;
      }
      if (event.punish === true) fighter.punishes++;
      const previous = seen.chains[event.actor];
      if (event.combo === 1) seen.chains[event.actor] = { count: 1, time: event.time };
      else if (previous && event.combo === previous.count + 1 && event.time >= previous.time && event.time - previous.time <= 1.1 + 1e-8) {
        seen.chains[event.actor] = { count: event.combo, time: event.time };
        if (event.combo === 2) fighter.combos++;
      } else seen.chains[event.actor] = null;
      const chain = seen.chains[event.actor];
      if (chain) fighter.maxCombo = Math.max(fighter.maxCombo, chain.count);
    }
  }
  return profile;
}

/**
 * A small factual HUD line, not a rating or a style inferred from script labels.
 * Two most-used attack actions at most, plus one confirmed outcome. Blocks count
 * distinct impacts (a fully guarded three-part super contributes three).
 */
export function summarizeCombatProfile(profile, fighterId) {
  if (!internal.has(profile) || !side(fighterId)) throw new RangeError('需要本局记录和有效的 A 或 B 角色。');
  const fighter = profile.fighters[fighterId];
  if (fighter.attacks < 3) return '观察中';
  const actions = attackActions
    .filter(action => fighter.actions[action] > 0)
    .sort((a, b) => fighter.actions[b] - fighter.actions[a] || attackActions.indexOf(a) - attackActions.indexOf(b))
    .slice(0, 2)
    .map(action => `${ACTIONS[action].label} ${fighter.actions[action]}`);
  const outcomes = [
    { count: fighter.punishes, text: `抓收招 ${fighter.punishes}` },
    { count: fighter.blocks, text: `格挡 ${fighter.blocks}` },
    { count: fighter.avoids, text: `避开 ${fighter.avoids}` },
  ].filter(outcome => outcome.count > 0).sort((a, b) => b.count - a.count);
  const outcome = outcomes[0]?.text || (fighter.maxCombo >= 2 ? `最高 ${fighter.maxCombo} 连击` : '');
  return `${profile.partial ? '已观察' : '本局'}：${actions.join(' · ')}${outcome ? `｜${outcome}` : ''}`;
}
