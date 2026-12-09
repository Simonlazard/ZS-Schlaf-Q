// ZS-Schlaf-Q – Steuerung: Navigation, Einstellungen, Start der Stationen.

import { settings, setSetting } from './storage.js';
import { $, el, toast } from './ui.js';
import { canVibrate, unlockAudio, playSound, isNoisePlaying } from './sounds.js';
import * as baby from './baby.js';
import * as parent from './parent.js';
import { renderLog, initLogUi } from './log.js';

export const APP_VERSION = '0.1.0';

// ---------- Navigation ----------

function show(screen) {
  document.querySelectorAll('.screen').forEach((s) => (s.hidden = s.id !== 'screen-' + screen));
  document.querySelectorAll('nav [data-go]').forEach((b) => b.classList.toggle('active', b.dataset.go === screen));
  if (screen === 'log') renderLog();
  if (screen === 'settings') renderSettings();
  if (screen === 'baby') baby.render();
  if (screen === 'parent') parent.render();
  window.scrollTo(0, 0);
}

function home() {
  if (baby.isBabyRunning()) return show('baby');
  if (parent.isParentRunning()) return show('parent');
  show('home');
}

// ---------- Einstellungen ----------

const opt = (pairs) => pairs.map(([value, label]) => ({ value, label }));

const SCHEMA = [
  { section: '🛏️ Baby-Station (neben dem Baby)' },
  { key: 'roomName', label: 'Name des Zimmers', type: 'text' },
  { key: 'detectMode', label: 'Schreierkennung', type: 'select', options: opt([['combined', 'Lautstärke + KI (empfohlen)'], ['volume', 'Nur Lautstärke']]) },
  { key: 'sensitivity', label: 'Empfindlichkeit', type: 'range', min: 1, max: 10, step: 1, fmt: (v) => `${v} von 10` },
  { key: 'minCrySeconds', label: 'Kurzes Quengeln ignorieren', type: 'range', min: 2, max: 30, step: 1, fmt: (v) => `Alarm erst nach ${v} s` },
  { key: 'startDelayMin', label: 'Startverzögerung (Zimmer verlassen)', type: 'range', min: 0, max: 10, step: 1, fmt: (v) => (v == 0 ? 'aus' : `${v} min`) },
  { key: 'pauseMin', label: 'Ruhezeit nach „Ich kümmere mich“', type: 'range', min: 1, max: 30, step: 1, fmt: (v) => `${v} min` },
  { key: 'screen', label: 'Bildschirm im Dunkel-Modus', type: 'select', options: opt([['black', 'Ganz schwarz'], ['nightlight', 'Warmes Nachtlicht']]) },
  { key: 'noiseType', label: 'Einschlafgeräusch', type: 'select', options: opt([['white', 'Weißes Rauschen'], ['pink', 'Rosa Rauschen (weicher)'], ['brown', 'Braunes Rauschen (tief, wie Meer)']]) },
  { key: 'noiseVolume', label: 'Lautstärke Einschlafgeräusch', type: 'range', min: 0.05, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)} %` },
  { key: 'noiseTimerMin', label: 'Einschlafgeräusch ausschalten nach', type: 'select', options: opt([['15', '15 min'], ['30', '30 min'], ['60', '60 min'], ['0', 'nie']]) },

  { section: '📱 Eltern-Station (Handy)' },
  { key: 'deviceName', label: 'Name dieses Geräts (z. B. Papa)', type: 'text' },
  { key: 'alarmMode', label: 'Alarm', type: 'select', options: opt([['both', 'Klingeln + Vibrieren'], ['sound', 'Nur klingeln'], ['vibrate', 'Nur vibrieren']]) },
  { key: 'alarmSound', label: 'Alarmton', type: 'select', options: opt([['classic', 'Klassisch (Piepen)'], ['bell', 'Glocke'], ['moo', 'Muh! 🐄']]), test: true },
  { key: 'stage1Volume', label: 'Lautstärke zu Beginn', type: 'range', min: 0.05, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)} %` },
  { key: 'escalate', label: 'Stufenalarm: nach einer Weile laut klingeln', type: 'check' },
  { key: 'escalateSeconds', label: 'Laut-Alarm nach', type: 'range', min: 10, max: 120, step: 5, fmt: (v) => `${v} s` },
  { key: 'keepScreenOn', label: 'Bildschirm anlassen (empfohlen in der Testphase)', type: 'check' },

  { section: '🌙 Allgemein' },
  { key: 'nightMode', label: 'Nachtmodus (dunkel, blendet nicht)', type: 'check' },
];

