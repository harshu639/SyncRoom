'use strict';
const $ = (id) => document.getElementById(id);
const v = $('video'),
  modal = $('modal'),
  participants = $('participants');
const icon = (name, size = 20) =>
  '<svg width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  Glyphs[name] +
  '</svg>';
document.querySelectorAll('[data-i]').forEach((e) => (e.outerHTML = icon(e.dataset.i)));
const field = (id, label, placeholder = '', max = 48) =>
  '<label>' +
  label +
  '<input id="' +
  id +
  '" maxlength="' +
  max +
  '" placeholder="' +
  placeholder +
  '" autocomplete="off"></label>';
const btn = (id, label, i, cls = 'primary') =>
  '<button class="' + cls + '" id="' + id + '">' + (i ? icon(i) : '') + label + '</button>';
const tag = (type, cls, text) => {
  const e = document.createElement(type);
  e.className = cls;
  e.textContent = text;
  return e;
};
let name = localStorage.nickname || '',
  playerFile,
  selected,
  objectURL,
  room,
  socket,
  quality = 'auto',
  qualityChosen = false,
  latest,
  peers = new Map(),
  timer,
  offset = 0,
  toastTimer,
  awake,
  locked = false,
  away = false,
  version = 0,
  sampleFile,
  localMode = false,
  mediaId = '',
  retryCount = 0;
