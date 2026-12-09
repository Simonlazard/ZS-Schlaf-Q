// Lauscht am Mikrofon: misst die Lautstärke, lernt das Grundrauschen
// und entscheidet zusammen mit der Schreierkennung, ob das Baby schreit.

import { getCtx } from './sounds.js';
import { cryScore, loadClassifier } from './classifier.js';

const TARGET_RATE = 16000;
const CLASSIFY_SAMPLES = 15600; // 0,975 s – Fenstergröße von YAMNet

export class Detector {
  constructor(opts) {
    this.opts = opts; // Funktion () => { mode, sensitivity, minCrySeconds }
    this.baseline = null;
    this.calibrating = false;
    this.calSamples = [];
    this.history = [];       // { t, db, loud }
    this.scores = [];        // { t, score }
    this.suppressUntil = 0;
    this.lastDb = -100;
    this.lastScore = 0;
    this.busy = false;
    this.lastClassify = 0;
    this.listeners = [];
  }

  onUpdate(fn) {
    this.listeners.push(fn);
  }

  async start(stream) {
    const c = getCtx();
    this.rate = c.sampleRate;
    this.ring = new Float32Array(Math.ceil(this.rate * 1.1));
    this.ringPos = 0;
    this.source = c.createMediaStreamSource(stream);
    this.proc = c.createScriptProcessor(4096, 1, 1);
    this.proc.onaudioprocess = (e) => this.process(e.inputBuffer.getChannelData(0));
    // stummer Ausgang – nötig, damit der Prozessor läuft
    this.mute = c.createGain();
    this.mute.gain.value = 0;
    this.source.connect(this.proc);
    this.proc.connect(this.mute).connect(c.destination);
    loadClassifier();
  }

  stop() {
    try {
      this.source.disconnect();
      this.proc.disconnect();
      this.mute.disconnect();
    } catch {}
    this.proc && (this.proc.onaudioprocess = null);
  }

  calibrate(seconds = 10) {
    this.calibrating = true;
    this.calSamples = [];
    this.calUntil = Date.now() + seconds * 1000;
  }

  // Erkennung kurz aussetzen (z. B. während Eltern über Gegensprechen reden)
  suppress(ms) {
    this.suppressUntil = Math.max(this.suppressUntil, Date.now() + ms);
  }

  get margin() {
    // Empfindlichkeit 1 → 24 dB über Grundrauschen, 10 → 6 dB
    return 26 - this.opts().sensitivity * 2;
  }

  process(buf) {
    // Ringpuffer für die Schreierkennung
    for (let i = 0; i < buf.length; i++) {
      this.ring[this.ringPos] = buf[i];
      this.ringPos = (this.ringPos + 1) % this.ring.length;
    }
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const db = 10 * Math.log10(sum / buf.length + 1e-12);
    this.lastDb = db;
    const now = Date.now();

    if (this.calibrating) {
      this.calSamples.push(db);
      if (now >= this.calUntil) {
        const sorted = [...this.calSamples].sort((a, b) => a - b);
        this.baseline = sorted[Math.floor(sorted.length / 2)] ?? db;
        this.calibrating = false;
      }
    } else if (this.baseline === null) {
      this.baseline = db;
    }

    const base = this.baseline ?? db;
    const suppressed = now < this.suppressUntil;
    const loud = !this.calibrating && !suppressed && db > base + this.margin && db > -70;

    // Grundrauschen langsam nachführen (nach unten schneller als nach oben)
    if (!this.calibrating && this.baseline !== null && !loud) {
      const k = db < this.baseline ? 0.02 : 0.003;
      this.baseline += (db - this.baseline) * k;
    }

    this.history.push({ t: now, db, loud });
    const keep = now - 65e3;
    while (this.history.length && this.history[0].t < keep) this.history.shift();
    while (this.scores.length && this.scores[0].t < keep) this.scores.shift();

    // Schreierkennung nur, wenn es gerade laut ist (spart Akku)
    const recentLoud = this.history.some((h) => h.loud && h.t > now - 1200);
    if (recentLoud && this.opts().mode === 'combined' && !this.busy && now - this.lastClassify > 450) {
      this.classify(now);
    }

    const state = this.evaluate(now);
    this.listeners.forEach((fn) => fn(state));
  }

  async classify(now) {
    this.busy = true;
    this.lastClassify = now;
    try {
      const samples = this.resampled();
      const score = await cryScore(samples);
      this.lastScore = score;
      this.scores.push({ t: Date.now(), score });
    } catch (err) {
      console.warn(err);
    }
    this.busy = false;
  }

  // Letzte ~1 s auf 16 kHz umrechnen (lineare Interpolation)
  resampled() {
    const need = Math.ceil(CLASSIFY_SAMPLES * this.rate / TARGET_RATE);
    const src = new Float32Array(need);
    const len = this.ring.length;
    let start = (this.ringPos - need + len) % len;
    for (let i = 0; i < need; i++) src[i] = this.ring[(start + i) % len];
    const out = new Float32Array(CLASSIFY_SAMPLES);
    const ratio = this.rate / TARGET_RATE;
    for (let i = 0; i < CLASSIFY_SAMPLES; i++) {
      const p = i * ratio;
      const j = Math.floor(p);
      const f = p - j;
      out[i] = src[j] * (1 - f) + (src[Math.min(j + 1, need - 1)] || 0) * f;
    }
    return out;
  }

  evaluate(now) {
    const o = this.opts();
    const windowMs = o.minCrySeconds * 1000;
    const win = this.history.filter((h) => h.t > now - windowMs);
    const loudShare = win.length ? win.filter((h) => h.loud).length / win.length : 0;
    // Schreien hat Atempausen – deshalb reicht die Hälfte der Zeit „laut“
    const volumeHit = win.length > 3 && (now - this.history[0].t) >= windowMs * 0.9 && loudShare >= 0.5;

    let cryHit = true;
    let cryShare = 0;
    if (o.mode === 'combined') {
      const threshold = 0.42 - o.sensitivity * 0.025; // 6 → 0,27
      const sc = this.scores.filter((s) => s.t > now - windowMs);
      cryShare = sc.length ? sc.filter((s) => s.score >= threshold).length / sc.length : 0;
      cryHit = sc.length >= 2 && cryShare >= 0.4;
    }

    return {
      db: this.lastDb,
      baseline: this.baseline,
      margin: this.margin,
      calibrating: this.calibrating,
      loud: win.length ? win[win.length - 1].loud : false,
      loudShare,
      cryScore: this.lastScore,
      cryShare,
      crying: volumeHit && cryHit,
    };
  }
}
