// Eltern-Station: empfängt die Meldungen der Baby-Station(en) und schlägt Alarm.

import { settings, addLog } from './storage.js';
import { Link } from './rtc.js';
import { unlockAudio, playSound, vibrate, canVibrate } from './sounds.js';
import { $, el, toast, keepAwake, fmtDuration, showCode, scanCode, pairStatus, closePairDialog } from './ui.js';

const HEARTBEAT_TIMEOUT = 8000;

let running = false;
let links = [];
let timer = null;
let alarms = new Map();  // link → { kind: 'cry'|'lost', since }
let alarmStart = 0;
let nextSoundAt = 0;
let nextVibrateAt = 0;
let micStream = null;
const baseTitle = document.title;

export const isParentRunning = () => running;

export async function startParent() {
  await unlockAudio('playback');
  running = true;
  keepAwake(settings.keepScreenOn);
  timer = setInterval(tick, 250);
  render();
}

export function stopParent() {
  if (!running) return;
  running = false;
  clearInterval(timer);
  links.forEach((l) => {
    l.userClosed = true;
    l.send({ type: 'bye' });
    setTimeout(() => l.close(), 300);
  });
  links = [];
  alarms.clear();
  updateAlarmView();
  keepAwake(false);
  render();
}

// ---------- Kopplung ----------

export function pairBaby() {
  if (!running) return toast('Bitte zuerst die Eltern-Station starten.');
  scanCode('Baby-Station koppeln – Schritt 1 von 2', 'Tippe auf der Baby-Station auf „Eltern-Gerät koppeln“ und scanne den QR-Code.', async (code) => {
    pairStatus('Antwort wird erstellt …');
    try {
      const { link, answer } = await Link.fromOfferCode(code, settings.deviceName);
      wireLink(link);
      showCode(
        'Schritt 2 von 2',
        'Tippe auf der Baby-Station auf „Weiter: Antwort scannen“ und halte sie vor diesen Code.',
        answer,
        null,
      );
      pairStatus('Warte auf Verbindung …');
      setTimeout(() => {
        if (!link.isOpen && !link.closed && $('#pair').open) {
          pairStatus('Noch keine Verbindung. Sind beide Geräte im selben WLAN? Sonst bitte neu koppeln.', true);
        }
      }, 30000);
    } catch (err) {
      pairStatus(err.message, true);
    }
  });
}

function wireLink(link) {
  link.listen = false;
  link.wantVideo = false;
  link.status = null;
  link.on('open', () => {
    closePairDialog();
    links.push(link);
    link.lastSeen = Date.now();
    link.send({ type: 'hello', name: settings.deviceName });
    addLog('connected', link.peerName);
    toast(`Verbunden mit „${link.peerName}“ 🎉`);
    render();
  });
  link.on('message', (m) => onMessage(link, m));
  link.on('beforeanswer', () => {
    // Audio in beide Richtungen erlauben (für Gegensprechen)
    const tx = link.pc.getTransceivers().find((t) => t.receiver.track && t.receiver.track.kind === 'audio');
    if (tx) {
      tx.direction = 'sendrecv';
      link.audioTx = tx;
    }
  });
  link.on('track', (e) => {
    const card = ensureCard(link);
    if (e.track.kind === 'audio') {
      card.audio.srcObject = new MediaStream([e.track]);
      card.audio.muted = !link.listen;
      card.audio.play().catch(() => {});
    } else if (e.track.kind === 'video') {
      card.video.srcObject = new MediaStream([e.track]);
      card.video.play().catch(() => {});
    }
  });
  link.on('close', () => connectionLost(link, 'Verbindung getrennt'));
  link.on('state', (s) => (s === 'failed' || s === 'closed') && connectionLost(link, 'Verbindung abgebrochen'));
}

function onMessage(link, m) {
  link.lastSeen = Date.now();
  switch (m.type) {
    case 'status': {
      const prev = link.status;
      link.status = m;
      if (m.room) link.peerName = m.room;
      if (m.state === 'alarm' && !(link.ackUntil > Date.now())) {
        if (!alarms.has(link)) {
          raiseAlarm(link, 'cry');
          addLog('wake', link.peerName);
        }
      } else if (alarms.get(link)?.kind === 'cry') {
        clearAlarm(link);
      }
      if (prev && prev.state === 'alarm' && m.state === 'pause' && m.ackBy && m.ackBy !== settings.deviceName) {
        toast(`${m.ackBy} kümmert sich 🤱`, 5000);
      }
      if (link.card) updateCard(link);
      break;
    }
    case 'acked':
      if (m.by !== settings.deviceName) toast(`${m.by} kümmert sich um ${m.room} 🤱`, 5000);
      break;
    case 'bye':
      link.userClosed = true;
      toast(`„${link.peerName}“ wurde beendet.`, 6000);
      removeLink(link);
      break;
  }
}