const host = () => room && room.id === room.host;
async function checkServer(details = false) {
  const label = $('networkName');
  label.textContent = 'Checking…';
  let ok = false;
  try {
    const response = await fetch('/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(8500),
    });
    ok = response.ok && (await response.json()).ok === true;
  } catch {}
  label.textContent = ok ? 'Online' : 'Retry';
  $('network').toggleAttribute('data-bad', !ok);
  if (details)
    toast(
      ok
        ? 'Room service connected. Use a new code from this site.'
        : 'Service unreachable. Check your internet connection and retry.'
    );
}
checkServer();
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').hidden = false;
  $('toast').textContent = text;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3900);
}
function error(text) {
  if (modal.open) $('error').textContent = text;
  else toast(text);
}
function dialog(title, html, compact = false) {
  closeExit();
  participants.close();
  modal.classList.toggle('tracks', compact);
  if (compact) positionTracks();
  $('modalTitle').textContent = title;
  closeQuality();
  $('panel').innerHTML = html;
  $('error').textContent = '';
  if (!modal.open) modal.showModal();
  $('close').focus({ preventScroll: true });
}
$('close').onclick = () => modal.close();
function dismissOutside(e) {
  const box = e.currentTarget;
  if (e.target !== box) return;
  const bounds = box.getBoundingClientRect();
  if (
    e.clientX < bounds.left ||
    e.clientX > bounds.right ||
    e.clientY < bounds.top ||
    e.clientY > bounds.bottom
  )
    box.close();
}
modal.onclick = participants.onclick = dismissOutside;
modal.onclose = () => {
  if (!modal.open) stopConversion();
  if (!room && socket) {
    socket.close();
    socket = null;
  }
};
function appearance() {
  document.body.classList.toggle('solid', localStorage.solid === 'yes');
}
appearance();
$('profile').onclick = () => {
  dialog(
    'Settings',
    field('nickname', 'Display name', 'Your name', 24) +
      '<label class="option">Reduce transparency<input id="solid" type="checkbox"></label><p>Use solid panels for stronger contrast and less blur.</p>' +
      btn('save', 'Save changes', 'Check')
  );
  $('nickname').value = name;
  $('solid').checked = localStorage.solid === 'yes';
  $('save').onclick = () => {
    name = localStorage.nickname = $('nickname').value.trim();
    localStorage.solid = $('solid').checked ? 'yes' : 'no';
    appearance();
    modal.close();
  };
};
$('network').onclick = () => checkServer(true);
$('guide').onclick = () => {
  dialog(
    'How it works',
    '<b>Start watching</b><p>Choose a video or try the silent sample. Keep the host tab visible. If your browser cannot play the file, try local conversion.</p><b>Invite someone</b><p>Open Invite and send the code or QR link privately. Anyone with the code can join until you lock the room in People.</p><b>Adjust playback</b><p>Choose Auto, 720p or 1080p in the player. Use the headphones for audio language. CC lists embedded subtitles and lets you add a file. Host subtitles start automatically for everyone. Tap Fit to fill the screen. Double-tap either side to skip five seconds, or use the arrow keys to seek and adjust volume. In People, the host can give one guest playback control. If your network blocks direct video, open the same file on the second device.</p><p>The room service handles playback details, chat and shared subtitle text. Video and voice travel directly between browsers.</p>' +
      btn('got', 'Got it', 'Check')
  );
  $('got').onclick = () => modal.close();
};
function nickname() {
  const n = $('nickname').value.trim();
  if (!n) {
    $('nickname').focus();
    throw Error('Choose a display name first.');
  }
  name = localStorage.nickname = n;
}
function choose(cb) {
  const input = $('picker');
  input.value = '';
  input.onchange = async () => {
    const f = input.files[0];
    if (!f) return;
    const session = room;
    try {
      const media = await prepareDownload(f);
      if (session !== room) return;
      if (downloadInfo.has(media))
        toast(
          'Only downloaded video data is available. Reopen the file after the download finishes.'
        );
      cb(media);
    } catch (err) {
      error(
        err.name === 'Error'
          ? err.message
          : 'The file changed during reading. Finish the download and open it again.'
      );
    }
  };
  input.click();
}
function createDialog(file = null, nicknameValue = name, titleValue = '') {
  selected = file;
  if (!file) sampleFile = null;
  dialog(
    'Create room',
    field('nickname', 'Your name', 'Display name', 24) +
      field('roomTitle', 'Room name', 'Movie night') +
      '<button id="file" class="file">' +
      icon('Upload') +
      '<span id="selected">Choose a video</span><small>MP4, MKV, WebM, .crdownload and more</small></button>' +
      '<small id="trackNotice" class="fine" hidden>Text subtitles start automatically for everyone. The room server receives the selected captions. First use downloads a 32 MB media engine.</small>' +
      '<button id="prepare" class="quiet" hidden>Convert video or fix missing audio</button>' +
      btn('demo', 'Use sample video · 30s', 'CirclePlay', 'outline') +
      btn('submit', 'Create room', 'Plus')
  );
  $('nickname').value = nicknameValue;
  $('roomTitle').value = titleValue;
  const button = $('submit');
  function pick(f) {
    selected = f;
    $('selected').textContent = f === sampleFile ? 'Orbit.mp4 · Sample' : f.name;
    $('trackNotice').hidden = $('prepare').hidden = f === sampleFile;
    $('error').textContent = downloadInfo.has(f)
      ? 'Playback depends on the data already downloaded.'
      : '';
  }
  if (file) pick(file);
  $('file').onclick = () => choose(pick);
  function prepare(reason) {
    const saved = selected,
      who = $('nickname').value,
      what = $('roomTitle').value;
    const restore = (f) => createDialog(f, who, what);
    convertDialog(saved, () => restore(saved), restore, reason);
  }
  $('prepare').onclick = () => prepare('');
  $('demo').onclick = async () => {
    button.disabled = $('demo').disabled = $('file').disabled = true;
    $('selected').textContent = 'Loading sample…';
    try {
      const r = await fetch('/assets/sample.mp4');
      if (!r.ok) throw Error();
      const file = new File([await r.blob()], 'Orbit.mp4', { type: 'video/mp4' });
      if (button.isConnected) pick((sampleFile = file));
    } catch {
      if (button.isConnected) {
        $('selected').textContent = 'Choose a video';
        selected = null;
        error('Sample unavailable. Choose a video from this device.');
      }
    } finally {
      if (button.isConnected) button.disabled = $('demo').disabled = $('file').disabled = false;
    }
  };
  button.onclick = async () => {
    $('error').textContent = '';
    try {
      nickname();
      if (!selected) throw Error('Choose a video or try the sample.');
    } catch (e) {
      error(e.message);
      return;
    }
    unlockAudio();
    button.disabled = $('file').disabled = $('demo').disabled = true;
    button.textContent = 'Checking video…';
    $('prepare').disabled = true;
    try {
      const f = await inspect(selected);
      if (!button.isConnected || !modal.open) return;
      playerFile = f;
      connect({ type: 'create', name, title: $('roomTitle').value.trim() || 'Movie night' });
    } catch (e) {
      if (button.isConnected && modal.open) prepare(e.message);
    } finally {
      if (button.isConnected) {
        $('prepare').disabled = false;
        $('file').disabled = $('demo').disabled = false;
        if (button.textContent === 'Checking video…') {
          button.disabled = false;
          button.textContent = 'Create room';
        }
      }
    }
  };
}
$('create').onclick = () => createDialog();
$('cc').onclick = captionDialog;
$('audioLanguage').onclick = audioDialog;
watchAudio();
initPlayer();
// Move the same controls so focus order, call state and file updates agree.
const desktop = matchMedia('(min-width: 951px)');
function arrangeRoom() {
  const title = document.querySelector('.videoTitle'),
    reactions = document.querySelector('.reactions'),
    details = document.querySelector('.details'),
    social = document.querySelector('.social');
  // Move the actual roster so both layouts share live updates and host controls.
  participants.close();
  $('headerPeople').hidden = desktop.matches;
  if (desktop.matches) {
    $('discussion').after($('people'));
    $('invite').before(title, $('voice'));
    details.append(reactions, $('localFile'), $('change'));
  } else {
    participants.append($('people'));
    $('title').before(title);
    // Keep the actual file control outside the replaceable dialog body.
    $('panel').after($('localFile'));
    social.append(reactions, $('change'), $('voice'));
  }
  tab(true);
}
desktop.addEventListener('change', arrangeRoom);
arrangeRoom();
$('textPicker').onchange = loadSidecar;
adjustFont(localStorage.captionSize || 'Medium');
setInterval(() => {
  if (room) {
    refreshCaptionWindow();
    publishSelection();
    renderCaptions();
    if (v.srcObject) clock();
  }
}, 110);
setInterval(() => {
  if (room && host() && !v.paused) sendInstant();
}, 850);
v.addEventListener('resize', paintQuality);
v.addEventListener('loadeddata', mediaArrived);
function join(prefill = '') {
  dialog(
    'Join room',
    field('nickname', 'Your name', 'Display name', 24) +
      field('link', 'Invite link or room code', 'Paste invite or enter code', 420) +
      '<p id="joining"></p>' +
      btn('submit', 'Join room', 'UsersRound')
  );
  $('nickname').value = name;
  $('link').value = prefill;
  $('joining').textContent =
    'Enter the code or invite link from the host. Keep both browser tabs open.';
  $('link').autocapitalize = 'characters';
  $('link').spellcheck = false;
  $('submit').onclick = () => {
    try {
      nickname();
      const code = parseInvite($('link').value);
      if (audioCtx) audioCtx.resume().catch(() => {});
      connect({ type: 'join', name, code });
    } catch (e) {
      error(e.message);
    }
  };
}
$('join').onclick = () => join();
const prefill = new URL(location.href).searchParams.get('room') || location.hash.slice(1);
if (prefill) join(prefill);
window.addEventListener('hashchange', () => {
  if (!room && !socket && location.hash.length > 1) join(location.hash.slice(1));
});
async function connect(request) {
  const b = $('submit');
  b.disabled = true;
  $('error').textContent = '';
  const old = request.type === 'create' ? 'Create room' : b.innerHTML;
  b.textContent = request.type === 'join' ? 'Joining…' : 'Creating…';
  const connection = new RoomLink();
  socket = connection;
  try {
    await connection.open(request);
  } catch (e) {
    if (socket !== connection) return;
    connection.close();
    socket = null;
    error(e.message);
    b.disabled = false;
    b.innerHTML = old;
  }
}
function send(type, data = {}) {
  return socket?.queue(type, data) || false;
}
function ping() {
  socket?.schedule(0);
}
async function keepAwake() {
  if (!room || document.hidden || !navigator.wakeLock) return;
  try {
    awake = await navigator.wakeLock.request('screen');
  } catch {}
}
function enter(data) {
  room = data;
  quality = 'auto';
  qualityChosen = false;
  localMuted = false;
  if (!deviceVolume) deviceVolume = 1;
  guestMuted = false;
  if (speaker) speaker.gain.value = deviceVolume;
  mediaId = '';
  retryCount = 0;
  locked = false;
  away = false;
  modal.close();
  $('home').hidden = true;
  $('room').hidden = false;
  document.body.classList.add('inside');
  $('title').textContent = data.title;
  $('confirm').textContent = host() ? 'End for everyone' : 'Leave room';
  $('exit').setAttribute('aria-label', host() ? 'End room' : 'Leave room');
  $('linkState').textContent = host() ? 'Hosting' : 'In room · connecting video';
  $('change').hidden = $('lock').hidden = $('play').hidden = !host();
  $('resync').hidden = !!host();
  $('controlTip').hidden = !host();
  $('seek').disabled = !host();
  $('start').hidden = !host();
  $('chats').replaceChildren();
  tab(true);
  if (!data.history?.length) {
    const empty = tag('div', 'empty', '');
    empty.innerHTML = icon('MessageCircle') + '<span>Send the first message</span>';
    $('chats').append(empty);
  }
  for (const m of data.history || []) chat(m);
  clearInterval(timer);
  timer = setInterval(() => {
    if (host()) broadcast();
    else if (!away && !socket?.lost) sync();
  }, 3000);
  keepAwake();
  if (host()) loadHost(playerFile);
  else $('notice').textContent = 'Room connected. Waiting for the host’s video…';
}
function leave(reason, notify = true) {
  participants.close();
  closeExit();
  clearPreview();
  stopVoice(false);
  if (!notify && socket) socket.id = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('stage').classList.remove('expanded', 'hide');
  clearInterval(timer);

  clearTimeout(repair);
  room = null;
  resetCaptions(false);
  stopConversion();
  socket?.close();
  socket = null;
  resetMedia();
  for (const id of peers.keys()) forget(id);
  guestMuted = true;
  selected = playerFile = sampleFile = latest = null;
  mediaId = '';
  localMode = false;
  $('localFile').hidden = true;
  $('picker').value = '';
  $('message').value = '';
  $('notice').textContent = '';
  $('room').hidden = true;
  $('home').hidden = false;
  document.body.classList.remove('inside');
  modal.close();
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  if (awake) awake.release().catch(() => {});
  awake = null;
  if (reason) toast(reason);
}
function closeExit(restoreFocus = false) {
  $('exitOptions').hidden = true;
  $('exit').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('exit').focus({ preventScroll: true });
}
$('exit').onclick = () => {
  if (!room) return;
  if (!$('exitOptions').hidden) return closeExit(true);
  closeQuality();
  $('exitOptions').hidden = false;
  $('exit').setAttribute('aria-expanded', 'true');
  $('stay').focus({ preventScroll: true });
};
$('stay').onclick = () => closeExit(true);
$('confirm').onclick = () => {
  if (room && !$('exitOptions').hidden) leave();
};
for (const type of ['pointerdown', 'focusin']) {
  document.addEventListener(type, (event) => {
    if (!$('exitOptions').hidden && !$('exitArea').contains(event.target)) closeExit();
  });
}
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) socket?.close();
});
let repair,
  mediaToken = 0,
  guestMuted = true;
