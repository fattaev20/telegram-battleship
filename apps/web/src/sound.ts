// Game sound effects, synthesized with Web Audio: nothing to download, works offline.
// Muted state is remembered on the device.

type Ctx = AudioContext;
let ctx: Ctx | null = null;
let noise: AudioBuffer | null = null;
let muted = localStorage.getItem('muted') === '1';

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  localStorage.setItem('muted', m ? '1' : '0');
}

function audio(): Ctx | null {
  if (muted) return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    loadSamples(ctx);
    return ctx;
  } catch {
    return null;
  }
}

// Recorded CC0 sounds (see public/sfx/CREDITS.md); synth versions play until they load.
type Sample = 'fire' | 'miss' | 'hit' | 'sunk' | 'cheer';
const SAMPLES: Sample[] = ['fire', 'miss', 'hit', 'sunk', 'cheer'];
const buffers: Partial<Record<Sample, AudioBuffer>> = {};
let loading = false;

function loadSamples(c: Ctx) {
  if (loading) return;
  loading = true;
  for (const n of SAMPLES)
    fetch(`/sfx/${n}.mp3`)
      .then((r) => r.arrayBuffer())
      .then((b) => c.decodeAudioData(b))
      .then((buf) => (buffers[n] = buf))
      .catch(() => {});
}

/** Plays a recorded sound; false if it isn't loaded yet. */
function sample(c: Ctx, n: Sample, vol = 1, at = 0): boolean {
  const buf = buffers[n];
  if (!buf) return false;
  const src = c.createBufferSource();
  src.buffer = buf;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(g).connect(out(c));
  src.start(c.currentTime + at);
  return true;
}

/** iOS only lets audio start from a tap: unlock on the first one, and fetch the recordings. */
export function unlockAudio() {
  const once = () => {
    const c = audio();
    if (c) loadSamples(c);
    window.removeEventListener('pointerdown', once);
  };
  window.addEventListener('pointerdown', once);
}

let bus: AudioNode | null = null;

/** Master output with a short stone-hall reverb, so everything sounds like it's in one place. */
function out(c: Ctx): AudioNode {
  if (bus) return bus;
  const dry = c.createGain();
  dry.gain.value = 0.85;
  const verb = c.createConvolver();
  const len = Math.floor(c.sampleRate * 1.6);
  const ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  verb.buffer = ir;
  const wet = c.createGain();
  wet.gain.value = 0.22;
  // Limiter so stacked blasts never clip.
  const master = c.createGain();
  master.gain.value = 0.7;
  const limit = c.createDynamicsCompressor();
  limit.threshold.value = -10;
  limit.knee.value = 6;
  limit.ratio.value = 12;
  limit.attack.value = 0.003;
  limit.release.value = 0.2;
  master.connect(limit).connect(c.destination);
  const input = c.createGain();
  input.connect(dry).connect(master);
  input.connect(verb).connect(wet).connect(master);
  bus = input;
  return bus;
}

function whiteNoise(c: Ctx): AudioBuffer {
  if (noise) return noise;
  const len = c.sampleRate * 1.5;
  noise = c.createBuffer(1, len, c.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}

/** Filtered noise burst: splashes, explosions, whooshes. */
function burst(
  c: Ctx,
  { at = 0, dur, vol, type, from, to, q = 1 }: { at?: number; dur: number; vol: number; type: BiquadFilterType; from: number; to: number; q?: number },
) {
  const t = c.currentTime + at;
  const src = c.createBufferSource();
  src.buffer = whiteNoise(c);
  const f = c.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out(c));
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

/** Pitched tone with a quick envelope. */
function tone(
  c: Ctx,
  { at = 0, dur, vol, freq, to, type = 'sine' }: { at?: number; dur: number; vol: number; freq: number; to?: number; type?: OscillatorType },
) {
  const t = c.currentTime + at;
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out(c));
  o.start(t);
  o.stop(t + dur + 0.05);
}

/** Ship's bell: inharmonic partials with a long ring. */
function bell(c: Ctx, freq: number, at = 0, vol = 0.16, dur = 1.6) {
  [1, 2.76, 5.4, 8.93].forEach((r, i) => tone(c, { at, dur: dur / (1 + i * 0.6), vol: vol / (1 + i * 1.5), freq: freq * r }));
}

/** Natural trumpet / horn note: buzzy saw through a warm filter. */
function horn(c: Ctx, freq: number, at: number, dur: number, vol = 0.12) {
  const t = c.currentTime + at;
  const o = c.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(freq * 0.97, t);
  o.frequency.exponentialRampToValueAtTime(freq, t + 0.05);
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(600, t);
  f.frequency.linearRampToValueAtTime(freq * 4, t + 0.06);
  f.frequency.linearRampToValueAtTime(freq * 2.5, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.04);
  g.gain.setValueAtTime(vol, t + dur - 0.08);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(out(c));
  o.start(t);
  o.stop(t + dur + 0.05);
}

/** Plucked lute string. */
function lute(c: Ctx, freq: number, at: number, dur = 0.9, vol = 0.14) {
  tone(c, { at, dur, vol, freq, type: 'triangle' });
  tone(c, { at, dur: dur * 0.4, vol: vol * 0.4, freq: freq * 2, type: 'sine' });
  burst(c, { at, dur: 0.03, vol: vol * 0.6, type: 'highpass', from: 3000, to: 2000 });
}

