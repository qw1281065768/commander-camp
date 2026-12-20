/** Original synthesized arcade effects. Audio starts only after a user gesture. */
export class CombatAudio {
  constructor() {
    this.muted = false;
    this.context = null;
    this.master = null;
    this._unlocking = null;
    this._noiseBuffer = null;
    this._sources = new Set();
    this._lastEventId = 0;
    this._lastCue = new Map();
    this._combos = new Map();
    this._charges = new Map();
    this._specialPhases = new Map();
    this._specialReleases = new Map();
    this._attackSwings = new Map();
    this._windowStart = -1;
    this._windowCount = 0;
  }

  async unlock() {
    if (this._unlocking) return this._unlocking;
    this._unlocking = (async () => {
      try {
        if (!this.context) {
          const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
          if (!AudioContext) return false;
          this.context = new AudioContext({ latencyHint: 'interactive' });
          this.master = this.context.createGain();
          const compressor = this.context.createDynamicsCompressor();
          compressor.threshold.value = -18;
          compressor.knee.value = 18;
          compressor.ratio.value = 5;
          compressor.attack.value = .003;
          compressor.release.value = .12;
          this.master.connect(compressor);
          compressor.connect(this.context.destination);
          this.master.gain.value = this.muted ? 0 : .24;
          this._noiseBuffer = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
          const noise = this._noiseBuffer.getChannelData(0);
          for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
        }
        if (this.context.state !== 'running') await this.context.resume();
        return this.context.state === 'running';
      } catch {
        // A browser without audio support must still be able to run the match.
        return false;
      }
    })();
    try { return await this._unlocking; }
    finally { this._unlocking = null; }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.master) return;
    const now = this.context.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.muted ? 0 : .24, now, .012);
    if (this.muted) this._stopSources();
  }

  reset() {
    this._stopSources();
    this._lastEventId = 0;
    this._lastCue.clear();
    this._combos.clear();
    this._specialPhases.clear();
    this._specialReleases.clear();
    this._attackSwings.clear();
    this._windowStart = -1;
    this._windowCount = 0;
  }

  process(state) {
    if (!state || !Array.isArray(state.events)) return;
    for (const event of state.events) {
      if (!Number.isFinite(event.id) || event.id <= this._lastEventId) continue;
      // Consume IDs even while muted or locked; unmuting never replays old hits.
      this._lastEventId = event.id;
      if (!this._ready()) continue;
      this._event(event, state);
    }
    // Also supports an engine that exposes the special's active phase without
    // emitting a separate release event. Never infer effects from wall time.
    for (const fighter of state.fighters || []) {
      if (fighter.action !== 'special' && this._charges.has(fighter.id)) this._stopCharge(fighter.id);
      const active = fighter.action === 'special' && fighter.phase === 'active';
      if (active && !this._specialPhases.get(fighter.id) && this._ready()) {
        this._release(fighter.id, state.time);
      }
      this._specialPhases.set(fighter.id, active);
      // A swing is heard when its real active window begins, even if it misses.
      // This remains separate from the event-driven contact/guard sounds.
      if(fighter.phase === 'active' && ['jab','heavy','kick','sweep','dash','airkick','uppercut','throw'].includes(fighter.action)) {
        const key = fighter.actionId ?? `${fighter.action}:${state.time - fighter.actionElapsed}`;
        if(this._attackSwings.get(fighter.id) !== key) {
          this._attackSwings.set(fighter.id, key);
          if(this._ready()) this._swing(fighter);
        }
      }
    }
  }

  _ready() { return !this.muted && this.context?.state === 'running'; }

  _allow(key, interval = .045, priority = false) {
    const now = this.context.currentTime;
    if (!priority && now - (this._lastCue.get(key) ?? -10) < interval) return false;
    if (now - this._windowStart >= .1) { this._windowStart = now; this._windowCount = 0; }
    if (!priority && this._windowCount >= 8) return false;
    this._lastCue.set(key, now);
    this._windowCount++;
    return true;
  }

  _event(event, state) {
    const actor = state.fighters?.find(fighter => fighter.id === event.actor);
    const pan = actor ? Math.max(-.55,Math.min(.55,(actor.x-500)/620)) : 0;
    const time = Number.isFinite(event.time) ? event.time : state.time;
    if (event.type === 'finish') {
      this._finish(state.finishReason === 'knockout');
      return;
    }
    // The engine's "special" event announces its windup. Release is the
    // transition into the active phase, or an explicit release event.
    if (['special-release', 'specialRelease', 'projectile'].includes(event.type)) {
      this._release(event.actor, time);
      return;
    }
    if (event.type === 'attack' && event.action === 'special') {
      if (!this._allow(`charge:${event.actor}`, .12)) return;
      this._stopCharge(event.actor);
      this._charges.set(event.actor, [
        this._tone('sawtooth', 95, 760, .2, .11, pan, true),
        this._tone('sine', 190, 1520, .21, .13, pan, true),
        this._noise(.18, .12, 380, 2600, pan, 'bandpass', true),
      ].filter(Boolean));
      return;
    }
    if (event.type === 'tech') {
      if (!this._allow('throw-tech', .12)) return;
      this._tone('triangle', 420, 195, .1, .2, 0);
      this._noise(.1, .25, 2100, 620, 0, 'bandpass');
      return;
    }
    if (event.type === 'hit' || event.type === 'break') {
      if (!this._allow(`impact:${event.actor}`)) return;
      const previous = this._combos.get(event.actor);
      const inferred = previous && time - previous.time <= 1.25 && time >= previous.time ? previous.count + 1 : 1;
      const count = Number(event.combo ?? event.comboCount) || inferred;
      this._combos.set(event.actor, { count, time });
      const heavy = ['heavy', 'kick', 'dash', 'special', 'sweep', 'uppercut', 'airkick', 'throw'].includes(event.action);
      const weight = count >= 3 ? 1.22 : 1;
      this._tone('sine', heavy ? 115 : 185, heavy ? 37 : 65, heavy ? .23 : .12, .8 * weight, pan);
      this._tone('triangle', heavy ? 240 : 380, 80, .065, .24, pan);
      this._noise(heavy ? .16 : .085, .55 * weight, heavy ? 1400 : 2800, 360, pan);
      if (event.action === 'throw') {
        this._tone('sine', 78, 28, .3, .46, pan);
        this._noise(.18, .24, 710, 130, pan);
      }
      if (count >= 3) this._tone('triangle', 65, 29, .25, .35, pan);
      if (event.punish || event.counterHit) this._tone('triangle', event.punish ? 660 : 520, 300, .075, .1, pan);
      if (event.type === 'break') this._metal(pan, true);
      return;
    }
    if (event.type === 'block') {
      if (this._allow(`block:${event.actor}`)) this._metal(pan, false, event.defense === 'crouchGuard');
      return;
    }
    if (event.type === 'jump') {
      if (!this._allow(`jump:${event.actor}`, .1)) return;
      this._noise(.18, .24, 450, 3200, pan, 'bandpass');
      this._tone('sine', 100, 280, .12, .15, pan);
      return;
    }
    if (event.type === 'land') {
      if (!this._allow(`land:${event.actor}`, .1)) return;
      this._tone('sine', event.knockdown ? 76 : 100, event.knockdown ? 27 : 40, event.knockdown ? .24 : .15, event.knockdown ? .65 : .48, pan);
      this._noise(event.knockdown ? .18 : .1, event.knockdown ? .34 : .24, 650, 200, pan);
      return;
    }
    if (event.type === 'dodge' || event.type === 'dash') {
      if (this._allow(`movement:${event.actor}`, .1)) this._noise(.13, .15, 1400, 420, pan, 'bandpass');
    }
  }

  _release(actor, time) {
    const previous = this._specialReleases.get(actor);
    if (previous !== undefined && Math.abs(time - previous) < .3) return;
    this._specialReleases.set(actor, time);
    if (!this._allow(`special:${actor}`, .1)) return;
    this._stopCharge(actor);
    const pan = actor === 0 ? -.25 : actor === 1 ? .25 : 0;
    this._noise(.28, .55, 3300, 280, pan);
    this._tone('sawtooth', 640, 75, .24, .23, pan);
    this._tone('sine', 135, 32, .3, .72, pan);
  }

  _swing(fighter) {
    if (!this._allow(`swing:${fighter.id}`, .07)) return;
    const pan = Math.max(-.55, Math.min(.55, (fighter.x - 500) / 620));
    const action = fighter.action;
    const large = ['heavy','kick','airkick','uppercut'].includes(action);
    this._noise(large ? .13 : .07, large ? .13 : .08,
      action === 'sweep' || action === 'throw' ? 850 : 1800,
      action === 'heavy' ? 300 : 620, pan, 'bandpass');
  }

  _metal(pan, broken = false, low = false) {
    const pitch = low ? .64 : 1;
    this._tone('square', 760 * pitch, 420 * pitch, .055, .09, pan);
    this._tone('sine', 1370 * pitch, 1190 * pitch, broken ? .23 : .14, .14, pan);
    this._tone('sine', 2130 * pitch, 1830 * pitch, .09, .07, pan);
    this._noise(broken ? .18 : .065, broken ? .35 : .22, 3700 * pitch, 1700 * pitch, pan, 'highpass');
    if (low) this._tone('sine', 130, 62, .12, .17, pan);
  }

  _finish(knockout) {
    if (!this._allow('finish', 0, true)) return;
    if (knockout) {
      this._tone('sine', 90, 25, .65, .85);
      this._noise(.35, .45, 1200, 150);
      this._tone('sawtooth', 220, 55, .55, .1);
    } else {
      this._tone('triangle', 440, 440, .42, .16);
      this._tone('triangle', 554.37, 554.37, .5, .13);
      this._tone('sine', 659.25, 659.25, .65, .2);
    }
  }

  _tone(type, from, to, duration, volume, pan = 0, swell = false) {
    if (this._sources.size >= 36) return;
    const source = this.context.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, this.context.currentTime);
    source.frequency.exponentialRampToValueAtTime(Math.max(20, to), this.context.currentTime + duration);
    this._voice(source, duration, volume, pan, swell);
    return source;
  }

  _noise(duration, volume, from, to, pan = 0, type = 'lowpass', swell = false) {
    if (this._sources.size >= 36) return;
    const source = this.context.createBufferSource();
    source.buffer = this._noiseBuffer;
    const filter = this.context.createBiquadFilter();
    filter.type = type;
    filter.Q.value = type === 'bandpass' ? .7 : .5;
    filter.frequency.setValueAtTime(from, this.context.currentTime);
    filter.frequency.exponentialRampToValueAtTime(to, this.context.currentTime + duration);
    source.connect(filter);
    this._voice(source, duration, volume, pan, swell, filter);
    return source;
  }

  _voice(source, duration, volume, pan, swell, filter = null) {
    const now = this.context.currentTime;
    const gain = this.context.createGain();
    const peakTime = swell ? duration * .78 : Math.min(.008, duration / 4);
    gain.gain.setValueAtTime(.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(.0001, volume), now + peakTime);
    gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
    (filter || source).connect(gain);
    let panner = null;
    if (this.context.createStereoPanner) {
      panner = this.context.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner);
      panner.connect(this.master);
    } else gain.connect(this.master);
    this._sources.add(source);
    source.onended = () => {
      this._sources.delete(source);
      for (const node of [source, filter, gain, panner]) node?.disconnect();
    };
    source.start(now);
    source.stop(now + duration + .015);
  }

  _stopSources() {
    for (const source of this._sources) {
      try { source.stop(); } catch { /* The source may have ended already. */ }
    }
    this._sources.clear();
    this._charges.clear();
  }

  _stopCharge(actor) {
    for (const source of this._charges.get(actor) || []) {
      try { source.stop(); } catch { /* The charge may have ended already. */ }
    }
    this._charges.delete(actor);
  }
}
