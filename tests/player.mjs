import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
test('CRDOWNLOAD uses the underlying format without editing the original, flags missing MP4 metadata', async () => {
  const ctx = { File, Blob, DataView };
  vm.createContext(ctx);
  vm.runInContext(readFileSync('public/files.js', 'utf8'), ctx);
  const data = readFileSync('public/assets/sample.mp4');
  const file = new File([data], 'Unconfirmed 22.crdownload');
  const full = await ctx.prepareDownload(file);
  assert.equal(full.name, 'Unconfirmed 22.mp4');
  assert.equal(file.name, 'Unconfirmed 22.crdownload');
  assert.equal(full.type, 'video/mp4');
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), data);
  const cut = new File([data.subarray(0, 1200)], 'partial.mp4.crdownload');
  ctx.cut = await ctx.prepareDownload(cut);
  assert.ok(vm.runInContext('downloadInfo.get(cut).partial', ctx));
  await assert.rejects(ctx.prepareDownload(new File([], 't.crdownload')), /empty/);
});
test('camera blocked by policy and voice captures only a microphone', () => {
  const app = readFileSync('public/app.js', 'utf8');
  assert.match(readFileSync('src/server.mjs', 'utf8'), /camera=\(\), microphone=\(self\)/);
  assert.equal((app.match(/getUserMedia\(/g) || []).length, 1);
  assert.match(app, /getUserMedia\(\{[^;]+video: false/);
});
test('guest pause state follows the host while the live element keeps playing', () => {
  const p = { time: { playing: false, stamp: 12 }, timeReceived: Date.now() };
  const ctx = {
    v: { paused: false },
    room: { id: 'viewer', host: 'host' },
    peers: new Map([['host', p]]),
    latest: { playing: true, stamp: 11 },
    host: () => false,
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync('public/player.js', 'utf8'), ctx);
  assert.equal(ctx.roomPaused(), true);
  ctx.latest.stamp = 13;
  assert.equal(ctx.roomPaused(), false);
});