function connectionLost(link, reason) {
  if (!links.includes(link) || link.lost || link.userClosed) return;
  link.lost = true;
  link.lostReason = reason;
  addLog('lost', link.peerName);
  clearAlarm(link);
  raiseAlarm(link, 'lost');
  link.close();
  if (link.card) updateCard(link);
}

function removeLink(link) {
  links = links.filter((l) => l !== link);
  clearAlarm(link);
  link.card && link.card.root.remove();
  link.close();
  render();
}

// ---------- Alarm ----------

function raiseAlarm(link, kind) {
  if (!alarms.size) {
    alarmStart = Date.now();
    nextSoundAt = 0;
    nextVibrateAt = 0;
  }
  alarms.set(link, { kind, since: Date.now() });
  updateAlarmView();
}

function clearAlarm(link) {
  if (!alarms.delete(link)) return;
  updateAlarmView();
}

function acknowledgeAll() {
  for (const [link, a] of alarms) {
    if (a.kind === 'cry') {
      link.send({ type: 'ack', by: settings.deviceName });
      link.ackUntil = Date.now() + 4000;
      if (!link.fake) addLog('ack', link.peerName, { by: settings.deviceName });
    }
    alarms.delete(link);
  }
  updateAlarmView();
}

export function testAlarm() {
  unlockAudio('playback');
  const fake = { peerName: 'Probealarm', send() {}, fake: true };
  raiseAlarm(fake, 'cry');
  setTimeout(() => clearAlarm(fake), 15000);
}

function alarmTick(now) {
  if (!alarms.size) return;
  const elapsed = now - alarmStart;
  const stage2 = settings.escalate && elapsed >= Number(settings.escalateSeconds) * 1000;
  const mode = settings.alarmMode;
  const wantSound = mode !== 'vibrate' || !canVibrate || stage2;
  const wantVibe = mode !== 'sound' || stage2;
  if (wantSound && now >= nextSoundAt) {
    const vol = stage2 ? 1 : Number(settings.stage1Volume);
    const dur = playSound(settings.alarmSound, vol);
    nextSoundAt = now + (dur + (stage2 ? 0.3 : 1.5)) * 1000;
  }
  if (wantVibe && canVibrate && now >= nextVibrateAt) {
    vibrate([600, 250, 600]);
    nextVibrateAt = now + 2000;
  }
  $('#alarm-stage').textContent = stage2 ? '🔊 Laut-Alarm' : settings.escalate ? `Wird in ${fmtDuration(Number(settings.escalateSeconds) * 1000 - elapsed)} laut` : '';
  document.title = Math.floor(now / 700) % 2 ? '🔴 Baby ist wach!' : baseTitle;
}

function updateAlarmView() {
  const box = $('#alarm');
  if (!alarms.size) {
    box.hidden = true;
    document.title = baseTitle;
    if (canVibrate) navigator.vibrate(0);
    return;
  }
  const list = [...alarms.entries()];
  const cry = list.filter(([, a]) => a.kind === 'cry');
  const lost = list.filter(([, a]) => a.kind === 'lost');
  box.hidden = false;
  box.dataset.kind = cry.length ? 'cry' : 'lost';
  $('#alarm-title').textContent = cry.length ? 'Baby ist wach!' : 'Verbindung verloren!';
  $('#alarm-icon').textContent = cry.length ? '😭' : '📡';
  $('#alarm-rooms').replaceChildren(
    ...cry.map(([l]) => el('div', {}, '👶 ', l.peerName)),
    ...lost.map(([l]) => el('div', {}, '⚠️ Keine Verbindung zu ', l.peerName)),
  );
  $('#alarm-ack').textContent = cry.length ? '🤱 Ich kümmere mich' : 'OK, verstanden';
}

// ---------- Gegensprechen ----------

async function startTalk(link) {
  if (!link.audioTx || link.talking) return;
  link.talking = true;
  try {
    micStream = micStream || (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }));
    if (!link.talking) return stopTalk(link);
    await link.audioTx.sender.replaceTrack(micStream.getAudioTracks()[0]);
    link.send({ type: 'talk', on: true });
    link.card.talk.classList.add('active');
  } catch (err) {
    link.talking = false;
    toast('Mikrofon nicht verfügbar');
  }
}

async function stopTalk(link) {
  const was = link.talking;
  link.talking = false;
  link.card && link.card.talk.classList.remove('active');
  if (link.audioTx) await link.audioTx.sender.replaceTrack(null).catch(() => {});
  if (was) link.send({ type: 'talk', on: false });
  if (micStream && !links.some((l) => l.talking)) {
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
  }
}

// ---------- Anzeige ----------

const STATE_LABEL = {
  startdelay: '⏳ Startverzögerung',
  calibrating: '🎚️ Misst Grundgeräusch',
  watching: '👂 Hört zu – alles ruhig',
  alarm: '😭 Baby schreit!',
  pause: '🤱 Jemand kümmert sich',
};

