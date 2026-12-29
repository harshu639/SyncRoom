'use strict';
const originalMovies = new WeakMap();
const bitmapSubs = new Set([
  'dvd_subtitle',
  'hdmv_pgs_subtitle',
  'dvb_subtitle',
  'xsub',
  'dvb_teletext',
]);
function newTracks() {
  return {
    file: null,
    worker: null,
    captionRequest: 0,
    cache: new Map(),
    audio: [],
    subtitles: [],
    pick: -1,
    hostPick: -1,
    autoAudio: true,
    failedAudio: new Set(),
    job: null,
    status: '',
    pending: null,
  };
}
let movieTracks = newTracks();
function trackLabel(track, n) {
  const language = track.language.replaceAll('_', '-');
  let label = '';
  if (language && !['und', 'zxx', 'mul'].includes(language.toLowerCase())) {
    try {
      label = new Intl.DisplayNames(['en'], { type: 'language' }).of(language);
    } catch {}
    label ||= language;
  }
  const title = track.title.trim();
  if (title && title.toLowerCase() !== label.toLowerCase())
    label = label ? label + ' · ' + title : title;
  if (!label) label = (track.kind === 'audio' ? 'Audio ' : 'Subtitles ') + n;
  if (track.forced) label += ' · Forced';
  if (track.primary) label += ' · Default';
  return label;
}
function preferredAudio(tracks, failed) {
  const eligible = tracks.filter((t) => !failed.has(t.id));
  return eligible.find((t) => t.primary) || eligible[0];
}
// Reuse the browser decoder when it can confirm the selected stream.
// Otherwise the existing per-language decoder selects by stream index.
function selectDefaultAudio(state) {
  const track = preferredAudio(state.audio, state.failedAudio);
  if (!track || !state.autoAudio || state !== movieTracks || liveListener()) return false;
  const index = state.audio.indexOf(track);
  const native = v.audioTracks;
  const singlePlaying = state.audio.length === 1 && v.webkitAudioDecodedByteCount > 0;
  const matching = native?.length === state.audio.length && native[index]?.enabled;
  if (!state.failedAudio.size && (singlePlaying || matching)) {
    state.pick = track.id;
    state.nativeId = track.id;
    return true;
  }
  if (!mainAudio) return false;
  routeAudio(state, track.id);
  return true;
}
function audibleTrack(state) {
  return state.pick === -1 && liveListener() ? state.hostPick : state.pick;
}
function clearTracks() {
  movieTracks.worker?.terminate();
  clearMovieAudio();
  movieTracks = newTracks();
  for (const id of captionTracks.keys())
    if (id.startsWith('embedded-')) {
      captionTracks.delete(id);
      if (chosenTrack === id) chosenTrack = '';
    }
  if ($('audioChoices') && modal.open) modal.close();
  updateTrackUI();
}
function startTracks(movie) {
  const state = movieTracks;
  state.file = originalMovies.get(movie) || movie;
  state.status = 'Looking for embedded tracks…';
  updateTrackUI();
  function failed(message) {
    if (state !== movieTracks) return;
    state.worker?.terminate();
    state.worker = null;
    state.autoAudio = false;
    state.status = message;
    for (const id of [...audioFeeds.keys()]) failAudio(id);
    state.audio = [];
    updateTrackUI();
    publishAudio();
  }
  try {
    const worker = (state.worker = new Worker('/tracks-worker.js'));
    worker.onerror = () => failed('This device could not read the embedded tracks.');
    worker.onmessage = ({ data }) => {
      if (state !== movieTracks) return;
      if (data.kind === 'caption') {
        finishCaption(state, data);
        return;
      }
      if (data.kind === 'audio') {
        try {
          decodedAudio(data);
        } catch {
          failAudio(data.id);
        }
        state.job = null;
        tickAudio();
        updateAudioStatus();
        return;
      }
      if (data.failure) {
        failed(data.failure);
        return;
      }
      for (const t of data.tracks) {
        const list = t.kind === 'audio' ? state.audio : state.subtitles;
        t.label = trackLabel(t, list.length + 1);
        list.push(t);
      }
      state.status = '';
      selectDefaultAudio(state);
      const supported = state.subtitles.filter((t) => !bitmapSubs.has(t.codec));
      const auto =
        supported.find((t) => t.primary && !t.forced) ||
        supported.find((t) => !t.forced) ||
        supported[0];
      if (host() && !captionTouched && auto) chooseEmbedded(auto, true);
      updateTrackUI();
      publishAudio();
      if (state.audio.length > 1 || state.subtitles.length) {
        const details = [];
        if (state.audio.length > 1) details.push(state.audio.length + ' audio tracks');
        if (state.subtitles.length)
          details.push(
            state.subtitles.length + ' subtitle track' + (state.subtitles.length === 1 ? '' : 's')
          );
        toast('Found ' + details.join(' and '));
      }
    };
    worker.postMessage({ kind: 'scan', file: state.file });
  } catch {
    failed('Your browser could not scan the video.');
  }
}
// Reuse the file's initialized media engine. Keep overlapping 90-second
// windows so that a long movie can start captioning without a full scan.
function cancelCaptionRead() {
  movieTracks.captionRequest++;
  movieTracks.pending = null;
  movieTracks.wanted = null;
}
function chooseEmbedded(t, automatic = false) {
  cancelCaptionRead();
  if (!automatic) captionTouched = true;
  movieTracks.wanted = t;
  refreshCaptionWindow();
  trackList();
}
function refreshCaptionWindow() {
  const state = movieTracks,
    t = state.wanted;
  if (!t || !state.worker || state.pending != null || v.seeking) return;
  const time = Math.max(0, v.currentTime || 0);
  const start = Math.max(0, 45 * Math.floor(time / 45) - 20);
  const key = 'embedded-' + t.id,
    cached = captionTracks.get(key);
  if (
    chosenTrack === key &&
    (cached?.start === start || (cached && time >= cached.start && cached.start + 90 >= v.duration))
  )
    return;
  const request = ++state.captionRequest;
  state.pending = t.id;
  const prior = state.cache.get(t.id + '-' + start);
  if (prior) {
    activateWindow(state, t, prior);
    return;
  }
  state.worker.postMessage({ kind: 'caption', id: t.id, at: start, request });
}
function finishCaption(state, data) {
  if (state !== movieTracks || state.captionRequest !== data.request || state.pending !== data.id)
    return;
  if (data.failure) {
    cancelCaptionRead();
    trackList();
    toast(data.failure);
    return;
  }
  const t = state.wanted;
  const text = new TextDecoder().decode(data.bytes) || 'WEBVTT\n';
  const track = { name: t.label, text, cues: parseCaptions(text), start: data.at };
  state.cache.set(t.id + '-' + data.at, track);
  if (state.cache.size > 6) state.cache.delete(state.cache.keys().next().value);
  activateWindow(state, t, track);
}
function activateWindow(state, t, track) {
  const key = 'embedded-' + t.id;
  if (chosenTrack !== key) captionOffset = 0;
  captionTracks.set(key, track);
  chosenTrack = key;
  state.pending = null;
  renderCaptions();
  trackList();
  publishSelection();
}
function addEmbeddedChoices(list) {
  const state = movieTracks,
    hint = $('embeddedHint');
  if (!hint) return;
  hint.textContent =
    state.status ||
    (state.pending != null && chosenTrack !== 'embedded-' + state.pending
      ? 'Loading captions…'
      : state.subtitles.some((t) => bitmapSubs.has(t.codec))
        ? 'Image subtitles require a separate text file.'
        : state.subtitles.length
          ? ''
          : state.file
            ? 'No embedded subtitles found.'
            : !host() && !localMode
              ? sharedTrack
                ? ''
                : 'Waiting for host subtitles…'
              : '');
  hint.hidden = !hint.textContent;
  for (const t of state.subtitles) {
    const bitmap = bitmapSubs.has(t.codec);
    const item = tag(
      'button',
      'track',
      t.label +
        (bitmap
          ? ' · Image'
          : state.pending === t.id && chosenTrack !== 'embedded-' + t.id
            ? ' · Loading…'
            : '')
    );
    item.disabled = bitmap;
    item.setAttribute('aria-pressed', String(chosenTrack === 'embedded-' + t.id));
    item.onclick = () => {
      $('error').textContent = '';
      chooseEmbedded(t);
    };
    list.append(item);
  }
}
function liveListener() {
  return !!room && !host() && !localMode;
}
function audioChoiceName(id) {
  return (
    movieTracks.audio.find((t) => t.id === id)?.label ||
    (liveListener() ? 'Follow host' : 'Original audio')
  );
}
function updateTrackUI() {
  const button = $('audioLanguage');
  const selected = audibleTrack(movieTracks);
  button.title = 'Audio · ' + audioChoiceName(selected);
  button.dataset.active = String(selected !== -1);
  button.querySelector('span').textContent =
    movieTracks.audio.length > 1 ? 'Audio · ' + movieTracks.audio.length : 'Audio';
  audioList();
  trackList();
}
function updateAudioStatus() {
  const info = $('audioInfo');
  if (!info) return;
  const state = movieTracks;
  const feed = audioFeeds.get(state.pick);
  const loading = feed && !feed.buffers.has(Math.floor(v.currentTime / audioSpan) * audioSpan);
  info.textContent =
    state.status ||
    (loading
      ? 'Preparing audio…'
      : state.audio.length
        ? ''
        : liveListener()
          ? 'Following host audio'
          : 'No audio tracks found');
  info.hidden = !info.textContent;
}
function audioList() {
  const list = $('audioChoices');
  if (!list) return;
  list.replaceChildren();
  updateAudioStatus();
  const state = movieTracks;
  if (!state.audio.length) return;
  for (const t of [
    { id: -1, label: liveListener() ? 'Follow host' : 'Original audio' },
    ...state.audio,
  ]) {
    const details = [];
    if (t.codec) details.push(t.codec.toUpperCase());
    if (t.channels) details.push(t.channels === 2 ? 'Stereo' : t.channels + ' ch');
    const item = tag('button', 'track', t.label);
    if (details.length) {
      item.title = details.join(' · ');
      item.setAttribute('aria-label', t.label + ', ' + item.title);
    }
    const active = t.id === audibleTrack(state);
    item.setAttribute('aria-pressed', String(active));
    if (liveListener() && state.pick === -1 && t.id === -1) {
      if (state.hostPick !== -1) continue;
    }
    if (liveListener() && state.pick === -1 && active && t.id !== -1)
      item.append(tag('small', 'codec', 'Host'));
    item.onclick = () => {
      if (state !== movieTracks) return;
      $('error').textContent = '';
      if (liveListener()) {
        const p = peers.get(room.host);
        if (!p || !inform(p, { type: 'pickAudio', id: t.id }))
          return error('Reconnecting to host. Try again shortly.');
      } else {
        unlockAudio();
        if (!mainAudio) return error('Audio selection is unavailable in this browser.');
        state.autoAudio = false;
        routeAudio(state, t.id);
        publishAudio();
      }
      if (!host() && guestMuted) $('mute').click();
      reveal();
    };
    list.append(item);
  }
}
function positionTracks() {
  if (!modal.classList.contains('tracks')) return;
  const r = $('stage').getBoundingClientRect();
  modal.style.setProperty('--menu-right', Math.max(12, innerWidth - r.right + 14) + 'px');
  modal.style.setProperty(
    '--menu-bottom',
    Math.min(innerHeight * 0.32, Math.max(12, innerHeight - r.bottom + 58)) + 'px'
  );
}
window.addEventListener('resize', positionTracks);
function audioDialog() {
  dialog(
    'Audio',
    '<p id="audioInfo" class="fine" role="status"></p><div id="audioChoices"></div>',
    true
  );
  audioList();
}
function sendAudioOptions(p) {
  if (!p.audioOut) return;
  inform(p, {
    type: 'audioOptions',
    pick: p.pick,
    hostPick: movieTracks.pick,
    status: movieTracks.status,
    tracks: movieTracks.audio
      .map((t) => ({
        id: t.id,
        label: t.label.slice(0, 100),
        codec: t.codec.slice(0, 24),
        channels: t.channels,
      }))
      .slice(0, 48),
  });
}
function publishAudio() {
  if (host()) for (const p of peers.values()) sendAudioOptions(p);
}
function handleAudioChoice(p, msg) {
  if (host()) {
    if (
      !p.audioOut ||
      msg?.type !== 'pickAudio' ||
      (msg.id !== -1 && !movieTracks.audio.some((t) => t.id === msg.id))
    )
      return;
    routeAudio(p, msg.id);
    inform(p, { type: 'audioPicked', id: msg.id });
    return;
  }
  if (!liveListener()) return;
  const state = movieTracks;
  if (msg?.type === 'audioOptions' && Array.isArray(msg.tracks)) {
    state.audio = msg.tracks
      .slice(0, 48)
      .filter(
        (t) =>
          Number.isSafeInteger(t?.id) &&
          typeof t.label === 'string' &&
          typeof t.codec === 'string' &&
          Number.isInteger(t.channels)
      );
    state.pick = state.audio.some((t) => t.id === msg.pick) ? msg.pick : -1;
    state.hostPick = state.audio.some((t) => t.id === msg.hostPick) ? msg.hostPick : -1;
    state.status = typeof msg.status === 'string' ? msg.status.slice(0, 160) : '';
  } else if (
    msg?.type === 'audioPicked' &&
    (msg.id === -1 || state.audio.some((t) => t.id === msg.id))
  ) {
    state.pick = msg.id;
  } else if (msg?.type === 'audioFailed') {
    state.pick = -1;
    toast('This track is unavailable. Following the host.');
  } else return;
  updateTrackUI();
}
