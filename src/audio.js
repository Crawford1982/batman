import { RADIO_LINES } from "./radio-lines.js";
export function turbineTargets(speed) {
  const fraction = Math.min(70, Math.max(0, Math.abs(speed))) / 70;
  return { frequency: 55 + fraction * 100, cutoff: 180 + fraction * 820 };
}
export const clockState = (seconds) =>
  seconds < 15 ? "critical" : seconds < 60 ? "warning" : "normal";
export class AudioSystem {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.next = 0;
    this.step = 0;
    this.voiceBuffers = {};
    this.voiceToken = 0;
    this.voiceSource = null;
    this.voiceId = null;
  }
  start() {
    if (!this.ctx) {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A) return;
      this.ctx = new A();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.26 : 0;
      this.master.connect(this.ctx.destination);
      this.melody = this.ctx.createGain();
      this.melody.connect(this.master);
      this.flightScore = this.ctx.createGain();
      this.flightScore.connect(this.melody);
      this.driveScore = this.ctx.createGain();
      this.driveScore.gain.value = 0;
      this.driveScore.connect(this.melody);
      this.turbine = this.ctx.createOscillator();
      this.turbine.type = "sawtooth";
      this.turbineFilter = this.ctx.createBiquadFilter();
      this.turbineFilter.type = "lowpass";
      this.turbineGain = this.ctx.createGain();
      this.turbineGain.gain.value = 0;
      this.turbine.connect(this.turbineFilter);
      this.turbineFilter.connect(this.turbineGain);
      this.turbineGain.connect(this.master);
      this.turbine.start();
      // 1989 Batwing turbine: layered harmonics for that distinctive whine
      this.turbineHarmonic = this.ctx.createOscillator();
      this.turbineHarmonic.type = "sine";
      this.turbineHarmonicGain = this.ctx.createGain();
      this.turbineHarmonicGain.gain.value = 0;
      this.turbineHarmonic.connect(this.turbineHarmonicGain);
      this.turbineHarmonicGain.connect(this.master);
      this.turbineHarmonic.start();
      this.turbineSub = this.ctx.createOscillator();
      this.turbineSub.type = "sine";
      this.turbineSubGain = this.ctx.createGain();
      this.turbineSubGain.gain.value = 0;
      this.turbineSub.connect(this.turbineSubGain);
      this.turbineSubGain.connect(this.master);
      this.turbineSub.start();
      this.airBuffer = this.ctx.createBuffer(
        1,
        Math.ceil(this.ctx.sampleRate * 0.25),
        this.ctx.sampleRate,
      );
      const air = this.airBuffer.getChannelData(0);
      for (let i = 0; i < air.length; i++)
        air[i] = (Math.random() * 2 - 1) * (1 - i / air.length) ** 2;
      this.engine = this.ctx.createOscillator();
      this.engine.type = "sawtooth";
      this.engine.frequency.value = 45;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 130;
      this.engGain = this.ctx.createGain();
      this.engGain.gain.value = 0.06;
      this.engine.connect(filter);
      filter.connect(this.engGain);
      this.engGain.connect(this.master);
      this.engine.start();
      // 1989 Batmobile turbine: high-pitched whine layered over the low rumble
      // The Batmobile's jet turbine has a distinctive scream at high RPM
      this.turbineWhine = this.ctx.createOscillator();
      this.turbineWhine.type = "sine";
      this.turbineWhine.frequency.value = 220;
      this.turbineWhineGain = this.ctx.createGain();
      this.turbineWhineGain.gain.value = 0;
      this.turbineWhine.connect(this.turbineWhineGain);
      this.turbineWhineGain.connect(this.master);
      this.turbineWhine.start();
      // Compressor rumble: the turbine's low-frequency vibration
      this.turbineRumble = this.ctx.createOscillator();
      this.turbineRumble.type = "sine";
      this.turbineRumble.frequency.value = 28;
      this.turbineRumbleGain = this.ctx.createGain();
      this.turbineRumbleGain.gain.value = 0;
      this.turbineRumble.connect(this.turbineRumbleGain);
      this.turbineRumbleGain.connect(this.master);
      this.turbineRumble.start();
      this.next = this.ctx.currentTime;
    }
    this.ctx.resume();
  }
  mix() {
    if (this.ctx)
      this.master.gain.setTargetAtTime(
        this.enabled ? (this.voiceSource ? 0.08 : 0.26) : 0,
        this.ctx.currentTime,
        0.12,
      );
  }
  mute(v) {
    this.enabled = !v;
    if (v) this.stopVoice();
    this.mix();
  }
  loadVoice(id) {
    if (!this.ctx || !["alfred", "gordon", "batman", ...Object.keys(RADIO_LINES)].includes(id))
      return Promise.resolve(null);
    return (this.voiceBuffers[id] ||= fetch(new URL(`./voices/${id}.mp3`, document.baseURI))
      .then((r) => {
        if (!r.ok) throw new Error("Voice unavailable");
        return r.arrayBuffer();
      })
      .then((data) => this.ctx.decodeAudioData(data))
      .catch(() => null));
  }
  preloadVoices() {
    return Promise.all(["alfred", "gordon", "batman"].map((id) => this.loadVoice(id)));
  }
  stopVoice() {
    this.voiceToken++;
    const caption = document.getElementById("radio-caption");
    if (caption) caption.hidden = true;
    if (this.voiceSource) {
      this.voiceSource.onended = null;
      this.voiceSource.stop();
      this.voiceNodes.forEach((node) => node.disconnect());
    }
    this.voiceSource = null;
    this.voiceId = null;
    this.mix();
  }
  async speak(id, onDone = null) {
    this.stopVoice();
    const token = this.voiceToken;
    if (!this.enabled) return;
    this.voiceId = id;
    const buffer = await this.loadVoice(id);
    // Skips, mute, and later lines invalidate pending downloads.
    if (!buffer || token !== this.voiceToken || !this.enabled) {
      if (token === this.voiceToken) this.voiceId = null;
      return;
    }
    const source = this.ctx.createBufferSource(),
      gain = this.ctx.createGain();
    const radio = this.ctx.createBiquadFilter();
    source.buffer = buffer;
    radio.type = "highpass";
    radio.frequency.value = 130;
    gain.gain.value = 0.85;
    source.connect(radio);
    radio.connect(gain);
    gain.connect(this.ctx.destination);
    const nodes = [source, radio, gain];
    this.voiceSource = source;
    this.voiceNodes = nodes;
    this.voiceId = id;
    source.onended = () => {
      nodes.forEach((node) => node.disconnect());
      if (this.voiceSource === source) {
        this.voiceSource = null;
        this.voiceId = null;
        this.lastRadioEnd = performance.now();
        this.mix();
        const caption = document.getElementById("radio-caption");
        if (caption) caption.hidden = true;
        if (token === this.voiceToken) onDone?.();
      }
    };
    if (RADIO_LINES[id]) {
      let caption = document.getElementById("radio-caption");
      if (!caption) {
        caption = document.createElement("div");
        caption.id = "radio-caption";
        caption.setAttribute("aria-live", "polite");
        document.body.append(caption);
      }
      caption.textContent = RADIO_LINES[id].join(" / ");
      caption.hidden = false;
    }
    this.mix();
    source.start();
  }
  radioMessage(text) {
    let id, reply;
    if (text.includes("The city is quiet")) id = "alfred-patrol";
    else if (text.includes("Attack source identified")) {
      id = "alfred-relays";
      reply = "batman-air";
    } else if (text.includes("Final evacuation")) {
      id = "gordon-last-wave";
      reply = "batman-air";
    } else if (text.includes("relay disabled")) id = "alfred-relay-down";
    else if (text.includes("Head north")) id = "gordon-north";
    else if (text.includes("Bring the override")) id = "gordon-approach";
    else if (text.includes("Shelter hit")) id = "gordon-hit";
    else if (text.includes("Bomber inbound")) id = "gordon-inbound";
    else if (text.includes("Take the override")) {
      id = "alfred-drive";
      reply = "batman-drive";
    } else if (text.includes("Turn left")) id = "alfred-left";
    if (!id || !this.enabled) return;
    const now = performance.now();
    this.radioTimes ||= {};
    if (now - (this.radioTimes[id] ?? -Infinity) < 15000) return;
    // Repeated raids wait for the current transmission rather than cutting it off.
    if (id === "gordon-inbound" && this.voiceId) return;
    this.radioTimes[id] = now;
    this.speak(id, reply ? () => this.speak(reply) : null);
  }
  ambientRadio(id) {
    const now = performance.now();
    this.radioSeen ||= new Set();
    if (
      !this.enabled ||
      this.voiceId ||
      this.radioSeen.has(id) ||
      now - (this.lastRadioEnd ?? 0) < 12000
    )
      return false;
    this.radioSeen.add(id);
    this.speak(id);
    return true;
  }
  tone(freq, at, len, gain = 0.1, type = "sine", melodic = false) {
    const o = this.ctx.createOscillator(),
      g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g);
    g.connect(melodic === "drive" ? this.driveScore : melodic ? this.flightScore : this.master);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
    o.start(at);
    o.stop(at + len + 0.1);
  }
  update(speed, playing) {
    if (!this.ctx) return;
    this.engine.frequency.setTargetAtTime(30 + speed * 0.65, this.ctx.currentTime, 0.2);
    this.engGain.gain.setTargetAtTime(
      playing ? (this.driving ? 0.03 : 0.055) : 0.008,
      this.ctx.currentTime,
      0.3,
    );
    // Batmobile turbine whine: pitches with speed, audible above 20
    if (this.turbineWhine) {
      this.turbineWhine.frequency.setTargetAtTime(
        180 + speed * 3.5, this.ctx.currentTime, 0.2
      );
      this.turbineWhineGain.gain.setTargetAtTime(
        this.driving && playing ? Math.max(0, (speed - 15) / 100) * 0.015 : 0,
        this.ctx.currentTime, 0.3
      );
    }
    // Turbine rumble: low-frequency vibration, always present when driving
    if (this.turbineRumble) {
      this.turbineRumble.frequency.setTargetAtTime(
        25 + speed * 0.3, this.ctx.currentTime, 0.2
      );
      this.turbineRumbleGain.gain.setTargetAtTime(
        this.driving && playing ? 0.02 : 0,
        this.ctx.currentTime, 0.3
      );
    }
    const now = this.ctx.currentTime;
    if (this.driving && playing && now >= (this.nextDrive || 0)) {
      // Original 96 BPM minor ostinato: no downloaded music or additional payload.
      const beat = this.driveStep || 0,
        root = [55, 65.406, 49, 58.27][Math.floor(beat / 16) % 4];
      const pulse = [1, 2, 1, 1.5, 1, 2, 1.1892, 1.5][beat % 8];
      this.tone(root * pulse, now, 0.29, 0.06, "triangle", "drive");
      this.tone(root * pulse * 4, now, 0.23, 0.055, "triangle", "drive");
      // A clear upper-register theme survives small phone speakers.
      const theme = [4, 0, 5.993, 5.34, 4.757, 0, 5.34, 3.564];
      if (beat % 2 === 0) {
        const note = theme[Math.floor(beat / 2) % theme.length];
        if (note) this.tone(root * note * 2, now, 0.54, 0.07, "triangle", "drive");
      }
      if (beat % 4 === 2) this.tone(180, now, 0.12, 0.065, "triangle", "drive");
      if (beat % 8 === 0) {
        this.tone(root * 2, now, 2.3, 0.035, "sine", "drive");
        this.tone(root * 2.9966, now, 2.3, 0.018, "triangle", "drive");
      }
      if (beat % 2 === 0) this.tone(42, now, 0.19, 0.055, "sine", "drive");
      if (this.danger && beat % 2) this.tone(root * 4, now, 0.16, 0.035, "triangle", "drive");
      this.driveStep = beat + 1;
      this.nextDrive = now + 0.3125;
    }
    if (this.ctx.currentTime >= this.next) {
      const notes = [73.416, 87.307, 110, 103.826, 65.406, 87.307, 98, 73.416],
        n = notes[Math.floor(this.step / 4) % 8];
      this.tone(n, this.ctx.currentTime, 3.8, 0.11, "triangle", true);
      this.tone(n * 2.002, this.ctx.currentTime, 4.4, 0.025, "sine", true);
      if (this.step % 2 === 0) this.tone(n * 4, this.ctx.currentTime, 0.9, 0.026, "sine", true);
      this.next = this.ctx.currentTime + 0.9;
      this.step++;
    }
  }
  missionMix({
    driving = false,
    speed = 0,
    boost = false,
    remaining = Infinity,
    danger = false,
  } = {}) {
    this.driving = driving;
    this.danger = danger;
    const state = clockState(remaining),
      second = Math.ceil(remaining);
    if (!this.ctx) return;
    const now = this.ctx.currentTime,
      target = turbineTargets(speed);
    this.flightScore.gain.setTargetAtTime(driving ? 0 : 1, now, 0.6);
    this.driveScore.gain.setTargetAtTime(driving ? (danger ? 1.25 : 1) : 0, now, 0.4);
    this.turbine.frequency.setTargetAtTime(target.frequency, now, 0.25);
    this.turbineFilter.frequency.setTargetAtTime(target.cutoff, now, 0.3);
    this.turbineGain.gain.setTargetAtTime(driving ? 0.012 : 0, now, 0.1);
    // Layered turbine harmonics: sine at 2x for the whine, sub-bass at 0.5x
    this.turbineHarmonic.frequency.setTargetAtTime(target.frequency * 2, now, 0.25);
    this.turbineHarmonicGain.gain.setTargetAtTime(driving ? 0.008 : 0, now, 0.1);
    this.turbineSub.frequency.setTargetAtTime(target.frequency * 0.5, now, 0.25);
    this.turbineSubGain.gain.setTargetAtTime(driving ? 0.015 : 0, now, 0.1);
    this.melody.gain.setTargetAtTime(state === "critical" ? 0 : 1, now, 0.3);
    if (driving && boost && !this.wasBoosting) this.air(0.035, 0.65, 1700);
    if (state !== "normal" && second !== this.lastClockSecond && second > 0)
      this.air(0.012, 12, 1400);
    // Elfman-style brass stabs on danger transitions
    if (danger && !this.wasDanger) {
      this.brassStab(55, 0.8, now);
      this.timpaniRoll(0.8, 0.6, now);
    }
    this.wasDanger = danger;
    this.wasBoosting = driving && boost;
    this.lastClockSecond = second;
  }
  air(volume, rate, cutoff) {
    const source = this.ctx.createBufferSource(),
      filter = this.ctx.createBiquadFilter(),
      gain = this.ctx.createGain();
    source.buffer = this.airBuffer;
    source.playbackRate.value = rate;
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    gain.gain.value = volume;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    source.start();
  }
  shot(missile = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime,
      o = this.ctx.createOscillator(),
      g = this.ctx.createGain();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(missile ? 170 : 700, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    g.gain.setValueAtTime(0.05, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g);
    g.connect(this.master);
    o.start();
    o.stop(t + 0.22);
  }
  hit() {
    if (!this.ctx || this.ctx.currentTime < (this.nextHit || 0)) return;
    const t = this.ctx.currentTime;
    this.nextHit = t + 0.09;
    const o = this.ctx.createOscillator(),
      g = this.ctx.createGain();
    o.frequency.setValueAtTime(1050, t);
    o.frequency.exponentialRampToValueAtTime(650, t + 0.055);
    g.gain.setValueAtTime(0.025, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + 0.07);
  }
  // Filtered noise whose band sweeps from `from` to `to` Hz over `len` seconds.
  sweep(len, from, to, gain, type = "bandpass", q = 1.2, at = this.ctx.currentTime) {
    const s = this.ctx.createBufferSource(),
      f = this.ctx.createBiquadFilter(),
      g = this.ctx.createGain();
    if (!this.noiseBuffer) {
      this.noiseBuffer = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const d = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    s.buffer = this.noiseBuffer;
    s.loop = true;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + len);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + Math.min(0.06, len * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    s.connect(f);
    f.connect(g);
    g.connect(this.master);
    s.onended = () => {
      s.disconnect();
      f.disconnect();
      g.disconnect();
    };
    s.start(at);
    s.stop(at + len + 0.05);
  }
  // Pitched blip with a frequency glide; the building block for the stingers.
  glide(from, to, len, gain, type = "sine", at = this.ctx.currentTime) {
    const o = this.ctx.createOscillator(),
      g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + len);
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g);
    g.connect(this.master);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
    o.start(at);
    o.stop(at + len + 0.02);
  }
  // EMP takedown: electrical crack, a falling buzz and a body-weight thump.
  zap() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sweep(0.18, 6000, 1800, 0.22, "highpass", 0.7, t);
    this.glide(1400, 90, 0.32, 0.06, "sawtooth", t);
    this.glide(2600, 300, 0.12, 0.03, "square", t + 0.02);
    this.glide(110, 42, 0.3, 0.16, "sine", t + 0.05);
  }
  // Grapple line and the air past the cowl.
  whoosh(len = 0.8) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.glide(2400, 900, 0.14, 0.025, "triangle", t);
    this.sweep(len, 300, 1600, 0.12, "bandpass", 0.9, t + 0.05);
  }
  thud(weight = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.glide(95, 38, 0.22, 0.14 * weight, "sine", t);
    this.sweep(0.12, 900, 200, 0.07 * weight, "lowpass", 0.7, t);
  }
  // Spotted: a hard low hit with a dissonant cluster on top.
  alarm() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.glide(70, 48, 0.9, 0.2, "sine", t);
    for (const f of [311, 330, 466]) this.glide(f, f * 0.94, 0.7, 0.035, "sawtooth", t);
    this.sweep(0.5, 3000, 400, 0.08, "lowpass", 0.7, t);
  }
  // A guard's attention snaps toward you.
  notice(urgent = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.glide(urgent ? 520 : 440, urgent ? 700 : 560, 0.18, 0.05, "triangle", t);
    this.glide(urgent ? 780 : 660, urgent ? 1040 : 830, 0.22, 0.03, "sine", t + 0.07);
  }
  explosion() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime,
      n = this.ctx.sampleRate * 0.6,
      b = this.ctx.createBuffer(1, n, this.ctx.sampleRate),
      a = b.getChannelData(0);
    for (let i = 0; i < n; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
    const s = this.ctx.createBufferSource(),
      f = this.ctx.createBiquadFilter();
    s.buffer = b;
    f.type = "lowpass";
    f.frequency.value = 650;
    s.connect(f);
    f.connect(this.master);
    s.start(t);
  }
  // Danny Elfman-style brass stab: low dissonant cluster with sharp attack
  // and quick decay — the signature sound of the 1989 Batman score.
  // Not the melody, but the instrumentation: brass stabs, timpani, strings.
  brassStab(root = 55, intensity = 1, at = this.ctx.currentTime) {
    if (!this.ctx) return;
    // Dissonant cluster: root, minor second above, tritone
    const freqs = [root, root * 1.059, root * 1.414];
    for (const f of freqs) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = "sawtooth";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.08 * intensity, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
      o.connect(g);
      g.connect(this.master);
      o.start(at);
      o.stop(at + 0.45);
    }
    // Sub-bass thump underneath
    this.glide(root * 0.5, root * 0.25, 0.5, 0.12 * intensity, "sine", at);
  }
  // Timpani roll: rapid low-frequency hits that build tension
  timpaniRoll(duration = 1.5, intensity = 1, at = this.ctx.currentTime) {
    if (!this.ctx) return;
    const hits = Math.floor(duration * 8); // 8 hits per second
    for (let i = 0; i < hits; i++) {
      const t = at + i * (duration / hits);
      const freq = 55 + (i / hits) * 22; // Rising pitch
      const vol = (0.06 + (i / hits) * 0.06) * intensity;
      this.glide(freq, freq * 0.92, 0.12, vol, "sine", t);
      // Noise component for the drum skin
      this.sweep(0.08, 200, 80, vol * 0.5, "bandpass", 2, t);
    }
  }
  // String ostinato: fast repeating pattern in lower strings
  // The driving pulse of the 1989 score
  stringOstinato(root = 110, bpm = 120, bars = 2, at = this.ctx.currentTime) {
    if (!this.ctx) return;
    const beatLen = 60 / bpm;
    const totalBeats = bars * 4;
    // Pattern: root, root, fifth, root, minor sixth, fifth, root, root
    const pattern = [1, 1, 1.5, 1, 1.6, 1.5, 1, 1];
    for (let i = 0; i < totalBeats; i++) {
      const t = at + i * beatLen;
      const mult = pattern[i % pattern.length];
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = "sawtooth";
      o.frequency.value = root * mult;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.03, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + beatLen * 0.8);
      o.connect(g);
      g.connect(this.master);
      o.start(t);
      o.stop(t + beatLen);
    }
  }
  // Cave drip: a single water drop hitting an underground pool — short
  // high-to-low pitch sweep with a tiny splash tail.
  caveDrip(at = this.ctx.currentTime) {
    if (!this.ctx) return;
    // Water drop: quick pitch sweep down
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(1800 + Math.random() * 600, at);
    o.frequency.exponentialRampToValueAtTime(400, at + 0.08);
    g.gain.setValueAtTime(0.015, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
    o.connect(g);
    g.connect(this.master);
    o.start(at);
    o.stop(at + 0.15);
    // Splash tail: brief noise burst
    this.sweep(0.06, 3000, 800, 0.008, "bandpass", 3, at + 0.04);
  }
}
