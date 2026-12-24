import { ACTIONS, PRESETS, createMatch, stepMatch } from './engine.mjs?v=0.8.0';
import { ArenaRenderer } from './renderer.mjs?v=0.8.0';
import { CombatAudio } from './audio.mjs?v=0.8.0';
import { evaluateStrategy } from './benchmark.mjs?v=0.8.0';
import { MAX_SCRIPT_BYTES, parseStrategyText, parseAiStrategyText } from './script-io.mjs?v=0.8.0';
import { buildParticipantPrompt } from './participant-prompt.mjs?v=0.8.0';
import { BOTS } from './bots.mjs?v=0.8.0';
import { initOnlineArena } from './online.mjs?v=0.8.0';
import { replayAgrees } from './api-client.mjs?v=0.8.0';
import { evaluateDuel } from './duel.mjs?v=0.8.0';
import { ACTION_HELP, describeFighter, describeExchange } from './commentary.mjs?v=0.8.0';
import { collectHighlights } from './highlights.mjs?v=0.8.0';

const $ = id => document.getElementById(id);
const clone = value => JSON.parse(JSON.stringify(value));
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
const storageKey = 'circuit-arena-history-v2';
const participantDraftKey = 'circuit-participant-draft-v1';
const phaseNames = { idle:'观察', windup:'正在起手', active:'招式生效', recovery:'出招后恢复' };
let strategies = [clone(BOTS[2].strategy), clone(BOTS[2].strategy)];
const sources = ['巅峰人机 · 公开脚本', '巅峰人机 · 公开脚本'];
let matchSeed = 42;
let duelAssessment = null;
let online = null;
let replayContext = null;
const assessments = [null, null];
let importSequence = 0;
let importPending = false;
let editorImportSequence = 0;
let editorTeam = 0;
let participantCopySequence = 0;
let decisionRenderKey = '';
const sameRules = () => JSON.stringify(strategies[0].rules.map(({ when, action, chance, cooldown }) => ({ when, action, chance, cooldown }))) === JSON.stringify(strategies[1].rules.map(({ when, action, chance, cooldown }) => ({ when, action, chance, cooldown })));
let mirrorMatch = sameRules();
let selectedTeam = 0;
let match = createMatch({ strategies, seed: matchSeed });
let playback = 'ready';
let speed = 1;
let accumulator = 0;
let previousTime = 0;
let lastUiTime = -1;
let lastEventId = -1;
let recorded = false;
let toastTimer;
let countdown = 0;
let finishElapsed = 0;
let presentationTime = 0;
let observerClock = 0;
let exchangeShownAt = -Infinity;
let shownExchange = null;
let exchangeCursor = 0;
let exchangeHistory = [];
let detailMode = false;
let highlightRecords = new Map();
let shownHighlight = null;
let highlightShownAt = -Infinity;
let highlightCursor = 0;
let highlightEventCursor = -1;
let highlightRenderKey = '';
let highlightSearching = false;
const exchangeResults = new Set(['hit', 'block', 'break', 'miss', 'avoid', 'tech', 'finish']);
let history = [];
try { const stored = JSON.parse(localStorage.getItem(storageKey) || '[]'); if (Array.isArray(stored)) history = stored.filter(entry => entry && Array.isArray(entry.names) && Array.isArray(entry.hp) && typeof entry.date === 'string').slice(0,20); } catch { /* Local storage is optional. */ }
const renderer = new ArenaRenderer($('arena-canvas'));
const audio = new CombatAudio();

function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2800);
}
function resetMatch() {
  audio.reset();
  mirrorMatch = sameRules();
  match = createMatch({ strategies, seed: matchSeed, ...(replayContext ? {seed:replayContext.seed,duration:replayContext.duration} : {}) });
  playback = 'ready'; accumulator = 0; lastEventId = -1; recorded = false;
  countdown = 0; finishElapsed = 0; presentationTime = 0;
  decisionRenderKey = '';
  observerClock = 0; exchangeShownAt = -Infinity; shownExchange = null; exchangeCursor = 0; exchangeHistory = [];
  highlightRecords = new Map(); shownHighlight = null; highlightShownAt = -Infinity; highlightCursor = 0; highlightEventCursor = -1; highlightRenderKey = '';
  $('result-overlay').hidden = true;
  $('seed-input').value = String(match.seed);
  $('seed-input').disabled = Boolean(replayContext);
  renderStrategy(); updateUI();
}
function togglePlay() {
  audio.unlock();
  if (match.status === 'finished') {
    if (!replayContext) { nextMatch(); return; }
    resetMatch();
  }
  if (playback === 'ready') countdown = 1.5;
  playback = playback === 'playing' ? 'paused' : 'playing';
  accumulator = 0;
  updateUI();
}
function pauseForDialog(dialog) {
  online?.cancelWatch();
  // Opening a dialog takes ownership of the next interaction, including slow file reads.
  importSequence++;
  if (importPending) {
    importPending = false;
    $('script-status').textContent = '待处理导入已取消 · 当前选手保持原样，可重新选择文件';
  }
  if (playback === 'playing') { playback = 'paused'; accumulator = 0; updateUI(); }
  dialog.showModal();
}
function renderStrategy() {
  const strategy = strategies[selectedTeam];
  $('tab-a').classList.toggle('active', selectedTeam === 0);
  $('tab-b').classList.toggle('active', selectedTeam === 1);
  $('tab-b').dataset.team = 'b';
  $('tab-a').setAttribute('aria-selected', String(selectedTeam === 0));
  $('tab-b').setAttribute('aria-selected', String(selectedTeam === 1));
  const options = [
    `<optgroup label="三档守擂人">${BOTS.map(bot => `<option value="${bot.id}">${escape(bot.name)}</option>`).join('')}</optgroup>`,
    `<optgroup label="风格预设">${PRESETS.map(preset => `<option value="${preset.id}">${escape(preset.name)} · ${escape(preset.tagline.split(' · ')[0])}</option>`).join('')}</optgroup>`,
  ];
  if (![...PRESETS,...BOTS].some(preset => preset.id === strategy.id)) options.push(`<option value="${escape(strategy.id)}">${escape(strategy.name)} · 自定义策略</option>`);
  $('preset-select').innerHTML = options.join('');
  $('preset-select').value = strategy.id;
  $('strategy-description').textContent = strategy.description;
  $('strategy-source').textContent = `${sources[selectedTeam]} · ${strategy.rules.length} 条规则 · 已校验`;
  $('upload-target').value = String(selectedTeam);
  $('upload-opponent').textContent = `对手 ${selectedTeam === 0 ? 'B' : 'A'}：${strategies[1 - selectedTeam].name}`;
  $('rule-count').textContent = String(strategy.rules.length).padStart(2, '0');
  $('rules-list').innerHTML = strategy.rules.map((rule, index) => `<li data-rule="${index}"><span class="rule-index">${String(index + 1).padStart(2,'0')}</span><div><span class="rule-label">${escape(rule.label)}</span><span class="rule-action">↳ ${escape(ACTIONS[rule.action].label)}${rule.chance != null && rule.chance < 1 ? ` · ${Math.round(rule.chance * 100)}% 选择` : ''}${rule.cooldown ? ` · 间隔 ${rule.cooldown}s` : ''}</span></div></li>`).join('');
  decisionRenderKey = '';
  updateRules(); renderAssessment(); renderDecision();
}
function updateRules() {
  const current = playback === 'ready' ? -1 : match.fighters[selectedTeam].ruleIndex;
  $('current-decision').textContent = current < 0 ? (playback === 'ready' ? '等待策略执行' : match.fighters[selectedTeam].ruleLabel) : `执行 ${String(current + 1).padStart(2,'0')} · ${match.fighters[selectedTeam].ruleLabel}`;
  $('rules-list').querySelectorAll('li').forEach(li => li.classList.toggle('active', Number(li.dataset.rule) === current));
}

