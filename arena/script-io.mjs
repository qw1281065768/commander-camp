import { validateStrategy } from './engine.mjs';

export const MAX_SCRIPT_BYTES = 100000;

/** Parse a portable rule document; never evaluate the source as code. */
export function parseStrategyText(text) {
  if (typeof text !== 'string') throw new Error('无法读取脚本内容。');
  if (new TextEncoder().encode(text).length > MAX_SCRIPT_BYTES) throw new Error('脚本文件请小于 100 KB。');
  let input;
  try { input = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('JSON 格式有误，请检查引号、逗号和括号。这里接收 JSON 规则文件，不直接执行 JS 或 Python。'); }
  const result = validateStrategy(input);
  if (!result.valid) throw new Error(result.errors.slice(0, 4).join(' '));
  return result.strategy;
}
