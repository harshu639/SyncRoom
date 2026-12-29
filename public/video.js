'use strict';
// A guest can request a lower or higher stream. The host can cap all streams.
const LEVELS = ['auto', '720', '1080'];
const qualityValue = (x) => (LEVELS.includes(String(x)) ? String(x) : 'auto');
// null follows the host's default. An explicit Auto choice is independent.
// The host can still cap uploads at 720p for everyone.
function qualityMode(hostChoice, guestChoice) {
  if (hostChoice === '720') return '720';
  return qualityValue(guestChoice ?? hostChoice);
}
function adaptQuality(s, metric, hostChoice, guestChoice) {
  const mode = qualityMode(hostChoice, guestChoice);
  if (mode !== 'auto') return Number(mode);
  const { capacity = 0, loss = 0, rtt = 0, limited = false, drops = 0, froze = false } = metric;
  // Smooth playback needs actual upload headroom. Low RTT alone says
  // nothing about the ability to sustain a second, higher bitrate.
  const weak =
    metric.struggling ||
    limited ||
    froze ||
    drops >= 0.08 ||
    loss >= 0.045 ||
    rtt > 0.38 ||
    (capacity > 0 && capacity < 4100000);
  const strong =
    capacity >= 6000000 &&
    metric.receiving !== false &&
    !weak &&
    drops < 0.025 &&
    loss < 0.015 &&
    rtt < 0.22;
  s.weak = weak ? (s.weak || 0) + 1 : 0;
  s.good = strong ? (s.good || 0) + 1 : 0;
  if (s.level === 1080 && (s.weak >= 2 || metric.stalled || loss > 0.12 || drops > 0.2)) {
    s.good = s.weak = 0;
    // Require a longer recovery after a downgrade to avoid repeated toggling.
    s.recovering = true;
    return 720;
  }
  if (s.level === 720 && s.good >= (s.recovering ? 6 : 4)) {
    s.good = s.weak = 0;
    s.recovering = false;
    return 1080;
  }
  return s.level || 720;
}
// A slow phone can drop frames even when the sender has plenty of bandwidth.
// Compare consecutive inbound video reports, never cumulative session totals.
function deliverySample(before, after) {
  if (!before || before.id !== after.id) return null;
  const delta = (key) => Math.max(0, (after[key] ?? 0) - (before[key] ?? 0));
  const received = delta('packetsReceived'),
    lost = delta('packetsLost');
  const decoded = delta('framesDecoded'),
    dropped = delta('framesDropped');
  const froze = delta('freezeCount') > 0;
  // A decoder can run out of time without losing any network packets.
  const decodeLoad = decoded ? (delta('totalDecodeTime') / decoded) * (after.framesPerSecond || 0) : 0;
  if (!received && !lost && !decoded && !dropped && !froze) return null;
  return {
    type: 'delivery',
    loss: lost / Math.max(1, lost + received),
    drops: dropped / Math.max(1, dropped + decoded),
    froze,
    receiving: decoded > 0,
    struggling: decodeLoad > 0.8 || after.jitter > 0.055,
    stalled: delta('totalFreezesDuration') >= 0.45 || (!decoded && dropped > 0),
  };
}
// Apply the same playout preference to the movie's audio and video.
// Microphone audio uses a separate PC and must stay responsive.
function bufferMovie(receiver, ms) {
  if (!receiver) return false;
  try {
    if ('jitterBufferTarget' in receiver) {
      receiver.jitterBufferTarget = ms;
      return true;
    }
  } catch {}
  try {
    if ('playoutDelayHint' in receiver) {
      receiver.playoutDelayHint = ms / 1000;
      return true;
    }
  } catch {}
  return false;
}
// Reserve time for short delivery gaps from the first frame. Only movie
// receivers get this target. Do not delay voice or the local player.
const movieBuffer = 800;
const maxMovieBuffer = 1200;
function tuneMovie(p, report, sample) {
  const prev = p.previousVideo;
  if (!sample || !prev) return;
  // Use time actually spent waiting, not the requested target, for subtitle sync.
  const count = report.jitterBufferEmittedCount - prev.jitterBufferEmittedCount;
  const wait = report.jitterBufferDelay - prev.jitterBufferDelay;
  if (count > 0 && Number.isFinite(wait) && wait >= 0) {
    const seconds = Math.min(1.9, wait / count);
    p.bufferSeconds = 0.6 * (p.bufferSeconds ?? seconds) + 0.4 * seconds;
  }
  if (!p.bufferSupported) return;
  const rough = sample.froze || sample.stalled || report.jitter > 0.035 || sample.loss > 0.025;
  const calm = !rough && sample.receiving && report.jitter < 0.018 && sample.loss < 0.01;
  p.rough = rough ? (p.rough || 0) + 1 : 0;
  p.calm = calm ? (p.calm || 0) + 1 : 0;
  // Avoid changing the target every poll, especially on isolated spikes.
  const current = p.bufferMs ?? movieBuffer;
  const next =
    p.rough >= 2 || sample.stalled
      ? Math.min(maxMovieBuffer, current + 200)
      : p.calm >= 12
        ? Math.max(movieBuffer, current - 100)
        : current;
  if (next === current) return;
  p.rough = p.calm = 0;
  p.bufferMs = next;
  for (const receiver of p.pc.getReceivers()) bufferMovie(receiver, next);
}
async function reportDelivery(p) {
  if (p.readingStats || p.dc.readyState !== 'open') return;
  if (!latest?.playing || v.paused || document.hidden) {
    p.previousVideo = null;
    p.rough = p.calm = 0;
    return;
  }
  p.readingStats = true;
  try {
    const stats = await p.pc.getStats();
    if (peers.get(p.id) !== p || !latest?.playing) return;
    for (const r of stats.values()) {
      if (r.type !== 'inbound-rtp' || (r.kind || r.mediaType) !== 'video') continue;
      const sample = deliverySample(p.previousVideo, r);
      tuneMovie(p, r, sample);
      p.previousVideo = r;
      if (sample && qualityMode(p.limit, qualityChosen ? quality : null) === 'auto')
        inform(p, sample);
      break;
    }
  } catch {
    // Sender-side measurements are enough when inbound stats are unavailable.
  } finally {
    p.readingStats = false;
  }
}
function resetQualitySamples(p) {
  p.good = p.weak = 0;
  p.recovering = false;
  p.delivery = null;
}
function livePosition(state, now) {
  return Math.max(
    0,
    Math.min(
      state.duration,
      state.position + (state.playing ? Math.max(0, now - state.stamp) / 1000 : 0)
    )
  );
}
function videoBox(w, h, level) {
  const width = w < h ? level : Math.round((level * 16) / 9);
  const height = w < h ? Math.round((level * 16) / 9) : level;
  const ratio = Math.min(width / w, height / h);
  return {
    width,
    height,
    x: (width - w * ratio) / 2,
    y: (height - h * ratio) / 2,
    w: w * ratio,
    h: h * ratio,
  };
}
let monitor = null,
  audioCtx = null,
  speaker = null,
  outgoingAudio = null,
  localMuted = false;
