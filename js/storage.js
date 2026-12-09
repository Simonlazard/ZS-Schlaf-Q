// Einstellungen und Schlafprotokoll (lokal im Browser gespeichert, nie im Internet)

const SETTINGS_KEY = 'zsq.settings';
const LOG_KEY = 'zsq.log';
const LOG_DAYS = 60;

export const defaults = {
  role: null,
  nightMode: true,
  keepScreenOn: true,

  // Baby-Station
  roomName: 'Kinderzimmer',
  detectMode: 'combined',   // 'combined' | 'volume'
  sensitivity: 6,           // 1 (unempfindlich) … 10 (sehr empfindlich)
  minCrySeconds: 5,         // kurzes Quengeln ignorieren
  startDelayMin: 2,         // Zeit zum Verlassen des Zimmers
  pauseMin: 5,              // Ruhezeit nach „Ich kümmere mich“
  screen: 'black',          // 'black' | 'nightlight'
  noiseType: 'white',       // 'white' | 'pink' | 'brown'
  noiseVolume: 0.3,
  noiseTimerMin: 30,        // 0 = endlos

  // Eltern-Station
  deviceName: 'Eltern',
  alarmMode: 'both',        // 'sound' | 'vibrate' | 'both'
  alarmSound: 'classic',    // 'classic' | 'bell' | 'moo'
  stage1Volume: 0.35,
  escalate: true,
  escalateSeconds: 30,
};

function load() {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...defaults };
  }
}

export const settings = load();

export function setSetting(key, value) {
  settings[key] = value;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// ---- Protokoll ----
// Einträge: { t: Zeitstempel, type: 'wake'|'ack'|'lost'|'connected'|'start'|'stop', room, by? }

export function getLog() {
  try {
    return JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
  } catch {
    return [];
  }
}

export function addLog(type, room, extra = {}) {
  const cutoff = Date.now() - LOG_DAYS * 86400e3;
  const log = getLog().filter((e) => e.t >= cutoff);
  log.push({ t: Date.now(), type, room, ...extra });
  localStorage.setItem(LOG_KEY, JSON.stringify(log));
}

export function clearLog() {
  localStorage.removeItem(LOG_KEY);
}