function forget(id) {
  const p = peers.get(id);
  if (!p) return;
  peers.delete(id);
  clearInterval(p.watch);
  releasePeerAudio(p);
  p.pc.close();
  releaseFeeds();
  if (room) paintQuality();
}
function applyPlayback(s) {
  latest = s;
  if (mediaId !== s.mediaId) {
    clearTimeout(repair);
    mediaId = s.mediaId;
    resetCaptions(s.sample);
    retryCount = 0;
    forget(room.host);
    resetMedia();
    localMode = false;
    $('localFile').hidden = !!s.sample;
    $('localFile').textContent = s.sample ? 'Local sample' : 'Open same file';
    if (s.sample) useCopy(null, s);
    else requestStream();
  }
  if (away) {
    v.pause();
    return;
  }
  updateTransport();
  sync();
}
async function useCopy(f, state) {
  const id = state.mediaId;
  if (!room || host() || mediaId !== id) return;
  clearTimeout(repair);
  forget(room.host);
  resetMedia();
  localMode = true;
  paintQuality();
  send('signal', { to: room.host, data: { mediaId, stop: true } });
  const token = mediaToken;
  $('filename').title = $('filename').textContent = state.file;
  $('linkState').textContent = 'In room · synced playback';
  $('notice').textContent = 'Loading video…';
  try {
    if (!f) {
      const response = await fetch('/assets/sample.mp4');
      if (!response.ok) throw Error();
      f = await response.blob();
    }
    if (!room || mediaId !== id || token !== mediaToken) return;
    v.muted = guestMuted;
    objectURL = URL.createObjectURL(f);
    v.src = objectURL;
    if (!state.sample) {
      unlockAudio();
      startTracks(f);
    }
    updateButtons();
  } catch {
    if (mediaToken === token)
      $('notice').textContent = 'Could not load the sample. Tap resync to retry.';
  }
}
$('localFile').onclick = () => {
  if (modal.open) modal.close();
  if (latest?.sample) return useCopy(null, latest);
  choose(async (f) => {
    try {
      const state = latest;
      if (!state || f.size !== state.size)
        throw Error('Choose the same file as the host. This file has a different size.');
      await inspect(f);
      await useCopy(f, state);
    } catch (e) {
      error(e.message);
    }
  });
};
function blockedStream() {
  clearTimeout(repair);
  if (latest?.sample && !localMode) {
    useCopy(null, latest);
    toast('Direct stream unavailable. Playing the local sample.');
    return;
  }
  $('linkState').textContent = 'In room · direct video unavailable';
  $('notice').textContent =
    desktop.matches
      ? 'The stream is blocked. Open the same file or tap resync.'
      : 'The stream is blocked. Tap Invite → Open same file or tap resync.';
  $('localFile').hidden = false;
}
function recover() {
  if (!room || host() || away || localMode) return;
  if (++retryCount > 1) {
    blockedStream();
    return;
  }
  $('notice').textContent = 'Retrying the video connection…';
  clearTimeout(repair);
  repair = setTimeout(requestStream, 2400);
}
function requestStream() {
  if (!room || host() || away || !latest || localMode) return;
  clearTimeout(repair);
  forget(room.host);
  resetMedia();
  $('filename').title = $('filename').textContent = latest.file;
  $('linkState').textContent = 'In room · connecting video';
  send('ready', { ready: false });
  if (!window.RTCPeerConnection) {
    blockedStream();
    return;
  }
  paintQuality();
  $('notice').textContent = 'Room connected. Starting the video stream…';
  const token = mediaToken;
  function waiting() {
    return token === mediaToken && room && !host() && !away && !localMode &&
      (!v.srcObject || v.readyState < 2);
  }
  function start() {
    send('signal', {
      to: room.host,
      data: { start: true, mediaId, quality: qualityChosen ? quality : null },
    });
  }
  function timeout() {
    if (!waiting()) return;
    if (latest.sample) {
      useCopy(null, latest);
      toast('Direct stream unavailable. Playing the local sample.');
    } else if (!peers.has(room.host)) {
      $('linkState').textContent = 'Waiting for host';
      $('notice').textContent = 'No response from the host. Check that the host tab is still open.';
    } else blockedStream();
  }
  start();
  repair = setTimeout(() => {
    if (!waiting()) return;
    // Retry a missing offer once. Never replace a connection that is starting.
    if (!peers.has(room.host) && !socket?.lost) {
      $('notice').textContent = 'Waiting for the host. Retrying…';
      start();
      repair = setTimeout(timeout, 14000);
    } else {
      repair = setTimeout(timeout, 7000);
    }
  }, 7000);
}
function makePeer(id, session) {
  forget(id);
  const pc = new RTCPeerConnection({ iceServers: room.ice || [] });
  const forMovie = mediaId;
  const p = { pc, session, queue: [], id, candidates: [], offered: false };
  peers.set(id, p);
  p.tell = (data) => {
    if (peers.get(id) === p)
      send('signal', { to: id, data: { session, mediaId: forMovie, ...data } });
  };
  p.describe = () => {
    p.tell({ sdp: p.pc.localDescription });
    p.offered = true;
    for (const ice of p.candidates) p.tell({ ice });
    p.candidates.length = 0;
  };
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    const ice = e.candidate.toJSON();
    if (p.offered) p.tell({ ice });
    else p.candidates.push(ice);
  };
  pc.onconnectionstatechange = () => {
    if (peers.get(id) !== p || host()) return;
    if (['failed', 'closed'].includes(pc.connectionState)) recover();
    if (pc.connectionState === 'disconnected')
      setTimeout(() => {
        if (peers.get(id) === p && pc.connectionState === 'disconnected') recover();
      }, 4500);
  };
  pc.ontrack = (e) => acceptTracks(p, e);
  pc.ondatachannel = (e) => {
    if (!host() && peers.get(id) === p) bindControls(p, e.channel);
  };
  return p;
}
async function signal(id, data) {
  if (!room || !data || data.mediaId !== mediaId || (!host() && (id !== room.host || localMode)))
    return;
  if (host() && data.stop) {
    forget(id);
    paintQuality();
    return;
  }
  if (!host() && data.unavailable) {
    blockedStream();
    return;
  }
  if (host() && data.start) {
    const p = makePeer(id, Date.now() + '-' + ++version);
    try {
      transmit(p, data.quality);
      const offer = await p.pc.createOffer();
      if (peers.get(id) !== p) return;
      await p.pc.setLocalDescription(offer);
      if (peers.get(id) === p) p.describe();
    } catch {
      // A late failure from a previous movie must not disconnect its replacement.
      if (peers.get(id) !== p) return;
      p.tell({ unavailable: true });
      forget(id);
      toast('Could not start sharing. Ask the viewer to reconnect.');
    }
    return;
  }
  let p = peers.get(id);
  if (!host() && data.sdp?.type === 'offer') p = makePeer(id, data.session);
  if (!p || p.session !== data.session) return;
  if (data.sdp) {
    await p.pc.setRemoteDescription(data.sdp);
    if (host()) await limitSender(p);
    for (const c of p.queue) await p.pc.addIceCandidate(c);
    p.queue = [];
    if (!host()) {
      await p.pc.setLocalDescription(await p.pc.createAnswer());
      p.describe();
    }
  } else if (data.ice) {
    if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.ice);
    else p.queue.push(data.ice);
  }
}
function resetMedia() {
  resetPlayerUI();
  clearTracks();
  mediaToken++;
  if (v.srcObject) v.srcObject = null;
  v.pause();
  v.removeAttribute('src');
  v.load();
  v.playbackRate = 1;
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = null;
  $('clock').textContent = '0:00 / 0:00';
  $('seek').value = 0;
  drawProgress();
  $('filename').title = $('filename').textContent = '';
  $('notice').textContent = '';
}
let announcedMovie = null;
function loadHost(f) {
  // Stop the outgoing frame loop before detaching its source.
  for (const id of peers.keys()) forget(id);
  resetMedia();
  announcedMovie = null;
  playerFile = f;
  resetCaptions(f === sampleFile);
  mediaId = Date.now().toString(36) + '-' + ++version;
  $('filename').title = $('filename').textContent = f.name;
  setMonitorMuted(false);
  objectURL = URL.createObjectURL(f);
  v.src = objectURL;
  if (f !== sampleFile) startTracks(f);
  paintQuality();
  updateButtons();
}
$('change').onclick = () =>
  choose(async (file) => {
    const session = room;
    try {
      const f = await inspect(file);
      if (room === session && host()) loadHost(f);
    } catch (e) {
      if (room === session && host())
        convertDialog(
          file,
          () => modal.close(),
          (f) => {
            modal.close();
            if (room === session && host()) loadHost(f);
          },
          e.message
        );
    }
  });
