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

test('capture follows film frames, skips repeats and handles high FPS and backward seeking', () => {
  for (const fps of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]) {
    const feed = {};
    for (let i = 0; i < 240; i++) {
      assert.equal(media.frameDue(feed, i / fps), fps <= 30 || i % 2 === 0);
      assert.equal(media.frameDue(feed, i / fps), false);
    }
    assert.equal(media.frameDue(feed, 0), true);
  }
});
test('frame callback and fallback timer stop together when a feed is released', () => {
  let cb,
    timer,
    draws = 0;
  const ctx = {
    v: {
      requestVideoFrameCallback(f) {
        cb = f;
        return 4;
      },
      cancelVideoFrameCallback(id) {
        assert.equal(id, 4);
        cb = null;
      },
    },
    performance: { now: () => 2 },
    setInterval(f) {
      timer = f;
      return 10;
    },
    clearInterval(id) {
      assert.equal(id, 10);
      timer = null;
    },
  };
  vm.runInNewContext(readFileSync('public/video.js', 'utf8'), ctx);
  const feed = { draw: () => draws++ };
  ctx.paceFeed(feed);
  cb(2, { mediaTime: 1 });
  timer();
  assert.equal(draws, 1);
  const late = cb;
  feed.stop();
  late(3, { mediaTime: 2 });
  assert.equal(cb, null);
  assert.equal(timer, null);
  assert.equal(draws, 1);
  ctx.v = {};
  ctx.paceFeed(feed);
  timer();
  assert.equal(draws, 2);
  feed.stop();
  assert.equal(timer, null);
});
test('buffering honors browser units and unavailable controls', () => {
  const receiver = { jitterBufferTarget: null, playoutDelayHint: null };
  assert.equal(media.bufferMovie(receiver, 180), true);
  assert.equal(receiver.jitterBufferTarget, 180);
  assert.equal(receiver.playoutDelayHint, null);
  const fallback = {
    set jitterBufferTarget(ms) {
      throw Error('unsupported');
    },
    playoutDelayHint: null,
  };
  assert.equal(media.bufferMovie(fallback, 300), true);
  assert.equal(fallback.playoutDelayHint, 0.3);
  assert.equal(media.bufferMovie({}, 180), false);
  assert.equal(media.bufferMovie(null, 180), false);
});
test('receiver adjusts audio and video together only for sustained jitter, then recovers', () => {
  const pair = [{ jitterBufferTarget: 800 }, { jitterBufferTarget: 800 }];
  const p = {
    pc: { getReceivers: () => pair },
    bufferSupported: true,
    previousVideo: { jitterBufferEmittedCount: 100, jitterBufferDelay: 5 },
  };
  const step = (jitter) =>
    media.tuneMovie(
      p,
      { jitter, jitterBufferEmittedCount: 120, jitterBufferDelay: 10 },
      { receiving: true, loss: 0 }
    );
  step(0.08);
  assert.equal(p.bufferSeconds, 0.25);
  assert.equal(pair[0].jitterBufferTarget, 800);
  step(0.01);
  step(0.08);
  assert.equal(pair[0].jitterBufferTarget, 800);
  step(0.08);
  assert.deepEqual(
    pair.map((r) => r.jitterBufferTarget),
    [1000, 1000]
  );
  for (let i = 0; i < 8; i++) step(0.09);
  assert.deepEqual(
    pair.map((r) => r.jitterBufferTarget),
    [1200, 1200]
  );
  for (let i = 0; i < 11; i++) step(0.01);
  assert.equal(pair[1].jitterBufferTarget, 1200);
  step(0.01);
  assert.equal(pair[1].jitterBufferTarget, 1100);
  for (let i = 0; i < 50; i++) step(0.01);
  assert.deepEqual(
    pair.map((r) => r.jitterBufferTarget),
    [800, 800]
  );
});
test('guest movie time accounts for measured delay without moving behind a resume point', () => {
  const time = { playing: true, stamp: 500, position: 5, duration: 90 };
  const p = { time, timeReceived: 500, playFrom: 5, bufferSeconds: 0.25 };
  const ctx = {
    Date: { now: () => 1000 },
    room: { host: 'h' },
    host: () => false,
    v: { srcObject: {}, currentTime: 15 },
    latest: time,
    peers: new Map([['h', p]]),
    offset: 0,
  };
  vm.runInNewContext(readFileSync('public/video.js', 'utf8'), ctx);
  assert.equal(ctx.playbackTime(), 5.25);
  time.stamp = 900;
  assert.equal(ctx.playbackTime(), 5);
  time.playing = false;
  assert.equal(ctx.playbackTime(), 5);
  ctx.v.srcObject = null;
  assert.equal(ctx.playbackTime(), 15);
});

