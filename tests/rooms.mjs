import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDB } from '../src/db.mjs';
import worker from '../src/service.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const env = { DB: newDB() };
const url = 'https://room.test';
const get = (path) => worker.fetch(new Request(url + path), env);
async function post(x, status = 200) {
  const r = await worker.fetch(
    new Request(url + '/api/rooms', {
      method: 'POST',
      body: JSON.stringify(x),
      headers: { 'content-type': 'application/json' },
    }),
    env
  );
  const data = await r.json();
  assert.equal(r.status, status, JSON.stringify(data));
  return data;
}
const create = async () => (await post({ type: 'create', name: 'Host' })).session;
const join = async (code) => (await post({ type: 'join', name: 'Guest', code })).session;
const poll = ({ code, secret }, ...ops) => post({ code, secret, type: 'poll', ops });
test('service check and every asset used by the app', async () => {
  assert.deepEqual(await (await get('/health')).json(), { ok: true });
  for (const f of [
    '/',
    '/app.js',
    '/qr.js',
    '/rooms.js',
    '/assets/orbit.webp',
    '/assets/sample.mp4',
    '/styles.css',
    '/icons.js',
    '/video.js',
    '/subtitles.js',
    '/convert-worker.js',
    '/tracks-worker.js',
    '/audio.js',
    '/tracks.js',
  ]) {
    const r = await get(f);
    assert.equal(r.status, 200, f);
    assert.deepEqual(
      Buffer.from(await r.arrayBuffer()),
      readFileSync('public' + (f === '/' ? '/index.html' : f))
    );
  }
});
test('code entry, QR invite and old server mismatch', () => {
  const context = { location: { origin: url }, URL };
  vm.runInNewContext(readFileSync('public/rooms.js', 'utf8'), context);
  for (const s of ['abcd 2345', 'ABCD-2345', url + '/?room=ABCD2345', url + '/#ABCD2345'])
    assert.equal(context.parseInvite(s), 'ABCD2345');
  assert.throws(() => context.parseInvite('http://192.168.1.5:8787/#ABCD2345'), /another server/);
  assert.throws(() => context.parseInvite('00000000'));
  vm.runInNewContext(readFileSync('public/qr.js', 'utf8'), context);
  const qr = new context.QRCode(0, 0);
  qr.addData(url + '/?room=ABCD2345');
  qr.make();
  assert.ok(qr.getModuleCount() > 12);
});
test('host and phone see one room, sample sync, seek, chat, targeted signaling and exit', async () => {
  const h = await create();
  const sample = {
    mediaId: 'first',
    sample: true,
    position: 0,
    duration: 30,
    size: 1050,
    file: 'Orbit.mp4',
    playing: true,
  };
  await poll(h, { seq: 1, type: 'sync', state: sample });
  const g = await join(h.code);
  assert.equal(g.host, h.id);
  const start = await poll(g);
  assert.equal(start.people.length, 2);
  assert.equal(start.state.sample, true);
  assert.equal(start.state.playing, true);
  assert.ok(!JSON.stringify(start).includes(h.secret));
  await poll(
    g,
    { seq: 1, type: 'sync', state: { ...sample, position: 15 } },
    { seq: 2, type: 'chat', text: 'Hi' },
    { seq: 3, type: 'signal', to: h.id, data: { start: true } }
  );
  const r = await poll(h);
  assert.equal(r.state.position, 0);
  assert.equal(r.events.length, 2);
  assert.equal(r.events[1].data.start, true);
  await poll(h, { seq: 2, type: 'sync', state: { ...sample, position: 16, playing: false } });
  const reply = await poll(g, { seq: 2, type: 'chat', text: 'Hi' });
  assert.equal(reply.state.position, 16);
  assert.equal(reply.state.playing, false);
  assert.equal(reply.events.length, 1);
  await post({ type: 'poll', code: h.code, secret: 'invalid' }, 403);
  await post({ ...h, type: 'leave' });
  await post({ ...g, type: 'poll' }, 404);
  const error = await post({ type: 'join', code: h.code }, 404);
  assert.match(error.message, /fresh code/);
});
test('concurrent joins, lock, guest removal and host expiry', async () => {
  const h = await create();
  const guests = await Promise.all(Array.from({ length: 5 }, () => join(h.code)));
  assert.equal((await poll(h)).people.length, 6);
  await post({ type: 'join', code: h.code }, 409);
  await poll(h, { type: 'kick', seq: 1, to: guests[1].id }, { type: 'lock', seq: 2, locked: true });
  await post({ ...guests[1], type: 'poll' }, 403);
  await post({ type: 'join', code: h.code }, 403);
  await env.DB.prepare('UPDATE rooms SET expires=0 WHERE code=?').bind(h.code).run();
  await post({ ...h, type: 'poll' }, 404);
});
test('subtitle sharing is host-only, optional, isolated and bound to one movie', async () => {
  const h = await create(),
    g = await join(h.code),
    stranger = await create();
  const state = {
    file: 'test.webm',
    size: 1234,
    duration: 8,
    playing: false,
    position: 0,
    mediaId: 'sample2',
  };
  await poll(h, { type: 'sync', seq: 1, state });
  const text = '00:00:01,000 --> 00:00:05,000\nHi';
  const payload = { type: 'shareText', text, filename: 'test.srt', mediaId: 'sample2' };
  await post({ ...g, ...payload }, 403);
  await post({ ...h, ...payload });
  const first = await poll(g);
  assert.equal(first.caption.name, 'test.srt');
  assert.ok(!Object.hasOwn(first.caption, 'text'));
  const request = { type: 'fetchText', id: first.caption.id };
  assert.equal((await post({ ...g, ...request })).text, text);
  await post({ ...stranger, ...request }, 404);
  await post({ ...h, ...payload, text: null });
  assert.equal((await poll(g)).caption, null);
  await post({ ...h, ...payload });
  await poll(h, { type: 'sync', seq: 2, state: { ...state, mediaId: 'next' } });
  assert.equal((await poll(g)).caption, null);
  await post({ ...g, ...request }, 404);
});
