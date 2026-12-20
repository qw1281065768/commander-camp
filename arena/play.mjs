import { PRESETS, createMatch, stepMatch } from './engine.mjs';
import { BOTS } from './bots.mjs';
import { Campaign, STAGES, CAMPAIGN_STORAGE_KEY } from './campaign.mjs';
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
    localStorage.setItem(draftKey, JSON.stringify({name:$('creator-name').value, style:$('creator-style').value, reply:$('reply-text').value.length <= MAX_SCRIPT_BYTES ? $('reply-text').value : ''}));
  } catch { /* The campaign warning is handled separately. */ }
}
function restoreDraft() {
  $('creator-style').value = 'balanced';
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey) || 'null');
    if (draft && typeof draft === 'object') {
      if (typeof draft.name === 'string') $('creator-name').value = draft.name.slice(0,24);
      if (['balanced','pressure','counter','aerial'].includes(draft.style)) $('creator-style').value = draft.style;
      if (typeof draft.reply === 'string' && draft.reply.length <= MAX_SCRIPT_BYTES) $('reply-text').value = draft.reply;
    }
  } catch { /* Ignore damaged drafts. */ }
  $('reply-install-button').disabled = !$('reply-text').value.trim();
}
function nextStage() {
  return Math.min(campaign.state.selectedChallenger?.completedCount || 0, STAGES.length - 1);
}
function lobbyStage() {
  return result?.won && result.completedCount < STAGES.length ? result.completedCount : selectedStage;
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
  const bot = BOTS.find(item => item.id === STAGES[selectedStage].botId);
  match = createMatch({strategies:[challenger?.strategy || PRESETS[0], bot.strategy], seed:42});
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
  $('challenger-summary').textContent = challenger ? (challenger.strategy.tagline || `已就位 · ${challenger.strategy.rules.length} 条打法规则`) : '上传自己的脚本，或让 AI 帮你写一套打法。';
  $('progress-label').textContent = challenger ? `${challenger.completedCount} / ${STAGES.length} 关已通关` : '从第一关开始';
  const active = playback === 'playing' || playback === 'paused';
  const targetStage = lobbyStage();
  $('stage-list').innerHTML = STAGES.map((stage,index) => {
    const cleared = Boolean(challenger && index < challenger.completedCount);
    const locked = !challenger || index > challenger.completedCount;
    const status = cleared ? '已通关' : locked ? (index ? '待解锁' : '等待挑战者') : '可挑战';
    return `<button type="button" data-stage="${index}" data-state="${cleared ? 'cleared' : locked ? 'locked' : 'current'}" aria-pressed="${targetStage===index}" ${locked || active ? 'disabled' : ''}><span class="stage-number">${String(index+1).padStart(2,'0')}</span><span class="stage-copy"><strong>${escape(stage.title)}</strong><small>${escape(stage.subtitle)}</small></span><span class="stage-status">${status}</span></button>`;
  }).join('');
  $('challenge-button').disabled = !challenger || active;
  $('challenge-button').textContent = active ? '挑战进行中 · 下方观战' : !challenger ? '创建挑战者后开始闯关' : targetStage < challenger.completedCount ? `重温第 ${targetStage+1} 关` : `挑战第 ${targetStage+1} 关 →`;
  $('campaign-status').textContent = !challenger ? '上传后即可挑战第一关，胜利会解锁下一关。' : challenger.completedCount === STAGES.length ? '三关全部打通！可以重温关卡，或换一位挑战者再出发。' : STAGES[targetStage].description;
}
function installChallenger(strategy, source) {
  const added = campaign.addChallenger(strategy);
  cancelCurrent();
  selectedStage = nextStage();
  persist(); renderLobby(); previewStage();
  $('import-error').hidden = true;
  $('import-status').textContent = `「${added.name}」已就位 · ${source} · 点击下方挑战按钮开始。`;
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
    installChallenger(strategy, '脚本上传');
  } catch (error) {
    if (sequence !== importSequence) return;
    $('import-error').textContent = error.message || '文件无法读取，请重新选择。';
    $('import-error').hidden = false;
    $('import-status').textContent = '上传未成功，当前挑战者和进度保持原样。';
  }
}
function startChallenge(index = selectedStage) {
  if (playback === 'playing' || playback === 'paused') return;
  try {
    const next = campaign.start(index);
    importSequence++;
    selectedStage = index; match = next;
    result = null; highlights = new Map(); shownHighlight = null; lastHighlightEvent = -1;
    playback = 'playing'; countdown = 1.5; accumulator = 0; previousTime = null; finishElapsed = 0;
    $('result-panel').hidden = true;
    $('import-error').hidden = true;
    $('import-status').textContent = `「${match.fighters[0].name}」正在挑战第 ${index+1} 关。`;
    audio.reset(); void audio.unlock();
    persist(); renderLobby(); updateBattle();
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
  $('import-status').textContent = `「${match.fighters[0].name}」本局${settled.won ? '获胜' : match.winner === 'draw' ? '平局' : '落败'} · 已通关 ${settled.completedCount} / 3 关。`;
  persist(); renderLobby(); renderResult(); updateBattle();
  $('result-panel').scrollIntoView({behavior:'smooth',block:'nearest'});
}
function renderResult() {
  if (!result) return;
  const won = match.winner === 0;
  const draw = match.winner === 'draw';
  const allCleared = result.completedCount === STAGES.length;
  $('result-panel').hidden = false;
  $('result-panel').dataset.outcome = won ? 'win' : draw ? 'draw' : 'loss';
  $('result-title').textContent = won ? (allCleared ? '三关通关，擂台属于你！' : `第 ${selectedStage+1} 关，挑战成功！`) : draw ? '平局，再决一次胜负。' : '挑战未通过，换个思路再来。';
  $('result-copy').textContent = won ? (allCleared ? `「${match.fighters[0].name}」已完成全部挑战。你可以重温关卡，或上传另一位挑战者。` : `已解锁第 ${Math.min(result.completedCount+1,3)} 关。准备好就继续前进。`) : `${draw ? '平局不会解锁下一关。' : '你的通关进度已保留。'}${STAGES[selectedStage].hint}`;
  const a = match.fighters[0], b = match.fighters[1];
  $('result-stats').innerHTML = `<span><b>${Math.ceil(a.hp)} : ${Math.ceil(b.hp)}</b>剩余血量</span><span><b>${a.stats.maxCombo} HIT</b>最高连击</span><span><b>${a.stats.blocks}</b>成功格挡</span><span><b>${match.time.toFixed(1)} 秒</b>${match.finishReason === 'knockout' ? '击倒结束' : '时间到'}</span>`;
  $('result-next-button').hidden = !won || allCleared;
  $('result-next-button').textContent = `继续挑战第 ${Math.min(result.completedCount+1,3)} 关 →`;
  $('result-retry-button').textContent = won ? '再打这一关' : '再挑战一次';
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
  $('battle-heading').textContent = `第 ${selectedStage+1} 关 · ${STAGES[selectedStage].title}`;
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
  const base = buildParticipantPrompt({name:$('creator-name').value,style:$('creator-style').value,mode:'campaign'});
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
    report:{stage:STAGES[selectedStage].title,opponent:match.fighters[1].name,result:match.winner===0?'win':match.winner==='draw'?'draw':'loss',time:match.time,remainingHP:match.fighters.map(f=>f.hp),stats:match.fighters.map(f=>f.stats),hint:STAGES[selectedStage].hint},
  } : null;
  if (improvement) $('creator-name').value = `${match.fighters[0].name.slice(0,20)}·改进`;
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
$('trial-button').addEventListener('click', () => {
  try { installChallenger({...clone(PRESETS[2]),name:'体验挑战者',tagline:'空中切入 · 先体验，再用你的 AI 改进'},'体验选手'); }
  catch (error) { $('import-error').textContent=error.message; $('import-error').hidden=false; }
});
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
  campaign.remove(challenger.id); cancelCurrent(); selectedStage=nextStage();
  persist(); renderLobby(); previewStage();
  $('import-status').textContent='已移除挑战者，可重新上传脚本。';
});
$('stage-list').addEventListener('click', event => {
  if (playback==='playing'||playback==='paused') return;
  const button=event.target.closest('[data-stage]');
  if (!button || button.disabled) return;
  const index=Number(button.dataset.stage);
  const state=campaign.state;
  if (!Number.isInteger(index)||!state.selectedChallenger||index<0||index>=STAGES.length||index>state.selectedChallenger.completedCount) return;
  cancelCurrent(); selectedStage=index; renderLobby(); previewStage();
});
$('challenge-button').addEventListener('click', () => startChallenge(lobbyStage()));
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
$('result-retry-button').addEventListener('click', () => { if(result) startChallenge(selectedStage); });
$('result-improve-button').addEventListener('click', () => openCreator(!(result?.won&&result.completedCount===STAGES.length)));
$('creator-dialog').addEventListener('close', () => { copySequence++; });
for(const id of ['creator-name','creator-style']) $(id).addEventListener('input', () => { refreshPrompt(); saveDraft(); });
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
    installChallenger(strategy,'AI 回复'); saveDraft(); $('creator-dialog').close();
    $('challenge-button').focus();
  } catch(error) {
    $('reply-error').textContent=error.message; $('reply-error').hidden=false; $('repair-copy-button').hidden=false;
    $('reply-text').setAttribute('aria-invalid','true'); $('reply-error').scrollIntoView({block:'nearest'});
  }
});
document.addEventListener('visibilitychange', () => {
  if(document.hidden&&playback==='playing'){playback='paused';accumulator=0;updateBattle();}
  previousTime=null;
});
restoreDraft(); selectedStage=nextStage(); renderLobby(); previewStage(); refreshPrompt();
requestAnimationFrame(frame);
