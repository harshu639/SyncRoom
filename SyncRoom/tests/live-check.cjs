require('./local-stun.cjs');
const fs = require('fs');
const vm = require('vm');
const assert = require('node:assert/strict');
const rtc = require('@roamhq/wrtc');
const { RTCVideoSource, RTCVideoSink, RTCAudioSource, RTCAudioSink } = rtc.nonstandard;
const host = new rtc.RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:3478' }] }),
  guest = new rtc.RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:3478' }] });
const audio = new RTCAudioSource(),
  audioTrack = audio.createTrack();
const p = { id: 'viewer', pc: host },
  readings = [],
  msgs = [];
let frameCount = 0,
  voiceSamples = 0;
const active = new Set();
class Canvas {
  getContext() {
    const src = (this.src = new RTCVideoSource());
    active.add(src);
    return {
      drawImage: () => {
        if (this.width < 4) return;
        const w = this.width,
          h = this.height;
        const data = (this.data ??= new Uint8ClampedArray(w * h * 1.5).fill(128));
        data.fill(40 + (frameCount++ % 130), 0, w * h);
        try {
          src.onFrame({ width: w, height: h, data });
        } catch (e) {
          console.error(e.message);
        }
      },
    };
  }
  captureStream() {
    return new rtc.MediaStream([this.src.createTrack()]);
  }
}
const ctx = {
  document: { createElement: () => new Canvas() },
  performance,
  setInterval,
  clearInterval,
  MediaStream: rtc.MediaStream,
  quality: '720',
  room: { host: 'Laptop' },
  host: () => true,
  peers: new Map([[p.id, p]]),
  p,
  v: {
    videoWidth: 1920,
    videoHeight: 1080,
    readyState: 4,
    seeking: false,
    paused: false,
    get currentTime() {
      return Date.now() / 1000;
    },
  },
  audioTrack,
  broadcast() {},
  $: (id) => (id === 'qualityInfo' ? null : {}),
  console,
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('public/video.js', 'utf8'), ctx);
const call = (code) => vm.runInContext(code, ctx);
const sinks = [];
guest.ontrack = (e) => {
  if (e.track.kind === 'video') {
    const sink = new RTCVideoSink(e.track);
    sinks.push(sink);
    sink.onframe = (event) => {
      const { width, height } = event.frame;
      const res = width + 'x' + height;
      if (readings.at(-1) !== res) {
        readings.push(res);
        console.log('RECEIVED', res);
      }
    };
  } else {
    const sink = new RTCAudioSink(e.track);
    sinks.push(sink);
    sink.ondata = (e) => {
      voiceSamples += e.samples.length;
    };
  }
};
let dc;
guest.ondatachannel = (e) => {
  dc = e.channel;
  dc.onmessage = ({ data }) => msgs.push(JSON.parse(data));
};
const list1 = [],
  list2 = [];
function ice(a, b, list) {
  a.onicecandidate = ({ candidate }) => {
    if (!candidate) return;
    if (b.remoteDescription) b.addIceCandidate(candidate).catch(console.error);
    else list.push(candidate);
  };
}
ice(host, guest, list1);
ice(guest, host, list2);
const wait = async (fn, label) => {
  let start = Date.now();
  while (!fn()) {
    if (Date.now() - start > 9000)
      throw Error(
        'Time out ' +
          label +
          ' ' +
          host.connectionState +
          ' ' +
          guest.connectionState +
          ' ' +
          JSON.stringify(msgs)
      );
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
};
const run = async () => {
  call("outgoingAudio={stream:new MediaStream([audioTrack])};transmit(p,'1080')");
  await host.setLocalDescription(await host.createOffer());
  await guest.setRemoteDescription(host.localDescription);
  for (const c of list1) await guest.addIceCandidate(c);
  await guest.setLocalDescription(await guest.createAnswer());
  await host.setRemoteDescription(guest.localDescription);
  for (const c of list2) await host.addIceCandidate(c);
  await call('limitSender(p)');
  const samples = new Int16Array(480);
  setInterval(
    () =>
      audio.onData({
        sampleRate: 48000,
        bitsPerSample: 16,
        channelCount: 1,
        numberOfFrames: 480,
        samples,
      }),
    10
  );
  await wait(
    () => readings.includes('1280x720') && dc?.readyState === 'open' && voiceSamples > 0,
    'host cap'
  );
  assert.equal(p.level, 720);
  console.log('Audio samples received:', voiceSamples);
  await call("quality='auto';resizeFeed(p,adaptQuality(p,{},quality,p.preference))");
  await wait(() => readings.includes('1920x1080'), 'upgrade');
  const atHigh = voiceSamples;
  await wait(() => voiceSamples > atHigh, 'audio at 1080p');
  dc.send(JSON.stringify({ type: 'requestQuality', choice: '720' }));
  await wait(() => readings.at(-1) === '1280x720' && p.level === 720, 'viewer downgrade');
  const atLow = voiceSamples;
  await wait(() => voiceSamples > atLow, 'audio after switching to 720p');
  // Use real peer connections and media, with repeatable network feedback.
  clearInterval(p.watch);
  dc.send(JSON.stringify({ type: 'requestQuality', choice: 'auto' }));
  await wait(() => p.preference === 'auto', 'viewer enabled Auto');
  const getStats = host.getStats;
  host.getStats = async () =>
    new Map([
      [
        'selected',
        {
          type: 'candidate-pair',
          state: 'succeeded',
          nominated: true,
          currentRoundTripTime: 0.045,
          availableOutgoingBitrate: 6500000,
        },
      ],
    ]);
  async function readingsAtCapacity(count) {
    for (let i = 0; i < count; i++) await call('monitorPeer(p)');
  }
  await readingsAtCapacity(4);
  await wait(() => readings.at(-1) === '1920x1080', 'Auto on stable network');
  dc.send(JSON.stringify({ type: 'delivery', loss: 0, drops: 0.25, froze: true, receiving: true }));
  await wait(() => p.delivery?.drops === 0.25, 'viewer playback feedback');
  await readingsAtCapacity(1);
  await wait(() => readings.at(-1) === '1280x720', 'Auto on severe frame drops');
  await readingsAtCapacity(5);
  assert.equal(p.level, 720);
  await readingsAtCapacity(1);
  await wait(() => readings.at(-1) === '1920x1080', 'Auto after recovery');
  host.getStats = getStats;
  assert.equal(host.connectionState, 'connected');
  assert.equal(guest.connectionState, 'connected');
  console.log('Verified live switching on the same connection. Messages:', msgs);
};
run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.log(e);
    process.exit(1);
  });
