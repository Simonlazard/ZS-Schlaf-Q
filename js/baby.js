// Baby-Station: hört zu, erkennt Schreien und meldet es an alle gekoppelten Eltern-Geräte.

import { settings, addLog } from './storage.js';
import { Link } from './rtc.js';
import { Detector } from './detector.js';
import { classifierName } from './classifier.js';
import { unlockAudio, startNoise, stopNoise, isNoisePlaying } from './sounds.js';
import { $, el, toast, keepAwake, fmtDuration, showCode, scanCode, pairStatus, closePairDialog } from './ui.js';

const STATE_TEXT = {
  startdelay: ['⏳', 'Startverzögerung'],
  calibrating: ['🎚️', 'Messe das Grundgeräusch …'],
  watching: ['👂', 'Hört zu'],
  alarm: ['😭', 'Baby schreit – Eltern werden alarmiert'],
  pause: ['🤱', 'Jemand kümmert sich'],
};

let running = false;
let stream = null;
let detector = null;
let det = null;           // letzter Stand der Erkennung
let links = [];
let state = 'off';
let startDelayUntil = 0;
let pauseUntil = 0;
let alarmSince = null;
let ackBy = '';
let battery = null;
let camStream = null;
let timer = null;
let talking = 0;

export const isBabyRunning = () => running;

export async function startBaby() {
  await unlockAudio('play-and-record');
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false,
    });
  } catch (err) {
    toast('Ohne Mikrofon geht es nicht. Bitte den Zugriff erlauben.', 6000);
    throw err;
  }
  detector = new Detector(() => ({
    mode: settings.detectMode,
    sensitivity: Number(settings.sensitivity),
    minCrySeconds: Number(settings.minCrySeconds),
  }));
  detector.onUpdate((d) => {
    det = d;
    step();
  });
  await detector.start(stream);

  running = true;
  startDelayUntil = Date.now() + Number(settings.startDelayMin) * 60e3;
  setState(Number(settings.startDelayMin) > 0 ? 'startdelay' : 'calibrating');
  if (state === 'calibrating') detector.calibrate(10);
  addLog('start', settings.roomName);
  keepAwake(true);
  if (navigator.getBattery) navigator.getBattery().then((b) => (battery = b)).catch(() => {});
  timer = setInterval(() => {
    step();
    broadcastStatus();
    render();
  }, 500);
  render();
}

export function stopBaby() {
  if (!running) return;
  running = false;
  clearInterval(timer);
  links.forEach((l) => {
    l.userClosed = true;
    l.send({ type: 'bye' });
    setTimeout(() => l.close(), 300);
  });
  links = [];
  detector && detector.stop();
  stream && stream.getTracks().forEach((t) => t.stop());
  stopCamera();
  stopNoise();
  keepAwake(false);
  addLog('stop', settings.roomName);
  setDark(false);
  state = 'off';
  render();
}

function setState(s) {
  state = s;
}

// ---------- Ablauf ----------

function step() {
  if (!running) return;
  const now = Date.now();
  if (state === 'startdelay' && now >= startDelayUntil) {
    detector.calibrate(10);
    setState('calibrating');
  } else if (state === 'calibrating' && det && !det.calibrating && !detector.calibrating) {
    setState('watching');
  } else if (state === 'watching' && det && det.crying) {
    setState('alarm');
    alarmSince = now;
    addLog('wake', settings.roomName);
    broadcastStatus();
    render();
  } else if (state === 'pause' && now >= pauseUntil) {
    setState('watching');
  }
}

function acknowledge(by) {
  if (state !== 'alarm' && state !== 'pause') return;
  ackBy = by || 'Eltern';
  pauseUntil = Date.now() + Number(settings.pauseMin) * 60e3;
  if (state === 'alarm') addLog('ack', settings.roomName, { by: ackBy });
  alarmSince = null;
  setState('pause');
  links.forEach((l) => l.send({ type: 'acked', by: ackBy, room: settings.roomName }));
  broadcastStatus();
  render();
}

