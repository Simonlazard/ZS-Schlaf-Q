// Direkte Geräteverbindung im WLAN (WebRTC) – komplett ohne Server.
// Die Kopplung läuft über zwei QR-Codes: Angebot (Baby-Station) → Antwort (Eltern-Station).
// Danach laufen alle weiteren Absprachen (Ton, Video, Gegensprechen) über den Datenkanal.

const PREFIX = 'ZSQ1';

// ---------- Codes kodieren / dekodieren ----------

function toB64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function pipeThrough(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const canCompress = typeof CompressionStream !== 'undefined';

export async function encodeSignal(obj) {
  let bytes = new TextEncoder().encode(JSON.stringify(obj));
  if (canCompress) {
    bytes = await pipeThrough(bytes, new CompressionStream('deflate-raw'));
    return PREFIX + 'Z' + toB64url(bytes);
  }
  return PREFIX + 'P' + toB64url(bytes);
}

export async function decodeSignal(text) {
  text = (text || '').trim().replace(/\s+/g, '');
  if (!text.startsWith(PREFIX)) throw new Error('Das ist kein ZS-Schlaf-Q-Code.');
  const mode = text[PREFIX.length];
  let bytes = fromB64url(text.slice(PREFIX.length + 1));
  if (mode === 'Z') bytes = await pipeThrough(bytes, new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(bytes));
}

// Überflüssige Zeilen entfernen, damit der QR-Code klein und gut scanbar bleibt.
function minifySdp(sdp) {
  return (
    sdp
      .split(/\r?\n/)
      .filter((l) => {
        if (!l) return false;
        if (l.startsWith('a=extmap-allow-mixed') || l.startsWith('a=msid-semantic')) return false;
        if (l.startsWith('a=candidate')) {
          const parts = l.split(' ');
          if (parts[2] && parts[2].toLowerCase() !== 'udp') return false; // nur UDP
          if (parts[4] && parts[4].includes(':')) return false;            // kein IPv6
        }
        return true;
      })
      .join('\r\n') + '\r\n'
  );
}

function waitForIce(pc, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => pc.iceGatheringState === 'complete' && done();
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

function randomId() {
  return Math.random().toString(36).slice(2, 8);
}

// ---------- Verbindung ----------

export class Link {
  constructor(role) {
    this.role = role;          // 'baby' | 'parent'
    this.id = randomId();
    this.peerName = '';
    this.dc = null;
    this.handlers = {};
    this.closed = false;
    this.pc = new RTCPeerConnection({ iceServers: [] }); // nur lokales Netz
    this.pc.addEventListener('connectionstatechange', () => this.emit('state', this.pc.connectionState));
    this.pc.addEventListener('iceconnectionstatechange', () => this.emit('ice', this.pc.iceConnectionState));
    this.pc.addEventListener('track', (e) => this.emit('track', e));
  }

  on(type, fn) {
    (this.handlers[type] ||= []).push(fn);
    return this;
  }

  emit(type, data) {
    (this.handlers[type] || []).forEach((fn) => {
      try {
        fn(data);
      } catch (err) {
        console.error(err);
      }
    });
  }

  get isOpen() {
    return !!this.dc && this.dc.readyState === 'open';
  }

  send(obj) {
    if (this.isOpen) {
      try {
        this.dc.send(JSON.stringify(obj));
      } catch (err) {
        console.warn('Senden fehlgeschlagen', err);
      }
    }
  }

  _wireChannel(dc) {
    this.dc = dc;
    dc.addEventListener('open', () => this.emit('open'));
    dc.addEventListener('close', () => this.emit('close'));
    dc.addEventListener('message', async (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === 'sdp') return this._onSdp(msg);
      this.emit('message', msg);
    });
  }

  // --- Baby-Station: Angebot erzeugen ---
  async createOfferCode(name) {
    this._wireChannel(this.pc.createDataChannel('zsq', { ordered: true }));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await waitForIce(this.pc);
    return encodeSignal({ t: 'o', id: this.id, n: name, s: minifySdp(this.pc.localDescription.sdp) });
  }

  // --- Baby-Station: Antwort übernehmen ---
  async acceptAnswerCode(code) {
    const m = await decodeSignal(code);
    if (m.t !== 'a') throw new Error('Das ist ein Kopplungs-Code einer Baby-Station. Bitte den Antwort-Code vom Eltern-Gerät scannen.');
    if (m.id !== this.id) throw new Error('Dieser Antwort-Code gehört zu einer anderen Kopplung. Bitte neu koppeln.');
    this.peerName = m.n || 'Eltern';
    await this.pc.setRemoteDescription({ type: 'answer', sdp: m.s });
  }

  // --- Eltern-Station: Angebot lesen und Antwort erzeugen ---
  static async fromOfferCode(code, myName) {
    const m = await decodeSignal(code);
    if (m.t !== 'o') throw new Error('Das ist ein Antwort-Code. Bitte den Code der Baby-Station scannen.');
    const link = new Link('parent');
    link.id = m.id;
    link.peerName = m.n || 'Baby-Station';
    link.pc.addEventListener('datachannel', (e) => link._wireChannel(e.channel));
    await link.pc.setRemoteDescription({ type: 'offer', sdp: m.s });
    await link.pc.setLocalDescription(await link.pc.createAnswer());
    await waitForIce(link.pc);
    const answer = await encodeSignal({ t: 'a', id: link.id, n: myName, s: minifySdp(link.pc.localDescription.sdp) });
    return { link, answer };
  }

  // --- Nachverhandeln über den Datenkanal (nur die Baby-Station bietet an) ---
  async renegotiate() {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    this.send({ type: 'sdp', kind: 'offer', sdp: this.pc.localDescription.sdp });
  }

  async _onSdp(msg) {
    try {
      if (msg.kind === 'offer') {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        this.emit('beforeanswer');
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        this.send({ type: 'sdp', kind: 'answer', sdp: this.pc.localDescription.sdp });
      } else if (msg.kind === 'answer') {
        await this.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      }
      this.emit('negotiated');
    } catch (err) {
      console.error('Nachverhandlung fehlgeschlagen', err);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.dc && this.dc.close();
    } catch {}
    try {
      this.pc.close();
    } catch {}
    this.emit('close');
  }
}
