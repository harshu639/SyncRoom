// One origin for hosting, room codes, and signaling. No loopback or LAN server selection.
class RoomError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
async function roomRequest(payload, keepalive = false) {
  const ac = new AbortController();
  const timeout = setTimeout(() => ac.abort(), 12000);
  try {
    const response = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(payload),
      signal: ac.signal,
      keepalive,
    });
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new RoomError(
        'Could not load the room service. Reopen the website and try again.',
        401
      );
    const data = await response.json();
    if (!response.ok)
      throw new RoomError(data.message || 'Room service unavailable.', response.status);
    return data;
  } catch (e) {
    if (e instanceof RoomError) throw e;
    throw new RoomError('Couldn’t reach the website. Check your internet connection and retry.', 0);
  } finally {
    clearTimeout(timeout);
  }
}
function parseInvite(value) {
  let s = value.trim();
  if (s.includes('://')) {
    let u;
    try {
      u = new URL(s);
    } catch {
      throw Error('Paste a complete invite link or enter its room code.');
    }
    if (u.origin !== location.origin)
      throw Error(
        'This invite belongs to another server. Create a new room on this website and use its code.'
      );
    s = u.searchParams.get('room') || u.hash.slice(1);
  }
  const code = s.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) throw Error('Enter the eight characters shown in Invite.');
  return code;
}
class RoomLink {
  constructor() {
    this.readyState = 0;
    this.signals = new Map();
    this.pending = [];
    this.seq = 0;
    this.cursor = 0;
    this.busy = false;
    this.lost = false;
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearTimeout(this.timer);
    if (this.id) roomRequest({ ...this.id, type: 'leave' }, true).catch(() => {});
  }
  schedule(delay = 15) {
    if (this.readyState !== 1 || this.busy) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.poll(), delay);
  }
  queue(type, body) {
    if (this.readyState !== 1) return false;
    const prev = this.pending.at(-1);
    if (
      prev &&
      prev.seq > this.inFlight &&
      prev.type === type &&
      ['sync', 'ready'].includes(type)
    ) {
      Object.assign(prev, body);
    } else {
      if (this.pending.length >= 150) return false;
      this.pending.push({ type, ...body, seq: ++this.seq });
    }
    this.schedule();
    return true;
  }
  async open(request) {
    const start = Date.now();
    const d = await roomRequest(request);
    this.id = { code: d.session.code, secret: d.session.secret };
    if (this.readyState === 3 || this !== socket) {
      roomRequest({ ...this.id, type: 'leave' }, true).catch(() => {});
      return;
    }
    this.inFlight = 0;
    this.readyState = 1;
    this.cursor = d.cursor;
    offset = d.now - (start + Date.now()) / 2;
    this.best = Date.now() - start;
    enter({ ...d.session, state: d.state, history: d.events.filter((e) => e.type === 'chat') });
    this.apply(d);
    this.schedule(25);
  }
  apply(d) {
    this.confirmedMediaId = d.state?.mediaId;
    const signature = JSON.stringify([d.away, d.locked, d.controller, d.controlVersion, d.people]);
    if (this.roster !== signature || this.lost) {
      this.roster = signature;
      roster(d);
    }
    this.lost = false;
    for (const e of d.events) {
      if (e.index <= this.cursor) continue;
      if (e.type === 'transport') applyGuestCommand(e, d.now);
      if (e.type === 'chat') chat(e, true);
      if (e.type === 'reaction') fly(e.text);
      if (e.type === 'signal') {
        const task = (this.signals.get(e.from) || Promise.resolve())
          .then(() => {
            if (socket === this) return signal(e.from, e.data);
          })
          .catch(() => {
            if (socket === this && !host()) recover();
          });
        this.signals.set(e.from, task);
      }
      if (e.type === 'audio')
        audioSignal(e.from, e.data).catch(() =>
          toast('Voice connection failed. Try joining voice again.')
        );
    }
    this.cursor = d.cursor;
    if (!host() && d.state) applyPlayback(d.state);
    receiveCaptions(d.caption);
  }
  async poll() {
    if (this.busy || this.readyState !== 1) return;
    this.busy = true;
    const start = Date.now();
    const ops = [];
    let size = 0;
    for (const op of this.pending) {
      size += JSON.stringify(op).length;
      if (ops.length >= 40 || size > 60000) break;
      ops.push(op);
    }
    this.inFlight = ops.at(-1)?.seq || 0;
    try {
      const d = await roomRequest({ ...this.id, type: 'poll', ops, cursor: this.cursor });
      if (this !== socket || this.readyState !== 1) return;
      const rtt = Date.now() - start;
      if (rtt <= this.best + 30 || Math.abs(d.now - Date.now() - offset) > 2000) {
        this.best = rtt;
        offset = d.now - start - rtt / 2;
      }
      this.pending = this.pending.filter((op) => op.seq > d.ack);
      this.apply(d);
    } catch (e) {
      if (this !== socket || this.readyState !== 1) return;
      if (e.status >= 400 && e.status < 500) {
        this.id = null;
        leave(e.message, false);
        return;
      }
      if (!this.lost) {
        this.lost = true;
        $('linkState').textContent = 'Reconnecting to room…';
        if (!host() && !v.srcObject) v.pause();
      }
      if (!(e instanceof RoomError)) console.error(e);
    } finally {
      this.busy = false;
      this.schedule(
        this.lost ? 1600 : this.pending.length ? 20 : document.hidden ? 2000 : host() ? 620 : 475
      );
    }
  }
}