/** War drum hit. */
function drum(c: Ctx, at: number, vol = 0.5) {
  tone(c, { at, dur: 0.35, vol, freq: 95, to: 50 });
  burst(c, { at, dur: 0.12, vol: vol * 0.4, type: 'lowpass', from: 900, to: 200 });
}

/** Wood creak: slow wobbling saw through a narrow band. */
function creak(c: Ctx, at: number, dur: number, freq = 140, vol = 0.08) {
  const t = c.currentTime + at;
  const o = c.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(freq, t);
  o.frequency.linearRampToValueAtTime(freq * 0.7, t + dur);
  const lfo = c.createOscillator();
  lfo.frequency.value = 23;
  const lg = c.createGain();
  lg.gain.value = freq * 0.15;
  lfo.connect(lg).connect(o.frequency);
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = 700;
  f.Q.value = 4;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(out(c));
  o.start(t);
  lfo.start(t);
  o.stop(t + dur + 0.05);
  lfo.stop(t + dur + 0.05);
}

export const sfx = {
  /** Black-powder cannon: sharp crack, deep boom, rolling smoke rumble. */
  fire() {
    const c = audio();
    if (!c || sample(c, 'fire', 0.8)) return;
    burst(c, { dur: 0.06, vol: 0.5, type: 'highpass', from: 2500, to: 1200 });
    tone(c, { dur: 0.45, vol: 0.8, freq: 75, to: 32 });
    burst(c, { dur: 1.1, vol: 0.45, type: 'lowpass', from: 700, to: 50 });
  },
  /** Cannonball plunges into the sea. */
  miss() {
    const c = audio();
    if (!c || sample(c, 'miss', 1)) return;
    tone(c, { dur: 0.1, vol: 0.2, freq: 600, to: 180 });
    burst(c, { at: 0.03, dur: 0.6, vol: 0.32, type: 'bandpass', from: 1400, to: 350, q: 0.7 });
    burst(c, { at: 0.18, dur: 0.5, vol: 0.12, type: 'highpass', from: 4000, to: 2500 });
  },
  /** Ball smashes timber: thud plus splintering crackle. */
  hit() {
    const c = audio();
    if (!c || sample(c, 'hit', 0.8)) return;
    tone(c, { dur: 0.3, vol: 0.7, freq: 120, to: 45 });
    for (let i = 0; i < 6; i++) burst(c, { at: i * 0.035 + Math.random() * 0.02, dur: 0.06, vol: 0.35, type: 'bandpass', from: 2200 + Math.random() * 1500, to: 900, q: 2 });
    burst(c, { at: 0.05, dur: 0.7, vol: 0.3, type: 'lowpass', from: 1200, to: 90 });
  },
  /** Ship goes down: blast, groaning hull, water rushing in, a tolling bell. */
  sunk() {
    const c = audio();
    if (!c) return;
    if (sample(c, 'sunk', 0.9)) {
      bell(c, 196, 0.8, 0.08, 2.2);
      return;
    }
    tone(c, { dur: 0.6, vol: 0.85, freq: 80, to: 28 });
    burst(c, { dur: 1.0, vol: 0.5, type: 'lowpass', from: 1800, to: 70 });
    creak(c, 0.3, 1.4, 120, 0.1);
    burst(c, { at: 0.6, dur: 1.2, vol: 0.22, type: 'bandpass', from: 900, to: 250, q: 0.6 });
    bell(c, 196, 0.5, 0.12, 2.2);
  },
  /** Your turn: a soft, low two-note lute pluck. Gentle, not a ring. */
  turn() {
    const c = audio();
    if (!c) return;
    lute(c, 294, 0, 0.5, 0.07);
    lute(c, 392, 0.12, 0.6, 0.06);
  },
  /** Wooden tock in the last seconds. */
  tick() {
    const c = audio();
    if (!c) return;
    tone(c, { dur: 0.07, vol: 0.18, freq: 420, to: 300, type: 'triangle' });
    burst(c, { dur: 0.03, vol: 0.12, type: 'bandpass', from: 1800, to: 1500, q: 3 });
  },
  /** Brass fanfare with war drums. */
  win() {
    const c = audio();
    if (!c) return;
    sample(c, 'cheer', 0.35, 0.5);
    const n = [392, 523, 659, 784];
    horn(c, n[0], 0, 0.18);
    horn(c, n[0], 0.2, 0.18);
    horn(c, n[1], 0.4, 0.3);
    horn(c, n[2], 0.72, 0.3);
    horn(c, n[3], 1.04, 0.9, 0.14);
    horn(c, n[1], 1.04, 0.9, 0.08);
    [0, 0.4, 0.72, 1.04].forEach((t) => drum(c, t, 0.4));
  },
  /** Mournful lute in a minor mode and a low bell. */
  lose() {
    const c = audio();
    if (!c) return;
    [440, 392, 349, 330, 294].forEach((f, i) => lute(c, f, i * 0.22, i === 4 ? 1.4 : 0.6));
    bell(c, 147, 1.0, 0.12, 2.4);
  },
};