const fieldNames = { distance:'距离', 'self.hp':'自身血量', 'self.stamina':'自身体力', 'self.meter':'自身能量', 'self.z':'自身高度', 'self.combo':'连击数', 'self.canCancel':'可取消接招', 'self.grounded':'自身在地面', 'self.action':'自身动作', 'self.phase':'自身阶段', 'opponent.hp':'对手血量', 'opponent.stamina':'对手体力', 'opponent.meter':'对手能量', 'opponent.z':'对手高度', 'opponent.grounded':'对手在地面', 'opponent.action':'对手动作', 'opponent.phase':'对手阶段', time:'战斗时间', edgeDistance:'离场边距离' };
const operators = { lt:'<', lte:'≤', gt:'>', gte:'≥', eq:'=', neq:'≠' };
Object.assign(fieldNames, {
  'self.hpLead':'血量领先', 'self.lastAction':'上次动作', 'self.lastActionAge':'距上次动作',
  'self.lastAttack':'上次攻击', 'self.lastAttackResult':'上次攻击结果', 'self.lastAttackResultAge':'距攻击结果', 'self.attackStreak':'连续同招次数',
  'opponent.actionAge':'对手动作时长', 'opponent.lastAttack':'对手上次攻击', 'opponent.lastAttackAge':'距对手攻击',
  'opponent.recentJumps':'近四秒跳跃', 'opponent.recentGuards':'近四秒防守', 'opponent.recentLows':'近四秒低扫',
  'opponent.recentThrows':'近四秒投技', 'opponent.recentWhiffs':'近四秒空挥', 'opponent.recentAttacks':'近四秒攻击',
  'opponent.hurtRemaining':'对手剩余硬直', 'opponent.knockdownRemaining':'对手剩余倒地', 'opponent.recoveryRemaining':'对手剩余收招',
});
const formatValue = (field, value) => typeof value === 'number' ? Number(value.toFixed(1)) : field.endsWith('.action') ? ACTIONS[value]?.label || value : field.endsWith('.phase') ? phaseNames[value] || value : value;
function conditionText(condition, observation) {
  if (!condition) return '无条件';
  const group = condition.all || condition.any;
  if (group) return `(${group.map(item => conditionText(item, observation)).join(condition.all ? ' 且 ' : ' 或 ')})`;
  return `${fieldNames[condition.field] || condition.field} ${operators[condition.op]} ${formatValue(condition.field, condition.value)}${observation ? `〔实际 ${formatValue(condition.field, observation[condition.field])}〕` : ''}`;
}
function renderDecision() {
  const fighter = match.fighters[selectedTeam];
  const decision = fighter.lastDecision;
  const key = [selectedTeam, decision?.id, fighter.decisionTrace?.time, fighter.action, fighter.phase, fighter.hurtRemaining > 0, fighter.knockdownRemaining > 0, match.events.at(-1)?.id, playback].join('|');
  if (key === decisionRenderKey) return;
  decisionRenderKey = key;
  $('decision-owner').textContent = `选手 ${selectedTeam === 0 ? 'A' : 'B'} · ${strategies[selectedTeam].name}`;
  $('inspect-button').textContent = playback === 'playing' ? '暂停看决策' : '前进一次决策';
  $('inspect-button').disabled = match.status === 'finished';
  if (!decision) {
    $('decision-observation').innerHTML = '<strong>等待开场</strong><p>距离、血量、能量、对手动作与阶段。</p>';
    $('decision-choice').innerHTML = '<strong>从规则 01 开始</strong><p>条件满足且招式可用，才会执行。</p>';
    $('decision-outcome').innerHTML = '<strong>交给擂台裁定</strong><p>实际碰撞决定命中、格挡或落空。</p>';
    $('execution-status').textContent = '导入脚本即可开战；也可以点击「开始对战」体验预设。';
    $('trace-time').textContent = '开场后记录每次实际决策。';
    $('decision-checks').innerHTML = '';
    return;
  }
  const observation = decision.observation;
  $('decision-observation').innerHTML = `<strong>${decision.time.toFixed(2)}s · 实际决策快照</strong><dl><div><dt>距离</dt><dd>${Number(observation.distance.toFixed(1))}</dd></div><div><dt>体力 / 能量</dt><dd>${Math.floor(observation['self.stamina'])} / ${Math.floor(observation['self.meter'])}</dd></div><div><dt>对手</dt><dd>${escape(ACTIONS[observation['opponent.action']]?.label)} · ${escape(phaseNames[observation['opponent.phase']])}</dd></div><div><dt>近四秒习惯</dt><dd>跳 ${observation['opponent.recentJumps'] ?? 0} / 防 ${observation['opponent.recentGuards'] ?? 0} / 空挥 ${observation['opponent.recentWhiffs'] ?? 0}</dd></div></dl>`;
  const chosen = decision.checks.find(check => check.status === 'selected');
  const rule = strategies[selectedTeam].rules[decision.selectedRuleIndex];
  $('decision-choice').innerHTML = `<strong>${decision.fallback ? '默认观察' : `规则 ${String(decision.selectedRuleIndex + 1).padStart(2, '0')}`} → ${escape(ACTIONS[decision.action].label)}</strong><p>${escape(decision.label)}</p><p class="condition-line">${escape(rule ? conditionText(rule.when) : '没有匹配到可执行规则，等待并恢复体力。')}</p><span class="choice-reason">${escape(chosen?.reason || '默认等待')}</span>`;
  const impacts = decision.actionId == null ? [] : match.events.filter(event => event.actor === selectedTeam && event.actionId === decision.actionId && ['hit','block','break','miss'].includes(event.type));
  const contacts = impacts.filter(event => event.type !== 'miss');
  let outcomeTitle = '指令已执行';
  let outcomeCopy = ACTIONS[decision.action].damage ? '等待生效与碰撞判定。出招不保证命中。' : '移动、防守和跳跃等指令会改变后续局势。';
  if (contacts.length) {
    const kinds = [...new Set(contacts.map(event => ({hit:'命中', block:'被格挡', break:'破防'})[event.type]))].join(' / ');
    outcomeTitle = `${kinds} · ${Number(contacts.reduce((sum, event) => sum + event.damage, 0).toFixed(1))} 伤害`;
    outcomeCopy = `本次出招已触达 ${contacts.length} 段。${contacts.some(event => event.punish) ? '抓住对手收招破绽。' : contacts.some(event => event.counterHit) ? '截断对手起手。' : ''}${contacts.some(event => event.knockdown) ? '造成击倒。' : ''}`;
  } else if (impacts.some(event => event.type === 'miss')) {
    outcomeTitle = '本次攻击落空'; outcomeCopy = '没有产生命中或格挡，仍需完成收招。';
  } else if (ACTIONS[decision.action].damage && (fighter.hurtRemaining > 0 || fighter.knockdownRemaining > 0)) {
    outcomeTitle = '尚未触达 · 当前受击'; outcomeCopy = '受击可能中断招式；未确认命中就释放必杀，也会承担被打断的风险。';
  } else if (ACTIONS[decision.action].damage && (fighter.action !== decision.action || fighter.actionId !== decision.actionId || fighter.actionDuration <= 0)) {
    outcomeTitle = '本次出招已结束 · 未触达'; outcomeCopy = '招式已中断或结束，没有记录到命中、格挡或破防。';
  }
  $('decision-outcome').innerHTML = `<strong>${escape(outcomeTitle)}</strong><p>${escape(outcomeCopy)}</p><span class="decision-number">指令 #${decision.id}${decision.actionId == null ? '' : ` · 出招 #${decision.actionId}`}</span>`;
  const status = fighter.knockdownRemaining > 0 ? '倒地 · 等待起身' : fighter.hurtRemaining > 0 ? '受击硬直 · 暂不能行动' : `${ACTIONS[fighter.action].label} / ${phaseNames[fighter.phase]}`;
  $('execution-status').textContent = `现在：${status}${fighter.decisionTrace?.blockedReason ? `。最近评估：${fighter.decisionTrace.blockedReason}` : ''}`;
  $('trace-time').textContent = `${decision.time.toFixed(2)}s 的选招检查。下列条件值来自该次快照，后续状态变化不改写这个记录。`;
  $('decision-checks').innerHTML = decision.checks.map(check => `<li class="check-${check.status}"><div><b>${String(check.ruleIndex + 1).padStart(2,'0')} · ${escape(check.label)}</b><span>${escape(ACTIONS[check.action].label)}</span></div><p>${escape(conditionText(strategies[selectedTeam].rules[check.ruleIndex].when, observation))}</p><small>${escape(check.reason)}</small></li>`).join('');
}

