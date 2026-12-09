// Schreierkennung per KI (YAMNet, Google, läuft komplett im Browser)
// mit einer einfachen Ersatz-Erkennung (Tonhöhe), falls das Modell nicht lädt.

/* global tf */

// YAMNet-Klassen: 19 „Crying, sobbing“, 20 „Baby cry, infant cry“, 21 „Whimper“, 22 „Wail, moan“
const CRY = 20, SOB = 19, WHIMPER = 21, WAIL = 22;

let model = null;
let loading = null;
export let classifierName = 'Tonhöhe';

export function loadClassifier() {
  if (loading) return loading;
  loading = (async () => {
    if (!window.tf) throw new Error('TensorFlow nicht geladen');
    try {
      await tf.setBackend('webgl');
    } catch {
      await tf.setBackend('cpu');
    }
    await tf.ready();
    model = await tf.loadGraphModel('models/yamnet/model.json');
    // Aufwärmen
    const out = model.predict(tf.zeros([15600]));
    (Array.isArray(out) ? out : [out]).forEach((t) => t.dispose());
    classifierName = 'KI (YAMNet)';
    return true;
  })().catch((err) => {
    console.warn('KI-Modell nicht verfügbar, nutze Tonhöhen-Erkennung:', err);
    model = null;
    return false;
  });
  return loading;
}

// Liefert eine Wahrscheinlichkeit 0…1, dass gerade ein Baby schreit.
// samples: Float32Array mit 16 kHz, ca. 1 Sekunde
export async function cryScore(samples) {
  if (model) {
    const mean = tf.tidy(() => {
      const out = model.predict(tf.tensor1d(samples));
      const scores = Array.isArray(out) ? out[0] : out;
      return scores.mean(0);
    });
    const p = await mean.data();
    mean.dispose();
    return Math.min(1, p[CRY] + 0.7 * p[SOB] + 0.4 * p[WHIMPER] + 0.3 * p[WAIL]);
  }
  return pitchScore(samples);
}

// Ersatz: Babyschreien hat eine hohe, klare Grundfrequenz (ca. 250–800 Hz),
// Erwachsenenstimmen liegen meist tiefer, Geräusche haben gar keine.
function pitchScore(x) {
  const N = 512, hop = 256, minLag = 20, maxLag = 64; // 800 Hz … 250 Hz bei 16 kHz
  let frames = 0, voiced = 0;
  for (let s = 0; s + N + maxLag <= x.length; s += hop) {
    let e = 0;
    for (let i = 0; i < N; i++) e += x[s + i] * x[s + i];
    if (e / N < 1e-6) continue;
    frames++;
    let best = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0, e2 = 0;
      for (let i = 0; i < N; i++) {
        num += x[s + i] * x[s + i + lag];
        e2 += x[s + i + lag] * x[s + i + lag];
      }
      const r = num / Math.sqrt(e * e2 + 1e-12);
      if (r > best) best = r;
    }
    if (best > 0.6) voiced++;
  }
  return frames ? voiced / frames : 0;
}