function broadcast() {
  if (!host() || !playerFile || !Number.isFinite(v.duration) || v.readyState < 1) return;
  // loadedmetadata can precede the first drawable image. Once the movie has
  // started, keep sending pause/buffering status even during a seek.
  if (announcedMovie !== mediaId) {
    if (v.readyState < 2 || !v.videoWidth || !v.videoHeight || v.seeking) return;
    announcedMovie = mediaId;
  }
  sendInstant();
  send('sync', {
    state: {
      sample: playerFile === sampleFile,
      mediaId,
      file: playerFile.name,
      size: playerFile.size,
      duration: v.duration,
      position: v.currentTime,
      playing: !v.paused && !v.ended && !v.seeking && v.readyState >= 3,
    },
  });
}
function sync(force = false) {
  if (
    !room ||
    host() ||
    !latest ||
    away ||
    socket?.lost ||
    !localMode ||
    v.readyState < 1 ||
    v.seeking
  )
    return;
  const projected =
    latest.position + (latest.playing ? Math.max(0, Date.now() + offset - latest.stamp) / 1000 : 0);
  const target = Math.min(latest.duration, projected);
  const drift = target - v.currentTime;
  if ((force || Math.abs(drift) > (latest.playing ? 0.85 : 0.16)) && Math.abs(drift) > 0.08) {
    v.currentTime = target;
  }
  v.playbackRate =
    !latest.playing || Math.abs(drift) > 0.85 || Math.abs(drift) < 0.09
      ? 1
      : drift > 0
        ? 1.04
        : 0.96;
  if (latest.playing && v.paused && target < latest.duration) {
    const token = mediaToken;
    v.play().catch(() => {
      if (mediaToken === token && latest?.playing) {
        v.muted = guestMuted = true;
        if (speaker) speaker.gain.value = 0;
        updateButtons();
        v.play().catch(() => {
          $('notice').textContent = 'Tap the video to start playback.';
        });
      }
    });
  } else if (!latest.playing && !v.paused) v.pause();
}
function time(n) {
  n = Math.floor(n) || 0;
  const hh = Math.floor(n / 3600),
    mm = Math.floor(n / 60) % 60,
    ss = n % 60;
  return (hh ? hh + ':' : '') + (hh ? ('0' + mm).slice(-2) : mm) + ':' + ('0' + ss).slice(-2);
}
function clock() {
  const dur = host() ? v.duration : latest?.duration;
  if (!Number.isFinite(dur)) return;
  if (seeking) return;
  const pos = playbackTime();
  const label = time(pos) + ' / ' + time(dur);
  if ($('clock').textContent !== label) $('clock').textContent = label;
  const slider = $('seek');
  if (slider.max !== String(dur)) slider.max = dur;
  slider.value = pos;
  drawProgress();
}
function updateButtons() {
  updateTransport();
  const mutedHere = host() ? localMuted : v.muted;
  $('mute').innerHTML = icon(mutedHere ? 'VolumeX' : 'Volume2');
  $('mute').title = mutedHere ? 'Enable sound' : 'Mute';
  clock();
}
let hiding,
  seeking = false;
