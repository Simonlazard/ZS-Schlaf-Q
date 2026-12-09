// Gemeinsame Oberflächen-Bausteine: Hinweise, Bildschirm wach halten, Kopplungsdialog.

import { drawQr, QrScanner } from './qr.js';

export const $ = (sel, root = document) => root.querySelector(sel);

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
}

let toastTimer;
export function toast(text, ms = 3500) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

export function fmtDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---------- Bildschirm wach halten ----------

let wakeLock = null;
let wakeWanted = false;

export async function keepAwake(on) {
  wakeWanted = on;
  if (!('wakeLock' in navigator)) return false;
  try {
    if (on && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
    return true;
  } catch (err) {
    console.warn('Wake Lock', err);
    return false;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeWanted) keepAwake(true);
});

// ---------- Kopplungsdialog ----------

const dlg = () => $('#pair');
let scanner = null;

export function closePairDialog() {
  if (scanner) scanner.stop();
  scanner = null;
  dlg().close();
}

function setDialog(title, ...content) {
  if (scanner) scanner.stop();
  scanner = null;
  $('#pair-title').textContent = title;
  const body = $('#pair-body');
  body.replaceChildren(...content);
  if (!dlg().open) dlg().showModal();
}

export function pairStatus(text, isError = false) {
  const s = $('#pair-status');
  s.textContent = text || '';
  s.classList.toggle('error', isError);
}

// QR-Code anzeigen (mit Text zum Kopieren für Geräte ohne Kamera)
export function showCode(title, hint, code, nextLabel, onNext) {
  const canvas = el('canvas', { class: 'qr' });
  drawQr(canvas, code);
  const ta = el('textarea', { class: 'code-text', readonly: true, rows: 3 });
  ta.value = code;
  setDialog(
    title,
    el('p', { class: 'hint' }, hint),
    canvas,
    el('details', {},
      el('summary', {}, 'Ohne Kamera? Code als Text'),
      ta,
      el('button', {
        class: 'btn small',
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(code);
            toast('Code kopiert');
          } catch {
            ta.select();
            toast('Bitte markierten Text kopieren');
          }
        },
      }, '📋 Kopieren')),
    nextLabel ? el('button', { class: 'btn primary', onclick: onNext }, nextLabel) : null,
  );
  pairStatus('');
}

// Kamera öffnen und QR-Code lesen (oder Text einfügen)
export function scanCode(title, hint, onCode) {
  const video = el('video', { class: 'scanner', playsinline: true, muted: true });
  const ta = el('textarea', { class: 'code-text', rows: 3, placeholder: 'Code hier einfügen …' });
  const submit = (code) => {
    if (scanner) scanner.stop();
    scanner = null;
    onCode(code);
  };
  setDialog(
    title,
    el('p', { class: 'hint' }, hint),
    video,
    el('details', {},
      el('summary', {}, 'Ohne Kamera? Code als Text einfügen'),
      ta,
      el('button', { class: 'btn small', onclick: () => ta.value.trim() && submit(ta.value) }, '✔ Übernehmen')),
  );
  pairStatus('Kamera wird gestartet …');
  scanner = new QrScanner(video, submit);
  scanner
    .start()
    .then(() => pairStatus('Halte die Kamera auf den QR-Code.'))
    .catch((err) => {
      console.warn(err);
      video.remove();
      pairStatus('Keine Kamera verfügbar – bitte den Code als Text einfügen.', true);
      $('details', $('#pair-body')).open = true;
    });
}
