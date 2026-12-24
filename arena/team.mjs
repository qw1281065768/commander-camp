import { validateStrategy } from './engine.mjs?v=0.8.1';
import { parseAiStrategyText } from './script-io.mjs?v=0.8.1';

export const TEAM_FORMAT = 'circuit-team-v1';
export const MAX_TEAM_BYTES = 300000;
export const TEAM_SCENES = Object.freeze(['standard', 'close', 'wide']);

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

// Read data properties only. In-memory callers have the same JSON-only contract
// as file imports; accessors, sparse arrays and cycles cannot enter a snapshot.
function copyData(value, ancestors = new Set(), depth = 0, budget = { nodes: 0 }) {
  if (++budget.nodes > 20000) throw new TypeError('队伍 JSON 结构过于复杂。');
  if (value === null || ['string', 'boolean', 'number', 'undefined'].includes(typeof value)) return value;
  if (typeof value !== 'object' || depth > 20 || ancestors.has(value)) throw new TypeError('队伍必须是完整的 JSON 数据，不能包含代码或循环引用。');
  const array = Array.isArray(value);
  if (array && value.length > 512) throw new TypeError('队伍 JSON 数组过长。');
  const prototype = Object.getPrototypeOf(value);
  const constructor = prototype && Object.getOwnPropertyDescriptor(prototype, 'constructor');
  // JSON objects can arrive from another iframe/VM realm. Its built-in
  // prototypes differ by identity, but still have the native Object/Array shape.
  const plainObject = prototype === null || (Object.getPrototypeOf(prototype) === null && typeof constructor?.value === 'function' && Function.prototype.toString.call(constructor.value) === 'function Object() { [native code] }');
  if (array ? !Array.isArray(prototype) : !plainObject) throw new TypeError('队伍必须使用普通 JSON 对象和数组。');
  ancestors.add(value);
  const result = array ? [] : Object.create(null);
  const keys = array ? Array.from({ length: value.length }, (_, index) => String(index)) : Object.keys(value);
  for (const key of keys) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!property || !own(property, 'value')) throw new TypeError('队伍不能包含缺失的数组元素或动态属性。');
    result[key] = copyData(property.value, ancestors, depth + 1, budget);
  }
  ancestors.delete(value);
  return result;
}

/** Normalize legacy scripts or complete teams, without retaining caller data. */
export function validateTeam(input) {
  const invalid = errors => ({ valid: false, errors, team: null });
  let source;
  try { source = copyData(input); }
  catch (error) { return invalid([error.message]); }
  if (!object(source)) return invalid(['队伍或策略必须是一个 JSON 对象。']);
  const isTeam = ['format', 'strategies', 'lineup'].some(key => own(source, key));
  if (!isTeam) {
    const result = validateStrategy(source);
    if (!result.valid) return invalid(result.errors);
    return { valid: true, errors: [], team: freeze({
      format: TEAM_FORMAT, name: result.strategy.name, strategies: [result.strategy],
      lineup: { standard: 0, close: 0, wide: 0 },
    }) };
  }

  const errors = [];
  if (source.format !== TEAM_FORMAT) errors.push(`format 必须为 ${TEAM_FORMAT}。`);
  if (Object.keys(source).some(key => !['format', 'name', 'strategies', 'lineup'].includes(key))) errors.push('队伍只支持 format、name、strategies 和 lineup 字段。');
  if (typeof source.name !== 'string' || !source.name.trim() || source.name.length > 30) errors.push('队伍 name 必须是 1–30 个字符的名称。');
  if (!Array.isArray(source.strategies) || source.strategies.length < 1 || source.strategies.length > 3) errors.push('strategies 必须包含 1–3 个策略。');
  const strategies = [];
  if (Array.isArray(source.strategies) && source.strategies.length >= 1 && source.strategies.length <= 3) {
    source.strategies.forEach((strategy, index) => {
      const checked = validateStrategy(strategy);
      if (!checked.valid) errors.push(...checked.errors.map(error => `策略 ${index + 1}：${error}`));
      else strategies.push(checked.strategy);
    });
    const totalRules = source.strategies.reduce((total, strategy) => total + (Array.isArray(strategy?.rules) ? strategy.rules.length : 0), 0);
    if (totalRules > 128) errors.push('全队最多携带 128 条规则，包含未上场的策略。');
  }
  if (!object(source.lineup) || Object.keys(source.lineup).length !== TEAM_SCENES.length || TEAM_SCENES.some(id => !own(source.lineup, id))) {
    errors.push('lineup 必须完整且仅包含 standard、close、wide 三个场景。');
  } else {
    for (const id of TEAM_SCENES) {
      const index = source.lineup[id];
      if (!Number.isInteger(index) || index < 0 || index >= (source.strategies?.length ?? 0)) errors.push(`lineup.${id} 必须是队伍中策略的有效整数索引（从 0 开始）。`);
    }
  }
  if (errors.length) return invalid(errors);
  return { valid: true, errors: [], team: freeze({
    format: TEAM_FORMAT, name: source.name, strategies,
    lineup: Object.fromEntries(TEAM_SCENES.map(id => [id, source.lineup[id]])),
  }) };
}

export function createTeamSnapshot(input) {
  const result = validateTeam(input);
  if (!result.valid) throw new TypeError(result.errors.slice(0, 4).join(' '));
  return result.team;
}

/** Exact local content identity; do not put this private content into exports. */
export function teamKey(input) {
  return JSON.stringify(createTeamSnapshot(input));
}

function parseStrictTeamEntry(text) {
  if (typeof text !== 'string') throw new TypeError('无法读取队伍内容。');
  if (new TextEncoder().encode(text).length > MAX_TEAM_BYTES) throw new RangeError('队伍内容请小于 300 KB。');
  let input;
  try { input = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new SyntaxError('JSON 格式有误，请检查引号、逗号和括号。这里接收 JSON 队伍或策略，不执行 JS 或 Python。'); }
  return { kind: input?.format === TEAM_FORMAT ? 'team' : 'strategy', team: createTeamSnapshot(input) };
}

const parseStrictTeamText = text => parseStrictTeamEntry(text).team;

/** Keep the document kind so a one-member team cannot accidentally become legacy mode. */
export function parseTeamEntry(text, { allowProse = false } = {}) {
  return allowProse
    ? parseAiStrategyText(text, { parseDocument: parseStrictTeamEntry, maxBytes: MAX_TEAM_BYTES })
    : parseStrictTeamEntry(text);
}

/** The same strict single-document extraction as the existing AI importer. */
export function parseTeamText(text, { allowProse = false } = {}) {
  return allowProse
    ? parseAiStrategyText(text, { parseDocument: parseStrictTeamText, maxBytes: MAX_TEAM_BYTES })
    : parseStrictTeamText(text);
}
