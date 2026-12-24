/** Public scene families. Only arena geometry varies; both fighters stay equal. */
export const SCENARIO_VERSION = 'circuit-scenes-v1';

const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const bounds = (left, right) => ({ left, right, top: 320, bottom: 320 });

export const SCENARIOS = freeze([
  { id: 'standard', label: '标准擂台', description: '标准场地，中等距离开局。', bounds: bounds(112, 888), gap: [320, 400] },
  { id: 'close', label: '近身擂台', description: '较窄场地，近距离开局。', bounds: bounds(230, 770), gap: [120, 180] },
  { id: 'wide', label: '开阔擂台', description: '较宽场地，远距离开局。', bounds: bounds(70, 930), gap: [480, 600] },
]);

function definition(id) {
  const scene = typeof id === 'string' && SCENARIOS.find(entry => entry.id === id);
  if (!scene) throw new TypeError('场景类别必须为 standard、close 或 wide。');
  return scene;
}

function snapshot(scene, spawn) {
  return freeze({
    version: SCENARIO_VERSION, id: scene.id, label: scene.label, description: scene.description,
    bounds: { ...scene.bounds }, spawn: [...spawn], initialMeter: 0,
  });
}

/** A local non-cryptographic draw, independent of either fighter's random stream. */
export function createScenario(id, seed) {
  const scene = definition(id);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('场景种子必须是 0–4294967295 的整数。');
  let value = (seed + 0x6d2b79f5 + SCENARIOS.indexOf(scene)) >>> 0;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  const draw = ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
  const gap = scene.gap[0] + Math.floor(draw * (scene.gap[1] - scene.gap[0] + 1));
  return snapshot(scene, [500 - gap / 2, 500 + gap / 2]);
}

function exactKeys(value, keys, array = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value) !== array) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== (array ? Array.prototype : Object.prototype) && (array || prototype !== null)) return false;
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every(key => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    return property && Object.hasOwn(property, 'value');
  });
}

/** Accept serialized scenes, but reject extra mechanics, asymmetric starts or stale versions. */
export function validateScenario(input) {
  const invalid = () => { throw new TypeError('场景参数无效；请使用当前版本的对称场景，不能修改角色属性。'); };
  if (!exactKeys(input, ['version', 'id', 'label', 'description', 'bounds', 'spawn', 'initialMeter'])) invalid();
  const scene = definition(input.id);
  if (input.version !== SCENARIO_VERSION || input.label !== scene.label || input.description !== scene.description || input.initialMeter !== 0) invalid();
  if (!exactKeys(input.bounds, ['left', 'right', 'top', 'bottom']) || Object.keys(scene.bounds).some(key => input.bounds[key] !== scene.bounds[key])) invalid();
  if (!exactKeys(input.spawn, ['0', '1', 'length'], true) || input.spawn.length !== 2 || !input.spawn.every(Number.isFinite)) invalid();
  const [left, right] = input.spawn, gap = right - left;
  if (left + right !== 1000 || left < scene.bounds.left || right > scene.bounds.right || gap < scene.gap[0] || gap > scene.gap[1]) invalid();
  return snapshot(scene, input.spawn);
}
