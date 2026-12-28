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
  sharedLocalTrack = null,
  fetchingCaption = '',
  captionVersion = 0,
  captionTouched = false;
function renderCaptions() {
  if (!room) return;
  const chosen = captionTracks.get(chosenTrack);
  const message =
    chosen && v.readyState >= 2 ? lineAt(chosen.cues, playbackTime() - captionOffset) : '';
  if ($('captionText').textContent !== message) $('captionText').textContent = message;
  $('cc').setAttribute('aria-pressed', String(!!chosen));
  $('cc').title = chosen ? 'Subtitles · ' + chosen.name : 'Subtitles off';
}
function setTrack(id, name, text, activate) {
  const cues = parseCaptions(text);
  if (!cues.length) throw Error('No timed text found. Choose a valid SRT, VTT, ASS or SSA file.');
  captionTracks.set(id, { name, text, cues });
  if (activate) {
    chosenTrack = id;
    captionOffset = 0;
  }
  renderCaptions();
}
function resetCaptions(sample) {
  captionVersion++;
  fetchingCaption = '';
  captionTouched = false;
  sharedTrack = null;
  sharedLocalTrack = null;
  chosenTrack = '';
  captionTracks.clear();
  captionOffset = 0;
  $('captionText').textContent = '';
  $('cc').setAttribute('aria-pressed', 'false');
  if (sample) setTrack('demo', 'Orbit · English', demoText, false);
  if ($('trackList') && modal.open) modal.close();
}
async function receiveCaptions(meta) {
  if (!room || !mediaId) return;
  if (!meta || meta.mediaId !== mediaId) {
    if (sharedTrack) {
      captionTracks.delete('room');
      sharedTrack = null;
      sharedLocalTrack = null;
      if (chosenTrack === 'room') chosenTrack = '';
      renderCaptions();
      trackList();
    }
    return;
  }
  if (meta.id === sharedTrack?.id || fetchingCaption === meta.id) return;
  if (host()) {
    sharedTrack = meta;
    trackList();
    return;
  }
  const ticket = captionVersion;
  fetchingCaption = meta.id;
  try {
    const result = await roomRequest({ ...socket.id, type: 'fetchText', id: meta.id });
    if (ticket !== captionVersion || fetchingCaption !== meta.id) return;
    setTrack('room', meta.name, result.text, !captionTouched || chosenTrack === 'room');
    sharedTrack = meta;
    trackList();
    toast('Host subtitles available');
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
  $('shareCaptions').hidden =
    sharedLocalTrack === captionTracks.get(chosenTrack) ||
    !host() ||
    !chosenTrack ||
    chosenTrack === 'demo' ||
    movieTracks.pending != null;
  $('unshareCaptions').hidden = !host() || !sharedTrack;
  $('sharingNow').hidden = !host() || !sharedTrack;
  $('sharingNow').textContent = sharedTrack
    ? 'Sharing ' + sharedTrack.name + ' with this room.'
    : '';
  $('captionPrivacy').hidden =
    !host() || (!sharedTrack && (!chosenTrack || chosenTrack === 'demo'));
}
function adjustFont(size) {
  localStorage.captionSize = size;
  $('stage').style.setProperty(
    '--subsize',
    { Small: '3.35cqw', Medium: '4.2cqw', Large: '5.4cqw' }[size] || '4.2cqw'
  );
}
async function shareCaption(remove) {
  const track = captionTracks.get(chosenTrack);
  if (!room || !host() || (!remove && !track)) return;
  const ticket = captionVersion;
  const b = $(remove ? 'unshareCaptions' : 'shareCaptions');
  b.disabled = true;
  try {
    if (!remove && new Blob([track.text]).size > 524288)
      throw Error('Shared captions are limited to 512 KB. You can still watch locally.');
    const out = await roomRequest({
      ...socket.id,
      type: 'shareText',
      mediaId,
      filename: track?.name,
      text: remove ? null : track.text,
    });
    if (ticket !== captionVersion) return;
    sharedTrack = out.caption;
    sharedLocalTrack = remove ? null : track;
    trackList();
    $('error').textContent = remove
      ? 'Subtitle sharing stopped.'
      : 'Subtitles shared with this room.';
  } catch (e) {
    error(e.message);
  } finally {
    b.disabled = false;
  }
}
function captionDialog() {
  dialog(
    'Subtitles',
    '<p id="embeddedHint" class="fine" role="status"></p><div id="trackList"></div>' +
      btn('addText', 'Open subtitle file', 'FolderOpen', 'outline') +
      '<p class="fine">SRT, VTT, ASS or SSA · UTF-8 text</p>' +
      '<div id="captionTuning"><label>Text size</label><div class="levels">' +
      ['Small', 'Medium', 'Large']
        .map((size) => '<button class="outline" id="font' + size + '">' + size + '</button>')
        .join('') +
      '</div><div class="offsetRow"><span>Delay</span><button id="earlier" class="outline" aria-label="Show earlier">−</button><b id="delayValue"></b><button id="later" class="outline" aria-label="Show later">+</button></div></div>' +
      btn('shareCaptions', 'Share with room', 'Share2') +
      '<p id="sharingNow" class="fine" hidden></p>' +
      btn('unshareCaptions', 'Stop sharing', null, 'outline') +
      '<p class="fine" id="captionPrivacy">Sharing sends the selected text to the room server. Viewers can keep a copy. Your timing and size stay local.</p>'
  );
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
  $('shareCaptions').onclick = () => shareCaption(false);
  $('unshareCaptions').onclick = () => shareCaption(true);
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
    $('error').textContent = '';
    trackList();
  } catch (e) {
    error(e.message);
  }
}
