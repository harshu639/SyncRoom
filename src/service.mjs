import { serveAsset } from './assets.mjs';
const tracks = new Map();
const shareInfo = (code, r) => {
  const t = tracks.get(code);
  return t && t.mediaId === r.state?.mediaId
    ? { id: t.id, name: t.name, mediaId: t.mediaId }
    : null;
};
export async function purge(db) {
  const now = Date.now();
  await db.prepare('DELETE FROM rooms WHERE expires<=?').bind(now).run();
  for (const code of tracks.keys()) {
    if (!(await db.prepare('SELECT code FROM rooms WHERE code=?').bind(code).first()))
      tracks.delete(code);
  }
}
// Room control, chat, signaling and host-approved subtitle text. No video bytes.
const iceServers = process.env.ICE_SERVERS
  ? JSON.parse(process.env.ICE_SERVERS)
  : [{ urls: 'stun:stun.l.google.com:19302' }];
if (!Array.isArray(iceServers) || iceServers.some((s) => !s?.urls))
  throw Error('ICE_SERVERS must be a JSON array of ICE server objects');
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const key = (n) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => alphabet[x % 32]).join('');
const trim = (s, n) => (typeof s === 'string' ? s.trim().slice(0, n) : '');
const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
const fail = (message, status = 400) => json({ message }, status);
const lifetime = 120000;
const codeFormat = /^[A-HJ-NP-Z2-9]{8}$/;
const missing =
  'Room not found. Ask the host for a fresh code from this website. Old app codes won’t work.';
