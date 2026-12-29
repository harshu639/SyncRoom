'use strict';
function cueTime(text) {
  const parts = text.replace(',', '.').split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some((x) => !Number.isFinite(x) || x < 0))
    return NaN;
  return parts.reduce((n, m) => n * 60 + m, 0);
}
function parseCaptions(text) {
  const cues = [];
  function add(start, end, raw) {
    const a = cueTime(start),
      b = cueTime(end);
    const line = raw
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&nbsp;/g, ' ')
      .trim();
    if (Number.isFinite(a) && Number.isFinite(b) && a < b && line && cues.length < 30000)
      cues.push({ a, b, line: line.slice(0, 1000) });
  }
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const timing =
    /^\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(timing);
    if (m) {
      const parts = [];
      while (i + 1 < lines.length && lines[i + 1].trim() && !timing.test(lines[i + 1]))
        parts.push(lines[++i]);
      add(m[1], m[2], parts.join('\n'));
    } else if (/^Dialogue:/i.test(lines[i])) {
      const p = lines[i].slice(9).split(',');
      if (p.length >= 10) add(p[1].trim(), p[2].trim(), p.slice(9).join(','));
    }
  }
  cues.sort((l, r) => l.a - r.a);
  let furthest = 0;
  for (const cue of cues) {
    furthest = Math.max(furthest, cue.b);
    cue.maxEnd = furthest;
  }
  return cues;
}
function lineAt(cues, time) {
  let l = 0,
    r = cues.length;
  while (l < r) {
    const i = (l + r) >> 1;
    if (cues[i].a <= time) l = i + 1;
    else r = i;
  }
  const lines = [];
  for (let i = l - 1; i >= 0 && cues[i].maxEnd > time && lines.length < 3; i--)
    if (cues[i].b > time) lines.unshift(cues[i].line);
  return lines.join('\n');
}
const demoText =
  'WEBVTT\n\n00:00.000 --> 00:05.000\nOrbit · A SyncRoom sample\n\n00:05.000 --> 00:10.000\nThe planet turns against a field of stars.\n\n00:10.000 --> 00:15.000\nA band of light circles the planet.\n\n00:15.000 --> 00:20.000\nHalfway through the orbit.\n\n00:20.000 --> 00:25.000\nThe rings stretch beyond the frame.\n\n00:25.000 --> 00:30.000\nEnd of the sample.';
let captionTracks = new Map(),
  chosenTrack = '',
  captionOffset = 0,
  sharedTrack = null,
  publishedTrack = null,
  publishing = false,
  retryCaptionAt = 0,
  fetchingCaption = '',
  captionVersion = 0,
  captionTouched = false;
