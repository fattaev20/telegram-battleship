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
    return ctx;
  } catch {
    return null;
  }
}

/** iOS only lets audio start from a tap: unlock on the first one. */
export function unlockAudio() {
  const once = () => {
    audio();
    window.removeEventListener('pointerdown', once);
  };
  window.addEventListener('pointerdown', once);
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
  src.connect(f).connect(g).connect(c.destination);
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
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export const sfx = {
  /** Cannon shot leaving. */
  fire() {
    const c = audio();
    if (!c) return;
    tone(c, { dur: 0.18, vol: 0.5, freq: 140, to: 45, type: 'triangle' });
    burst(c, { dur: 0.2, vol: 0.35, type: 'lowpass', from: 2500, to: 300 });
  },
  /** Shot falls in the water. */
  miss() {
    const c = audio();
    if (!c) return;
    burst(c, { dur: 0.45, vol: 0.3, type: 'bandpass', from: 1800, to: 500, q: 0.8 });
    tone(c, { at: 0.02, dur: 0.12, vol: 0.12, freq: 900, to: 300 });
  },
  /** Shot hits a ship. */
  hit() {
    const c = audio();
    if (!c) return;
    tone(c, { dur: 0.35, vol: 0.7, freq: 110, to: 35, type: 'sine' });
    burst(c, { dur: 0.5, vol: 0.55, type: 'lowpass', from: 1600, to: 120 });
  },
  /** Ship goes down: bigger blast and a sinking groan. */
  sunk() {
    const c = audio();
    if (!c) return;
    tone(c, { dur: 0.5, vol: 0.8, freq: 90, to: 28 });
    burst(c, { dur: 0.9, vol: 0.6, type: 'lowpass', from: 2200, to: 80 });
    burst(c, { at: 0.25, dur: 0.6, vol: 0.35, type: 'lowpass', from: 900, to: 60 });
    tone(c, { at: 0.35, dur: 0.9, vol: 0.12, freq: 220, to: 70, type: 'sawtooth' });
  },
  /** It's your turn. */
  turn() {
    const c = audio();
    if (!c) return;
    tone(c, { dur: 0.12, vol: 0.18, freq: 880 });
    tone(c, { at: 0.1, dur: 0.2, vol: 0.18, freq: 1320 });
  },
  /** Last seconds of your turn. */
  tick() {
    const c = audio();
    if (!c) return;
    tone(c, { dur: 0.05, vol: 0.1, freq: 1500, type: 'square' });
  },
  win() {
    const c = audio();
    if (!c) return;
    [523, 659, 784, 1047].forEach((f, i) => tone(c, { at: i * 0.12, dur: i === 3 ? 0.6 : 0.16, vol: 0.2, freq: f, type: 'triangle' }));
  },
  lose() {
    const c = audio();
    if (!c) return;
    [392, 330, 262].forEach((f, i) => tone(c, { at: i * 0.2, dur: i === 2 ? 0.7 : 0.22, vol: 0.18, freq: f, type: 'triangle' }));
  },
};