function reveal() {
  $('stage').classList.remove('hide');
  clearTimeout(hiding);
  if (!roomPaused())
    hiding = setTimeout(() => {
      if (!roomPaused() && !seeking && $('qualityOptions').hidden) $('stage').classList.add('hide');
    }, 3100);
}
for (const event of [
  'playing',
  'pause',
  'seeked',
  'seeking',
  'waiting',
  'loadedmetadata',
  'loadeddata',
  'canplay',
  'ended',
]) {
  v.addEventListener(event, () => {
    if (!room) return;
    if (event === 'loadedmetadata' || event === 'canplay') measureVideo();
    if (v.srcObject) {
      if (event === 'playing' || event === 'canplay') {
        mediaArrived();
        reveal();
      }
      return;
    }
    if (!v.getAttribute('src')) return;
    updateButtons();
    if (['playing', 'pause', 'ended'].includes(event)) reveal();
    if (event === 'canplay' || event === 'playing') {
      $('notice').textContent = '';
      send('ready', { ready: true });
    }
    if (event === 'waiting' && v.readyState < 3) {
      $('notice').textContent = 'Buffering…';
      send('ready', { ready: false });
    }
    if (host()) broadcast();
    else if (event === 'loadedmetadata' || event === 'canplay' || event === 'seeked') sync();
  });
}
v.onerror = () => {
  if (room && v.getAttribute('src')) {
    $('notice').textContent = downloadInfo.has(playerFile)
      ? 'The download is incomplete or changed. Reopen the completed file.'
      : 'Video decoding stopped. Try converting the file in Create room.';
    send('ready', { ready: false });
  }
};
// A live stream already has a movie-clock tick independent of the
// element's WebRTC uptime. Avoid a second progress redraw on every frame.
v.ontimeupdate = () => {
  if (!v.srcObject) clock();
};
$('start').onclick = $('play').onclick = toggle;
$('mute').onclick = () => {
  if (!deviceVolume) {
    deviceVolume = 1;
    v.volume = 1;
  }
  if (host()) {
    unlockAudio();
    setMonitorMuted(!localMuted);
  } else {
    v.muted = guestMuted = !v.muted;
    if (speaker) speaker.gain.value = guestMuted ? 0 : deviceVolume;
    if (audioCtx) audioCtx.resume().catch(() => {});
    if (v.srcObject) v.play().catch(() => {});
  }
  updateButtons();
  reveal();
};
$('seek').oninput = () => {
  seeking = true;
  reveal();
  drawProgress();
  $('clock').textContent =
    time(+$('seek').value) + ' / ' + time(host() ? v.duration : latest?.duration);
};
$('seek').onchange = () => {
  seeking = false;
  transport('seek', Number($('seek').value));
  reveal();
};
$('resync').onclick = () => {
  if (!latest) {
    ping();
    return;
  }
  if (localMode) {
    if (latest.sample && (v.error || !v.getAttribute('src'))) useCopy(null, latest);
    else {
      sync(true);
      toast('Synced with host');
    }
    return;
  }
  retryCount = 0;
  requestStream();
};
async function full() {
  const stage = $('stage');
  if (document.fullscreenElement) {
    await document.exitFullscreen();
    return;
  }
  if (stage.classList.contains('expanded')) {
    clearPreview();
    stage.classList.remove('expanded');
    $('fullscreen').innerHTML = icon('Maximize');
    return;
  }
  try {
    await stage.requestFullscreen();
  } catch {
    stage.classList.add('expanded');
    $('fullscreen').innerHTML = icon('Minimize');
  }
}
document.onfullscreenchange = () => {
  clearPreview();
  $('fullscreen').innerHTML = icon(document.fullscreenElement ? 'Minimize' : 'Maximize');
};
$('fullscreen').onclick = full;
document.onvisibilitychange = () => {
  if (room && !document.hidden) {
    keepAwake();
    ping();
    if (host()) broadcast();
    else sync(true);
  }
};