function statusMessage() {
  const now = Date.now();
  const lvl = det && det.baseline != null ? (det.db - det.baseline) / 36 : 0;
  return {
    type: 'status',
    room: settings.roomName,
    state,
    level: Math.max(0, Math.min(1, lvl)),
    threshold: det ? Math.min(1, det.margin / 36) : 0.5,
    loud: !!(det && det.loud),
    cry: det ? Math.round(det.cryScore * 100) : 0,
    classifier: settings.detectMode === 'combined' ? classifierName : 'Nur Lautstärke',
    battery: battery ? Math.round(battery.level * 100) : null,
    charging: battery ? battery.charging : null,
    noise: isNoisePlaying(),
    video: !!camStream,
    delayLeft: state === 'startdelay' ? startDelayUntil - now : 0,
    pauseLeft: state === 'pause' ? pauseUntil - now : 0,
    alarmSince,
    ackBy: state === 'pause' ? ackBy : '',
  };
}

function broadcastStatus() {
  if (!running) return;
  const msg = statusMessage();
  links.forEach((l) => l.send(msg));
}

// ---------- Kopplung ----------

export async function pairParent() {
  if (!running) return toast('Bitte zuerst die Baby-Station starten.');
  const link = new Link('baby');
  toast('Kopplungs-Code wird erstellt …');
  let code;
  try {
    code = await link.createOfferCode(settings.roomName);
  } catch (err) {
    toast('Fehler: ' + err.message, 6000);
    return;
  }
  const askAnswer = () =>
    scanCode('Schritt 2 von 2', 'Scanne jetzt den Antwort-Code, der auf dem Eltern-Gerät angezeigt wird.', async (answer) => {
      try {
        await link.acceptAnswerCode(answer);
        pairStatus('Verbinde …');
        setTimeout(() => {
          if (!link.isOpen && !link.closed) {
            pairStatus('Die Verbindung klappt nicht. Sind beide Geräte im selben WLAN? Bitte neu koppeln.', true);
            link.close();
          }
        }, 20000);
      } catch (err) {
        pairStatus(err.message, true);
        setTimeout(askAnswer, 2500);
      }
    });
  showCode(
    'Schritt 1 von 2',
    'Öffne auf dem Eltern-Gerät „Eltern-Station → Baby-Station koppeln“ und scanne diesen Code.',
    code,
    'Weiter: Antwort scannen ▶',
    askAnswer,
  );
  wireLink(link);
}

function wireLink(link) {
  link.lastSeen = Date.now();
  link.on('open', async () => {
    closePairDialog();
    links.push(link);
    toast('Eltern-Gerät verbunden 🎉');
    const mic = stream.getAudioTracks()[0];
    link.audioTx = link.pc.addTransceiver(mic, { direction: 'sendrecv', streams: [stream] });
    link.videoTx = link.pc.addTransceiver('video', { direction: 'sendonly' });
    if (camStream && link.wantVideo) link.videoTx.sender.replaceTrack(camStream.getVideoTracks()[0]);
    await link.renegotiate();
    broadcastStatus();
    render();
  });
  link.on('message', (m) => onMessage(link, m));
  link.on('track', (e) => {
    if (e.track.kind !== 'audio') return;
    // Stimme der Eltern (Gegensprechen) abspielen
    const a = link.talkEl || (link.talkEl = el('audio', { autoplay: true, playsinline: true }));
    document.body.append(a);
    a.srcObject = new MediaStream([e.track]);
    a.play().catch(() => {});
  });
  const gone = () => removeLink(link);
  link.on('close', gone);
  link.on('state', (s) => (s === 'failed' || s === 'closed') && gone());
}

function removeLink(link) {
  if (!links.includes(link)) return;
  links = links.filter((l) => l !== link);
  if (!link.userClosed) {
    addLog('lost', settings.roomName, { by: link.peerName });
    toast(`Verbindung zu „${link.peerName}“ verloren`, 6000);
  }
  link.talkEl && link.talkEl.remove();
  link.close();
  updateCamera();
  render();
}

function onMessage(link, m) {
  link.lastSeen = Date.now();
  switch (m.type) {
    case 'hello':
      link.peerName = m.name || link.peerName;
      render();
      break;
    case 'ack':
      acknowledge(m.by || link.peerName);
      break;
    case 'video':
      link.wantVideo = !!m.on;
      updateCamera();
      break;
    case 'talk':
      talking += m.on ? 1 : -1;
      talking = Math.max(0, talking);
      // eigene Stimme der Eltern nicht als Schreien werten
      detector.suppressUntil = Date.now() + (talking ? 3600e3 : 3000);
      break;
    case 'noise':
      setNoise(!!m.on);
      break;
    case 'bye':
      link.userClosed = true;
      removeLink(link);
      break;
  }
}

