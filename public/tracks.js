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
    reader: null,
    audio: [],
    subtitles: [],
    pick: -1,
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
function clearTracks() {
  movieTracks.worker?.terminate();
  movieTracks.reader?.terminate();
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
function cancelCaptionRead() {
  movieTracks.reader?.terminate();
  movieTracks.reader = null;
  movieTracks.pending = null;
}
function chooseEmbedded(t) {
  cancelCaptionRead();
  const state = movieTracks,
    key = 'embedded-' + t.id;
  captionTouched = true;
  if (captionTracks.has(key)) {
    chosenTrack = key;
    renderCaptions();
    trackList();
    return;
  }
  state.pending = t.id;
  trackList();
  function finish(message) {
    if (state !== movieTracks || state.pending !== t.id) return;
    cancelCaptionRead();
    trackList();
    if (message) {
      if ($('trackList') && modal.open) error(message);
      else toast(message);
    }
  }
  try {
    const reader = (state.reader = new Worker('/tracks-worker.js'));
    reader.onerror = () => finish('Could not read this subtitle track.');
    reader.onmessage = ({ data }) => {
      if (state !== movieTracks || state.reader !== reader) return;
      if (data.failure) {
        finish(data.failure);
        return;
      }
      try {
        const text = new TextDecoder().decode(data.bytes);
        setTrack(key, t.label, text, true);
        finish();
      } catch {
        finish('No readable text found. Try an external SRT or WebVTT file.');
      }
    };
    reader.postMessage({ kind: 'caption', id: t.id, file: state.file });
  } catch {
    finish('Could not start subtitle extraction.');
  }
}
function addEmbeddedChoices(list) {
  const state = movieTracks,
    hint = $('embeddedHint');
  if (!hint) return;
  hint.textContent =
    state.status ||
    (state.pending != null
      ? 'Reading subtitles on this device…'
      : state.subtitles.some((t) => bitmapSubs.has(t.codec))
        ? 'Image subtitles require a separate text file.'
        : state.subtitles.length
          ? 'Embedded tracks · Select a language'
          : state.file
            ? 'No embedded subtitles found.'
            : !host() && !localMode
              ? 'The host can share a subtitle track with the room.'
              : '');
  hint.hidden = !hint.textContent;
  for (const t of state.subtitles) {
    const bitmap = bitmapSubs.has(t.codec);
    const item = tag(
      'button',
      'track',
      t.label + (bitmap ? ' · Image' : state.pending === t.id ? ' · Reading…' : '')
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
  button.title = 'Audio · ' + audioChoiceName(movieTracks.pick);
  button.dataset.active = String(movieTracks.pick !== -1);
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
      : !state.audio.length
        ? liveListener()
          ? 'Listening to the host’s audio.'
          : 'No audio tracks detected.'
        : host()
          ? 'Your selection plays for everyone following the host. Viewers can choose their own language.'
          : liveListener()
            ? 'Choose a language for this device or follow the host.'
            : 'Your choice affects this device only.');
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
    if (details.length) item.append(tag('small', 'codec', details.join(' · ')));
    item.setAttribute('aria-pressed', String(t.id === state.pick));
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
        routeAudio(state, t.id);
      }
      if (!host() && guestMuted) $('mute').click();
      reveal();
    };
    list.append(item);
  }
}
function audioDialog() {
  dialog(
    'Audio language',
    '<p id="audioInfo" class="fine" role="status"></p><div id="audioChoices"></div>' +
      btn('openCC', 'Subtitles', '', 'outline')
  );
  $('openCC').onclick = captionDialog;
  audioList();
}
function sendAudioOptions(p) {
  if (!p.audioOut) return;
  inform(p, {
    type: 'audioOptions',
    pick: p.pick,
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