function roster(m) {
  const hadControl = canControl();
  room.controller = m.controller;
  room.controlVersion = m.controlVersion;
  if (!host() && hadControl !== canControl()) {
    toast(
      canControl() ? 'You can now play, pause and seek.' : 'Playback control returned to the host.'
    );
    reveal();
  }
  updateTransport();
  voiceRoster(m.people);
  const wasAway = away;
  away = m.away;
  locked = m.locked;
  const ids = new Set(m.people.map((p) => p.id));
  for (const id of peers.keys()) if (!ids.has(id)) forget(id);
  if (!host() && wasAway && !away && !localMode && peers.get(room.host)?.dc?.readyState !== 'open')
    requestStream();
  if (!host() && away) {
    v.pause();
    if (!v.srcObject && !localMode) {
      clearTimeout(repair);
      $('notice').textContent = 'Waiting for the host to reconnect…';
    }
  }
  if (!host() && !away && wasAway && v.srcObject) v.play().catch(() => {});
  paintQuality();
  $('linkState').textContent = away
    ? 'Host reconnecting…'
    : host()
      ? 'Hosting · ' + m.people.length + ' in room'
      : localMode
        ? 'In room · synced playback'
        : peers.get(room.host)?.dc?.readyState === 'open'
          ? 'Connected to host'
          : 'In room · connecting video';
  $('members').replaceChildren();
  $('count').textContent = m.people.length;
  $('lock').innerHTML = icon(locked ? 'LockOpen' : 'Lock') + (locked ? 'Unlock room' : 'Lock room');
  for (const p of m.people.sort((a, b) => Number(b.host) - Number(a.host))) {
    const e = tag('div', 'member', ''),
      person = tag('div', 'person', '');
    person.append(
      tag('b', '', p.name + (p.id === room.id ? ' (you)' : '')),
      tag(
        'small',
        '',
        (p.host ? 'Host · ' : p.id === room.controller ? 'Controls playback · ' : '') +
          (p.ready ? 'Ready' : 'Connecting')
      )
    );
    e.append(tag('div', 'avatar', Array.from(p.name)[0].toUpperCase()), person);
    if (p.voice) {
      const badge = tag('span', '', '');
      badge.innerHTML = icon(p.muted ? 'MicOff' : 'Mic', 17);
      badge.title = p.muted ? 'Muted' : 'In voice';
      e.append(badge);
    }
    if (host() && !p.host) {
      const granted = room.controller === p.id;
      const control = tag(
        'button',
        'delegate',
        granted ? 'Take back' : room.controller ? 'Transfer' : 'Give control'
      );
      control.setAttribute('aria-pressed', String(granted));
      control.title = granted
        ? 'Take control back from ' + p.name
        : 'Share playback with ' + p.name;
      control.onclick = () => send('delegate', { to: granted ? null : p.id });
      e.append(control);
      const b = tag('button', 'plain', '');
      b.innerHTML = icon('UserRoundX');
      b.title = 'Remove ' + p.name;
      b.setAttribute('aria-label', b.title);
      b.onclick = () => {
        dialog('Remove guest?', '<p id="removeName"></p>' + btn('remove', 'Remove', 'UserRoundX'));
        $('removeName').textContent =
          p.name + ' will leave the room. Lock the room to prevent rejoining.';
        $('remove').onclick = () => {
          send('kick', { to: p.id });
          modal.close();
        };
      };
      e.append(b);
    }
    $('members').append(e);
  }
}
$('lock').onclick = () => send('lock', { locked: !locked });
function tab(chat) {
  if (!desktop.matches) chat = true;
  $('discussion').hidden = !chat;
  $('people').hidden = desktop.matches && chat;
  $('chatTab').classList.toggle('active', chat);
  $('peopleTab').classList.toggle('active', !chat);
  if (chat) {
    $('unread').hidden = true;
    $('chats').scrollTop = $('chats').scrollHeight;
  }
}
$('chatTab').onclick = () => tab(true);
$('peopleTab').onclick = () => tab(false);
let previewTimeout;
function clearPreview() {
  clearTimeout(previewTimeout);
  $('chatPreview').replaceChildren();
}
function previewChat(m) {
  const stage = $('stage');
  if (document.fullscreenElement !== stage && !stage.classList.contains('expanded')) return;
  clearPreview();
  const item = tag('div', 'previewMessage', '');
  const name = tag('b', '', m.name);
  const text = tag('span', '', m.text);
  name.dir = text.dir = 'auto';
  item.append(name, text);
  $('chatPreview').append(item);
  previewTimeout = setTimeout(clearPreview, 4500);
}
function chat(m, live = false) {
  const box = $('chats'),
    mine = m.from === room.id;
  if (live && !mine) previewChat(m);
  box.querySelector('.empty')?.remove();
  const e = tag('div', 'bubble' + (mine ? ' mine' : ''), '');
  // Compare member IDs, including when two people choose the same name.
  e.dataset.sender = m.from;
  if (box.lastElementChild?.dataset.sender === m.from) e.classList.add('bubble-same');
  e.append(tag('small', '', mine ? 'You' : m.name), tag('span', '', m.text));
  box.append(e);
  if (box.children.length > 180) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
  if ($('discussion').hidden) $('unread').hidden = false;
}
// A single-line input can trigger the phone keyboard's Done action even
// without a DOM blur. Keep a textarea editing session alive across sends.
const composer = $('message');
const sendButton = $('chatForm').querySelector('button');
function sendMessage() {
  if (document.activeElement !== composer) composer.focus({ preventScroll: true });
  const text = composer.value.trim();
  if (!text) return;
  if (send('chat', { text })) composer.value = '';
  else toast('Reconnecting. Send again in a moment.');
}
sendButton.onclick = sendMessage;
sendButton.onmousedown = (e) => {
  if (e.button === 0 && document.activeElement === composer) e.preventDefault();
};
// While typing on a touch device the orange icon overlays the textarea's
// right padding. The OS sees a tap on the same editable field throughout.
// The real button remains available to keyboard and screen reader users.
function inSendArea(e) {
  const r = sendButton.getBoundingClientRect();
  return e.clientX >= r.left - 3 && e.clientX <= r.right + 3 &&
    e.clientY >= r.top - 3 && e.clientY <= r.bottom + 3;
}
let sendPress = null;
composer.onpointerdown = (e) => {
  sendPress = null;
  if (document.activeElement !== composer || !e.isPrimary || e.button !== 0 ||
      getComputedStyle(sendButton).pointerEvents !== 'none' || !inSendArea(e)) return;
  sendPress = { id: e.pointerId, x: e.clientX, y: e.clientY };
};
composer.onpointercancel = composer.onblur = () => { sendPress = null; };
composer.onpointerup = (e) => {
  const press = sendPress;
  sendPress = null;
  if (!press || press.id !== e.pointerId || !inSendArea(e) ||
      Math.hypot(e.clientX - press.x, e.clientY - press.y) > 14) return;
  sendMessage();
};
composer.onkeydown = (e) => {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.shiftKey) return;
  e.preventDefault();
  if (!e.repeat) sendMessage();
};
// Some phone keyboards insert line breaks without a normal Enter key event.
composer.onbeforeinput = (e) => {
  if (e.isComposing || !e.cancelable || !['insertParagraph', 'insertLineBreak'].includes(e.inputType))
    return;
  e.preventDefault();
  sendMessage();
};
for (const symbol of ['❤️', '😂', '😮', '🔥', '👏', '🍿']) {
  const b = tag('button', 'glass', symbol);
  b.onclick = () => send('reaction', { text: symbol });
  document.querySelector('.reactions').append(b);
}
function fly(text) {
  const e = tag('span', '', text);
  e.style.left = 12 + Math.random() * 73 + '%';
  $('flying').append(e);
  setTimeout(() => e.remove(), 2800);
}
$('invite').onclick = () => {
  const link = location.origin + '/#' + room.code;
  dialog(
    'Invite to room',
    '<div id="inviteCard"><canvas id="qr" aria-label="Room invite QR code"></canvas><div><small>Room code</small><strong id="code" class="code"></strong></div></div>' +
      '<p>Scan to join or enter the code in another browser. Only share it with people you trust.</p>' +
      field('inviteLink', 'Invite link', '', 420) +
      '<div class="row">' +
      btn('copy', 'Copy link', 'Copy') +
      (navigator.share ? btn('share', 'Share', 'Share2', 'outline') : '') +
      '</div>'
  );
  if (!desktop.matches) $('modalTitle').textContent = 'Invite to ' + room.title;
  $('code').textContent = room.code;
  $('inviteLink').value = link;
  $('inviteLink').readOnly = true;
  try {
    const qr = new QRCode(0, 0);
    qr.addData(link);
    qr.make();
    const canvas = $('qr'),
      n = qr.getModuleCount(),
      unit = 8;
    canvas.width = canvas.height = (n + 8) * unit;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#0c1022';
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        if (qr.isDark(i, j)) ctx.fillRect((j + 4) * unit, (i + 4) * unit, unit, unit);
  } catch {
    $('qr').hidden = true;
  }
  $('copy').onclick = async () => {
    const input = $('inviteLink');
    try {
      await navigator.clipboard.writeText(input.value);
    } catch {
      input.focus();
      input.select();
      input.setSelectionRange(0, input.value.length);
      if (!document.execCommand('copy')) {
        error('Select and copy the link above.');
        return;
      }
    }
    $('copy').innerHTML = icon('Check') + 'Copied';
  };
  if ($('share'))
    $('share').onclick = () =>
      navigator.share({ title: 'SyncRoom', url: $('inviteLink').value }).catch(() => {});
};

