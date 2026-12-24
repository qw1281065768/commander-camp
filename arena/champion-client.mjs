import { RULESET_VERSION, validateStrategy } from './engine.mjs?v=0.8.0';
import { MAX_SCRIPT_BYTES, parseStrategyText } from './script-io.mjs?v=0.8.0';

const PROTOCOL = 'circuit-crown-v1';
const GAMES = 40;
const REQUIRED_WINS = 24;
const POLL_DELAY = 1500;
const REQUEST_TIMEOUT = 10000;
const JOB_ID = /^[a-zA-Z0-9_-]{1,80}$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const name = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
const version = value => Number.isSafeInteger(value) && value >= 0;
const busy = job => job && ['submitting', 'queued', 'running', 'interrupted'].includes(job.phase);

class ChampionError extends Error {
  constructor(code, message, status = 0) { super(message); this.code = code; this.status = status; }
}

function configuredOrigin(value, root) {
  if (value === null) return { origin: null, error: '擂主收录尚未开放。' };
  if (value === '') return { origin: '', error: null };
  try {
    if (typeof value !== 'string' || value.trim() !== value) throw new Error();
    const url = new URL(value);
    const pageOrigin = root.defaultView?.location?.origin || root.ownerDocument?.defaultView?.location?.origin || globalThis.location?.origin;
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
    if (url.protocol !== 'https:' && url.origin !== pageOrigin) throw new Error();
    return { origin: url.origin, error: null };
  } catch {
    return { origin: null, error: '擂主服务地址无效，暂不可提交。' };
  }
}

function readChampion(data) {
  if (!object(data) || data.protocol !== PROTOCOL || data.rulesetVersion !== RULESET_VERSION ||
      !object(data.policy) || data.policy.games !== GAMES || data.policy.requiredWins !== REQUIRED_WINS) {
    throw new ChampionError('protocol', '擂主服务协议或规则不匹配，暂不可提交。');
  }
  const champion = data.champion;
  if (!object(champion) || !name(champion.name) || !version(champion.version) ||
      !Number.isInteger(champion.ruleCount) || champion.ruleCount < 1 || champion.ruleCount > 64 ||
      !(champion.crownedAt === null || (typeof champion.crownedAt === 'string' && champion.crownedAt.length <= 64 && Number.isFinite(Date.parse(champion.crownedAt))))) {
    throw new ChampionError('protocol', '未能核验擂主信息，暂不可提交。');
  }
  return { name: champion.name, version: champion.version };
}

function readJob(data, job) {
  if (!object(data) || data.jobId !== job.id || !['queued', 'running', 'finished', 'failed'].includes(data.status) ||
      (data.challengerName !== undefined && data.challengerName !== job.name)) {
    throw new ChampionError('protocol', '收录赛响应与本次提交不符，结果尚未确认。');
  }
  if (data.status !== 'finished') return data;
  if (data.challengerName !== job.name || !name(data.championName) || !version(data.championVersion) ||
      !['promoted', 'defended', 'unchanged'].includes(data.outcome)) {
    throw new ChampionError('protocol', '收录赛结果无法核验，尚未确认收录。');
  }
  if (data.outcome === 'unchanged') {
    if (data.report !== null) throw new ChampionError('protocol', '重复打法的收录响应无效，结果尚未确认。');
    return data;
  }
  const report = data.report;
  if (!object(report) || report.games !== GAMES ||
      !['challengerWins', 'championWins', 'draws'].every(key => Number.isInteger(report[key]) && report[key] >= 0 && report[key] <= GAMES) ||
      report.challengerWins + report.championWins + report.draws !== GAMES ||
      (data.outcome === 'promoted' && (report.challengerWins < REQUIRED_WINS || data.championName !== job.name)) ||
      (data.outcome === 'defended' && report.challengerWins >= REQUIRED_WINS)) {
    throw new ChampionError('protocol', '收录赛成绩无法核验，尚未确认收录。');
  }
  return data;
}

function safeFailure(error) {
  const text = typeof error === 'string' ? error : object(error) && typeof error.message === 'string' ? error.message : '';
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 180) || '服务器未能完成本次挑战';
}

