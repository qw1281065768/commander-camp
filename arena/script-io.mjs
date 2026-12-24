import { validateStrategy } from './engine.mjs?v=0.8.1';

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

const AMBIGUOUS_REPLY = '检测到多份 JSON 内容或多个代码块，请只保留一份策略后再粘贴。';

/** Read whole top-level containers, respecting JSON strings and escapes. */
function jsonCandidates(text) {
  const candidates = [];
  let start = -1, quoted = false, escaped = false;
  const stack = [];
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (start < 0) {
      if (char === '{' || char === '[') { start = index; stack.push(char); }
      else if (char === '}' || char === ']') throw new Error('JSON 括号不匹配，请重新复制完整策略。');
      continue;
    }
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === '{' || char === '[') stack.push(char);
    else if (char === '}' || char === ']') {
      if (stack.pop() !== (char === '}' ? '{' : '[')) throw new Error('JSON 括号不匹配，请重新复制完整策略。');
      if (stack.length) continue;
      const source = text.slice(start, index + 1);
      // Plain Markdown links such as [说明] are prose. Objects, containers
      // containing objects, and valid JSON arrays remain candidates even if
      // they will fail strategy validation; never pick only the valid one.
      let candidate = source[0] === '{' || source.includes('{');
      if (!candidate) {
        try { JSON.parse(source); candidate = true; } catch { /* prose */ }
      }
      if (candidate) candidates.push(source);
      start = -1;
    }
  }
  if (start >= 0) throw new Error('JSON 内容似乎被截断，括号或引号没有闭合，请让 AI 重新输出完整策略。');
  return candidates;
}

/**
 * Parse one AI answer as data only. Accept raw JSON, one standalone triple-
 * backtick fence (json, case-insensitive, or no language), or one complete
 * top-level JSON object surrounded by prose. Never repair JSON or descend into
 * a wrapper/array. The entire reply, including prose, shares the file size cap.
 */
export function parseAiStrategyText(text, { parseDocument = parseStrategyText, maxBytes = MAX_SCRIPT_BYTES } = {}) {
  if (typeof text !== 'string') throw new Error('无法读取粘贴内容，请粘贴 AI 返回的 JSON 策略。');
  if (new TextEncoder().encode(text).length > maxBytes) throw new Error(`粘贴内容请小于 ${maxBytes / 1000} KB，包含前后的解释文字。`);
  const source = text.replace(/^\uFEFF/, '').trim();
  if (!source) throw new Error('还没有粘贴内容，请复制 AI 返回的 JSON 策略。');

  // Syntactically valid JSON with an invalid schema is final: do not search
  // inside arrays, wrapper objects or JSON strings for a different document.
  let wholeJson = false;
  try { JSON.parse(source); wholeJson = true; } catch { /* inspect formatting */ }
  if (wholeJson) return parseDocument(source);

  const fences = [...source.matchAll(/^[ \t]*```([^\r\n]*)\r?$/gm)];
  if (fences.length) {
    if (fences.length > 2) throw new Error(AMBIGUOUS_REPLY);
    if (fences.length !== 2 || fences[1][1].trim() !== '') throw new Error('代码块没有正确闭合，请复制完整的 JSON 代码块。');
    const language = fences[0][1].trim().toLowerCase();
    if (language !== '' && language !== 'json') throw new Error('这里只接收 json 或未标注语言的代码块，请让 AI 返回 JSON 策略，不要返回 JS、Python 或 JSONC。');
    const start = fences[0].index + fences[0][0].length;
    const end = fences[1].index;
    const outside = source.slice(0, fences[0].index) + '\n' + source.slice(end + fences[1][0].length);
    if (jsonCandidates(outside).length) throw new Error(AMBIGUOUS_REPLY);
    const body = source.slice(start, end).trim();
    if (jsonCandidates(body).length > 1) throw new Error(AMBIGUOUS_REPLY);
    return parseDocument(body);
  }

  const candidates = jsonCandidates(source);
  if (candidates.length > 1) throw new Error(AMBIGUOUS_REPLY);
  const outside = candidates.reduce((remaining, candidate) => remaining.replace(candidate, ''), source);
  if (outside.includes('```')) throw new Error('代码块没有正确闭合，请复制完整的 JSON 代码块。');
  if (!candidates.length) throw new Error('没有找到 JSON 策略，请粘贴完整 JSON 或单个 JSON 代码块。');
  return parseDocument(candidates[0]);
}