$('headerPeople').onclick = () => {
  closeExit();
  closeQuality();
  participants.showModal();
};
$('closePeople').onclick = () => participants.close();
// Voice uses independent, opt-in peer connections so nobody needs
// microphone access to watch. One caller per pair avoids offer glare.
const calls = new Map();
let microphone = null,
  voiceGroup = new Set();
function micLabel() {
  const active = !!microphone,
    muted = active && !microphone.getAudioTracks()[0].enabled;
  const label = active ? (muted ? 'Unmute' : 'Mute') : 'Join call';
  $('mic').classList.toggle('live', active && !muted);
  $('mic').innerHTML = icon(muted ? 'MicOff' : 'Mic') + '<span>' + label + '</span>';
  $('mic').title = label;
  $('mic').setAttribute('aria-label', label);
  $('hangup').hidden = !active;
}
function endCall(id) {
  const c = calls.get(id);
  if (!c) return;
  calls.delete(id);
  c.pc.close();
  c.elem.srcObject = null;
  c.elem.remove();
}
function stopVoice(notify = true) {
  for (const id of calls.keys()) endCall(id);
  const old = microphone;
  microphone = null;
  if (old) for (const t of old.getTracks()) t.stop();
  if (notify && old) send('voice', { voice: false });
  micLabel();
}
$('mic').onclick = async () => {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Voice needs an HTTPS connection and microphone access.');
    return;
  }
  if (microphone) {
    const track = microphone.getAudioTracks()[0];
    track.enabled = !track.enabled;
    send('voice', { voice: true, muted: !track.enabled });
    micLabel();
    return;
  }
  const session = room;
  $('mic').disabled = true;
  try {
    const input = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    if (!room || room !== session || socket?.readyState !== 1) {
      input.getTracks().forEach((t) => t.stop());
      return;
    }
    microphone = input;
    input.getAudioTracks()[0].onended = () => stopVoice();
    micLabel();
    send('voice', { voice: true, muted: false });
    toast('Voice joined · Microphone on');
  } catch {
    toast('Microphone unavailable. Allow microphone access to join voice.');
  } finally {
    $('mic').disabled = false;
  }
};
$('hangup').onclick = () => stopVoice();
function voiceRoster(list) {
  voiceGroup = new Set(list.filter((m) => m.voice).map((m) => m.id));
  for (const id of calls.keys()) if (!voiceGroup.has(id)) endCall(id);
  if (!microphone || !voiceGroup.has(room.id)) return;
  for (const id of voiceGroup)
    if (id > room.id && !calls.has(id)) call(id).catch(() => endCall(id));
}
function voicePeer(id) {
  endCall(id);
  const pc = new RTCPeerConnection({ iceServers: room.ice || [] }),
    elem = document.createElement('audio');
  elem.autoplay = true;
  document.body.append(elem);
  const c = {
    pc,
    elem,
    queue: [],
    tell(data) {
      if (calls.get(id) === c) send('audio', { to: id, data });
    },
  };
  calls.set(id, c);
  pc.ontrack = (e) => {
    if (e.track.kind !== 'audio') {
      e.track.stop();
      return;
    }
    elem.srcObject = new MediaStream([e.track]);
    elem.play().catch(() => toast('Tap the page to hear voice chat.'));
  };
  pc.onicecandidate = (e) => {
    if (e.candidate) c.tell({ ice: e.candidate.toJSON() });
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' && calls.get(id) === c) {
      endCall(id);
      toast('Voice interrupted. Leave voice and rejoin.');
    }
  };
  pc.addTrack(microphone.getAudioTracks()[0], microphone);
  return c;
}
async function call(id) {
  const c = voicePeer(id);
  await c.pc.setLocalDescription(await c.pc.createOffer());
  c.tell({ sdp: c.pc.localDescription });
}
async function audioSignal(id, data) {
  if (data?.sdp?.sdp && /^m=video\s/m.test(data.sdp.sdp)) return;
  if (!microphone || !voiceGroup.has(id) || !data) return;
  const offer = data.sdp?.type === 'offer';
  if (offer && id >= room.id) return;
  const c = offer ? voicePeer(id) : calls.get(id);
  if (!c) return;
  if (data.sdp) {
    await c.pc.setRemoteDescription(data.sdp);
    for (const x of c.queue) await c.pc.addIceCandidate(x);
    c.queue = [];
    if (offer) {
      await c.pc.setLocalDescription(await c.pc.createAnswer());
      c.tell({ sdp: c.pc.localDescription });
    }
  } else if (data.ice) {
    if (c.pc.remoteDescription) await c.pc.addIceCandidate(data.ice);
    else c.queue.push(data.ice);
  }
}
document.addEventListener('click', () => {
  for (const { elem } of calls.values())
    if (elem.srcObject && elem.paused) elem.play().catch(() => {});
});
