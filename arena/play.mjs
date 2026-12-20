import { createMatch, stepMatch } from './engine.mjs';
import { BOTS } from './bots.mjs';
import { BONUS_STAGE, Campaign, STAGES, TRIAL_CHALLENGER, CAMPAIGN_STORAGE_KEY } from './campaign.mjs?v=0.6.3';
import { ArenaRenderer } from './renderer.mjs';
import { CombatAudio } from './audio.mjs';
import { collectHighlights } from './highlights.mjs';
import { MAX_SCRIPT_BYTES, parseStrategyText, parseAiStrategyText } from './script-io.mjs';
import { buildParticipantPrompt } from './participant-prompt.mjs';

const $ = id => document.getElementById(id);
const clone = value => JSON.parse(JSON.stringify(value));
const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const saveKey = CAMPAIGN_STORAGE_KEY;
const draftKey = 'circuit-public-draft-v1';
let stored = null;
try { stored = localStorage.getItem(saveKey); } catch { /* A private browser can still play. */ }
const campaign = new Campaign(stored);
const renderer = new ArenaRenderer($('fight-canvas'));
const audio = new CombatAudio();
let selectedStage = 0;
let match = null;
let playback = 'ready';
let countdown = 0;
let accumulator = 0;
let previousTime = null;
let lastUiTime = -1;
let finishElapsed = 0;
let speed = 1;
let importSequence = 0;
let copySequence = 0;
let result = null;
let improvement = null;
let highlights = new Map();
let shownHighlight = null;
let lastHighlightEvent = -1;
let activeChallenger = null;