function renderSettings() {
  const form = $('#settings-form');
  const rows = SCHEMA.map((f) => {
    if (f.section) return el('h3', { class: 'set-section' }, f.section);
    const id = 'set-' + f.key;
    const v = settings[f.key];
    let input, out;
    if (f.type === 'text') {
      input = el('input', { id, type: 'text', value: v, maxlength: 30 });
      input.addEventListener('change', () => setSetting(f.key, input.value.trim() || String(v)));
    } else if (f.type === 'select') {
      input = el('select', { id }, ...f.options.map((o) => el('option', { value: o.value, selected: String(o.value) === String(v) }, o.label)));
      input.addEventListener('change', () => setSetting(f.key, input.value));
    } else if (f.type === 'range') {
      out = el('output', {}, f.fmt(v));
      input = el('input', { id, type: 'range', min: f.min, max: f.max, step: f.step, value: v });
      input.addEventListener('input', () => {
        setSetting(f.key, Number(input.value));
        out.textContent = f.fmt(input.value);
      });
    } else if (f.type === 'check') {
      input = el('input', { id, type: 'checkbox', checked: !!v });
      input.addEventListener('change', () => {
        setSetting(f.key, input.checked);
        if (f.key === 'nightMode') applyTheme();
      });
      return el('label', { class: 'set-row check', for: id }, input, el('span', {}, f.label));
    }
    const extra = f.test
      ? el('button', { type: 'button', class: 'btn small', onclick: async () => {
          await unlockAudio('playback');
          playSound(settings.alarmSound, 1);
        } }, '▶ Anhören')
      : null;
    return el('div', { class: 'set-row' }, el('label', { for: id }, f.label, out ? ' · ' : '', out), el('div', { class: 'set-input' }, input, extra));
  });
  const notes = [];
  if (!canVibrate) notes.push('ℹ️ Dieser Browser kann nicht vibrieren (z. B. Safari auf dem iPhone). Stattdessen wird geklingelt.');
  form.replaceChildren(
    ...rows,
    ...notes.map((n) => el('p', { class: 'hint' }, n)),
    el('div', { class: 'set-row' },
      el('button', { type: 'button', class: 'btn', onclick: () => {
        parent.testAlarm();
        toast('Probealarm für 15 Sekunden');
      } }, '🚨 Probealarm')),
  );
}

function applyTheme() {
  document.body.classList.toggle('night', !!settings.nightMode);
  $('meta[name="theme-color"]').content = settings.nightMode ? '#0f1226' : '#f6f1e7';
}

// ---------- Start ----------

function wire() {
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => (b.dataset.go === 'home' ? home() : show(b.dataset.go))));

  $('#choose-baby').addEventListener('click', () => {
    setSetting('role', 'baby');
    show('baby');
  });
  $('#choose-parent').addEventListener('click', () => {
    setSetting('role', 'parent');
    show('parent');
  });

  $('#btn-baby-start').addEventListener('click', async () => {
    if (parent.isParentRunning()) return toast('Auf diesem Gerät läuft schon die Eltern-Station.');
    try {
      await baby.startBaby();
      show('baby');
    } catch (err) {
      console.error(err);
    }
  });
  $('#btn-baby-stop').addEventListener('click', () => confirm('Baby-Station wirklich beenden? Die Eltern-Geräte werden getrennt.') && baby.stopBaby());
  $('#btn-baby-pair').addEventListener('click', () => baby.pairParent());
  $('#btn-noise').addEventListener('click', () => baby.setNoise(!isNoisePlaying()));
  $('#btn-dark').addEventListener('click', () => baby.setDark(true));

  // Dunkel-Modus mit Doppeltipp beenden
  let lastTap = 0;
  $('#dark').addEventListener('click', () => {
    const now = Date.now();
    if (now - lastTap < 450) baby.setDark(false);
    else {
      $('#dark').classList.add('peek');
      setTimeout(() => $('#dark').classList.remove('peek'), 3000);
    }
    lastTap = now;
  });

  $('#btn-parent-start').addEventListener('click', async () => {
    if (baby.isBabyRunning()) return toast('Auf diesem Gerät läuft schon die Baby-Station.');
    await parent.startParent();
    show('parent');
  });
  $('#btn-parent-stop').addEventListener('click', () => confirm('Eltern-Station beenden? Alle Verbindungen werden getrennt.') && parent.stopParent());
  $('#btn-parent-pair').addEventListener('click', () => parent.pairBaby());

  $('#pair-close').addEventListener('click', () => import('./ui.js').then((m) => m.closePairDialog()));

  parent.initParentUi();
  initLogUi();

  window.addEventListener('beforeunload', (e) => {
    if (baby.isBabyRunning() || parent.isParentRunning()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

function checkSupport() {
  const problems = [];
  if (!window.isSecureContext) problems.push('Die Seite muss über https geöffnet werden.');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) problems.push('Dieser Browser erlaubt keinen Mikrofon-/Kamerazugriff.');
  if (!window.RTCPeerConnection) problems.push('Dieser Browser unterstützt keine direkte Geräteverbindung (WebRTC).');
  if (problems.length) {
    $('#support').hidden = false;
    $('#support').textContent = '⚠️ ' + problems.join(' ');
  }
}

applyTheme();
wire();
checkSupport();
$('#version').textContent = 'Version ' + APP_VERSION;
show(settings.role === 'baby' ? 'baby' : settings.role === 'parent' ? 'parent' : 'home');

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service Worker', err));
}