// ---------- Video ----------

async function updateCamera() {
  const want = links.some((l) => l.wantVideo);
  if (want && !camStream) {
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } },
        audio: false,
      });
    } catch (err) {
      toast('Kamera nicht verfügbar');
      links.forEach((l) => (l.wantVideo = false));
      return;
    }
  }
  if (!want) stopCamera();
  const track = camStream ? camStream.getVideoTracks()[0] : null;
  links.forEach((l) => l.videoTx && l.videoTx.sender.replaceTrack(l.wantVideo ? track : null).catch(() => {}));
  broadcastStatus();
}

function stopCamera() {
  if (camStream) camStream.getTracks().forEach((t) => t.stop());
  camStream = null;
}

// ---------- Einschlafgeräusch ----------

export function setNoise(on) {
  if (!running) return;
  if (on) {
    startNoise(settings.noiseType, Number(settings.noiseVolume), Number(settings.noiseTimerMin), () => {
      if (running) detector.calibrate(8);
      render();
    });
  } else {
    stopNoise();
  }
  // Grundgeräusch neu messen, sonst hält die App das Rauschen für Schreien
  detector.calibrate(8);
  broadcastStatus();
  render();
}

// ---------- Bildschirm abdunkeln ----------

export function setDark(on) {
  const o = $('#dark');
  o.className = on ? (settings.screen === 'nightlight' ? 'nightlight show' : 'show') : '';
}

// ---------- Anzeige ----------

export function render() {
  const off = $('#baby-off');
  const on = $('#baby-on');
  if (!off) return;
  off.hidden = running;
  on.hidden = !running;
  $('#baby-room-label').textContent = settings.roomName;
  if (!running) return;

  const s = statusMessage();
  const [icon, text] = STATE_TEXT[state] || ['', ''];
  let sub = '';
  if (state === 'startdelay') sub = `Noch ${fmtDuration(s.delayLeft)} – Zeit, das Zimmer zu verlassen.`;
  if (state === 'calibrating') sub = 'Bitte jetzt leise sein.';
  if (state === 'watching') sub = links.length ? 'Alles ruhig.' : '⚠️ Noch kein Eltern-Gerät verbunden.';
  if (state === 'alarm') sub = links.length ? `seit ${fmtDuration(Date.now() - alarmSince)}` : '⚠️ Kein Eltern-Gerät verbunden!';
  if (state === 'pause') sub = `${ackBy} – Pause noch ${fmtDuration(s.pauseLeft)}`;
  $('#baby-state-icon').textContent = icon;
  $('#baby-state-text').textContent = text;
  $('#baby-state-sub').textContent = sub;
  $('#baby-panel').dataset.state = state;

  $('#baby-meter-fill').style.width = `${s.level * 100}%`;
  $('#baby-meter-fill').classList.toggle('loud', s.loud);
  $('#baby-meter-mark').style.left = `${s.threshold * 100}%`;
  $('#baby-detect').textContent =
    settings.detectMode === 'combined'
      ? `Erkennung: ${classifierName} · Schrei-Wahrscheinlichkeit ${s.cry} %`
      : 'Erkennung: nur Lautstärke';

  const parents = $('#baby-parents');
  parents.replaceChildren(
    ...(links.length
      ? links.map((l) => el('li', {}, '📱 ', l.peerName || 'Eltern', l.wantVideo ? ' · 🎥 schaut zu' : ''))
      : [el('li', { class: 'muted' }, 'Keine Eltern-Geräte verbunden')]),
  );

  $('#baby-battery').textContent =
    s.battery == null
      ? '🔌 Akkustand nicht lesbar – bitte das Ladekabel anschließen.'
      : `${s.charging ? '🔌' : '🔋'} Akku ${s.battery} %${!s.charging && s.battery < 30 ? ' – bitte Ladekabel anschließen!' : ''}`;
  $('#btn-noise').textContent = s.noise ? '🔇 Einschlafgeräusch aus' : '🌊 Einschlafgeräusch an';
  $('#dark-status').textContent = `${icon} ${text}`;
}