function persist() {
  try {
    localStorage.setItem(saveKey, JSON.stringify(campaign.serialize()));
    $('save-status').textContent = '进度保存在此浏览器';
  } catch {
    $('save-status').textContent = '本次可以继续玩，进度暂时无法保存';
  }
}
function saveDraft() {
  try {
    localStorage.setItem(draftKey, JSON.stringify({reply:$('reply-text').value.length <= MAX_SCRIPT_BYTES ? $('reply-text').value : ''}));
  } catch { /* The campaign warning is handled separately. */ }
}
function restoreDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey) || 'null');
    if (draft && typeof draft === 'object') {
      if (typeof draft.reply === 'string' && draft.reply.length <= MAX_SCRIPT_BYTES) $('reply-text').value = draft.reply;
    }
  } catch { /* Ignore damaged drafts. */ }
  $('reply-install-button').disabled = !$('reply-text').value.trim();
}
const bonusIndex = STAGES.length;
const stageAt = index => index === bonusIndex ? BONUS_STAGE : STAGES[index];
const nextStage = () => campaign.state.selectedChallenger?.completedCount || 0;
function ensureChallenger() {
  if (campaign.state.selectedChallenger) return;
  campaign.addChallenger(TRIAL_CHALLENGER);
  persist();
}
function cancelCurrent() {
  importSequence++;
  campaign.cancel();
  audio.reset();
  playback = 'ready'; countdown = 0; accumulator = 0;
  result = null; highlights = new Map(); shownHighlight = null; lastHighlightEvent = -1;
  $('result-panel').hidden = true;
}
function previewStage() {
  const challenger = campaign.state.selectedChallenger;
  const stage = stageAt(selectedStage);
  const opponent = stage.strategy || BOTS.find(item => item.id === stage.botId).strategy;
  match = createMatch({strategies:[challenger?.strategy || TRIAL_CHALLENGER, opponent], seed:42});
  finishElapsed = 0;
  updateBattle();
  renderer.render(match, {paused:true, intro:true});
}
function renderLobby() {
  const state = campaign.state;
  const challenger = state.selectedChallenger;
  activeChallenger = challenger;
  $('challenger-select').innerHTML = state.challengers.length
    ? state.challengers.map(item => `<option value="${escape(item.id)}">${escape(item.name)} · ${item.completedCount}/3 关</option>`).join('')
    : '<option value="">还没有挑战者</option>';
  $('challenger-select').value = state.selectedId || '';
  $('challenger-select').disabled = !challenger;
  $('remove-challenger-button').disabled = !challenger;
  $('challenger-name').textContent = challenger?.name || '你的挑战者，准备登场';
  $('challenger-summary').textContent = challenger ? '自动出招，你只管看好戏。' : '已经准备好了，直接开始吧。';
  $('progress-label').textContent = challenger ? `${challenger.completedCount} / ${STAGES.length} 关已通关` : '从第一关开始';
  const active = playback === 'playing' || playback === 'paused';
  const targetStage = nextStage();
  $('stage-list').innerHTML = STAGES.map((stage,index) => {
    const cleared = Boolean(challenger && index < challenger.completedCount);
    const locked = index > (challenger?.completedCount || 0);
    const current = !cleared && index === targetStage;
    const status = cleared ? '已通关' : locked ? '待解锁' : active ? '挑战中' : '下一战';
    return `<div class="stage-item" data-state="${cleared ? 'cleared' : locked ? 'locked' : 'current'}"${current ? ' aria-current="step"' : ''}><span class="stage-number">${String(index+1).padStart(2,'0')}</span><span class="stage-copy"><strong>${escape(stage.title)}</strong><small>${escape(stage.subtitle)}</small></span><span class="stage-status">${status}</span></div>`;
  }).join('');
  $('challenge-button').disabled = !challenger || active;
  $('challenge-button').textContent = active ? '正在挑战' : targetStage === bonusIndex ? '加赛：挑战截锋 →' : result && !result.won ? '再试一次 →' : targetStage === 0 ? '开始挑战 →' : '继续挑战 →';
  $('campaign-status').textContent = targetStage === bonusIndex ? '三关全通 · 加赛已解锁' : `下一战 · 第 ${targetStage+1} 关 · ${STAGES[targetStage].title}`;
}
function installChallenger(strategy) {
  const added = campaign.addChallenger(strategy);
  cancelCurrent();
  selectedStage = nextStage();
  persist(); renderLobby(); previewStage();
  $('import-error').hidden = true;
  $('import-status').textContent = `「${added.name}」已就位。`;
  return added;
}
async function importFile(file) {
  const sequence = ++importSequence;
  if (playback === 'playing') { playback = 'paused'; accumulator = 0; updateBattle(); }
  $('import-error').hidden = true;
  $('import-status').textContent = `正在读取「${file.name}」…`;
  try {
    if (file.size > MAX_SCRIPT_BYTES) throw new Error('脚本文件请小于 100 KB。');
    const text = await file.text();
    if (sequence !== importSequence) return;
    const strategy = parseStrategyText(text);
    installChallenger(strategy);
    $('creator-dialog').close();
    startChallenge(nextStage());
  } catch (error) {
    if (sequence !== importSequence) return;
    $('import-error').textContent = error.message || '文件无法读取，请重新选择。';
    $('import-error').hidden = false;
    $('import-status').textContent = '上传未成功，当前挑战者和进度保持原样。';
    if ($('creator-dialog').open) {
      $('reply-error').textContent = $('import-error').textContent;
      $('reply-error').hidden = false;
      $('repair-copy-button').hidden = true;
      $('reply-error').scrollIntoView({block:'nearest'});
    }
  }
}
function startChallenge(index = selectedStage) {
  if (playback === 'playing' || playback === 'paused') return;
  try {
    const next = index === bonusIndex ? campaign.startBonus() : campaign.start(index);
    importSequence++;
    selectedStage = index; match = next;
    result = null; highlights = new Map(); shownHighlight = null; lastHighlightEvent = -1;
    playback = document.hidden ? 'paused' : 'playing'; countdown = 1.5; accumulator = 0; previousTime = null; finishElapsed = 0;
    $('result-panel').hidden = true;
    $('import-error').hidden = true;
    $('import-status').textContent = `「${match.fighters[0].name}」${index === bonusIndex ? '正在加赛挑战截锋。' : `正在挑战第 ${index+1} 关。`}`;
    audio.reset(); void audio.unlock();
    persist(); renderLobby(); updateBattle();
    $('battle-section').focus({preventScroll:true});
    $('battle-section').scrollIntoView({behavior:'smooth',block:'start'});
  } catch (error) {
    $('import-error').textContent = error.message;
    $('import-error').hidden = false;
  }
}
function finishChallenge() {
  if (result || match?.status !== 'finished') return;
  const settled = campaign.finish(match);
  if (!settled.accepted) {
    cancelCurrent(); renderLobby(); previewStage();
    $('import-error').textContent = settled.reason;
    $('import-error').hidden = false;
    return;
  }
  result = {...settled, seed:match.seed};
  playback = 'finished'; accumulator = 0; countdown = 0; finishElapsed = 0;
  const outcome = settled.won ? '获胜' : match.winner === 'draw' ? '平局' : '落败';
  $('import-status').textContent = selectedStage === bonusIndex ? `「${match.fighters[0].name}」加赛${outcome} · 保留三关通关记录。` : `「${match.fighters[0].name}」本局${outcome} · 已通关 ${settled.completedCount} / 3 关。`;
  persist(); renderLobby(); renderResult(); updateBattle();
  $('result-panel').scrollIntoView({behavior:'smooth',block:'nearest'});
}
function renderResult() {
  if (!result) return;
  const won = match.winner === 0;
  const draw = match.winner === 'draw';
  const allCleared = result.completedCount === STAGES.length;
  const bonus = selectedStage === bonusIndex;
  $('result-panel').hidden = false;
  $('result-panel').dataset.outcome = won ? 'win' : draw ? 'draw' : 'loss';
  $('result-title').textContent = bonus ? (won ? '加赛获胜，打败截锋！' : draw ? '加赛战平' : '加赛落败') : won ? (allCleared ? '三关全通，加赛解锁！' : `第 ${selectedStage+1} 关，挑战成功！`) : draw ? '平局，再决一次胜负。' : '挑战未通过，换个思路再来。';
  $('result-copy').textContent = bonus ? (won ? '你赢了这场加赛。' : `三关记录保留。${BONUS_STAGE.hint}`) : won ? (allCleared ? '用当前打法加赛，挑战截锋。' : '下一位守关者已就位。') : `${draw ? '再来一局，决出胜负。' : '你的进度已保留。'}${stageAt(selectedStage).hint}`;
  const a = match.fighters[0], b = match.fighters[1];
  $('result-stats').innerHTML = `<span><b>${Math.ceil(a.hp)} : ${Math.ceil(b.hp)}</b>剩余血量</span><span><b>${a.stats.maxCombo} HIT</b>最高连击</span><span><b>${a.stats.blocks}</b>成功格挡</span><span><b>${match.time.toFixed(1)} 秒</b>${match.finishReason === 'knockout' ? '击倒结束' : '时间到'}</span>`;
  $('result-next-button').hidden = !won || allCleared;
  $('result-next-button').textContent = '继续挑战 →';
  $('result-retry-button').hidden = won && !allCleared;
  $('result-retry-button').textContent = bonus ? '再打一场加赛 →' : allCleared ? '加赛：挑战截锋 →' : '再试一次 →';
  $('result-improve-button').textContent = won && allCleared ? '创建新的挑战者' : '让 AI 改进打法';
}
function captureHighlights() {
  if (!match || match.eventId === lastHighlightEvent) return;
  lastHighlightEvent = match.eventId;
  for (const item of collectHighlights(match)) highlights.set(item.id,item);
  const latest = [...highlights.values()].sort((a,b)=>b.eventId-a.eventId || b.priority-a.priority)[0];
  if (latest) shownHighlight = latest;
}
function updateBattle() {
  if (!match) return;
  const challenger = activeChallenger;
  for (const [index,side] of [[0,'a'],[1,'b']]) {
    const fighter = match.fighters[index];
    $(`name-${side}`).textContent = index === 0 && !challenger ? '等待你的挑战者' : fighter.name;
    $(`hp-${side}`).textContent = String(Math.ceil(fighter.hp));
    $(`health-${side}`).style.width = `${fighter.hp / fighter.maxHp * 100}%`;
    $(`stamina-${side}`).style.width = `${fighter.stamina}%`;
    $(`meter-${side}`).style.width = `${fighter.meter}%`;
    $(`meter-${side}`).parentElement?.setAttribute('aria-label',`必杀能量 ${Math.floor(fighter.meter)}%`);
  }
  const seconds = Math.max(0,Math.ceil(match.duration-match.time));
  $('clock').textContent = `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
  $('battle-heading').textContent = selectedStage === bonusIndex ? BONUS_STAGE.title : `第 ${selectedStage+1} 关 · ${STAGES[selectedStage].title}`;
  $('battle-state').textContent = {ready:'准备上场',playing:'对战中',paused:'已暂停',finished:'挑战结束'}[playback];
  $('battle-intro').hidden = playback === 'finished' || (playback === 'playing' && countdown <= 0);
  $('battle-intro-title').textContent = playback === 'paused' ? '对战已暂停' : countdown > 0 ? '准备开战' : challenger ? '你的挑战者已就位' : '下一位挑战者，就是你';
  $('battle-intro-copy').textContent = playback === 'paused' ? '点击「继续观战」回到比赛' : countdown > 0 ? '你的打法，即将接受考验' : challenger ? '点击上方「挑战」开始，接下来只需观战' : '上传脚本，或用体验选手开始闯关';
  $('pause-button').disabled = playback === 'ready' || playback === 'finished';
  $('pause-button').textContent = playback === 'paused' ? '继续观战' : '暂停';
  $('speed-button').textContent = speed === 1 ? '加速 2×' : '恢复 1×';
  $('speed-button').setAttribute('aria-label',speed === 1 ? '加速到两倍速' : '恢复到一倍速');
  captureHighlights();
  const replaceSide = text => text.replace(/A苍蓝/g,'你的挑战者').replace(/B赤焰/g,'守擂人');
  $('highlight-title').textContent = shownHighlight ? replaceSide(shownHighlight.title) : playback === 'finished' ? '本局结束' : '好戏，留给关键一招';
  $('highlight-detail').textContent = shownHighlight ? replaceSide(shownHighlight.detail) : '连击、挡住必杀、打断大招，只在精彩时刻提醒。';
}
function promptForCreator() {
  const base = buildParticipantPrompt({style:'auto',mode:'campaign'});
  if (!improvement) return base;
  return `${base}\n\n请结合这场真实挑战改进原策略。目标是击败下一次遇到的同关守擂人，别承诺必胜。只输出一份完整新策略。\n战报：${JSON.stringify(improvement.report)}\n原策略：${JSON.stringify(improvement.strategy)}`;
}
function refreshPrompt() {
  copySequence++;
  $('prompt-text').value = promptForCreator();
  $('copy-status').textContent = improvement ? '指令已带上这场战报和原打法，发给 AI 继续改进。新版挑战者会从第一关开始。' : '规则已装进指令，直接发给豆包或其他 AI。';
}
function openCreator(improve = false) {
  importSequence++;
  improvement = improve && result ? {
    strategy:clone(match.strategies[0]),
    report:{stage:stageAt(selectedStage).title,opponent:match.fighters[1].name,result:match.winner===0?'win':match.winner==='draw'?'draw':'loss',time:match.time,remainingHP:match.fighters.map(f=>f.hp),stats:match.fighters.map(f=>f.stats),hint:stageAt(selectedStage).hint},
  } : null;
  if (playback === 'playing') { playback = 'paused'; accumulator = 0; updateBattle(); }
  $('reply-error').hidden = true; $('repair-copy-button').hidden = true;
  refreshPrompt();
  $('creator-dialog').showModal();
}
async function copyPrompt(repair = false) {
  const text = repair ? `上次回复未通过校验：${$('reply-error').textContent}\n请修正后输出一份完整策略，不要只输出修改片段。\n\n${promptForCreator()}` : promptForCreator();
  const sequence = ++copySequence;
  $('prompt-text').value = text;
  $('copy-status').textContent = '正在复制…';
  try {
    await navigator.clipboard.writeText(text);
    if (sequence !== copySequence || !$('creator-dialog').open) return;
    $('copy-status').textContent = repair ? '修复要求已复制，发回刚才的 AI 对话。' : '已复制！发给 AI，再把它的完整回复粘回来。';
  } catch {
    if (sequence !== copySequence || !$('creator-dialog').open) return;
    $('prompt-details').open = true;
    $('prompt-text').focus(); $('prompt-text').select();
    $('copy-status').textContent = '自动复制未获允许，已选中指令。请长按复制，或按 Ctrl / ⌘ + C。';
  }
}
function frame(timestamp) {
  const delta = previousTime === null ? 0 : Math.min(Math.max(0,(timestamp-previousTime)/1000),.05);
  previousTime = timestamp;
  if (playback === 'playing') {
    if (countdown > 0) countdown = Math.max(0,countdown-delta);
    else {
      accumulator += delta * speed;
      while (accumulator >= 1/60 && match.status !== 'finished') {
        stepMatch(match); accumulator -= 1/60;
      }
      captureHighlights();
      if (match.status === 'finished') finishChallenge();
    }
    audio.process(match);
  } else if (playback === 'finished') finishElapsed += delta;
  renderer.render(match,{paused:playback!=='playing'&&playback!=='finished',intro:playback==='ready'||countdown>0,finishElapsed,detailMode:false});
  if (timestamp-lastUiTime > 85) { updateBattle(); lastUiTime = timestamp; }
  requestAnimationFrame(frame);
}

$('upload-button').addEventListener('click', () => {
  importSequence++;
  if (playback === 'playing') { playback='paused'; accumulator=0; updateBattle(); }
  $('challenger-file').click();
});
$('challenger-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = '';
  if (file) void importFile(file);
});
$('create-button').addEventListener('click', () => openCreator());
$('challenger-select').addEventListener('change', event => {
  try {
    campaign.select(event.target.value); cancelCurrent(); selectedStage=nextStage();
    persist(); renderLobby(); previewStage();
    $('import-error').hidden=true;
    $('import-status').textContent='已切换挑战者，关卡进度随挑战者独立保存。';
  } catch (error) { $('import-error').textContent=error.message; $('import-error').hidden=false; }
});
$('remove-challenger-button').addEventListener('click', () => {
  const challenger=campaign.state.selectedChallenger;
  if (!challenger || !confirm(`移除「${challenger.name}」和它在此浏览器中的通关记录？原脚本文件不受影响。`)) return;
  campaign.remove(challenger.id); cancelCurrent(); ensureChallenger(); selectedStage=nextStage();
  persist(); renderLobby(); previewStage();
  $('import-status').textContent='已移除挑战者，可重新上传脚本。';
});
$('challenge-button').addEventListener('click', () => startChallenge(nextStage()));
$('pause-button').addEventListener('click', () => {
  if (playback!=='playing'&&playback!=='paused') return;
  playback=playback==='playing'?'paused':'playing'; accumulator=0; previousTime=null;
  if(playback==='playing') void audio.unlock();
  updateBattle();
});
$('speed-button').addEventListener('click', () => { speed=speed===1?2:1; updateBattle(); });
$('sound-button').addEventListener('click', () => {
  audio.setMuted(!audio.muted); if(!audio.muted) void audio.unlock();
  $('sound-button').textContent=audio.muted?'音效关':'音效开';
  $('sound-button').setAttribute('aria-pressed',String(!audio.muted));
});
$('result-next-button').addEventListener('click', () => {
  if (!result?.won || result.completedCount>=STAGES.length) return;
  startChallenge(result.completedCount);
});
$('result-retry-button').addEventListener('click', () => { if(result && (!result.won || result.completedCount===STAGES.length)) startChallenge(nextStage()); });
$('result-improve-button').addEventListener('click', () => openCreator(!(result?.won&&result.completedCount===STAGES.length)));
$('creator-dialog').addEventListener('close', () => {
  if ($('creator-dialog').open) return;
  copySequence++; importSequence++;
});
$('reply-text').addEventListener('input', () => {
  importSequence++; refreshPrompt(); saveDraft();
  $('reply-install-button').disabled=!$('reply-text').value.trim();
  $('reply-error').hidden=true; $('repair-copy-button').hidden=true; $('reply-text').removeAttribute('aria-invalid');
});
$('prompt-copy-button').addEventListener('click', () => copyPrompt());
$('repair-copy-button').addEventListener('click', () => copyPrompt(true));
$('reply-install-button').addEventListener('click', () => {
  if (!$('creator-dialog').open) return;
  try {
    const strategy=parseAiStrategyText($('reply-text').value);
    installChallenger(strategy); saveDraft(); $('creator-dialog').close();
    startChallenge(nextStage());
  } catch(error) {
    $('reply-error').textContent=error.message; $('reply-error').hidden=false; $('repair-copy-button').hidden=false;
    $('reply-text').setAttribute('aria-invalid','true'); $('reply-error').scrollIntoView({block:'nearest'});
  }
});
document.addEventListener('visibilitychange', () => {
  if(document.hidden&&playback==='playing'){playback='paused';accumulator=0;updateBattle();}
  previousTime=null;
});
restoreDraft(); ensureChallenger(); selectedStage=nextStage(); renderLobby(); previewStage(); refreshPrompt();
requestAnimationFrame(frame);