test('Auto resists low-RTT upgrades without bandwidth and reacts to actual decoder stalls', () => {
  const state = { level: 720 };
  const step = (m) => (state.level = media.adaptQuality(state, m, 'auto', null));
  for (const capacity of [0, 5000000]) {
    for (let i = 0; i < 8; i++) assert.equal(step({ capacity, receiving: true, rtt: 0.02 }), 720);
  }
  for (let i = 0; i < 4; i++) step({ capacity: 6500000, receiving: true });
  assert.equal(state.level, 1080);
  const slow = media.deliverySample(
    { id: 1, framesDecoded: 100, totalDecodeTime: 1 },
    { id: 1, framesDecoded: 148, totalDecodeTime: 2.8, framesPerSecond: 24 }
  );
  assert.equal(slow.struggling, true);
  assert.equal(step(slow), 1080);
  assert.equal(step(slow), 720);
  const freeze = media.deliverySample(
    { id: 1, freezeCount: 0, totalFreezesDuration: 0 },
    { id: 1, freezeCount: 1, totalFreezesDuration: 0.51 }
  );
  assert.equal(freeze.stalled, true);
  state.level = 1080;
  assert.equal(step(freeze), 720);
  assert.equal(media.adaptQuality(state, freeze, 'auto', '1080'), 1080);
});

test('severe stalls grow the buffer without requiring new decoded frames', () => {
  const receivers = [{ jitterBufferTarget: 800 }, { jitterBufferTarget: 800 }];
  const p = { pc: { getReceivers: () => receivers }, bufferSupported: true,
    previousVideo: { jitterBufferEmittedCount: 20, jitterBufferDelay: 1 } };
  media.tuneMovie(p, p.previousVideo, { stalled: true, receiving: false });
  assert.deepEqual(receivers.map(x => x.jitterBufferTarget), [1000, 1000]);
  media.tuneMovie(p, { jitterBufferEmittedCount: 30, jitterBufferDelay: 12 },
    { receiving: true, loss: 0 });
  assert.equal(p.bufferSeconds, 1.1);
});

test('a delayed clock update uses its send time and a seek still resets the playback floor', () => {
  const dc = {}, p = { id: 'host', bufferSeconds: 0.8 };
  let now = 1500;
  const ctx = { Date: { now: () => now }, room: { host: 'host' }, host: () => false,
    v: { srcObject: {} }, peers: new Map([['host', p]]), latest: { duration: 100 },
    mediaId: 'movie', updateTransport() {}, clock() {}, offset: 0 };
  vm.runInNewContext(readFileSync('public/video.js', 'utf8'), ctx);
  ctx.bindControls(p, dc);
  const tick = (position, stamp) => dc.onmessage({data: JSON.stringify({
    type: 'time', media: 'movie', playing: true, stamp, position
  })});
  tick(2, 1500);
  now = 3100;
  tick(3.1, 2600);
  assert.ok(Math.abs(ctx.playbackTime() - 2.8) < 0.001);
  tick(51, 3100);
  assert.equal(ctx.playbackTime(), 51);
});

test('sharing never captures the media element and shares one canvas per resolution', () => {
  let nativeCalls = 0, paints = 0, ticks = 0, stopped = 0, terminated = 0;
  const peers = new Map();
  const ctx = vm.createContext({
    document: {
      hidden: false,
      createElement(type) {
        assert.equal(type, 'canvas');
        return {
          getContext: () => ({ drawImage: () => paints++ }),
          captureStream: () => ({ getVideoTracks: () => [{ stop: () => stopped++ }] }),
        };
      },
    },
    Worker: class {
      constructor(url) {
        assert.equal(url, '/frame-clock.js');
      }
      postMessage() { ticks++; }
      terminate() { terminated++; }
    },
    host: () => true, peers, performance,
    setInterval() { return 1; }, clearInterval() {},
    v: {
      videoWidth: 1920, videoHeight: 1080, readyState: 4, currentTime: 0,
      captureStream() { nativeCalls++; throw Error('No native capture allowed'); },
    },
  });
  vm.runInContext(readFileSync('public/video.js', 'utf8'), ctx);
  const first = ctx.getFeed(720);
  assert.equal(first.canvas.width, 1280);
  peers.set('one', { sender: { track: first.track } });
  assert.equal(ctx.getFeed(720), first);
  peers.set('two', { sender: { track: first.track } });
  const full = ctx.getFeed(1080);
  assert.equal(full.canvas.width, 1920);
  assert.equal(nativeCalls, 0);
  peers.delete('one');
  ctx.releaseFeeds();
  assert.equal(stopped, 1);
  assert.equal(ctx.getFeed(720), first);
  ctx.document.hidden = true;
  ctx.updateFrameClock();
  const clock = vm.runInContext('frameClock', ctx);
  ctx.v.currentTime = 1;
  clock.onmessage();
  assert.equal(paints, 3);
  assert.equal(ticks, 1);
  peers.clear();
  ctx.releaseFeeds();
  clock.onmessage();
  assert.equal(ticks, 1);
  assert.equal(stopped, 2);
  assert.equal(terminated, 1);
});

