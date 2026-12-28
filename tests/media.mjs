import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const media = {};
for (const file of ['video', 'subtitles'])
  vm.runInNewContext(readFileSync('public/' + file + '.js', 'utf8'), media);
test('720 / 1080 adaptive quality with hysteresis and viewer and host caps', () => {
  const s = { level: 720 };
  const good = { capacity: 6500000, loss: 0.001, rtt: 0.05 },
    bad = { capacity: 1100000, loss: 0.052, rtt: 0.5 };
  for (let i = 0; i < 3; i++) assert.equal(media.adaptQuality(s, good, 'auto', 'auto'), 720);
  s.level = media.adaptQuality(s, good, 'auto', 'auto');
  assert.equal(s.level, 1080);
  assert.equal(media.adaptQuality(s, bad, 'auto', 'auto'), 1080);
  assert.equal(media.adaptQuality(s, bad, 'auto', 'auto'), 720);
  assert.equal(media.adaptQuality(s, bad, 'auto', '1080'), 1080);
  assert.equal(media.adaptQuality(s, good, '720', '1080'), 720);
  assert.equal(media.adaptQuality(s, good, '1080', '720'), 720);
  for (const [w, h, x, y] of [
    [3840, 2160, 1920, 1080],
    [960, 540, 1920, 1080],
    [720, 1280, 1080, 1920],
  ]) {
    const a = media.videoBox(w, h, 1080);
    assert.equal(a.width, x);
    assert.equal(a.height, y);
  }
  const p = media.videoBox(1440, 1080, 720);
  assert.equal(p.width, 1280);
  assert.equal(p.height, 720);
  assert.equal(p.x, 160);
});
test('subtitle format handling, overlapping cues and seeking', () => {
  const cues = media.parseCaptions(
    '1\r\n00:00:01,200 --> 00:00:03,000\r\n<i>Hi</i>\r\n\r\n2\n00:00:02,000 --> 00:00:04,000\nदोस्त'
  );
  assert.equal(media.lineAt(cues, 0), '');
  assert.equal(media.lineAt(cues, 2.5), 'Hi\nदोस्त');
  assert.equal(media.lineAt(cues, 4), '');
  assert.equal(media.lineAt(cues, 1.2), 'Hi');
  assert.equal(
    media.lineAt(media.parseCaptions('WEBVTT\n\n00:01.000 --> 00:03.000 align:start\nWelcome'), 2),
    'Welcome'
  );
  assert.equal(
    media.lineAt(
      media.parseCaptions('Dialogue: 0,0:00:01.00,0:00:08.00,Default,,0,0,0,,{\\i1}Hello,\\Nworld'),
      3
    ),
    'Hello,\nworld'
  );
  assert.equal(media.parseCaptions('bad').length, 0);
  assert.equal(
    media.livePosition({ position: 12.5, duration: 15, stamp: 1000, playing: true }, 1800),
    13.3
  );
});

test('Auto requires measurements, downgrades on playback problems and recovers gradually', () => {
  const state = { level: 720 };
  const step = (m) => (state.level = media.adaptQuality(state, m, 'auto', null));
  for (let i = 0; i < 6; i++) assert.equal(step({}), 720);
  const good = { capacity: 6100000, rtt: 0.06, loss: 0.001 };
  for (let i = 0; i < 3; i++) assert.equal(step(good), 720);
  assert.equal(step(good), 1080);
  assert.equal(step({ ...good, froze: true }), 1080);
  assert.equal(step(good), 1080);
  assert.equal(step({ ...good, drops: 0.24 }), 720);
  for (let i = 0; i < 5; i++) assert.equal(step(good), 720);
  assert.equal(step(good), 1080);
  assert.equal(step({ ...good, limited: true }), 1080);
  assert.equal(step({ ...good, limited: true }), 720);
  assert.equal(media.qualityMode('1080', null), '1080');
  assert.equal(media.qualityMode('1080', 'auto'), 'auto');
  assert.equal(media.qualityMode('auto', '720'), '720');
  assert.equal(media.qualityMode('auto', '1080'), '1080');
  assert.equal(media.qualityMode('720', '1080'), '720');
});
test('Viewer feedback is calculated from fresh packets and frames', () => {
  const old = {
    id: 1,
    packetsReceived: 7200,
    packetsLost: 5,
    framesDecoded: 510,
    framesDropped: 4,
    freezeCount: 1,
  };
  const next = {
    id: 1,
    packetsReceived: 7295,
    packetsLost: 10,
    framesDecoded: 600,
    framesDropped: 14,
    freezeCount: 2,
  };
  assert.equal(media.deliverySample(old, old), null);
  assert.equal(media.deliverySample({ ...old, id: 2 }, next), null);
  const sample = media.deliverySample(old, next);
  assert.equal(sample.drops, 0.1);
  assert.equal(sample.loss, 0.05);
  assert.equal(sample.froze, true);
  assert.equal(sample.receiving, true);
});