function renderAssessment() {
  const assessment = assessments[selectedTeam];
  const name = strategies[selectedTeam].name;
  $('benchmark-subtitle').textContent = `选手 ${selectedTeam === 0 ? 'A' : 'B'} · ${name} · 三种固定对手，左右各一局`;
  $('benchmark-button').disabled = assessment?.status === 'running';
  $('benchmark-button').textContent = assessment?.status === 'running' ? '正在测评…' : assessment?.report ? '重新测评' : '测评当前选手';
  if (!assessment || assessment.status === 'running') {
    const completed = assessment?.progress?.completed || 0;
    $('benchmark-content').innerHTML = `<div class="benchmark-pending"><span>${assessment ? `${completed} / 6` : '— / 100'}</span><div><strong>${assessment ? '正在真实模拟基准对局' : '还没有这套脚本的测评'}</strong><p>${assessment ? '测评在后台分段运行，你可以继续观战。' : '导入脚本会自动测评，也可以手动测评当前选手。'}</p></div></div>${assessment ? `<progress value="${completed}" max="6" aria-label="基准测评进度">${completed}/6</progress>` : ''}`;
    return;
  }
  if (assessment.status === 'error') {
    $('benchmark-content').innerHTML = `<p class="assessment-error">测评未完成：${escape(assessment.error)}</p>`;
    return;
  }
  const report = assessment.report;
  const metrics = report.metrics;
  $('benchmark-content').innerHTML = `<div class="benchmark-score"><div><strong>${report.score}</strong><span>/ 100<br>固定基准得分</span></div><p><b>${report.wins}</b> 胜 <b>${report.draws}</b> 平 <b>${report.losses}</b> 负<small>已完成 ${report.totalMatches} 场 · 相同脚本可复现</small></p></div>
    <div class="opponent-results">${report.opponents.map(opponent => `<div><span>${escape(opponent.name)}</span><div class="opponent-bar"><i style="width:${opponent.score}%"></i></div><b>${opponent.wins}胜 ${opponent.draws}平 ${opponent.losses}负</b></div>`).join('')}</div>
    <div class="benchmark-metrics"><div><b>${metrics.accuracy == null ? '—' : `${metrics.accuracy}%`}</b><span>有效触达率</span></div><div><b>${Math.round(metrics.damageDealt)} / ${Math.round(metrics.damageTaken)}</b><span>造成 / 承受伤害</span></div><div><b>${metrics.maxCombo} HIT</b><span>最高连击</span></div></div>
    <p class="metric-note">${metrics.connectedAttacks} / ${metrics.attackAttempts} 次攻击触达对手（含被格挡，三段必杀按一次出招计）。终局前已起手但未触达也计入分母。伤害为六局合计。</p>
    <div class="diagnostics">${report.diagnostics.map(item => `<article class="diagnostic-${item.tone}"><strong>${escape(item.title)}</strong><p>${escape(item.detail)}</p></article>`).join('')}</div>
    <details class="benchmark-detail"><summary>查看六局结果与规则使用次数</summary><div class="benchmark-table"><table><thead><tr><th>对手</th><th>席位</th><th>胜负</th><th>己方 / 对手 HP</th></tr></thead><tbody>${report.matches.map(result => `<tr><td>${escape(result.opponentName)}</td><td>${result.side === 0 ? 'A' : 'B'}</td><td>${{win:'胜',draw:'平',loss:'负'}[result.outcome]}</td><td>${Math.ceil(result.hp)} / ${Math.ceil(result.opponentHp)}</td></tr>`).join('')}</tbody></table></div><ol class="rule-usage">${report.rules.map(rule => `<li><span>${rule.index + 1}. ${escape(rule.label)}</span><b>${rule.selections} 次</b></li>`).join('')}</ol><small>${escape(report.benchmarkVersion)} · 引擎 ${escape(report.rulesetVersion)}</small><button id="export-report" class="text-button">导出报告 JSON ↗</button></details>`;
}
async function runAssessment(team = selectedTeam) {
  assessments[team]?.controller?.abort();
  const controller = new AbortController();
  const assessment = { status:'running', controller, progress:{completed:0,total:6} };
  assessments[team] = assessment;
  if (team === selectedTeam) renderAssessment();
  try {
    const report = await evaluateStrategy(clone(strategies[team]), { signal:controller.signal, onProgress:progress => {
      if (assessments[team] !== assessment) return;
      assessment.progress = progress;
      if (team === selectedTeam) renderAssessment();
    } });
    if (assessments[team] !== assessment) return;
    assessment.status = 'complete'; assessment.report = report;
  } catch (error) {
    if (error.name === 'AbortError' || assessments[team] !== assessment) return;
    assessment.status = 'error'; assessment.error = error.message;
  }
  if (team === selectedTeam) renderAssessment();
}
function cancelDuelAssessment() {
  if (!duelAssessment) return;
  duelAssessment.controller?.abort();
  duelAssessment = null;
  $('duel-test-button').textContent = '实测当前双方 100 局';
  $('duel-test-result').textContent = '脚本已变更，可重新实测。胜负由逐局模拟产生。';
}
function renderDuelAssessment() {
  if (!duelAssessment) return;
  const { status, report, error } = duelAssessment;
  $('duel-test-button').textContent = status === 'running' ? '停止测评' : '重新实测 100 局';
  if (status === 'running') {
    $('duel-test-result').innerHTML = `<p>正在运行 ${report?.completed || 0} / 100 局 · 可继续观战</p><progress value="${report?.completed || 0}" max="100" aria-label="百局对战进度"></progress>`;
  } else if (status === 'error') {
    $('duel-test-result').textContent = `未生成完整结果：${error}`;
  } else {
    const decisive = report.wins[0] + report.wins[1];
    const share = decisive ? `${(report.wins[0] / decisive * 100).toFixed(1)}% / ${(report.wins[1] / decisive * 100).toFixed(1)}%` : '没有分出胜负的对局';
    $('duel-test-result').innerHTML = `<div class="duel-score"><b>A ${report.wins[0]} 胜</b><span>${report.draws} 平</span><b>B ${report.wins[1]} 胜</b></div><p>决胜局胜率 A / B：${share} · ${report.knockouts} 场击倒</p><p>有效格挡 ${report.blocks[0]} / ${report.blocks[1]} · 收招惩罚 ${report.punishes[0]} / ${report.punishes[1]} · 投技命中 ${report.throws[0]} / ${report.throws[1]}</p><small>${escape(report.names.join(' vs '))} · 编号 ${report.firstSeed}–${(report.firstSeed + report.total - 1) >>> 0}。独立模拟，未复制换边结果；有限样本不保证恰好各半。</small>`;
  }
}
async function runDuelAssessment() {
  if (duelAssessment?.status === 'running') { cancelDuelAssessment(); $('duel-test-result').textContent = '已停止，本次没有生成完整报告。'; return; }
  const assessment = { controller: new AbortController(), status: 'running', report: null };
  duelAssessment = assessment;
  renderDuelAssessment();
  try {
    assessment.report = await evaluateDuel(clone(strategies), { count:100, firstSeed:1, signal:assessment.controller.signal, onProgress:report => {
      if (duelAssessment !== assessment) return;
      assessment.report = report; renderDuelAssessment();
    } });
    if (duelAssessment !== assessment) return;
    assessment.status = 'complete';
  } catch (error) {
    if (duelAssessment !== assessment || error.name === 'AbortError') return;
    assessment.status = 'error'; assessment.error = error.message;
  }
  renderDuelAssessment();
}
function startChampionDuel() {
  leaveReplay(false); online?.cancelWatch(); cancelDuelAssessment();
  importSequence++; importPending = false; editorImportSequence++;
  assessments.forEach(assessment => assessment?.controller?.abort()); assessments.fill(null);
  strategies = [clone(BOTS[2].strategy), clone(BOTS[2].strategy)];
  sources[0] = sources[1] = '巅峰人机 · 公开脚本'; selectedTeam = 0;
  online?.onStrategyChanged();
  $('upload-error').hidden = true;
  $('script-status').textContent = '双方已装载同一份巅峰脚本 · 同属性、同反应约束';
  resetMatch(); togglePlay(); void runAssessment(0);
}
function nextMatch() {
  leaveReplay(false); online?.cancelWatch(); importSequence++; importPending = false;
  matchSeed = (matchSeed + 1) >>> 0;
  resetMatch(); togglePlay();
}
function installStrategy(strategy, team, source, autoStart = false) {
  cancelDuelAssessment();
  leaveReplay(false);
  importSequence++;
  importPending = false;
  assessments[team]?.controller?.abort();
  assessments[team] = null;
  strategies[team] = strategy;
  sources[team] = source;
  selectedTeam = team;
  online?.onStrategyChanged();
  $('upload-error').hidden = true;
  $('script-status').textContent = `${source} → 选手 ${team === 0 ? 'A' : 'B'} · ${strategy.rules.length} 条规则已校验${autoStart ? ' · 已自动开战' : ''}`;
  resetMatch();
  if (autoStart) togglePlay();
  void runAssessment(team);
}

