'use strict';
let deviceVolume = 1,
  fitScreen = false,
  feedbackTimer,
  lastTouch,
  transportState;
const canControl = () => !!room && (host() || room.controller === room.id);
function roomPaused() {
  if (!room || host()) return v.paused;
  // WebRTC video elements keep playing while the host is paused.
  const p = peers.get(room.host);
  const live =
    p?.time && Date.now() - p.timeReceived < 3500 && p.time.stamp >= (latest?.stamp ?? 0);
  return live ? !p.time.playing : !latest?.playing;
}
function updateTransport() {
  if (!room) return;
  const permitted = canControl(),
    paused = roomPaused(),
    loaded = host() ? !!playerFile : !!latest;
  const signature = [permitted, paused, loaded].join('-');
  if (transportState === signature) return;
  transportState = signature;
  if (!permitted) seeking = false;
  $('play').hidden = !permitted;
  $('play').innerHTML = icon(paused ? 'Play' : 'Pause');
  $('play').setAttribute('aria-label', paused ? 'Play' : 'Pause');
  $('seek').disabled = !permitted;
  $('start').hidden = !loaded || !paused || !permitted;
  $('paused').hidden = !loaded || !paused;
  $('paused').classList.toggle('withPlay', permitted);
  $('stage').classList.toggle('paused', paused);
  reveal();
}
function transport(action, value) {
  if (!canControl()) return;
  if (!host()) {
    send('transport', { mediaId, action, value, controlVersion: room.controlVersion });
    return;
  }
  if (!Number.isFinite(v.duration)) return;
  if (action === 'play') {
    unlockAudio();
    v.play().catch(() => error('Press Play on the host device to enable playback.'));
  } else if (action === 'pause') v.pause();
  else if (['seek', 'skip'].includes(action) && Number.isFinite(value)) {
    v.currentTime = Math.max(
      0,
      Math.min(v.duration, action === 'skip' ? v.currentTime + value : value)
    );
  }
  reveal();
}
function applyGuestCommand(event, now) {
  if (
    !host() ||
    event.from !== room.controller ||
    event.controlVersion !== room.controlVersion ||
    event.mediaId !== mediaId ||
    now - event.at > 5500
  )
    return;
  transport(event.action, event.value);
}
function toggle() {
  transport(roomPaused() ? 'play' : 'pause');
}
function feedback(text, side = 'middle') {
  const b = $('feedback');
  b.dataset.side = side;
  b.textContent = text;
  b.hidden = false;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => (b.hidden = true), 760);
}
function skip(seconds) {
  if (!canControl()) return feedback('Host controls playback');
  transport('skip', seconds);
  feedback(seconds < 0 ? '−5 s' : '+5 s', seconds < 0 ? 'left' : 'right');
}
function changeVolume(amount) {
  const muted = host() ? localMuted : v.muted;
  deviceVolume = Math.min(
    1,
    Math.max(0, Math.round(((muted ? 0 : deviceVolume) + amount) * 100) / 100)
  );
  const silent = deviceVolume === 0;
  if (host()) {
    unlockAudio();
    setMonitorMuted(silent);
  } else {
    guestMuted = v.muted = silent;
    if (audioCtx) audioCtx.resume().catch(() => {});
    if (speaker) speaker.gain.value = deviceVolume;
    if (v.srcObject) v.play().catch(() => {});
  }
  if (!speaker) v.volume = deviceVolume || 1;
  feedback('Volume ' + Math.round(100 * deviceVolume) + '%');
  updateButtons();
  reveal();
}
function drawProgress() {
  const el = $('seek');
  el.style.setProperty('--played', (100 * Number(el.value)) / Math.max(Number(el.max), 0.01) + '%');
}
function measureVideo() {
  const stage = $('stage');
  const w = stage.clientWidth,
    h = stage.clientHeight;
  if (!w || !h || !v.videoWidth || !v.videoHeight) return;
  const inputAspect = v.videoWidth / v.videoHeight;
  const source = room && !host() && v.srcObject ? peers.get(room.host)?.aspect : null;
  const aspect = source || inputAspect;
  // Ignore padding inserted by the host's fixed-resolution canvas.
  const sourceWidth = Math.min(v.videoWidth, v.videoHeight * aspect);
  const sourceHeight = Math.min(v.videoHeight, v.videoWidth / aspect);
  const ratio = (fitScreen ? Math.max : Math.min)(w / sourceWidth, h / sourceHeight);
  v.style.width = ratio * v.videoWidth + 'px';
  v.style.height = ratio * v.videoHeight + 'px';
}
function closeQuality() {
  $('qualityOptions').hidden = true;
  for (const id of ['quality', 'streamFact']) $(id).setAttribute('aria-expanded', 'false');
}
function toggleQuality() {
  const open = $('qualityOptions').hidden;
  if (!open) {
    closeQuality();
    reveal();
    return;
  }
  paintQuality();
  reveal();
  $('qualityOptions').hidden = false;
  for (const id of ['quality', 'streamFact']) $(id).setAttribute('aria-expanded', 'true');
}
function resetPlayerUI() {
  closeQuality();
  clearTimeout(feedbackTimer);
  lastTouch = null;
  transportState = null;
  seeking = false;
  $('feedback').hidden = $('paused').hidden = $('start').hidden = true;
  $('stage').classList.remove('hide', 'paused');
  v.style.width = v.style.height = '';
  v.volume = speaker ? 1 : deviceVolume || 1;
}
function initPlayer() {
  const stage = $('stage');
  $('quality').onclick = $('streamFact').onclick = toggleQuality;
  for (const k of LEVELS) $('q' + k).onclick = () => setQuality(k);
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#quality,#streamFact,#qualityOptions') && !$('qualityOptions').hidden) {
      closeQuality();
      reveal();
    }
  });
  $('fit').onclick = () => {
    fitScreen = !fitScreen;
    $('fit').setAttribute('aria-pressed', String(fitScreen));
    $('fit').title = fitScreen ? 'Fit entire video' : 'Fill screen';
    $('fit').setAttribute('aria-label', $('fit').title);
    measureVideo();
    feedback(fitScreen ? 'Fill screen' : 'Fit video');
    reveal();
  };
  new ResizeObserver(measureVideo).observe(stage);
  v.addEventListener('resize', measureVideo);
  stage.onpointermove = (e) => {
    if (e.pointerType === 'mouse') reveal();
  };
  let down = null,
    ignoreClickUntil = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (
      e.pointerType === 'mouse' ||
      !e.isPrimary ||
      e.target.closest('button,input,#qualityOptions')
    )
      return;
    down = { x: e.clientX, y: e.clientY, at: performance.now(), id: e.pointerId };
  });
  stage.addEventListener('pointerup', (e) => {
    if (!down || down.id !== e.pointerId || e.pointerType === 'mouse') return;
    const touch = down;
    down = null;
    const now = performance.now();
    if (now - touch.at > 480 || Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 22) return;
    ignoreClickUntil = now + 600;
    const r = stage.getBoundingClientRect(),
      x = (touch.x - r.left) / r.width;
    const side = x < 0.5 ? -1 : 1;
    if (
      lastTouch &&
      now - lastTouch.at < 350 &&
      lastTouch.side === side &&
      Math.hypot(touch.x - lastTouch.x, touch.y - lastTouch.y) < 75
    ) {
      lastTouch = null;
      skip(5 * side);
      return;
    }
    lastTouch = { x: touch.x, y: touch.y, at: now, side };
    reveal();
    if (v.srcObject && v.paused) v.play().catch(() => {});
  });
  stage.addEventListener('pointercancel', () => {
    down = null;
    lastTouch = null;
  });
  v.onclick = () => {
    if (performance.now() < ignoreClickUntil) return;
    if (stage.classList.contains('hide')) {
      reveal();
      return;
    }
    if (canControl()) toggle();
    else if (v.srcObject) v.play().catch(() => {});
    else sync(true);
  };
  document.onkeydown = (e) => {
    if (
      !room ||
      modal.open ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.target.isContentEditable ||
      (e.target !== $('seek') && e.target.matches('input,textarea,select'))
    )
      return;
    if (!$('exitOptions').hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeExit(true);
      }
      return;
    }
    if (e.target === $('chats')) return;
    if (e.key === 'Escape' && !$('qualityOptions').hidden) {
      e.preventDefault();
      closeQuality();
      reveal();
      return;
    }
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') skip(e.key === 'ArrowLeft' ? -5 : 5);
      else changeVolume(e.key === 'ArrowUp' ? 0.05 : -0.05);
      return;
    }
    if (e.key === ' ' && !e.target.closest('button')) {
      e.preventDefault();
      toggle();
    }
    if (e.key === 'Escape' && stage.classList.contains('expanded')) full();
    if (e.key.toLowerCase() === 'f') full();
  };
}