/** No request or upload happens until refresh() or an explicit submit click. */
export function createChampionPanel({ root = document, apiOrigin = '', fetcher = fetch } = {}) {
  const section = root.querySelector('#champion-section');
  const nameNode = root.querySelector('#champion-name');
  const statusNode = root.querySelector('#champion-status');
  const button = root.querySelector('#champion-submit-button');
  const uploadButton = root.querySelector('#champion-upload-button');
  const fileInput = root.querySelector('#champion-file');
  if (!section || !nameNode || !statusNode || !button || !uploadButton || !fileInput) throw new Error('缺少擂主收录面板元素。');

  const configuration = configuredOrigin(apiOrigin, root);
  const controllers = new Set();
  let destroyed = false;
  let connection = configuration.error ? 'disabled' : 'unverified';
  let connectionMessage = configuration.error || '正在等待连接擂主服务。';
  let champion = null;
  let selected = null;
  let selectedJSON = null;
  let invalidStrategy = false;
  let job = null;
  let refreshSequence = 0;
  let refreshController = null;
  let pollTimer = null;
  let readingFile = null;
  let fileMessage = '';

  function resultMessage(current) {
    if (current.phase === 'submitting') return `正在提交「${current.name}」…`;
    if (current.phase === 'queued') return `「${current.name}」已提交，等待服务器开始收录挑战。`;
    if (current.phase === 'running') return `「${current.name}」正在进行服务器收录挑战。`;
    if (current.phase === 'interrupted') return `「${current.name}」已提交，但暂时无法查询结果；尚未确认收录。`;
    if (current.phase === 'unknown') return `「${current.name}」的提交结果未确认；没有自动重复上传。`;
    if (current.phase === 'expired') return `「${current.name}」的结果已过期，未确认收录；可查看当前擂主，或手动发起新的挑战。`;
    if (current.phase === 'rejected') return `「${current.name}」未被受理：${current.error}`;
    if (current.phase === 'failed') return `「${current.name}」的收录挑战未完成：${current.error}。`;
    const result = current.result;
    if (result.outcome === 'unchanged') return `「${current.name}」这套打法已经是当前擂主，无需重复提交。`;
    const record = `${result.report.challengerWins} 胜 ${result.report.championWins} 负 ${result.report.draws} 平`;
    if (result.outcome === 'defended') return `「${current.name}」：${record}，未达到 ${REQUIRED_WINS} 胜，未成为擂主。`;
    if (champion.version > result.championVersion) return `「${current.name}」以 ${record} 通过收录；当前擂主已更新为「${champion.name}」。`;
    return `「${current.name}」以 ${record} 成为擂主！`;
  }

  function render() {
    if (destroyed) return;
    nameNode.textContent = champion?.name || (configuration.error ? '暂未开放' : '等待确认');
    const working = Boolean(readingFile) || Boolean(job && ['submitting', 'queued', 'running'].includes(job.phase));
    const canReconnect = !working && connection === 'unavailable';
    button.disabled = !canReconnect && (connection !== 'ready' || !selected || Boolean(busy(job)) || Boolean(readingFile));
    button.textContent = canReconnect ? job?.phase === 'interrupted' && job.id ? '查询结果' : '重新连接' : busy(job)
      ? job.phase === 'submitting' ? '正在提交…' : job.phase === 'interrupted' ? '结果待确认' : '收录挑战进行中'
      : '用当前选手挑战';
    uploadButton.disabled = connection !== 'ready' || Boolean(busy(job)) || Boolean(readingFile);
    uploadButton.textContent = readingFile ? '正在读取脚本…' : '上传脚本挑战擂主';
    section.dataset.state = readingFile ? 'reading' : job?.phase || connection;
    section.setAttribute('aria-busy', String(connection === 'checking' || working));
    let message = readingFile ? '正在检查脚本，验证通过后将提交服务器。' : fileMessage || (job ? resultMessage(job) : connection === 'ready'
      ? selected ? `上传脚本，或用当前选手「${selected.name}」挑战。` : invalidStrategy ? '当前打法无效；你可以直接上传另一份脚本。' : '服务已就绪，可以直接上传脚本挑战。'
      : connectionMessage);
    if (!readingFile && !fileMessage && job && selectedJSON !== job.serialized) {
      message += selected ? ` 当前选手为「${selected.name}」，以上是「${job.name}」的挑战。` : ' 当前没有可提交的打法。';
    }
    if ((job || fileMessage) && ['unavailable', 'incompatible'].includes(connection)) message += ` ${connectionMessage}`;
    statusNode.textContent = message;
  }

  async function request(path, { method = 'GET', body, signal } = {}) {
    const controller = new AbortController();
    controllers.add(controller);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT);
    try {
      const response = await fetcher(`${configuration.origin}${path}`, {
        method, signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (controller.signal.aborted) throw new Error('request aborted');
      const contentType = response.headers?.get?.('content-type');
      if (response.redirected || (contentType && !/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(contentType))) {
        throw new ChampionError('protocol', '此地址未提供擂主接口，暂不可提交。');
      }
      let data;
      try { data = await response.json(); } catch { throw new ChampionError('protocol', '未收到有效擂主接口响应，暂不可提交。'); }
      if (controller.signal.aborted) throw new Error('request aborted');
      if (!response.ok) {
        const detail = typeof data?.error === 'string' || object(data?.error) ? safeFailure(data.error) : `服务器暂未接受请求（${response.status}），请稍后再试。`;
        throw new ChampionError('http', detail, response.status);
      }
      return { data, status: response.status };
    } catch (error) {
      if (error instanceof ChampionError) throw error;
      throw new ChampionError('network', timedOut ? '连接擂主服务超时，结果尚未确认。' : '暂时无法连接擂主服务，暂不可提交。');
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      controllers.delete(controller);
    }
  }

  function acceptChampion(next) {
    // A delayed metadata refresh must not replace a more recent promotion.
    if (!champion || next.version >= champion.version) champion = next;
  }

  function stopPolling() {
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = null;
  }

  function schedulePoll(current) {
    stopPolling();
    pollTimer = setTimeout(() => { pollTimer = null; void poll(current); }, POLL_DELAY);
  }

  async function poll(current) {
    if (destroyed || job !== current || current.polling || !current.id) return;
    current.polling = true;
    if (current.phase === 'interrupted') current.phase = 'queued';
    render();
    try {
      const { data, status } = await request(`/api/v1/champion/challenges/${current.id}`);
      if (destroyed || job !== current) return;
      if (status !== 200) throw new ChampionError('protocol', '收录赛响应无法核验，结果尚未确认。');
      const result = readJob(data, current);
      current.phase = result.status;
      if (result.status === 'finished') {
        current.result = result;
        acceptChampion({ name: result.championName, version: result.championVersion });
      } else if (result.status === 'failed') {
        current.error = safeFailure(result.error);
      } else schedulePoll(current);
      render();
    } catch (error) {
      if (destroyed || job !== current) return;
      if (error.code === 'http' && error.status === 404) {
        current.phase = 'expired';
        // Expired jobs cannot be polled again. Refresh only the current crown.
        await refresh();
        return;
      }
      current.phase = 'interrupted';
      connection = error.code === 'protocol' ? 'incompatible' : 'unavailable';
      connectionMessage = error.message;
      render();
    } finally { current.polling = false; }
  }

  async function refresh() {
    if (destroyed || configuration.error) return false;
    const sequence = ++refreshSequence;
    refreshController?.abort();
    const controller = new AbortController();
    refreshController = controller;
    connection = 'checking';
    connectionMessage = '正在连接擂主服务…';
    render();
    try {
      const { data, status } = await request('/api/v1/champion', { signal: controller.signal });
      if (destroyed || sequence !== refreshSequence) return false;
      if (status !== 200) throw new ChampionError('protocol', '擂主接口响应无法核验，暂不可提交。');
      acceptChampion(readChampion(data));
      connection = 'ready';
      connectionMessage = '';
      render();
      // Reconnecting can resume an acknowledged job, but never repeats its POST.
      if (job?.phase === 'interrupted' && job.id && !job.polling) void poll(job);
      return true;
    } catch (error) {
      if (destroyed || sequence !== refreshSequence) return false;
      connection = error.code === 'protocol' ? 'incompatible' : 'unavailable';
      connectionMessage = error.message;
      render();
      return false;
    } finally { if (sequence === refreshSequence) refreshController = null; }
  }

  async function submit(candidate = selected, serialized = selectedJSON) {
    if (destroyed || connection !== 'ready' || !candidate || busy(job) || readingFile) return;
    const current = { name: candidate.name, serialized, phase: 'submitting', id: null, polling: false };
    job = current;
    fileMessage = '';
    stopPolling();
    render();
    try {
      const { data, status } = await request('/api/v1/champion/challenges', { method: 'POST', body: { strategy: JSON.parse(current.serialized) } });
      if (destroyed || job !== current) return;
      if (status !== 202 || !object(data) || data.status !== 'queued' || typeof data.jobId !== 'string' || !JOB_ID.test(data.jobId)) {
        throw new ChampionError('protocol', '提交响应无法核验，尚未确认收录。');
      }
      current.id = data.jobId;
      current.phase = 'queued';
      render();
      void poll(current);
    } catch (error) {
      if (destroyed || job !== current) return;
      if (error.code === 'http' && error.status >= 400 && error.status < 500) {
        current.phase = 'rejected';
        current.error = error.message;
      } else {
        current.phase = 'unknown';
        connection = error.code === 'protocol' ? 'incompatible' : 'unavailable';
        connectionMessage = error.message;
      }
      render();
    }
  }

  function chooseFile() {
    if (destroyed || connection !== 'ready' || busy(job) || readingFile) return;
    fileInput.value = '';
    fileInput.click();
  }

  async function readFile() {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || destroyed || connection !== 'ready' || busy(job) || readingFile) return;
    const pending = {};
    readingFile = pending;
    fileMessage = '';
    render();
    try {
      if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_SCRIPT_BYTES) throw new Error('脚本文件请小于 100 KB。');
      const text = await file.text();
      if (destroyed || readingFile !== pending) return;
      const parsed = parseStrategyText(text);
      if (connection !== 'ready' || busy(job)) throw new Error('服务状态已变化，此文件尚未提交，请重新连接后上传。');
      readingFile = null;
      await submit(parsed, JSON.stringify(parsed));
    } catch (error) {
      if (destroyed || readingFile !== pending) return;
      fileMessage = `脚本未提交：${safeFailure(error)}`;
    } finally {
      if (readingFile === pending) readingFile = null;
      render();
    }
  }

  function setStrategy(strategy) {
    if (destroyed) return;
    selected = null;
    selectedJSON = null;
    invalidStrategy = false;
    if (strategy !== null && strategy !== undefined) {
      try {
        const checked = validateStrategy(strategy);
        if (checked.valid) {
          selectedJSON = JSON.stringify(checked.strategy);
          selected = JSON.parse(selectedJSON);
        } else invalidStrategy = true;
      } catch { invalidStrategy = true; }
    }
    render();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    readingFile = null;
    ++refreshSequence;
    stopPolling();
    refreshController?.abort();
    for (const controller of controllers) controller.abort();
    button.removeEventListener('click', onClick);
    uploadButton.removeEventListener('click', chooseFile);
    fileInput.removeEventListener('change', onFileChange);
    button.disabled = true;
    uploadButton.disabled = true;
  }

  const onClick = () => {
    if (connection === 'unavailable' && !readingFile && (!job || !['submitting', 'queued', 'running'].includes(job.phase))) void refresh();
    else void submit();
  };
  const onFileChange = () => { void readFile(); };
  button.addEventListener('click', onClick);
  uploadButton.addEventListener('click', chooseFile);
  fileInput.addEventListener('change', onFileChange);
  render();
  return { setStrategy, refresh, destroy };
}