function unlockAudio() {
  try {
    if (!audioCtx) {
      audioCtx = new AudioContext();
      speaker = audioCtx.createGain();
      outgoingAudio = audioCtx.createMediaStreamDestination();
      monitor = audioCtx.createMediaElementSource(v);
      initRoomAudio();
    }
    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
    speaker.gain.value = (room && !host() ? guestMuted : localMuted) ? 0 : deviceVolume;
  } catch {}
}
function setMonitorMuted(value) {
  localMuted = value;
  if (speaker && monitor) {
    speaker.gain.value = value ? 0 : deviceVolume;
    v.muted = false;
  } else v.muted = value;
}
// Follow the decoded movie clock. In particular, avoid resampling a 24 fps
// movie on an unrelated 30 Hz timer. At 50/60 fps keep every other frame.
function frameDue(feed, time) {
  const prev = feed.sourceTime;
  feed.sourceTime = time;
  const step = time - prev;
  if (step === 0) return false;
  if (step > 0 && step < 1 / 31 && time - feed.sentTime < 1 / 31) return false;
  feed.sentTime = time;
  return true;
}
function paceFeed(feed) {
  let stopped = false,
    callback,
    lastFrame = -Infinity,
    fallbackAfter = 150;
  const available = typeof v.requestVideoFrameCallback === 'function';
  function next(now, meta) {
    if (stopped) return;
    callback = v.requestVideoFrameCallback(next);
    lastFrame = performance.now();
    // Low frame rate videos may legitimately go half a second between paints.
    const step = meta.mediaTime - feed.sourceTime;
    if (step > 0) fallbackAfter = Math.min(1000, Math.max(150, step * 1500));
    if (frameDue(feed, meta.mediaTime)) feed.draw(true);
  }
  if (available) callback = v.requestVideoFrameCallback(next);
  // A paused movie needs a poster for new arrivals. Also cover browsers
  // without frame callbacks and suspended callbacks in background tabs.
  let lastPulse = -Infinity;
  feed.pulse = () => {
    const now = performance.now();
    if (stopped || now - lastPulse < 25) return;
    if (available && now - lastFrame < fallbackAfter) return;
    lastPulse = now;
    feed.draw();
  };
  const timer = setInterval(feed.pulse, 1000 / 30);
  feed.stop = () => {
    stopped = true;
    clearInterval(timer);
    if (callback != null) v.cancelVideoFrameCallback?.(callback);
  };
}
// A background tab can lose both paint callbacks and regular timer ticks.
// One worker supplies a fallback clock for the room. Frames stay on the page.
let frameClock = null;
function updateFrameClock() {
  if (!canvases.size || !document.hidden) {
    frameClock?.terminate();
    frameClock = null;
    return;
  }
  if (frameClock || typeof Worker === 'undefined') return;
  try {
    const clock = new Worker('/frame-clock.js');
    frameClock = clock;
    clock.onmessage = () => {
      if (clock !== frameClock) return;
      clock.postMessage(0);
      for (const feed of canvases.values()) feed.pulse();
    };
    clock.onerror = () => {
      clock.terminate();
      if (clock === frameClock) frameClock = null;
    };
  } catch {
    // The existing frame and timer callbacks still work without workers.
  }
}
if (typeof document !== 'undefined')
  document.addEventListener?.('visibilitychange', updateFrameClock);
