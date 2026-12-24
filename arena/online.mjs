import { BOTS } from './bots.mjs?v=0.8.0';
import { arenaRequest, REPLAY_RULESET } from './api-client.mjs?v=0.8.0';

const $ = id => document.getElementById(id);
const safe = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const key = 'circuit-owned-characters-v1';

export function initOnlineArena({ getStrategy, loadReplay, pauseForDialog, notify }) {
  let connected = false;
  let owned = [];
  let opponents = [];
  let busy = false;
  let watching = null;
  let watchGeneration = 0;
  let watchTimer;
  let watchAbort;
  let watchPending = false;
  let restoreSequence = 0;
  const isPages = location.hostname.endsWith('.github.io');
  try {
    const stored = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(stored)) owned = stored.filter(item => item && typeof item.id === 'string' && typeof item.token === 'string' && typeof item.name === 'string').slice(0, 30);
  } catch { /* Credentials may be imported again when storage is unavailable. */ }
  const message = (text, error = false) => {
    $('online-message').textContent = text;
    $('online-message').classList.toggle('is-error', error);
  };
  const chosen = () => owned.find(item => item.id === $('owned-character').value);
  function remember() {
    try { localStorage.setItem(key, JSON.stringify(owned)); }
    catch { notify('此浏览器不能保存管理凭证，请点击「备份凭证」保存，否则刷新后无法管理角色。'); }
  }
  function renderControls() {
    $('create-character-button').disabled = !connected || busy;
    $('server-challenge-button').disabled = !connected || busy || !chosen();
    $('update-character-button').disabled = !connected || busy || !chosen();
    $('export-character-button').disabled = !chosen();
    $('restore-character-button').disabled = !connected || busy;
    $('refresh-lobby-button').disabled = !connected || busy;
    $('owned-character').disabled = busy || !owned.length;
    $('challenge-opponent').disabled = busy;
  }
  function renderOwned(selected = $('owned-character').value) {
    $('owned-character').innerHTML = owned.length ? owned.map(item => `<option value="${safe(item.id)}">${safe(item.name)} · v${item.version || 1}</option>`).join('') : '<option value="">先创建角色，或导入管理凭证</option>';
    if (owned.some(item => item.id === selected)) $('owned-character').value = selected;
    renderOpponents(); renderControls();
  }
  function renderOpponents() {
    const selected = $('challenge-opponent').value;
    const candidates = opponents.filter(item => item.id !== chosen()?.id);
    $('challenge-opponent').innerHTML = `<optgroup label="三档守擂人">${BOTS.map(bot => `<option value="${bot.id}">${safe(bot.name)}</option>`).join('')}</optgroup>${candidates.length ? `<optgroup label="玩家角色 · 最近 20 位">${candidates.map(item => `<option value="${safe(item.id)}">${safe(item.name)} · v${item.version}</option>`).join('')}</optgroup>` : ''}`;
    if (BOTS.some(bot => bot.id === selected) || candidates.some(item => item.id === selected)) $('challenge-opponent').value = selected;
  }
  function draftChanged() {
    $('online-draft-name').textContent = `当前打法：${getStrategy().name} · ${getStrategy().rules.length} 条规则`;
  }
  async function refresh() {
    const { characters } = await arenaRequest('/api/v1/characters?limit=20');
    opponents = characters;
    renderOpponents();
  }
  async function perform(action) {
    if (busy) return;
    busy = true; renderControls();
    try { await action(); } catch (error) { message(error.message, true); }
    finally { busy = false; renderControls(); }
  }
  function cancelWatch() {
    watchGeneration++;
    clearTimeout(watchTimer);
    watchAbort?.abort();
    if (watchPending) $('online-match-state').textContent = '已停止自动载入 · 可点击「在这里观战」';
    watchPending = false;
  }
  function showMatch(id, status) {
    watching = id;
    const url = new URL(location.href);
    url.search = ''; url.hash = ''; url.searchParams.set('match', id);
    $('online-match').hidden = false;
    $('online-watch-link').href = url.href;
    $('online-match-state').textContent = status;
  }
  async function watch(id) {
    cancelWatch();
    const generation = watchGeneration;
    watchPending = true;
    watchAbort = new AbortController();
    let attempts = 0;
    showMatch(id, '正在获取服务器对局…');
    async function poll() {
      try {
        const record = await arenaRequest(`/api/v1/matches/${encodeURIComponent(id)}`, {signal:watchAbort.signal});
        if (generation !== watchGeneration) return;
        if (record.status === 'failed') throw new Error(typeof record.error === 'string' ? record.error : record.error?.message || '该场比赛未完成，请重新发起挑战。');
        if (record.status !== 'finished') {
          showMatch(id, `${record.status === 'running' ? '服务器正在裁决' : '比赛排队中'} · ${id.slice(0, 12)}`);
          if (++attempts < 120) watchTimer = setTimeout(poll, 750);
          else { watchPending = false; message('比赛仍在处理，可稍后点击「在这里观战」刷新。'); }
          return;
        }
        const replay = await arenaRequest(`/api/v1/matches/${encodeURIComponent(id)}/replay`, {signal:watchAbort.signal});
        if (generation !== watchGeneration) return;
        if (replay.rulesetVersion !== REPLAY_RULESET) throw new Error('此比赛使用不同版本的规则，请使用对应版本观看。服务器结果仍保留。');
        watchPending = false;
        loadReplay(replay);
        showMatch(id, `服务器已完成裁决 · 正在重演 ${id.slice(0,12)}`);
        message('这场比赛与脚本版本已保存在服务器。分享观战链接，其他玩家可以看到同一局。');
      } catch (error) {
        if (generation !== watchGeneration) return;
        watchPending = false;
        message(error.message, true);
        $('online-match-state').textContent = '暂未载入对局 · 可点击重试';
      }
    }
    await poll();
  }
  $('owned-character').addEventListener('change', () => { renderOpponents(); renderControls(); });
  $('create-character-button').addEventListener('click', () => perform(async () => {
    if (owned.length >= 30) throw new Error('此浏览器已保存 30 个角色，请使用现有角色更新打法。');
    const strategy = structuredClone(getStrategy());
    const name = $('character-name').value.trim() || strategy.name;
    message('正在公开创建角色…');
    const { character, ownerToken } = await arenaRequest('/api/v1/characters', {method:'POST', body:{name,strategy}});
    owned.unshift({ id:character.id, name:character.name, version:character.version, token:ownerToken });
    remember(); renderOwned(character.id);
    message(`「${character.name}」已注册。选择对手即可发起挑战；请备份管理凭证。`);
    try { await refresh(); } catch { /* Registration already succeeded. */ }
  }));
  $('update-character-button').addEventListener('click', () => perform(async () => {
    const owner = chosen(); if (!owner) return;
    const strategy = structuredClone(getStrategy());
    const { character } = await arenaRequest(`/api/v1/characters/${encodeURIComponent(owner.id)}`, {method:'PUT',token:owner.token,body:{name:owner.name,strategy}});
    Object.assign(owner, {name:character.name,version:character.version}); remember(); renderOwned(owner.id);
    message(`「${owner.name}」已更新到 v${owner.version}。已完成比赛仍使用它们各自的旧版本。`);
  }));
  $('server-challenge-button').addEventListener('click', () => perform(async () => {
    const owner = chosen(); if (!owner) return;
    const generation = watchGeneration;
    const opponentId = $('challenge-opponent').value;
    message(`正在使用「${owner.name}」已发布的 v${owner.version} 发起挑战…`);
    const record = await arenaRequest('/api/v1/challenges', {method:'POST',token:owner.token,body:{characterId:owner.id,opponentId}});
    if (generation === watchGeneration) await watch(record.matchId);
    else {
      showMatch(record.matchId, '挑战已提交 · 点击观战链接查看');
      message('比赛已交给服务器；你已开始其他操作，因此没有自动切换观战。');
    }
  }));
  $('watch-match-button').addEventListener('click', () => { if (watching) void watch(watching); });
  $('refresh-lobby-button').addEventListener('click', () => perform(async () => { await refresh(); message('玩家列表已刷新。'); }));
  $('export-character-button').addEventListener('click', () => {
    const owner = chosen(); if (!owner) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify({origin:location.origin,characterId:owner.id,ownerToken:owner.token},null,2)], {type:'application/json'}));
    const link = document.createElement('a'); link.href = url; link.download = 'circuit-private-character-key.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message('管理凭证已导出，请自行保管；分享比赛只需观战链接。');
  });
  $('restore-character-button').addEventListener('click', () => {
    restoreSequence++;
    $('restore-character-confirm').disabled = false;
    $('character-credential').value = ''; $('restore-character-error').textContent = '';
    pauseForDialog($('restore-character-dialog'));
  });
  $('restore-character-confirm').addEventListener('click', async () => {
    const sequence = ++restoreSequence;
    $('restore-character-confirm').disabled = true;
    try {
      const input = JSON.parse($('character-credential').value);
      if (typeof input.characterId !== 'string' || typeof input.ownerToken !== 'string' || !input.ownerToken || input.ownerToken.length > 200) throw new Error('需要 characterId 和 ownerToken。');
      if (input.origin && input.origin !== location.origin) throw new Error('这份凭证来自另一个竞技场地址，请回到原地址使用。');
      if (owned.length >= 30 && !owned.some(item => item.id === input.characterId)) throw new Error('此浏览器已保存 30 个角色，请先使用现有角色。');
      const {character} = await arenaRequest(`/api/v1/characters/${encodeURIComponent(input.characterId)}`);
      if (sequence !== restoreSequence || !$('restore-character-dialog').open) return;
      // Reading a public character cannot authenticate a token; the first write will do so.
      owned = [{id:character.id,name:character.name,version:character.version,token:input.ownerToken}, ...owned.filter(item => item.id !== character.id)].slice(0,30);
      remember(); renderOwned(character.id); $('character-credential').value = ''; $('restore-character-dialog').close();
      message(`已保存「${character.name}」的凭证；权限将在更新或发起挑战时由服务器校验。`);
    } catch (error) { if (sequence === restoreSequence) $('restore-character-error').textContent = error instanceof SyntaxError ? '凭证 JSON 格式不正确。' : error.message; }
    finally { if (sequence === restoreSequence) $('restore-character-confirm').disabled = false; }
  });
  $('restore-character-dialog').addEventListener('close', () => { restoreSequence++; $('character-credential').value = ''; $('restore-character-confirm').disabled = false; });
  $('character-credential').addEventListener('input', () => { restoreSequence++; $('restore-character-confirm').disabled = false; });
  $('ai-connect-button').addEventListener('click', () => {
    const base = new URL('./', location.href).href;
    $('ai-connect-prompt').value = `请打开这个 AI 格斗平台：${base}\n先读取 ${base}llms.txt 和 ${base}skill.md，理解动作、观察字段和脚本格式，设计一套强力打法。${connected ? '请使用平台接口为我创建角色，先挑战初阶人机，再挑战进阶和高手，把观战链接和实战分析给我。将管理凭证保存在私有位置，不要放进分享链接。' : '这个入口目前是静态试玩版。请生成合法 JSON 规则文件供我导入，先挑战初阶人机，再改进打法挑战进阶和高手；不要声称已通过接口创建角色。'}\n创建角色会公开名称和打法；不要索要或提交我的模型 API Key。`;
    $('ai-domain-note').textContent = isPages ? '当前是 GitHub Pages 公开试玩入口，可分享给其他玩家。在线角色与服务器挑战待后端服务接入。' : /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ? '当前为本机地址，其他玩家暂时无法访问。部署到公网后，这里会使用实际的公开地址。' : '将这段话发给有网页或 HTTP 工具的 AI，即可按平台文档接入。';
    pauseForDialog($('ai-connect-dialog'));
  });
  $('copy-ai-prompt').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('ai-connect-prompt').value); notify('已复制，可发给你的 AI。'); }
    catch { $('ai-connect-prompt').select(); notify('请按 Ctrl/Cmd+C 复制选中的接入指令。'); }
  });
  renderOwned(); draftChanged();
  async function connect() {
    const generation = watchGeneration;
    try {
      if (isPages) throw new Error('static-pages');
      const info = await arenaRequest('/api/v1/info');
      if (info.apiVersion !== 'v1' || info.rulesetVersion !== REPLAY_RULESET) throw new Error('version');
      connected = true;
      $('online-status').textContent = '服务器已连接'; $('online-status').classList.add('connected');
      $('online-controls').hidden = false;
      $('online-service-note').textContent = '角色和打法公开保存在服务器。每场挑战冻结双方脚本版本，由服务器计算胜负，可分享观战链接。';
      renderControls();
      try { await refresh(); } catch (error) { message(error.message, true); }
      const id = new URL(location.href).searchParams.get('match');
      if (id && generation === watchGeneration) await watch(id);
      else if (id) showMatch(id, '有待观看的服务器对局 · 点击观战');
    } catch {
      $('online-status').textContent = isPages ? 'GitHub Pages 试玩版' : '当前为本地练习版';
      $('online-service-note').textContent = isPages ? '已开放脚本导入和三档人机挑战。在线角色注册、跨玩家挑战需要接入后端；GitHub Pages 只托管游戏页面。' : '当前地址没有可用的竞技场服务。脚本导入和三档人机照常可玩；完整版本使用独立竞技场服务器。';
      renderControls();
    }
  }
  void connect();
  return {
    onStrategyChanged() { draftChanged(); cancelWatch(); },
    onReplayLoaded: draftChanged,
    cancelWatch,
  };
}