test('first movie announcement waits for a drawable frame and later pauses still sync', () => {
  const source = readFileSync('public/app.js', 'utf8');
  const events = [];
  const ctx = {
    host: () => true, playerFile: { name: 'video', size: 100 }, sampleFile: null,
    mediaId: 'a', sendInstant() {}, send: (type, {state}) => events.push(state),
    v: { duration: 20, readyState: 1, videoWidth: 1920, videoHeight: 1080, currentTime: 0 },
  };
  vm.runInNewContext('let announcedMovie = null;\n' +
    source.slice(source.indexOf('function broadcast()'), source.indexOf('function sync(')), ctx);
  ctx.broadcast();
  assert.equal(events.length, 0);
  ctx.v.readyState = 4;
  ctx.broadcast();
  ctx.v.readyState = 1;
  ctx.broadcast();
  assert.equal(events.length, 2);
  assert.equal(events[1].playing, false);
  ctx.mediaId = 'b';
  ctx.broadcast();
  assert.equal(events.length, 2);
  ctx.v.readyState = 2;
  ctx.broadcast();
  assert.equal(events[2].mediaId, 'b');
});

test('compatibility codec preference keeps all fallback codecs and only changes movie video', () => {
  const sender = {};
  const codecs = ['H264', 'VP8', 'rtx'].map((c) => ({ mimeType: 'video/' + c }));
  const ctx = { RTCRtpSender: { getCapabilities: () => ({ codecs }) } };
  vm.runInNewContext(readFileSync('public/video.js', 'utf8'), ctx);
  let selected;
  const pc = { getTransceivers: () => [
    { sender: {}, setCodecPreferences: () => { selected = 'wrong sender'; } },
    { sender, setCodecPreferences: (list) => { selected = list; } },
  ] };
  ctx.preferCompatibleCodec(pc, sender);
  assert.deepEqual(Array.from(selected), [codecs[1], codecs[0], codecs[2]]);
  assert.doesNotThrow(() => ctx.preferCompatibleCodec({}, sender));
});

test('Auto requests the 720p floor even under encoder pressure', async () => {
  const settings = { encodings: [{}] };
  const ctx = { quality: 'auto' };
  vm.runInNewContext(readFileSync('public/video.js', 'utf8'), ctx);
  const p = {
    level: 720,
    sender: { track: { readyState: 'live' }, getParameters: () => settings, setParameters() {} },
  };
  await ctx.limitSender(p);
  assert.equal(settings.degradationPreference, 'maintain-resolution');
  assert.equal(settings.encodings[0].scaleResolutionDownBy, 1);
  p.level = 1080;
  await ctx.limitSender(p);
  assert.equal(settings.degradationPreference, 'balanced');
  p.preference = '1080';
  await ctx.limitSender(p);
  assert.equal(settings.degradationPreference, 'maintain-resolution');
});

test('a missing video offer retries once and stops after a connection or movie change', () => {
  const code = readFileSync('public/app.js', 'utf8');
  const source = code.slice(code.indexOf('function requestStream()'), code.indexOf('function makePeer('));
  const els = {};
  const signals = [];
  let callback;
  const ctx = {
    mediaId: 'm1', mediaToken: 0, qualityChosen: false,
    host: () => false, room: { host: 'H' }, latest: { file: 'movie' }, localMode: false,
    away: false, repair: null, socket: {}, window: { RTCPeerConnection: true },
    v: { srcObject: null, readyState: 0 }, peers: new Map(),
    $: (id) => (els[id] ??= {}), forget() {}, paintQuality() {}, resetMedia() {},
    setTimeout(fn) { callback = fn; return 1; }, clearTimeout() {},
    send(kind, body) { if (kind === 'signal') signals.push(body); },
  };
  vm.runInNewContext(source, ctx);
  ctx.requestStream();
  callback();
  callback();
  assert.equal(signals.length, 2);
  assert.match(els.notice.textContent, /No response/);
  ctx.requestStream();
  ctx.peers.set('H', {});
  callback();
  assert.equal(signals.length, 3);
  ctx.peers.clear();
  ctx.requestStream();
  ctx.mediaToken++;
  callback();
  assert.equal(signals.length, 4);
});