function ensureCard(link) {
  if (link.card) return link.card;
  const c = {};
  c.name = el('h3');
  c.state = el('div', { class: 'card-state' });
  c.fill = el('div', { class: 'meter-fill' });
  c.mark = el('div', { class: 'meter-mark' });
  c.meter = el('div', { class: 'meter' }, c.fill, c.mark);
  c.info = el('div', { class: 'card-info' });
  c.audio = el('audio', { playsinline: true, autoplay: true });
  c.video = el('video', { playsinline: true, muted: true, autoplay: true, class: 'cam', hidden: true });
  c.listen = el('button', { class: 'btn', onclick: () => {
    link.listen = !link.listen;
    c.audio.muted = !link.listen;
    c.audio.play().catch(() => {});
    updateCard(link);
  } });
  c.vid = el('button', { class: 'btn', onclick: () => {
    link.wantVideo = !link.wantVideo;
    link.send({ type: 'video', on: link.wantVideo });
    c.video.hidden = !link.wantVideo;
    if (link.wantVideo) c.video.play().catch(() => {});
    updateCard(link);
  } }, '🎥 Video');
  c.talk = el('button', { class: 'btn talk' }, '🎙️ Gedrückt halten zum Sprechen');
  c.talk.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    startTalk(link);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => c.talk.addEventListener(ev, () => link.talking && stopTalk(link)));
  c.talk.addEventListener('contextmenu', (e) => e.preventDefault());
  c.noise = el('button', { class: 'btn', onclick: () => link.send({ type: 'noise', on: !(link.status && link.status.noise) }) });
  c.remove = el('button', { class: 'btn ghost small', onclick: () => {
    if (!link.lost && !confirm(`Verbindung zu „${link.peerName}“ trennen?`)) return;
    link.userClosed = true;
    link.send({ type: 'bye' });
    removeLink(link);
  } }, '✖ Trennen');
  c.root = el('section', { class: 'card room' },
    el('div', { class: 'card-head' }, c.name, c.remove),
    c.state, c.meter, c.info, c.video, c.audio,
    el('div', { class: 'card-actions' }, c.listen, c.vid, c.noise),
    c.talk);
  link.card = c;
  $('#rooms').append(c.root);
  updateCard(link);
  return c;
}

function updateCard(link) {
  const c = ensureCard(link);
  const s = link.status;
  c.name.textContent = '👶 ' + link.peerName;
  c.root.dataset.state = link.lost ? 'lost' : s ? s.state : 'connecting';
  if (link.lost) {
    c.state.textContent = `📡 ${link.lostReason || 'Verbindung verloren'} – bitte neu koppeln`;
    c.fill.style.width = '0';
    c.info.textContent = '';
    [c.listen, c.vid, c.noise, c.talk].forEach((b) => (b.disabled = true));
    c.remove.textContent = '✖ Entfernen';
    return;
  }
  if (!s) {
    c.state.textContent = '🔗 Verbinde …';
    return;
  }
  let st = STATE_LABEL[s.state] || s.state;
  if (s.state === 'startdelay') st += ` (${fmtDuration(s.delayLeft)})`;
  if (s.state === 'pause') st += `: ${s.ackBy} (noch ${fmtDuration(s.pauseLeft)})`;
  c.state.textContent = st;
  c.fill.style.width = `${s.level * 100}%`;
  c.fill.classList.toggle('loud', s.loud);
  c.mark.style.left = `${s.threshold * 100}%`;
  const bat = s.battery == null ? '🔌 Akku unbekannt' : `${s.charging ? '🔌' : '🔋'} ${s.battery} %${!s.charging && s.battery < 20 ? ' ⚠️ fast leer!' : ''}`;
  c.info.textContent = `${bat} · ${s.classifier}${s.classifier !== 'Nur Lautstärke' ? ` · Schrei ${s.cry} %` : ''}`;
  c.listen.textContent = link.listen ? '🔊 Reinhören an' : '🔈 Reinhören';
  c.listen.classList.toggle('active', link.listen);
  c.vid.classList.toggle('active', link.wantVideo);
  c.noise.textContent = s.noise ? '🌊 Geräusch aus' : '🌊 Geräusch an';
  c.noise.classList.toggle('active', s.noise);
}

function tick() {
  const now = Date.now();
  for (const l of links) {
    if (!l.lost && now - l.lastSeen > HEARTBEAT_TIMEOUT) connectionLost(l, 'Keine Signale mehr');
    else if (l.card && l.status && !l.lost) updateCard(l);
  }
  if (now % 2000 < 250) links.forEach((l) => !l.lost && l.send({ type: 'ps' }));
  alarmTick(now);
}

export function initParentUi() {
  $('#alarm-ack').addEventListener('click', acknowledgeAll);
}

export function render() {
  const off = $('#parent-off');
  if (!off) return;
  off.hidden = running;
  $('#parent-on').hidden = !running;
  $('#parent-name-label').textContent = settings.deviceName;
  $('#rooms-empty').hidden = links.length > 0;
  $('#parent-hint').hidden = !/iPhone|iPad/.test(navigator.userAgent) || canVibrate;
}