function saveParticipantDraft() {
  try {
    localStorage.setItem(participantDraftKey, JSON.stringify({
      name: $('join-name').value.slice(0, 24), style: $('join-style').value,
      opponent: $('join-opponent').value,
      reply: $('join-reply').value.length <= MAX_SCRIPT_BYTES ? $('join-reply').value : '',
    }));
  } catch { /* Joining also works when browser storage is unavailable. */ }
}
function refreshParticipantPrompt() {
  participantCopySequence++;
  $('join-prompt-text').value = buildParticipantPrompt({name: $('join-name').value, style: $('join-style').value});
  $('join-copy-status').textContent = '指令已包含游戏规则，直接发给豆包或其他 AI。';
}
function restoreParticipantDraft() {
  $('join-style').value = 'balanced';
  $('join-opponent').value = BOTS[0].id;
  try {
    const saved = JSON.parse(localStorage.getItem(participantDraftKey) || 'null');
    if (saved && typeof saved === 'object') {
      if (typeof saved.name === 'string') $('join-name').value = saved.name.slice(0, 24);
      if (['balanced', 'pressure', 'counter', 'aerial'].includes(saved.style)) $('join-style').value = saved.style;
      if (BOTS.some(bot => bot.id === saved.opponent)) $('join-opponent').value = saved.opponent;
      if (typeof saved.reply === 'string' && saved.reply.length <= MAX_SCRIPT_BYTES) $('join-reply').value = saved.reply;
    }
  } catch { /* A missing or malformed draft must not prevent playing. */ }
  $('join-fight-button').disabled = !$('join-reply').value.trim();
  refreshParticipantPrompt();
}
function openParticipantDialog() {
  refreshParticipantPrompt();
  pauseForDialog($('join-dialog'));
}
async function copyParticipantText(text, successMessage) {
  const sequence = ++participantCopySequence;
  $('join-prompt-text').value = text;
  $('join-copy-status').textContent = '正在复制…';
  try {
    await navigator.clipboard.writeText(text);
    if (sequence !== participantCopySequence || !$('join-dialog').open) return;
    $('join-copy-status').textContent = successMessage;
  } catch {
    if (sequence !== participantCopySequence || !$('join-dialog').open) return;
    $('join-prompt-details').open = true;
    $('join-prompt-text').focus();
    $('join-prompt-text').select();
    $('join-copy-status').textContent = '浏览器未允许自动复制，已选中指令。请长按复制，或按 Ctrl / ⌘ + C。';
  }
}
function startParticipantFight(strategy, source) {
  const bot = BOTS.find(item => item.id === $('join-opponent').value);
  if (!bot) throw new Error('请选择一个人机对手。');
  // Validate both choices before replacing either fighter; install once to start one match.
  assessments[1]?.controller?.abort();
  assessments[1] = null;
  strategies[1] = clone(bot.strategy);
  sources[1] = '官方守擂人 · 同属性';
  editorImportSequence++;
  saveParticipantDraft();
  $('join-dialog').close();
  installStrategy({...strategy, id:'custom-0'}, 0, source, true);
  $('arena-canvas').scrollIntoView({behavior:'smooth', block:'center'});
  toast(`A ·「${strategy.name}」已上场，正在挑战「${bot.name}」。`);
}
function renderBots() {
  $('bot-cards').innerHTML = BOTS.map((bot,index) => `<article class="bot-card bot-${bot.tier}"><div class="bot-card-top"><span>0${index+1}</span><b>${['EASY','NORMAL','HARD'][index]}</b></div><h3>${escape(bot.name)}</h3><p>${escape(bot.description)}</p><div class="bot-skills">${bot.skills.map(skill => `<span>${escape(skill)}</span>`).join('')}</div><button class="button secondary" data-practice-bot="${bot.id}">用 A 挑战 · 本地练习 ↗</button></article>`).join('');
}
function leaveReplay(reset = true) {
  if (!replayContext) return;
  replayContext = null;
  $('replay-notice').hidden = true;
  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href); url.searchParams.delete('match');
    window.history.replaceState(null, '', url.href);
  }
  if (reset) { online?.cancelWatch(); resetMatch(); }
}
function loadReplay(replay) {
  cancelDuelAssessment();
  const checked = replay.strategies.map(strategy => parseStrategyText(JSON.stringify(strategy)));
  if (checked.length !== 2) throw new Error('对局记录缺少双方脚本。');
  importSequence++; importPending = false; editorImportSequence++;
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  assessments.forEach(assessment => assessment?.controller?.abort());
  assessments.fill(null);
  replayContext = replay;
  strategies = checked;
  online?.onReplayLoaded?.();
  sources[0] = sources[1] = '服务器对局快照';
  selectedTeam = 0;
  $('replay-notice').hidden = false;
  $('replay-description').textContent = `对局 ${replay.matchId.slice(0,12)} · 固定脚本版本 · 规则 ${replay.rulesetVersion}`;
  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href); url.searchParams.set('match', replay.matchId);
    window.history.replaceState(null, '', url.href);
  }
  resetMatch(); togglePlay(); void runAssessment(0);
}
async function importAndFight(readText, source, team, size = 0) {
  $('script-advanced').open = true;
  const sequence = ++importSequence;
  importPending = true;
  $('upload-error').hidden = true;
  $('script-status').textContent = `正在读取 ${source}…`;
  try {
    if (size > MAX_SCRIPT_BYTES) throw new Error('脚本文件请小于 100 KB。');
    const text = await readText();
    if (sequence !== importSequence) return;
    const strategy = parseStrategyText(text);
    installStrategy({ ...strategy, id:`custom-${team}` }, team, source, true);
    toast(`「${strategy.name}」已自动参战，实力测评同步进行。`);
  } catch (error) {
    if (sequence !== importSequence) return;
    importPending = false;
    $('script-status').textContent = '导入未成功 · 当前选手和对局保持原样';
    $('upload-error').textContent = error.message || '无法读取此文件，请重新选择。';
    $('upload-error').hidden = false;
  }
}
function selectTeam(team) {
  selectedTeam = team;
  renderStrategy();
  if (!assessments[team]) void runAssessment(team);
}
function renderStats() {
  const labels = [['damage','造成伤害'], ['maxCombo','最高连击'], ['blocks','有效格挡'], ['jumps','跳跃次数'], ['specials','必杀次数']];
  $('stats-content').innerHTML = labels.map(([key,label]) => {
    const a = Math.round(match.fighters[0].stats[key] || 0);
    const b = Math.round(match.fighters[1].stats[key] || 0);
    const max = Math.max(a,b,1);
    return `<div class="stat-row"><span>${a}</span><div class="stat-bar"><i style="width:${a/max*100}%"></i></div><label>${label}</label><div class="stat-bar b"><i style="width:${b/max*100}%"></i></div><span>${b}</span></div>`;
  }).join('');
}
function renderEvents() {
  if (playback === 'ready') {
    $('event-list').innerHTML = '<div class="empty-feed"><span>⌁</span><p>策略已装载，等待第一声钟响。<small>命中、格挡与破防将在这里实时呈现。</small></p></div>';
    return;
  }
  const id = match.events.at(-1)?.id ?? 0;
  if (id === lastEventId) return;
  lastEventId = id;
  const events = match.events.filter(event => !['action','decision'].includes(event.type)).slice(-12).reverse();
  $('event-list').innerHTML = events.map(event => {
    const team = event.actor === 0 ? 'a' : event.actor === 1 ? 'b' : 'system';
    const time = Number(event.time).toFixed(1).padStart(4,'0');
    return `<div class="event-row event-${team}"><time class="event-time">${time}s</time><span class="event-team">${team === 'system' ? 'SYS' : team.toUpperCase()}</span><span class="event-text" title="${escape(event.text)}">${escape(event.text)}</span></div>`;
  }).join('');
}
function renderMoveHelp() {
  const help = ACTION_HELP[$('move-help-select').value] || ACTION_HELP.jab;
  $('move-help-summary').textContent = help.summary;
  $('move-help-counter').textContent = `如何应对：${help.counter}`;
}
function renderSpectator() {
  for (let index = 0; index < 2; index++) {
    const team = index === 0 ? 'a' : 'b';
    const info = describeFighter(match, index);
    $(`move-title-${team}`).textContent = playback === 'ready' ? `${index === 0 ? 'A 苍蓝' : 'B 赤焰'} · 等待开场` : info.title;
    $(`move-phase-${team}`).textContent = playback === 'ready' ? '准备' : info.phase;
    $(`move-detail-${team}`).textContent = playback === 'ready' ? '脚本观察距离、血量与对手动作，再选择招式。' : info.detail;
    $(`intent-${team}`).textContent = playback === 'ready' ? '开场后显示本次动作对应的规则。' : info.reason || '当前没有正在执行的选招规则。';
  }
  const latest = describeExchange(match);
  if (latest && latest.eventId > exchangeCursor) {
    exchangeCursor = latest.eventId;
    const previous = exchangeHistory[0];
    if (previous?.time === latest.time) exchangeHistory[0] = latest;
    else exchangeHistory.unshift(latest);
    exchangeHistory = exchangeHistory.slice(0, 3);
  }
  // Hold a caption for real reading time even during fast playback. A pause or
  // event step always catches up to the exact simulation state immediately.
  if (latest && (!shownExchange || playback !== 'playing' || observerClock - exchangeShownAt >= 1.8)) {
    if (shownExchange?.eventId !== latest.eventId) {
      shownExchange = latest; exchangeShownAt = observerClock;
    }
  }
  const event = shownExchange;
  $('exchange-card').dataset.tone = event?.tone || 'info';
  $('exchange-time').textContent = event ? `${event.time.toFixed(2)} 秒` : '准备开场';
  $('exchange-title').textContent = event?.title || '先看走位，再看攻防。';
  $('exchange-detail').textContent = event?.detail || '点击「开始对战」。这里解释真实发生的命中、格挡、落空与反击。';
  $('exchange-history').innerHTML = exchangeHistory.map(item => `<li><time>${item.time.toFixed(2)}s</time><span>${escape(item.title)}</span></li>`).join('');
  $('explain-pause-button').textContent = playback === 'playing' ? '暂停细看' : playback === 'ready' ? '开始观战' : '继续观战';
  $('explain-pause-button').disabled = match.status === 'finished';
}
function rememberHighlights() {
  const eventId = match.events.at(-1)?.id || 0;
  if (eventId === highlightEventCursor) return;
  highlightEventCursor = eventId;
  for (const item of collectHighlights(match)) {
    const stored = highlightRecords.get(item.id);
    if (!stored || item.eventId > stored.eventId) highlightRecords.set(item.id, item);
  }
}
function showHighlight(item) {
  const changed = shownHighlight?.id !== item.id;
  shownHighlight = item;
  highlightCursor = Math.max(highlightCursor, item.eventId);
  if (changed) highlightShownAt = observerClock;
}
function renderHighlights() {
  rememberHighlights();
  const records = [...highlightRecords.values()].sort((a,b) => a.time - b.time || a.eventId - b.eventId);
  if (shownHighlight && highlightRecords.has(shownHighlight.id)) shownHighlight = highlightRecords.get(shownHighlight.id);
  const pending = records.filter(item => item.eventId > highlightCursor && item.id !== shownHighlight?.id);
  const candidate = pending.sort((a,b) => b.priority - a.priority || b.eventId - a.eventId)[0];
  if (candidate && (!shownHighlight || playback !== 'playing' || observerClock - highlightShownAt >= 4 || candidate.priority > shownHighlight.priority)) showHighlight(candidate);
  if (shownHighlight) highlightCursor = Math.max(highlightCursor, shownHighlight.eventId);
  const item = shownHighlight;
  const key = [item?.id,item?.eventId,records.map(record=>`${record.id}:${record.eventId}`).join(','),match.status,playback === 'ready'].join('|');
  if (key !== highlightRenderKey) {
    highlightRenderKey = key;
    const kind = item?.kind || 'waiting';
    $('highlight-card').dataset.kind = kind;
    $('highlight-emblem').textContent = item?.kind === 'combo' ? `${item.combo} HIT` : item?.kind === 'super-block' ? '守' : item?.kind === 'super-interrupt' ? '断' : '✦';
    $('highlight-label').textContent = item ? (item.actor === 0 ? 'A 苍蓝 · 精彩瞬间' : item.actor === 1 ? 'B 赤焰 · 精彩瞬间' : '精彩瞬间') : '精彩时刻';
    $('highlight-time').textContent = item ? `${item.time.toFixed(2)} 秒` : playback === 'ready' ? '等待开场' : match.status === 'finished' ? '本局结束' : '交手中';
    $('highlight-title').textContent = item?.title.replace(/^[AB][苍蓝赤焰]+ · /, '') || (match.status === 'finished' ? '本局没有触发精选高光。' : '好戏，留给关键一招。');
    $('highlight-detail').textContent = item?.detail || (match.status === 'finished' ? '可换一局继续观看，或展开逐招分析查看普通攻防。' : '整套必杀防住、3 连击以上、打断必杀时，会在这里重点提示。');
    $('highlight-count').textContent = String(records.length);
    $('highlight-empty').hidden = records.length > 0;
    $('highlight-history').innerHTML = records.slice(-5).reverse().map(record => `<li data-kind="${escape(record.kind)}"><time>${record.time.toFixed(2)}s</time><div><strong>${escape(record.title)}</strong><span>${record.damage != null ? `${record.kind === 'super-block' ? '格挡后损失' : '造成'} ${record.damage} ${record.kind === 'super-block' ? '血量' : '伤害'}` : ''}</span></div></li>`).join('');
  }
  $('highlight-card').classList.toggle('highlight-fresh', Boolean(item && observerClock - highlightShownAt < 4));
  $('highlight-step-button').disabled = match.status === 'finished' || highlightSearching;
}
function nextHighlight() {
  if (match.status === 'finished' || highlightSearching) return;
  rememberHighlights();
  const seen = new Set(highlightRecords.keys());
  playback = 'paused'; countdown = 0; accumulator = 0; highlightSearching = true;
  let found = null;
  // At most the engine's full-match bound; no playback, rules or seed changes.
  for (let ticks = 0; ticks < 24000 && match.status !== 'finished'; ticks++) {
    advanceTicks(1); rememberHighlights();
    const fresh = [...highlightRecords.values()].filter(item => !seen.has(item.id));
    if (fresh.length) { found = fresh.sort((a,b)=>b.priority-a.priority || b.eventId-a.eventId)[0]; break; }
  }
  highlightSearching = false;
  if (found) showHighlight(found);
  // Skipped simulation must not burst into a backlog of attack sounds.
  audio.process({...match, events:match.events.filter(event => event.time >= match.time - .02)});
  updateUI();
  if (!found) toast(match.status === 'finished' ? '已看到本局结束，没有新的精选高光。' : '已推进一段对局，尚未遇到新高光；可再次继续。');
}
function setDetailMode(enabled) {
  detailMode = Boolean(enabled);
  document.body.classList.toggle('show-combat-details', detailMode);
  $('detail-mode-button').setAttribute('aria-pressed', String(detailMode));
  $('detail-mode-button').textContent = detailMode ? '收起逐招分析' : '展开逐招分析';
}