function member(name, host, now) {
  return {
    name: trim(name, 24) || 'Guest',
    id: key(12),
    secret: key(32),
    host,
    seen: now,
    seq: 0,
    ready: false,
    voice: false,
    muted: false,
  };
}
function view(code, r, p, after, opening, now) {
  const people = r.people.map(({ id, name, host, ready, voice, muted }) => ({
    id,
    name,
    host,
    ready,
    voice,
    muted,
  }));
  const events = r.events.filter(
    (e) => e.index > after && (!e.to || e.to === p.id) && (!opening || e.type === 'chat')
  );
  return json({
    now,
    people,
    locked: r.locked,
    controller: r.people.some((o) => o.id === r.controller) ? r.controller : null,
    controlVersion: r.controlVersion,
    away: now - r.people[0].seen > 24000,
    state: r.state,
    caption: shareInfo(code, r),
    events,
    cursor: r.cursor,
    ack: p.seq,
    ...(opening
      ? {
          session: {
            code,
            id: p.id,
            secret: p.secret,
            title: r.title,
            host: r.people[0].id,
            ice: iceServers,
          },
        }
      : {}),
  });
}
function update(r, p, m, now) {
  const target = r.people.find((o) => o.id === m.to && o !== p);
  function publish(data) {
    r.events.push({ type: m.type, index: ++r.cursor, at: now, from: p.id, ...data });
  }
  switch (m.type) {
    case 'delegate':
      if (p.host && (m.to === null || (target && !target.host))) {
        r.controller = target?.id ?? null;
        r.controlVersion++;
      }
      break;
    case 'transport': {
      if (
        p.host ||
        p.id !== r.controller ||
        m.controlVersion !== r.controlVersion ||
        !r.state ||
        m.mediaId !== r.state.mediaId
      )
        break;
      if (!['play', 'pause', 'seek', 'skip'].includes(m.action)) break;
      if (
        m.action === 'seek' &&
        (!Number.isFinite(m.value) || m.value < 0 || m.value > r.state.duration)
      )
        break;
      if (m.action === 'skip' && ![5, -5].includes(m.value)) break;
      publish({
        to: r.people[0].id,
        action: m.action,
        value: ['seek', 'skip'].includes(m.action) ? m.value : null,
        at: now,
        mediaId: m.mediaId,
        controlVersion: r.controlVersion,
      });
      break;
    }
    case 'lock':
      if (p.host) r.locked = !!m.locked;
      break;
    case 'kick':
      if (p.host && target) r.people.splice(r.people.indexOf(target), 1);
      break;
    case 'ready':
      p.ready = !!m.ready;
      break;
    case 'voice':
      p.voice = !!m.voice;
      p.muted = !!m.muted;
      break;
    case 'reaction':
    case 'chat': {
      const text = trim(m.text, m.type === 'chat' ? 500 : 12);
      if (text) publish({ name: p.name, text });
      break;
    }
    case 'audio':
    case 'signal':
      if (
        target &&
        (m.type === 'audio' ? p.voice && target.voice : p.host || target.host) &&
        m.data &&
        typeof m.data === 'object' &&
        JSON.stringify(m.data).length < 18000
      )
        publish({ to: target.id, data: m.data });
      break;
    case 'sync': {
      const s = m.state;
      if (
        p.host &&
        s &&
        Number.isSafeInteger(s.size) &&
        s.size > 0 &&
        s.size <= 2 ** 40 &&
        Number.isFinite(s.duration) &&
        s.duration > 0 &&
        s.duration < 1e7 &&
        Number.isFinite(s.position) &&
        s.position >= 0 &&
        s.position <= s.duration + 1
      ) {
        r.state = {
          file: trim(s.file, 160),
          size: s.size,
          duration: s.duration,
          position: s.position,
          stamp: now,
          playing: !!s.playing,
          sample: s.sample === true,
          mediaId: trim(s.mediaId, 48),
        };
      }
      break;
    }
  }
}
async function roomApi(db, input) {
  const { type, code, secret, name } = input;
  const query = (s, ...args) => db.prepare(s).bind(...args);
  if (type === 'create') {
    const now = Date.now(),
      p = member(name, true, now);
    const r = {
      people: [p],
      title: trim(input.title, 48) || 'Movie night',
      events: [],
      cursor: 0,
      locked: false,
      controller: null,
      controlVersion: 0,
      state: null,
    };
    await query('DELETE FROM rooms WHERE expires<=?', now).run();
    if ((await query('SELECT COUNT(*) AS n FROM rooms').first()).n >= 100)
      return fail('The server is full. Try again later.', 503);
    for (let i = 0; i < 4; i++) {
      const id = key(8);
      const out = await query(
        'INSERT OR IGNORE INTO rooms(code,expires,body) VALUES(?,?,?)',
        id,
        now + lifetime,
        JSON.stringify(r)
      ).run();
      if (out.meta.changes) {
        tracks.delete(id);
        return view(id, r, p, 0, true, now);
      }
    }
    return fail('Could not allocate a code. Please retry.', 503);
  }
  if (typeof code !== 'string' || !codeFormat.test(code))
    return fail('Enter the eight-character code from Invite.');
  if (!['join', 'poll', 'leave', 'shareText', 'fetchText'].includes(type))
    return fail('Invalid room operation.');
  const ops = Array.isArray(input.ops) ? input.ops : [];
  if (ops.length > 64) return fail('Too many events.');
  // A revision check prevents two simultaneous joins or control changes from overwriting each other.
  for (let attempt = 0; attempt < 9; attempt++) {
    const row = await query('SELECT rev,expires,body FROM rooms WHERE code=?', code).first();
    const now = Date.now();
    if (!row || row.expires <= now)
      return fail(type === 'join' ? missing : 'This room ended. Ask the host for a new code.', 404);
    const r = JSON.parse(row.body);
    r.people = r.people.filter((p) => p.host || now - p.seen < lifetime);
    let p = r.people.find((x) => x.secret === secret);
    if (type === 'join') {
      if (r.locked) return fail('The host has locked this room.', 403);
      if (r.people.length >= 6) return fail('This room is full.', 409);
      p = member(name, false, now);
      r.people.push(p);
    } else if (!p) return fail('Your session has ended. Rejoin with a fresh invite.', 403);
    if (type === 'shareText') {
      if (!p.host) return fail('Only the host can share subtitles.', 403);
      if (!r.state || input.mediaId !== r.state.mediaId)
        return fail('Wait for your video to load.', 409);
      if (input.text === null) {
        tracks.delete(code);
        return json({ caption: null });
      }
      if (typeof input.text !== 'string' || !input.text || Buffer.byteLength(input.text) > 524288)
        return fail('Shared subtitles must be smaller than 512 KB.', 413);
      tracks.set(code, {
        id: key(12),
        mediaId: r.state.mediaId,
        name: trim(input.filename, 110) || 'Room subtitles',
        text: input.text,
      });
      return json({ caption: shareInfo(code, r) });
    }
    if (type === 'fetchText') {
      const caption = shareInfo(code, r);
      if (!caption || input.id !== caption.id)
        return fail('Subtitles changed. Retry in a moment.', 404);
      return json({ caption, text: tracks.get(code).text });
    }
    const after = Number.isSafeInteger(input.cursor) ? input.cursor : 0;
    if (type === 'leave' && p.host) {
      const out = await query('DELETE FROM rooms WHERE code=? AND rev=?', code, row.rev).run();
      if (out.meta.changes) {
        tracks.delete(code);
        return json({ closed: true });
      }
      continue;
    }
    if (type === 'poll' && !ops.length && now - p.seen < 8000)
      return view(code, r, p, after, false, now);
    p.seen = now;
    if (type === 'leave') r.people.splice(r.people.indexOf(p), 1);
    for (const m of ops) {
      if (!m || m.seq !== p.seq + 1) continue;
      update(r, p, m, now);
      p.seq = m.seq;
    }
    if (r.controller && !r.people.some((x) => x.id === r.controller)) {
      r.controller = null;
      r.controlVersion++;
    }
    let chats = 0,
      bytes = 0;
    r.events = r.events
      .reverse()
      .filter((e) => {
        if (e.type === 'chat') return ++chats <= 50;
        if (now - e.at > 45000) return false;
        bytes += JSON.stringify(e).length;
        return bytes <= 160000;
      })
      .reverse();
    const out = await query(
      'UPDATE rooms SET body=?,expires=?,rev=rev+1 WHERE code=? AND rev=?',
      JSON.stringify(r),
      r.people[0].seen + lifetime,
      code,
      row.rev
    ).run();
    if (out.meta.changes && tracks.get(code)?.mediaId !== r.state?.mediaId) tracks.delete(code);
    if (out.meta.changes)
      return type === 'leave'
        ? json({ closed: true })
        : view(code, r, p, after, type === 'join', now);
  }
  return fail('Room busy. Retrying…', 503);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/health') {
        await env.DB.prepare('SELECT code FROM rooms LIMIT 1').first();
        return json({ ok: true });
      }
      if (url.pathname !== '/api/rooms') return serveAsset(url.pathname, request, env);
      if (
        request.method !== 'POST' ||
        !request.headers.get('content-type')?.startsWith('application/json')
      )
        return fail('Use JSON POST.', 405);
      if (request.headers.get('sec-fetch-site') === 'cross-site')
        return fail('Open the invite in this browser.', 403);
      if (Number(request.headers.get('content-length')) > 850000)
        return fail('Request too large.', 413);
      const data = await request.text();
      if (data.length > 850000) return fail('Request too large.', 413);
      let input;
      try {
        input = JSON.parse(data);
      } catch {
        return fail('Invalid request.');
      }
      if (!input || typeof input !== 'object') return fail('Invalid request.');
      if (input.type !== 'shareText' && data.length > 96000) return fail('Request too large.', 413);
      return await roomApi(env.DB, input);
    } catch (err) {
      console.error('Room service error', err.name, err.message?.slice(0, 130));
      return fail('The room service is temporarily unavailable. Try again shortly.', 503);
    }
  },
};
