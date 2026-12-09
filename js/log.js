// Schlafprotokoll: Wochenübersicht (Aufwachen pro Nacht) und Ereignisliste.

import { getLog, clearLog } from './storage.js';
import { $, el, fmtTime } from './ui.js';

const TYPE_TEXT = {
  wake: ['😭', 'Baby wach'],
  ack: ['🤱', 'kümmert sich'],
  lost: ['📡', 'Verbindung verloren'],
  connected: ['🔗', 'Verbunden'],
  start: ['▶️', 'Baby-Station gestartet'],
  stop: ['⏹️', 'Baby-Station beendet'],
};

// Eine „Nacht“ läuft von 12 Uhr mittags bis 12 Uhr am nächsten Tag.
function nightKey(ts) {
  const d = new Date(ts - 12 * 3600e3);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function nightLabel(key, long = false) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('de-DE', long ? { weekday: 'long', day: '2-digit', month: '2-digit' } : { weekday: 'short' });
}

export function renderLog() {
  const log = getLog();
  const wakes = log.filter((e) => e.type === 'wake');

  // letzte 7 Nächte
  const nights = [];
  for (let i = 6; i >= 0; i--) nights.push(nightKey(Date.now() - i * 86400e3));
  const byNight = Object.fromEntries(nights.map((k) => [k, []]));
  wakes.forEach((e) => byNight[nightKey(e.t)] && byNight[nightKey(e.t)].push(e));
  const counts = nights.map((k) => byNight[k].length);
  const max = Math.max(1, ...counts);
  const total = counts.reduce((a, b) => a + b, 0);

  $('#log-summary').textContent = total
    ? `Letzte 7 Nächte: ${total}× wach · Ø ${(total / 7).toLocaleString('de-DE', { maximumFractionDigits: 1 })} pro Nacht`
    : 'In den letzten 7 Nächten wurde kein Aufwachen erkannt.';

  const detail = $('#chart-detail');
  const showDetail = (k) => {
    const list = byNight[k];
    detail.textContent = `Nacht auf ${nightLabel(nextDay(k), true)}: ${list.length}× wach${list.length ? ' – ' + list.map((e) => fmtTime(e.t)).join(', ') : ''}`;
  };
  const maxIdx = counts.indexOf(Math.max(...counts));
  $('#chart').replaceChildren(
    ...nights.map((k, i) =>
      el('button', {
        class: 'bar-col',
        'aria-label': `Nacht auf ${nightLabel(nextDay(k), true)}: ${counts[i]}× wach`,
        onmouseenter: () => showDetail(k),
        onfocus: () => showDetail(k),
        onclick: () => showDetail(k),
      },
        el('span', { class: 'bar-area' },
          el('span', { class: 'bar-val' }, counts[i] && i === maxIdx ? String(counts[i]) : ''),
          el('span', { class: 'bar', style: `height:${counts[i] ? Math.max(4, (counts[i] / max) * 85) : 0}%` })),
        el('span', { class: 'bar-label' }, nightLabel(nextDay(k))),
      ),
    ),
  );
  detail.textContent = 'Tippe auf einen Tag für Details.';

  // Ereignisliste (neueste zuerst), nach Nacht gruppiert
  const list = $('#log-list');
  const recent = log.slice(-200).reverse();
  if (!recent.length) {
    list.replaceChildren(el('p', { class: 'muted' }, 'Noch keine Einträge.'));
    return;
  }
  const groups = [];
  recent.forEach((e) => {
    const k = nightKey(e.t);
    if (!groups.length || groups[groups.length - 1].k !== k) groups.push({ k, items: [] });
    groups[groups.length - 1].items.push(e);
  });
  list.replaceChildren(
    ...groups.map((g) =>
      el('div', { class: 'log-group' },
        el('h4', {}, 'Nacht auf ' + nightLabel(nextDay(g.k), true)),
        el('table', {},
          el('tbody', {},
            ...g.items.map((e) => {
              const [icon, text] = TYPE_TEXT[e.type] || ['•', e.type];
              return el('tr', {},
                el('td', { class: 'time' }, fmtTime(e.t)),
                el('td', {}, `${icon} ${e.by && e.type === 'ack' ? e.by + ' ' : ''}${text}${e.by && e.type === 'lost' ? ' (' + e.by + ')' : ''}`),
                el('td', { class: 'muted' }, e.room || ''));
            }))))),
  );
}

function nextDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  const n = new Date(y, m - 1, d + 1);
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

export function initLogUi() {
  $('#btn-log-clear').addEventListener('click', () => {
    if (confirm('Das gesamte Protokoll auf diesem Gerät löschen?')) {
      clearLog();
      renderLog();
    }
  });
}
