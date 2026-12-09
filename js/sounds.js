// Töne: Alarmklänge (Klassisch, Glocke, Muh), Vibration und Einschlafgeräusche.
// Alles wird im Browser erzeugt – keine Tondateien nötig.

let ctx = null;

export function getCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  return ctx;
}

// Muss aus einem Tipp/Klick heraus aufgerufen werden (Vorgabe von iOS).
export async function unlockAudio(sessionType) {
  try {
    // iOS 17+: „playback“ klingelt auch bei Stummschalter, „play-and-record“ für Mikrofon.
    if (sessionType && navigator.audioSession) navigator.audioSession.type = sessionType;
  } catch {}
  const c = getCtx();
  if (c.state !== 'running') await c.resume().catch(() => {});
  const buf = c.createBuffer(1, 1, 22050);
  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(c.destination);
  src.start();
  return c;
}

export const canVibrate = typeof navigator.vibrate === 'function';

export function vibrate(pattern) {
  if (canVibrate) navigator.vibrate(pattern);
}

// ---------- Alarmklänge ----------

function tone(c, out, { freq, start, dur, type = 'sine', vol = 1, glideTo = null }) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, start);
  if (glideTo) o.frequency.linearRampToValueAtTime(glideTo, start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(vol, start + 0.02);
  g.gain.setValueAtTime(vol, start + dur - 0.04);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(out);
  o.start(start);
  o.stop(start + dur + 0.05);
}

function classic(c, out, t) {
  for (let i = 0; i < 3; i++) tone(c, out, { freq: 880, start: t + i * 0.25, dur: 0.15, type: 'square', vol: 0.5 });
  for (let i = 0; i < 3; i++) tone(c, out, { freq: 1175, start: t + 0.9 + i * 0.25, dur: 0.15, type: 'square', vol: 0.5 });
  return 1.6;
}

function bell(c, out, t) {
  [0, 0.7].forEach((off) => {
    [[660, 1], [1320, 0.5], [1980, 0.25]].forEach(([f, v]) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(v, t + off);
      g.gain.exponentialRampToValueAtTime(0.0001, t + off + 1.2);
      o.connect(g).connect(out);
      o.start(t + off);
      o.stop(t + off + 1.25);
    });
  });
  return 1.9;
}

function moo(c, out, t) {
  // Kuh-„Muuuh“: tiefer Sägezahn mit Vibrato, durch einen wandernden Filter („mmm“ → „uuh“)
  const dur = 1.6;
  const o = c.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(125, t);
  o.frequency.linearRampToValueAtTime(150, t + 0.35);
  o.frequency.linearRampToValueAtTime(105, t + dur);
  const lfo = c.createOscillator();
  const lfoGain = c.createGain();
  lfo.frequency.value = 5.5;
  lfoGain.gain.value = 4;
  lfo.connect(lfoGain).connect(o.frequency);
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.Q.value = 6;
  f.frequency.setValueAtTime(300, t);
  f.frequency.linearRampToValueAtTime(900, t + 0.45);
  f.frequency.linearRampToValueAtTime(500, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.9, t + 0.25);
  g.gain.setValueAtTime(0.9, t + dur - 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(out);
  o.start(t);
  lfo.start(t);
  o.stop(t + dur + 0.05);
  lfo.stop(t + dur + 0.05);
  return dur + 0.2;
}

const SOUNDS = { classic, bell, moo };

export function playSound(name, volume = 1) {
  const c = getCtx();
  const out = c.createGain();
  out.gain.value = volume;
  out.connect(c.destination);
  const dur = (SOUNDS[name] || classic)(c, out, c.currentTime + 0.05);
  setTimeout(() => out.disconnect(), (dur + 0.5) * 1000);
  return dur;
}

// ---------- Einschlafgeräusche ----------

let noise = null; // { src, gain, timer }

function makeNoiseBuffer(c, type) {
  const len = c.sampleRate * 4;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (type === 'pink') {
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    } else if (type === 'brown') {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else {
      d[i] = w * 0.5;
    }
  }
  // weicher Übergang am Schleifenende
  const fade = Math.floor(c.sampleRate * 0.05);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    d[len - fade + i] = d[len - fade + i] * (1 - k) + d[i] * k;
  }
  return buf;
}

export function isNoisePlaying() {
  return !!noise;
}

export function startNoise(type, volume, timerMin, onEnd) {
  stopNoise();
  const c = getCtx();
  const src = c.createBufferSource();
  src.buffer = makeNoiseBuffer(c, type);
  src.loop = true;
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, c.currentTime);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), c.currentTime + 3);
  src.connect(gain).connect(c.destination);
  src.start();
  noise = { src, gain, timer: null, onEnd };
  if (timerMin > 0) noise.timer = setTimeout(() => stopNoise(true), timerMin * 60e3);
}

export function stopNoise(fadeOut = false) {
  if (!noise) return;
  const { src, gain, timer, onEnd } = noise;
  noise = null;
  clearTimeout(timer);
  const c = getCtx();
  const fade = fadeOut ? 20 : 0.3;
  gain.gain.cancelScheduledValues(c.currentTime);
  gain.gain.setValueAtTime(gain.gain.value, c.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + fade);
  src.stop(c.currentTime + fade + 0.1);
  onEnd && onEnd();
}