function preferCompatibleCodec(pc, sender) {
  // Keep all negotiated alternatives for devices that cannot receive VP8.
  try {
    const tx = pc.getTransceivers?.().find((t) => t.sender === sender);
    if (!tx?.setCodecPreferences) return;
    const codecs = RTCRtpSender.getCapabilities('video')?.codecs || [];
    const isVP8 = (c) => c.mimeType.toLowerCase() === 'video/vp8';
    if (codecs.some(isVP8))
      tx.setCodecPreferences([...codecs.filter(isVP8), ...codecs.filter((c) => !isVP8(c))]);
  } catch {
    // Some implementations allow only the default codec order.
  }
}
// All files take the same path. Sharing a rendered image keeps native decoder
// surfaces and embedded audio tracks out of the WebRTC video sender.
const canvases = new Map();
function getFeed(level) {
  if (canvases.has(level)) return canvases.get(level);
  if (!v.videoWidth || !v.videoHeight) throw Error('Wait for the video to load.');
  const canvas = document.createElement('canvas');
  const box = videoBox(v.videoWidth, v.videoHeight, level);
  canvas.width = box.width;
  canvas.height = box.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  // With no rate argument a new canvas paint triggers capture.
  if (!ctx) throw Error('Video rendering unavailable.');
  const stream = canvas.captureStream();
  const track = stream.getVideoTracks()[0];
  track.contentHint = 'motion';
  const feed = {
    track,
    canvas,
    last: -1,
    lastDraw: 0,
    draw(force = false) {
      if (!host() || v.readyState < 2 || v.seeking) return;
      const now = performance.now();
      if (!force && feed.last === v.currentTime && now - feed.lastDraw < 920) return;
      feed.last = v.currentTime;
      feed.lastDraw = now;
      ctx.drawImage(v, box.x, box.y, box.w, box.h);
    },
  };
  try {
    feed.draw(true);
    paceFeed(feed);
  } catch (err) {
    track.stop();
    throw err;
  }
  canvases.set(level, feed);
  updateFrameClock();
  return feed;
}
function releaseFeeds() {
  for (const [level, f] of canvases) {
    if ([...peers.values()].some((p) => p.sender?.track === f.track || p.changingTo === level))
      continue;
    f.stop();
    f.track.stop();
    f.canvas.width = f.canvas.height = 1;
    canvases.delete(level);
  }
  updateFrameClock();
}
function inform(p, msg) {
  if (p.dc?.readyState === 'open') {
    try {
      p.dc.send(JSON.stringify(msg));
      return true;
    } catch {}
  }
  return false;
}
async function limitSender(p) {
  const tx = p.sender;
  if (!tx || tx.track?.readyState !== 'live') return;
  for (const usePreference of [true, false]) {
    try {
      const settings = tx.getParameters();
      if (!settings.encodings?.length) return;
      if (usePreference) {
        // At the 720p floor keep the requested resolution. Let Auto
        // respond to pressure at 1080p while it evaluates a downgrade.
        settings.degradationPreference =
          p.level > 720 && qualityMode(quality, p.preference) === 'auto'
            ? 'balanced'
            : 'maintain-resolution';
      }
      for (const enc of settings.encodings) {
        enc.maxBitrate = p.level === 720 ? 2450000 : 5200000;
        enc.maxFramerate = 30;
        enc.scaleResolutionDownBy = 1;
      }
      await tx.setParameters(settings);
      return;
    } catch {}
  }
}
function transmit(p, choice) {
  p.preference = LEVELS.includes(choice) ? choice : null;
  p.level = adaptQuality(p, {}, quality, p.preference);
  resetQualitySamples(p);
  const video = getFeed(p.level).track;
  const audio =
    audioCtx && monitor ? createPeerAudio(p) : outgoingAudio?.stream.getAudioTracks()[0];
  const stream = new MediaStream(audio ? [video, audio] : [video]);
  p.sender = p.pc.addTrack(video, stream);
  preferCompatibleCodec(p.pc, p.sender);
  if (audio) p.pc.addTrack(audio, stream);
  p.dc = p.pc.createDataChannel('controls', { ordered: true });
  bindControls(p, p.dc);
}
async function resizeFeed(p, level) {
  if (!p.sender || peers.get(p.id) !== p) return;
  if (p.changingTo) {
    p.queuedLevel = level;
    return;
  }
  if (level === p.level && p.sender.track?.readyState === 'live') {
    await limitSender(p);
    if (peers.get(p.id) !== p) return;
    reportLevel(p);
    return;
  }
  p.changingTo = level;
  try {
    const feed = getFeed(level);
    if (p.sender.track !== feed.track) await p.sender.replaceTrack(feed.track);
    if (peers.get(p.id) !== p) return;
    p.level = level;
    p.delivery = null;
    feed.draw(true);
    await limitSender(p);
    reportLevel(p);
  } catch {
    inform(p, { type: 'qualityError' });
  } finally {
    p.changingTo = null;
    releaseFeeds();
    paintQuality();
    if (p.queuedLevel) {
      const queued = p.queuedLevel;
      p.queuedLevel = null;
      if (queued !== p.level) resizeFeed(p, queued);
    }
  }
}
function reportLevel(p) {
  inform(p, {
    type: 'quality',
    level: p.level,
    limit: quality,
    aspect: v.videoWidth / v.videoHeight,
  });
}
async function monitorPeer(p) {
  if (p.monitoring || p.changingTo || !p.sender || p.pc.connectionState !== 'connected') return;
  if (qualityMode(quality, p.preference) !== 'auto') return;
  if (v.paused || v.seeking || v.readyState < 3) {
    p.good = p.weak = 0;
    p.delivery = null;
    return;
  }
  p.monitoring = true;
  try {
    const stats = await p.pc.getStats();
    if (
      peers.get(p.id) !== p ||
      v.paused ||
      v.seeking ||
      qualityMode(quality, p.preference) !== 'auto'
    )
      return;
    const metric = {};
    if (p.changingTo || qualityMode(quality, p.preference) !== 'auto') return;
    const records = [...stats.values()];
    const selected = records.find(
      (r) => r.type === 'transport' && r.selectedCandidatePairId
    )?.selectedCandidatePairId;
    const pair = records.find(
      (r) =>
        r.type === 'candidate-pair' &&
        r.state === 'succeeded' &&
        (selected ? r.id === selected : r.nominated || r.selected)
    );
    if (pair) {
      metric.capacity = pair.availableOutgoingBitrate || 0;
      metric.rtt = pair.currentRoundTripTime || 0;
    }
    for (const r of records) {
      if ((r.kind || r.mediaType) !== 'video') continue;
      if (r.type === 'remote-inbound-rtp') {
        if (Number.isFinite(r.fractionLost)) metric.loss = r.fractionLost;
        if (r.roundTripTime) metric.rtt = r.roundTripTime;
      }
      if (r.type === 'outbound-rtp') {
        metric.limited = ['bandwidth', 'cpu'].includes(r.qualityLimitationReason);
        // Some encoders silently cut a 24/30 fps movie to half rate.
        const sourceRate = records.find((x) => x.id === r.mediaSourceId)?.framesPerSecond;
        if (sourceRate >= 20 && r.framesPerSecond < 0.8 * Math.min(30, sourceRate))
          metric.struggling = true;
      }
    }
    const sample = p.delivery;
    p.delivery = null;
    if (sample && performance.now() - sample.at < 4500) {
      metric.loss = Math.max(metric.loss || 0, sample.loss);
      metric.drops = sample.drops;
      metric.froze = sample.froze;
      metric.receiving = sample.receiving;
      metric.struggling ||= sample.struggling;
      metric.stalled = sample.stalled;
    }
    p.metric = metric;
    const next = adaptQuality(p, metric, quality, p.preference);
    if (next !== p.level) await resizeFeed(p, next);
  } catch {
    p.good = p.weak = 0;
  } finally {
    p.monitoring = false;
  }
}
function acceptTracks(p, event) {
  if (peers.get(p.id) !== p || host() || localMode) return;
  if (bufferMovie(event.receiver, p.bufferMs ?? movieBuffer)) {
    p.bufferSupported = true;
    p.bufferSeconds ??= movieBuffer / 1000;
  }
  if (!p.incoming) {
    p.incoming = new MediaStream();
    v.muted = guestMuted;
    v.srcObject = p.incoming;
  }
  if (!p.incoming.getTracks().includes(event.track)) p.incoming.addTrack(event.track);
  event.track.onunmute = () => startIncoming(p);
  if (event.track.kind === 'video') startIncoming(p);
}
function startIncoming(p) {
  if (peers.get(p.id) !== p || !p.incoming || host() || localMode) return;
  v.play().catch(() => {
    if (peers.get(p.id) !== p || !p.incoming) return;
    v.muted = guestMuted = true;
    if (speaker) speaker.gain.value = 0;
    updateButtons();
    v.play().catch(() => {
      $('notice').textContent = 'Tap the video to start watching.';
    });
  });
}
function bindControls(p, dc) {
  p.dc = dc;
  dc.onopen = () => {
    if (peers.get(p.id) !== p) return;
    if (host()) {
      reportLevel(p);
      if (p.audioOut) sendAudioOptions(p);
      paintQuality();
      getFeed(p.level).draw(true);
      broadcast();
      p.watch = setInterval(() => monitorPeer(p), 2000);
    } else {
      if (qualityChosen) inform(p, { type: 'requestQuality', choice: quality });
      p.watch = setInterval(() => reportDelivery(p), 2000);
      $('linkState').textContent = 'In room · receiving live video';
      if (v.readyState < 2) $('notice').textContent = 'Waiting for the first frame…';
      else mediaArrived();
    }
    paintQuality();
  };
  dc.onclose = () => {
    if (peers.get(p.id) === p && !host()) recover();
  };
  dc.onmessage = (e) => {
    if (
      peers.get(p.id) !== p ||
      !room ||
      typeof e.data !== 'string' ||
      e.data.length > (host() ? 1600 : 16000)
    )
      return;
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (['audioOptions', 'pickAudio', 'audioPicked', 'audioFailed'].includes(msg?.type)) {
      handleAudioChoice(p, msg);
      return;
    }
    if (host()) {
      if (msg?.type === 'requestQuality' && LEVELS.includes(msg.choice)) {
        p.preference = msg.choice;
        resetQualitySamples(p);
        resizeFeed(p, adaptQuality(p, {}, quality, p.preference));
      } else if (
        msg?.type === 'delivery' &&
        qualityMode(quality, p.preference) === 'auto' &&
        [msg.loss, msg.drops].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
      ) {
        p.delivery = {
          loss: msg.loss,
          drops: msg.drops,
          froze: msg.froze === true,
          receiving: msg.receiving === true,
          struggling: msg.struggling === true,
          stalled: msg.stalled === true,
          at: performance.now(),
        };
      }
      return;
    }
    if (msg?.type === 'quality' && [720, 1080].includes(msg.level)) {
      if (p.level !== msg.level) p.previousVideo = null;
      p.level = msg.level;
      p.limit = qualityValue(msg.limit);
      p.aspect =
        Number.isFinite(msg.aspect) && msg.aspect > 0.05 && msg.aspect < 20 ? msg.aspect : null;
      measureVideo();
      paintQuality();
    }
    if (msg?.type === 'time' && msg.media === mediaId && Number.isFinite(msg.position)) {
      const now = Date.now() + offset;
      // Both peers estimate server time. A packet delayed by a Wi-Fi
      // stall must not reset the movie clock to its send position on arrival.
      const stamp = Number.isFinite(msg.stamp) && msg.stamp <= now && now - msg.stamp < 3500
        ? msg.stamp : now;
      // A resume or seek must never rewind the clock by the buffer length.
      if (
        !p.time?.playing ||
        !msg.playing ||
        Math.abs(livePosition(p.time, stamp) - msg.position) > 0.7
      )
        p.playFrom = msg.position;
      p.time = {
        position: msg.position,
        playing: !!msg.playing,
        stamp,
        duration: latest.duration,
      };
      p.timeReceived = Date.now();
      updateTransport();
      clock();
    }
    if (msg?.type === 'qualityError')
      toast('The browser could not change quality. The current stream is still playing.');
  };
}
function mediaArrived() {
  if (!room || host() || !v.srcObject) return;
  clearTimeout(repair);
  retryCount = 0;
  $('notice').textContent = '';
  $('linkState').textContent = 'Live · connected to host';
  send('ready', { ready: true });
  updateButtons();
  paintQuality();
}
function playbackTime() {
  if (!v.srcObject || host() || !room || !latest) return v.currentTime || 0;
  const p = peers.get(room.host);
  const snapshot = p?.time && Date.now() - p.timeReceived < 3800 ? p.time : latest;
  const wait = snapshot.playing ? (p?.bufferSeconds ?? 0) : 0;
  const floor = snapshot === p?.time && snapshot.playing ? p.playFrom : 0;
  return Math.max(floor || 0, livePosition(snapshot, Date.now() + offset) - wait);
}
function sendInstant() {
  if (!host() || !Number.isFinite(v.duration)) return;
  for (const p of peers.values())
    inform(p, {
      type: 'time',
      media: mediaId,
      stamp: Date.now() + offset,
      position: v.currentTime,
      playing: !v.paused && !v.seeking && v.readyState >= 3,
    });
}
function qualityLabel(value) {
  return value === 'auto' ? 'Auto' : value + 'p';
}
function paintQuality() {
  if (!room) return;
  const hosting = host(),
    g = peers.get(room.host),
    local = !hosting && localMode;
  if (!hosting && latest?.sample) $('localFile').hidden = local;
  const levels = hosting
    ? [...new Set([...peers.values()].map((p) => p.level).filter(Boolean))].sort((a, b) => a - b)
    : g?.level
      ? [g.level]
      : [];
  const mode = hosting ? quality : qualityMode(g?.limit, qualityChosen ? quality : null);
  const actual = v.videoHeight && v.videoWidth ? Math.min(v.videoHeight, v.videoWidth) : 0;
  const desc = actual ? actual + 'p' : '';
  const sending = levels.map((n) => n + 'p').join(' / ');
  const active = hosting ? sending : desc || sending;
  const caption = local ? 'Local' : qualityLabel(mode);
  const autoDetail = mode === 'auto' && active && !local && levels.length === 1 ? active : '';
  $('qualityValue').textContent = local ? 'Quality' : caption;
  $('qualityNow').textContent = autoDetail;
  $('qualityNow').hidden = !autoDetail;
  const status = hosting
    ? (desc ? 'Source ' + desc : 'Local source') + (sending ? ' · Sending ' + sending : '')
    : local
      ? 'Local playback' + (desc ? ' · ' + desc : '')
      : g?.level
        ? 'Receiving ' + (desc || sending)
        : 'Connecting to the host';
  $('quality').title = status + (!hosting && g?.limit === '720' ? ' · Host limit' : '');
  $('quality').ariaLabel = 'Quality · ' + caption + ' · ' + $('quality').title;
  if (!$('qualityOptions')?.children) return;
  for (const k of LEVELS) {
    const selected = hosting || qualityChosen ? quality : mode;
    $('q' + k).setAttribute('aria-pressed', String(!local && k === selected));
  }
}
function setQuality(k) {
  const isLocal = !host() && localMode;
  quality = k;
  qualityChosen = true;
  if (host()) {
    for (const p of peers.values()) {
      resetQualitySamples(p);
      resizeFeed(p, adaptQuality(p, {}, quality, p.preference));
    }
  } else if (isLocal && latest) {
    localMode = false;
    retryCount = 0;
    requestStream();
  } else {
    const p = peers.get(room.host);
    if (p) p.previousVideo = null;
    if (!p || !inform(p, { type: 'requestQuality', choice: k })) requestStream();
  }
  paintQuality();
  closeQuality();
  reveal();
}