function renderCaptions() {
  if (!room) return;
  const chosen = captionTracks.get(chosenTrack);
  const message =
    chosen && v.readyState >= 2 ? lineAt(chosen.cues, playbackTime() - captionOffset) : '';
  if ($('captionText').textContent !== message) $('captionText').textContent = message;
  const cc = $('cc');
  const pressed = String(!!chosen);
  const title = chosen ? 'Subtitles · ' + chosen.name : 'Subtitles off';
  if (cc.getAttribute('aria-pressed') !== pressed) cc.setAttribute('aria-pressed', pressed);
  if (cc.title !== title) cc.title = title;
}
function setTrack(id, name, text, activate) {
  const cues = parseCaptions(text);
  if (id !== 'room' && !cues.length)
    throw Error('No timed text found. Choose a valid SRT, VTT, ASS or SSA file.');
  captionTracks.set(id, { name, text, cues });
  if (activate) {
    if (id !== chosenTrack || id !== 'room') captionOffset = 0;
    chosenTrack = id;
  }
  renderCaptions();
}
function resetCaptions(sample) {
  captionVersion++;
  fetchingCaption = '';
  captionTouched = false;
  sharedTrack = null;
  publishedTrack = null;
  publishing = false;
  retryCaptionAt = 0;
  chosenTrack = '';
  captionTracks.clear();
  captionOffset = 0;
  $('captionText').textContent = '';
  $('cc').setAttribute('aria-pressed', 'false');
  if (sample && host()) setTrack('demo', 'Orbit · English', demoText, true);
  if ($('trackList') && modal.open) modal.close();
}
async function receiveCaptions(meta) {
  if (!room || !mediaId || host()) return;
  if (!meta || meta.mediaId !== mediaId) {
    fetchingCaption = '';
    if (sharedTrack) {
      captionTracks.delete('room');
      sharedTrack = null;

      if (chosenTrack === 'room') chosenTrack = '';
      renderCaptions();
      trackList();
    }
    return;
  }
  if (meta.id === sharedTrack?.id || fetchingCaption === meta.id) return;
  const ticket = captionVersion;
  fetchingCaption = meta.id;
  try {
    const result = await roomRequest({ ...socket.id, type: 'fetchText', id: meta.id });
    if (ticket !== captionVersion || fetchingCaption !== meta.id) return;
    setTrack('room', meta.name, result.text, !captionTouched || chosenTrack === 'room');
    sharedTrack = meta;
    trackList();
  } catch (e) {
    if (ticket === captionVersion) toast(e.message);
  } finally {
    if (fetchingCaption === meta.id) fetchingCaption = '';
  }
}
function trackList() {
  if (!$('trackList')) return;
  const list = $('trackList');
  list.replaceChildren();
  for (const [id, label] of [
    ['', 'Off'],
    ...[...captionTracks]
      .filter(([id]) => !id.startsWith('embedded-'))
      .map(([id, t]) => [id, (id === 'room' ? 'Host · ' : '') + t.name]),
  ]) {
    const item = tag('button', 'track', label);
    item.setAttribute('aria-pressed', String(id === chosenTrack));
    item.onclick = () => {
      cancelCaptionRead();
      $('error').textContent = '';
      chosenTrack = id;
      captionTouched = true;
      publishSelection();
      renderCaptions();
      trackList();
    };
    list.append(item);
  }
  addEmbeddedChoices(list);
  $('captionTuning').hidden = !chosenTrack;
  $('delayValue').textContent = (captionOffset > 0 ? '+' : '') + captionOffset.toFixed(1) + 's';
  for (const size of ['Small', 'Medium', 'Large'])
    $('font' + size).setAttribute(
      'aria-pressed',
      String((localStorage.captionSize || 'Medium') === size)
    );
  $('captionPrivacy').hidden = !host();
}
function adjustFont(size) {
  localStorage.captionSize = size;
  $('stage').style.setProperty(
    '--subsize',
    { Small: '1.85cqw', Medium: '2.45cqw', Large: '3.05cqw' }[size] || '2.45cqw'
  );
}
function vttStamp(t) {
  const ms = Math.round(t * 1000);
  return (
    [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}
// Keep large external files local and relay just the relevant dialogue.
function captionPayload(track, time) {
  if (!track) return null;
  track.large ??= new Blob([track.text]).size > 480000;
  if (!track.large) return track;
  const start = Math.floor(time / 45) * 45;
  if (track.slice?.start === start) return track.slice;
  const cues = track.cues.filter((c) => c.b >= start - 65 && c.a <= start + 115);
  let text = 'WEBVTT\n\n';
  for (const c of cues)
    text +=
      vttStamp(c.a) +
      ' --> ' +
      vttStamp(c.b) +
      '\n' +
      c.line.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
      '\n\n';
  return (track.slice = { name: track.name, text, start });
}
async function publishSelection() {
  if (
    !host() ||
    !mediaId ||
    !socket?.id ||
    // Wait for the first sync acknowledgement before sharing text for a new movie.
    socket.confirmedMediaId !== mediaId ||
    publishing ||
    Date.now() < retryCaptionAt ||
    v.readyState < 1
  )
    return;
  const track = captionPayload(captionTracks.get(chosenTrack), v.currentTime);
  if (track === publishedTrack) return;
  const version = captionVersion;
  publishing = true;
  try {
    await roomRequest({
      ...socket.id,
      type: 'shareText',
      mediaId,
      filename: track?.name,
      text: track?.text ?? null,
    });
    if (version !== captionVersion) return;
    publishedTrack = track;
    retryCaptionAt = 0;
  } catch (e) {
    if (version !== captionVersion) return;
    retryCaptionAt = Date.now() + (e.status === 409 ? 450 : 5000);
    if (e.status !== 409) toast('Could not share captions. Retrying…');
  } finally {
    if (version === captionVersion) publishing = false;
  }
}
function captionDialog() {
  dialog(
    'Subtitles',
    '<p id="embeddedHint" class="fine" role="status"></p><div id="trackList"></div>' +
      btn('addText', host() ? 'Add & share file' : 'Add subtitle file', 'FolderOpen', 'plain') +
      '<details id="captionTuning"><summary>Size &amp; timing</summary><div class="levels" role="group" aria-label="Text size">' +
      ['Small', 'Medium', 'Large']
        .map((size) => '<button class="outline" id="font' + size + '">' + size + '</button>')
        .join('') +
      '</div><div class="offsetRow"><span>Delay</span><button id="earlier" class="outline" aria-label="Show earlier">−</button><b id="delayValue"></b><button id="later" class="outline" aria-label="Show later">+</button></div></details>' +
      '<p class="fine" id="captionPrivacy">Shared via the room server. Off stops sharing.</p>',
    true
  );
  $('addText').title = 'SRT, VTT, ASS or SSA · UTF-8';
  $('addText').onclick = () => {
    $('textPicker').value = '';
    $('textPicker').click();
  };
  for (const size of ['Small', 'Medium', 'Large'])
    $('font' + size).onclick = () => {
      adjustFont(size);
      trackList();
    };
  for (const [id, delta] of [
    ['earlier', -0.5],
    ['later', 0.5],
  ])
    $(id).onclick = () => {
      captionOffset = Math.min(60, Math.max(-60, captionOffset + delta));
      renderCaptions();
      trackList();
    };

  trackList();
}
async function loadSidecar() {
  const f = $('textPicker').files[0],
    ticket = captionVersion;
  if (!f) return;
  try {
    if (f.size > 3 * 1024 * 1024) throw Error('Choose a subtitle file under 3 MB.');
    const data = await f.text();
    if (ticket !== captionVersion || !room) return;
    cancelCaptionRead();
    setTrack('local', f.name, data, true);
    captionTouched = true;
    publishSelection();
    $('error').textContent = '';
    trackList();
  } catch (e) {
    error(e.message);
  }
}