function nextExchange() {
  if (match.status === 'finished') return;
  playback = 'paused'; countdown = 0; accumulator = 0;
  const after = match.events.at(-1)?.id || 0;
  const startedAt = match.time;
  let found = false;
  for (let ticks = 0; ticks < 180 && match.status !== 'finished'; ticks++) {
    advanceTicks(1);
    if (match.events.some(event => event.id > after && exchangeResults.has(event.type))) { found = true; break; }
  }
  audio.process(match); updateUI();
  if (!found && match.status !== 'finished') toast(`已前进 ${(match.time - startedAt).toFixed(1)} 秒，尚未发生新的命中、格挡或落空。`);
}

function updateUI() {
  for (let index = 0; index < 2; index++) {
    const team = index === 0 ? 'a' : 'b';
    const fighter = match.fighters[index];
    $(`name-${team}`).textContent = strategies[index].name;
    $(`hp-${team}`).textContent = String(Math.ceil(fighter.hp));
    $(`energy-${team}`).textContent = String(Math.round(fighter.stamina));
    $(`health-${team}`).style.width = `${fighter.hp / (fighter.maxHp || 240) * 100}%`;
    $(`stamina-${team}`).style.width = `${fighter.stamina}%`;
    const meter = fighter.meter || 0;
    $(`power-fill-${team}`).style.width = `${meter}%`;
    $(`power-value-${team}`).textContent = meter >= 100 ? '满格 · 可释放' : `${Math.floor(meter)}%`;
    $(`power-box-${team}`).classList.toggle('full', meter >= 100);
    $(`action-${team}`).textContent = meter >= 100 ? '裂空过载已就绪' : `还需 ${Math.ceil(100 - meter)} 能量`;
  }
  const seconds = Math.max(0, Math.ceil(match.duration - match.time));
  $('clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2,'0')}:${String(seconds % 60).padStart(2,'0')}`;
  const stateText = match.status === 'finished' ? '对战结束' : { ready:'准备就绪', playing:'对战进行中', paused:'已暂停' }[playback];
  $('match-status').textContent = `${stateText}${replayContext ? ' · 对局重演' : ''}${mirrorMatch ? ' · 同策略对决' : ''}`;
  $('match-status').title = '双方能力与反应约束相同；概率规则使用各自独立的临场选择，同一对局编号可复现。';
  $('match-dot').className = `status-dot ${playback === 'playing' ? 'live' : 'muted'}`;
  $('play-label').textContent = match.status === 'finished' ? '再战一场' : playback === 'playing' ? '暂停对战' : playback === 'paused' ? '继续对战' : '开始对战';
  $('play-icon').textContent = playback === 'playing' ? 'Ⅱ' : '▶';
  $('play-button').setAttribute('aria-label', $('play-label').textContent);
  $('pause-indicator').hidden = playback !== 'paused' || match.status === 'finished';
  $('step-button').disabled = match.status === 'finished';
  $('match-progress-fill').style.width = `${match.time / match.duration * 100}%`;
  $('history-count').textContent = history.length;
  $('round-banner').hidden = !(playback === 'ready' || countdown > 0) || match.status === 'finished';
  const fight = countdown > 0 && countdown < .65;
  $('round-banner').classList.toggle('fight', fight);
  $('round-word').textContent = fight ? '开战！' : '准备开场';
  $('round-subtitle').textContent = playback === 'ready' ? '点击开始对战 · 只在精彩瞬间提示' : fight ? '脚本自动交手 · 观察攻防选择' : 'A 苍蓝 VS B 赤焰';
  updateRules(); renderStats(); renderEvents(); renderDecision(); renderSpectator(); renderHighlights();
}
function finishMatch() {
  if (recorded) return;
  recorded = true; playback = 'finished'; accumulator = 0;
  const winner = match.winner;
  const winnerName = winner === 'draw' || winner === null ? null : `${winner === 0 ? 'A' : 'B'} · ${strategies[winner].name}`;
  $('result-title').textContent = winnerName ? `${winnerName} 获胜` : '势均力敌 · 平局';
  $('result-copy').textContent = `${match.finishReason === 'knockout' ? '击倒终结' : '时间结束，按剩余血量判定'} · 用时 ${match.time.toFixed(1)} 秒`;
  finishElapsed = 0;
  if (replayContext) {
    const agrees = replayAgrees(match, replayContext.result);
    $('result-copy').textContent += agrees ? ' · 与服务器裁决一致' : ' · 重演与服务器记录不一致，以服务器结果为准';
    $('replay-description').textContent = agrees ? `对局 ${replayContext.matchId.slice(0,12)} · 重演结果已核对，与服务器一致` : `对局 ${replayContext.matchId.slice(0,12)} · 检测到版本或重演差异，以服务器记录为准`;
    updateUI(); return;
  }
  history.unshift({ names:strategies.map(strategy => strategy.name), winner, hp:match.fighters.map(fighter => Math.ceil(fighter.hp)), time:Number(match.time.toFixed(1)), date:new Date().toISOString(), reason:match.finishReason, seed:match.seed });
  history = history.slice(0,20);
  try { localStorage.setItem(storageKey, JSON.stringify(history)); } catch { toast('比赛已完成；当前浏览器无法保存本地记录。'); }
  updateUI();
}
function advanceTicks(count) {
  for (let i=0; i<count && match.status !== 'finished'; i++) stepMatch(match);
  if (match.status === 'finished') finishMatch();
}
function frame(timestamp) {
  const delta = previousTime ? Math.min((timestamp - previousTime) / 1000, .12) : 0;
  previousTime = timestamp;
  if (playback === 'playing') {
    observerClock += delta;
    presentationTime += delta * speed;
    if (countdown > 0) countdown = Math.max(0, countdown - delta);
    else {
      accumulator += delta * speed;
      while (accumulator >= 1/60 && match.status !== 'finished') { stepMatch(match); accumulator -= 1/60; }
    }
    if (match.status === 'finished') finishMatch();
  }
  if (playback === 'finished') {
    finishElapsed += delta; presentationTime += delta;
    if (finishElapsed > 1.4) $('result-overlay').hidden = false;
  }
  if (playback === 'playing' || playback === 'finished') audio.process(match);
  renderer.render(match, { detailMode, paused:playback !== 'playing' && playback !== 'finished', intro:playback === 'ready' || countdown > 0, presentationTime, finishElapsed });
  if (timestamp-lastUiTime > 85) { updateUI(); lastUiTime = timestamp; }
  requestAnimationFrame(frame);
}

$('join-button').addEventListener('click', openParticipantDialog);
$('join-entry-button').addEventListener('click', openParticipantDialog);
$('join-dialog').addEventListener('close', () => { participantCopySequence++; });
for (const id of ['join-name', 'join-style']) $(id).addEventListener('input', () => {
  refreshParticipantPrompt(); saveParticipantDraft();
});
$('join-opponent').addEventListener('change', saveParticipantDraft);
$('join-reply').addEventListener('input', () => {
  refreshParticipantPrompt();
  $('join-error').hidden = true;
  $('join-repair-button').hidden = true;
  $('join-reply').removeAttribute('aria-invalid');
  $('join-fight-button').disabled = !$('join-reply').value.trim();
  saveParticipantDraft();
});
$('join-copy-button').addEventListener('click', () => copyParticipantText(
  buildParticipantPrompt({name: $('join-name').value, style: $('join-style').value}),
  '已复制！发给豆包或其他 AI，再回来粘贴它的回复。',
));
$('join-repair-button').addEventListener('click', () => copyParticipantText(
  `请修正你上一条回复里的格斗策略。平台校验提示：${$('join-error').textContent}\n保留原本的打法意图，重新给我一份完整且符合以下规则的 JSON，不要只给修改片段。\n\n${buildParticipantPrompt({name: $('join-name').value, style: $('join-style').value})}`,
  '修正要求已复制，发回刚才的 AI 对话，再粘贴它的新回复。',
));
$('join-fight-button').addEventListener('click', () => {
  if (!$('join-dialog').open) return;
  try {
    const strategy = parseAiStrategyText($('join-reply').value);
    startParticipantFight(strategy, '我的 AI · 粘贴参赛');
  } catch (error) {
    $('join-error').textContent = `还差一步：${error.message}`;
    $('join-error').hidden = false;
    $('join-repair-button').hidden = false;
    $('join-reply').setAttribute('aria-invalid', 'true');
    $('join-error').scrollIntoView({behavior:'smooth', block:'nearest'});
  }
});
$('join-demo-button').addEventListener('click', () => {
  if (!$('join-dialog').open) return;
  startParticipantFight(clone(PRESETS[0]), '内置强攻示例');
});
$('play-button').addEventListener('click', togglePlay);
$('champion-duel-button').addEventListener('click', startChampionDuel);
$('next-match-button').addEventListener('click', nextMatch);
$('duel-test-button').addEventListener('click', () => { void runDuelAssessment(); });
$('seed-input').addEventListener('change', event => {
  if (replayContext) return;
  const value = Number(event.target.value);
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff || !event.target.value.trim()) {
    event.target.value = String(matchSeed); toast('对局编号请输入 0–4294967295 的整数'); return;
  }
  matchSeed = value; online?.cancelWatch(); importSequence++; importPending = false;
  resetMatch(); toast(`已装载对局 ${matchSeed} · 点击开始对战可复现`);
});
$('bot-cards').addEventListener('click', event => {
  const button = event.target.closest('[data-practice-bot]');
  const bot = BOTS.find(item => item.id === button?.dataset.practiceBot);
  if (!bot) return;
  audio.unlock();
  installStrategy(clone(bot.strategy), 1, '官方守擂人 · 同属性', true);
  selectTeam(0);
  toast(`选手 A 正在挑战「${bot.name}」`);
});
$('leave-replay-button').addEventListener('click', () => leaveReplay());
$('battle-upload-button').addEventListener('click', () => { audio.unlock(); $('battle-file').click(); });
$('battle-file').addEventListener('change', event => {
  const file = event.target.files[0];
  const team = Number($('upload-target').value);
  event.target.value = '';
  if (file) void importAndFight(() => file.text(), file.name, team, file.size);
});
$('try-example').addEventListener('click', () => {
  audio.unlock();
  void importAndFight(async () => {
    const response = await fetch('./examples/pressure-example.json');
    if (!response.ok) throw new Error('示例文件暂时无法读取，请下载后手动导入。');
    return response.text();
  }, 'pressure-example.json · 示例', Number($('upload-target').value));
});
$('upload-target').addEventListener('change', event => selectTeam(Number(event.target.value)));
$('script-entry').addEventListener('dragover', event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; $('script-entry').classList.add('dragging'); });
$('script-entry').addEventListener('dragleave', event => { if (!$('script-entry').contains(event.relatedTarget)) $('script-entry').classList.remove('dragging'); });
$('script-entry').addEventListener('drop', event => {
  event.preventDefault(); $('script-entry').classList.remove('dragging');
  const files = event.dataTransfer.files;
  if (files.length !== 1) { $('script-advanced').open = true; $('upload-error').textContent = '请一次拖入一个 JSON 策略文件。'; $('upload-error').hidden = false; return; }
  audio.unlock();
  void importAndFight(() => files[0].text(), files[0].name, Number($('upload-target').value), files[0].size);
});
$('benchmark-button').addEventListener('click', () => { void runAssessment(); });
$('benchmark-content').addEventListener('click', event => {
  if (!event.target.closest('#export-report')) return;
  const report = assessments[selectedTeam]?.report;
  if (!report) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify({ strategy:strategies[selectedTeam], report }, null, 2)], {type:'application/json'}));
  const link = document.createElement('a'); link.href = url; link.download = 'circuit-benchmark-report.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('inspect-button').addEventListener('click', () => {
  if (playback === 'playing') playback = 'paused';
  else {
    playback = 'paused'; countdown = 0;
    const target = match.combatTick + 6;
    for (let count = 0; count < 120 && match.combatTick < target && match.status !== 'finished'; count++) advanceTicks(1);
  }
  accumulator = 0; updateUI();
});
$('reset-button').addEventListener('click', () => { resetMatch(); toast('已重置 · 相同策略可以复现相同对局'); });
$('result-restart').addEventListener('click', () => { if (replayContext) { resetMatch(); togglePlay(); } else nextMatch(); });
$('step-button').addEventListener('click', nextExchange);
$('highlight-step-button').addEventListener('click', nextHighlight);
$('detail-mode-button').addEventListener('click', () => setDetailMode(!detailMode));
$('explain-pause-button').addEventListener('click', togglePlay);
$('move-help-select').addEventListener('change', renderMoveHelp);
$('moves-guide-button').addEventListener('click', showGuide);
$('sound-button').addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  if (!audio.muted) audio.unlock();
  $('sound-button').setAttribute('aria-pressed', String(!audio.muted));
  $('sound-button').textContent = audio.muted ? '♫ 音效关' : '♫ 音效开';
});
$('focus-button').addEventListener('click', () => {
  const active = document.body.classList.toggle('theater');
  $('focus-button').textContent = active ? '⛶ 退出观战' : '⛶ 观战模式';
  $('focus-button').setAttribute('aria-pressed', String(active));
});
document.querySelectorAll('[data-speed]').forEach(button => button.addEventListener('click', () => {
  speed = Number(button.dataset.speed);
  document.querySelectorAll('[data-speed]').forEach(other => { other.classList.toggle('selected', other === button); other.setAttribute('aria-pressed',String(other === button)); });
}));
for (const [id,team] of [['tab-a',0],['tab-b',1]]) $(id).addEventListener('click', () => selectTeam(team));
$('preset-select').addEventListener('change', event => {
  const preset = PRESETS.find(item => item.id === event.target.value) || BOTS.find(item => item.id === event.target.value)?.strategy;
  if (!preset) return;
  installStrategy(clone(preset), selectedTeam, '内置预设');
  toast(`选手 ${selectedTeam === 0 ? 'A' : 'B'} 已装载「${preset.name}」`);
});
$('edit-button').addEventListener('click', () => {
  editorImportSequence++;
  editorTeam = selectedTeam;
  $('strategy-code').value = JSON.stringify(strategies[editorTeam], null, 2);
  $('editor-error').textContent = '';
  $('apply-button').innerHTML = `应用到 ${editorTeam === 0 ? 'A' : 'B'} 并开战 <span>↗</span>`;
  pauseForDialog($('editor-dialog'));
});
$('apply-button').addEventListener('click', () => {
  editorImportSequence++;
  let strategy;
  try { strategy = parseStrategyText($('strategy-code').value); }
  catch (error) { $('editor-error').textContent = error.message; return; }
  $('editor-dialog').close();
  installStrategy({ ...strategy, id:`custom-${editorTeam}` }, editorTeam, '在线编辑脚本', true);
  toast('脚本已应用并自动开战，正在测评这套打法。');
});
$('editor-dialog').addEventListener('close', () => { editorImportSequence++; });
$('strategy-code').addEventListener('input', () => { editorImportSequence++; });
$('syntax-button').addEventListener('click', () => { $('syntax-help').open = !$('syntax-help').open; });
$('copy-button').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('strategy-code').value); toast('脚本已复制'); }
  catch { $('strategy-code').select(); toast('已选中脚本，请按 Ctrl/Cmd+C 复制。'); }
});
$('download-button').addEventListener('click', () => {
  const blob = new Blob([$('strategy-code').value], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = `circuit-strategy-${editorTeam === 0 ? 'a' : 'b'}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('import-file').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  const sequence = ++editorImportSequence;
  event.target.value = '';
  if (file.size > MAX_SCRIPT_BYTES) { $('editor-error').textContent = '脚本文件请小于 100 KB。'; return; }
  try {
    const text = await file.text();
    if (sequence !== editorImportSequence || !$('editor-dialog').open) return;
    $('strategy-code').value = text; $('editor-error').textContent = '已读取文件，点击应用后会校验并加载。';
  } catch { if (sequence === editorImportSequence && $('editor-dialog').open) $('editor-error').textContent = '无法读取此文件，请重新选择。'; }
});
function showGuide() {
  if (!$('action-reference')) {
    const section = document.createElement('details'); section.id = 'action-reference'; section.className = 'action-reference';
    section.innerHTML = '<summary>动作参数 · 编写脚本时参考</summary><p>距离是双方中心的水平距离；z 是离地高度。满能量 100 可释放一次必杀。下列参数为原型当前版本。</p><table><thead><tr><th>动作</th><th>射程</th><th>体力</th><th>前摇 / 生效 / 恢复</th></tr></thead><tbody>' + Object.entries(ACTIONS).filter(([id,action]) => action.damage || ['guard','crouchGuard','duck','dodge','jump'].includes(id)).map(([,action]) => `<tr><td>${escape(action.label)}</td><td>${action.range || '—'}</td><td>${action.cost}</td><td>${Math.round(action.windup*1000)} / ${Math.round(action.active*1000)} / ${Math.round(action.recovery*1000)} ms</td></tr>`).join('') + '</tbody></table>';
    $('guide-dialog').querySelector('.prototype-note').before(section);
  }
  pauseForDialog($('guide-dialog'));
}
$('guide-button').addEventListener('click', showGuide);
$('insight-guide').addEventListener('click', showGuide);
$('history-button').addEventListener('click', () => {
  $('history-list').innerHTML = history.length ? history.map(entry => {
    const winner = entry.winner === 0 || entry.winner === 1 ? `${entry.winner === 0 ? 'A' : 'B'} 获胜` : '平局';
    const date = new Date(entry.date).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
    return `<div class="history-row"><div><strong>${escape(entry.names[0])} <span style="color:#698267">vs</span> ${escape(entry.names[1])}</strong><small>${escape(date)} · ${escape(entry.time)}s · HP ${escape(entry.hp[0])} : ${escape(entry.hp[1])}</small></div><span>${winner}</span></div>`;
  }).join('') : '<div class="history-empty">还没有完成的比赛。先让两套策略在擂台上交手吧。</div>';
  pauseForDialog($('history-dialog'));
});
document.addEventListener('keydown', event => {
  if (event.code !== 'Space' || event.repeat || document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT|BUTTON|A/.test(event.target.tagName)) return;
  event.preventDefault(); togglePlay();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && playback === 'playing') { playback = 'paused'; accumulator = 0; updateUI(); }
  previousTime = 0;
});
$('seed-input').value = String(matchSeed);
restoreParticipantDraft();
$('move-help-select').innerHTML = Object.entries(ACTION_HELP).map(([action, info]) => `<option value="${action}">${info.title}</option>`).join('');
$('move-help-select').value = 'jab'; renderMoveHelp();
renderBots(); renderStrategy(); updateUI(); void runAssessment(0);
online = initOnlineArena({getStrategy:() => strategies[0],loadReplay,pauseForDialog,notify:toast});
requestAnimationFrame(frame);
