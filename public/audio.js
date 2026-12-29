'use strict';
// The original media element and each decoded language feed are separate inputs.
// A viewer follows the room mix or listens to a dedicated language. Switching
// inputs leaves the WebRTC sender, video, microphone and other viewers alone.
let mainAudio, mainInput;
const audioFeeds = new Map();
const audioSpan = 8;
function initRoomAudio() {
  // Keep the media element clock running even when every listener has
  // switched away from its native audio output in Chromium.
  const silent = audioCtx.createGain();
  silent.gain.value = 0;
  monitor.connect(silent).connect(audioCtx.destination);
  mainAudio = audioCtx.createGain();
  mainInput = monitor;
  mainInput.connect(mainAudio);
  mainAudio.connect(speaker).connect(audioCtx.destination);
  mainAudio.connect(outgoingAudio);
}
function createPeerAudio(p) {
  if (!mainAudio) return null;
  p.audioOut = audioCtx.createMediaStreamDestination();
  p.audioInput = mainAudio;
  p.audioInput.connect(p.audioOut);
  p.pick = -1;
  return p.audioOut.stream.getAudioTracks()[0];
}
function releasePeerAudio(p) {
  if (!p.audioOut) return;
  try {
    p.audioInput.disconnect(p.audioOut);
  } catch {}
  p.audioOut.stream.getTracks().forEach((t) => t.stop());
  p.audioOut = null;
  dropUnusedFeeds();
}
function routeAudio(target, id) {
  const own = target === movieTracks;
  if (!mainAudio || (!own && !target.audioOut)) return;
  if (id !== -1 && !(own && id === target.nativeId) && !audioFeeds.has(id))
    audioFeeds.set(id, {
      id,
      gain: audioCtx.createGain(),
      buffers: new Map(),
      scheduled: new Map(),
    });
  target.pick = id;
  connectWhenReady(target);
  dropUnusedFeeds();
  tickAudio();
  updateTrackUI();
}
// Keep the current language audible while the next one is being decoded.
function connectWhenReady(target) {
  const own = target === movieTracks;
  const output = own ? mainAudio : target.audioOut;
  if (!output) return false;
  const prior = own ? mainInput : target.audioInput;
  let next = own ? monitor : mainAudio;
  if (target.pick !== -1 && !(own && target.pick === target.nativeId)) {
    const feed = audioFeeds.get(target.pick);
    if (!feed?.buffers.has(Math.floor(v.currentTime / audioSpan) * audioSpan)) return false;
    next = feed.gain;
  }
  if (next === prior) return false;
  prior.disconnect(output);
  next.connect(output);
  if (own) mainInput = next;
  else target.audioInput = next;
  return true;
}
function stopScheduled(feed) {
  for (const node of feed.scheduled.values()) {
    try {
      node.stop();
    } catch {}
    node.disconnect();
  }
  feed.scheduled.clear();
  feed.anchor = null;
}
function dropUnusedFeeds() {
  for (const [id, feed] of audioFeeds) {
    if (
      movieTracks.pick === id ||
      mainInput === feed.gain ||
      [...peers.values()].some((p) => p.audioOut && (p.pick === id || p.audioInput === feed.gain))
    )
      continue;
    stopScheduled(feed);
    feed.gain.disconnect();
    audioFeeds.delete(id);
  }
}
function clearMovieAudio() {
  if (mainInput && mainInput !== monitor) {
    mainInput.disconnect(mainAudio);
    mainInput = monitor;
    monitor.connect(mainAudio);
  }
  for (const feed of audioFeeds.values()) {
    stopScheduled(feed);
    feed.gain.disconnect();
  }
  audioFeeds.clear();
}
function failAudio(id) {
  const affected = [movieTracks, ...peers.values()].filter((t) => t.pick === id);
  for (const t of affected) {
    if (t === movieTracks) {
      if (t.autoAudio && t.worker) {
        t.failedAudio.add(id);
        if (selectDefaultAudio(t)) {
          publishAudio();
          continue;
        }
      }
      routeAudio(t, -1);
      publishAudio();
      toast('Audio track unavailable. Using original sound.');
    } else {
      routeAudio(t, -1);
      inform(t, { type: 'audioFailed' });
    }
  }
}
function decodedAudio({ id, at, bytes, failure }) {
  const feed = audioFeeds.get(id);
  if (!feed || !movieTracks.job || movieTracks.job.feed !== feed) return;
  if (failure || !bytes?.length) {
    failAudio(id);
    return;
  }
  const frames = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  const buffer = audioCtx.createBuffer(2, frames.length / 2, 48000);
  const left = buffer.getChannelData(0),
    right = buffer.getChannelData(1);
  for (let i = 0; i < buffer.length; i++) {
    left[i] = frames[i * 2];
    right[i] = frames[i * 2 + 1];
  }
  feed.buffers.set(at, buffer);
}
// Queue only the current and following blocks. Schedule against the audio clock
// for gapless boundaries, then re-anchor on a seek, pause or clock correction.
function tickAudio() {
  if (!audioFeeds.size || !movieTracks.worker || !audioCtx) return;
  const time = v.currentTime,
    rate = v.playbackRate,
    now = audioCtx.currentTime;
  if (!Number.isFinite(time) || !Number.isFinite(v.duration) || rate <= 0) return;
  const running = !v.paused && !v.ended && !v.seeking && v.readyState >= 3;
  const start = Math.floor(time / audioSpan) * audioSpan;
  const requests = [];
  for (const feed of audioFeeds.values()) {
    if (feed.anchor) {
      const { ctx, pos, speed } = feed.anchor;
      if (!running || rate !== speed || Math.abs(pos + (now - ctx) * speed - time) > 0.09)
        stopScheduled(feed);
    }
    for (const at of feed.buffers.keys()) {
      if (at === start || at === start + audioSpan) continue;
      feed.buffers.delete(at);
      const stale = feed.scheduled.get(at);
      if (stale) {
        try {
          stale.stop();
        } catch {}
        stale.disconnect();
        feed.scheduled.delete(at);
      }
    }
    if (v.seeking || v.ended) continue;
    for (const at of [start, start + audioSpan]) {
      if (at >= v.duration - 0.001) continue;
      const buffer = feed.buffers.get(at);
      if (!buffer) {
        if (at === start || running) requests.push({ feed, at });
        continue;
      }
      if (!running || feed.scheduled.has(at)) continue;
      feed.anchor ??= { ctx: now, pos: time, speed: rate };
      const when = feed.anchor.ctx + (at - feed.anchor.pos) / rate;
      const offset = Math.max(0, (now - when) * rate);
      if (offset >= buffer.duration) continue;
      const node = audioCtx.createBufferSource();
      node.buffer = buffer;
      node.playbackRate.value = rate;
      node.connect(feed.gain);
      node.start(Math.max(when, now), offset);
      feed.scheduled.set(at, node);
    }
  }
  let changed = connectWhenReady(movieTracks);
  for (const p of peers.values()) if (p.audioOut && connectWhenReady(p)) changed = true;
  if (changed) dropUnusedFeeds();
  if (!movieTracks.job && requests.length) {
    const needed = requests.filter((r) => audioFeeds.get(r.feed.id) === r.feed);
    if (!needed.length) return;
    const job = needed.find((r) => r.at === start) || needed[0];
    movieTracks.job = job;
    movieTracks.worker.postMessage({ kind: 'audio', id: job.feed.id, at: job.at });
  }
}
function watchAudio() {
  for (const event of [
    'playing',
    'pause',
    'waiting',
    'seeking',
    'seeked',
    'ended',
    'ratechange',
    'loadedmetadata',
  ]) {
    v.addEventListener(event, tickAudio);
  }
  setInterval(tickAudio, 100);
}
