'use strict';
// Work with a local snapshot. Never rename, write to or resume a browser download.
const downloadInfo = new WeakMap();
async function prepareDownload(file) {
  if (!/\.crdownload$/i.test(file.name)) return file;
  if (!file.size) throw Error('This download is empty. Finish downloading and open it again.');
  const header = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const ascii = String.fromCharCode(...header);
  let name = file.name.replace(/\.crdownload$/i, '') || 'Partial download';
  let ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const mp4 = ['ftyp', 'moov', 'free', 'mdat', 'wide'].includes(ascii.slice(4, 8));
  let partial = false,
    missingIndex = false;
  if (mp4) {
    ext = 'mp4';
    // Skip over media bytes using box sizes. A missing tail index cannot
    // be replaced by changing the extension.
    let at = 0,
      moov = false;
    for (let i = 0; at + 8 <= file.size && i < 128; i++) {
      const view = new DataView(await file.slice(at, at + 16).arrayBuffer());
      let size = view.getUint32(0);
      const tag = view.getUint32(4);
      if (size === 1) {
        if (view.byteLength < 16) {
          partial = true;
          break;
        }
        size = Number(view.getBigUint64(8));
      } else if (size === 0) size = file.size - at;
      if (size < 8 || at + size > file.size) {
        partial = true;
        break;
      }
      if (tag === 0x6d6f6f76) moov = true;
      at += size;
    }
    missingIndex = partial && !moov;
  } else if (header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) {
    ext = ascii.includes('webm') ? 'webm' : 'mkv';
  } else if (ascii.startsWith('RIFF') && ascii.slice(8, 11) === 'AVI') ext = 'avi';
  else if (ascii.startsWith('OggS')) ext = 'ogv';
  else if (ascii.startsWith('FLV')) ext = 'flv';
  else if (header[0] === 0x47) ext = 'ts';
  if (ext && !name.toLowerCase().endsWith('.' + ext)) name += '.' + ext;
  const mime = {
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
    ogv: 'video/ogg',
    ts: 'video/mp2t',
    flv: 'video/x-flv',
  };
  const video = new File([file], name, {
    type: mime[ext] || 'application/octet-stream',
    lastModified: file.lastModified,
  });
  downloadInfo.set(video, { partial, missingIndex });
  return video;
}

async function inspect(file) {
  if (!file?.size) throw Error('The selected file is empty.');
  const download = downloadInfo.get(file);
  if (download?.missingIndex)
    throw Error(
      'This download is missing the MP4 index. Finish downloading and reopen the completed file.'
    );
  if (download?.partial && file.size < 2147483648)
    throw Error(
      'Incomplete download. Try “Keep video, convert audio” to play the available part, or wait for the download to finish.'
    );
  const probe = document.createElement('video'),
    url = URL.createObjectURL(file);
  probe.muted = true;
  probe.playsInline = true;
  probe.preload = 'auto';
  try {
    await new Promise((resolve, reject) => {
      const end = (err) => {
        clearTimeout(t);
        probe.onloadeddata = probe.onerror = null;
        err ? reject(err) : resolve();
      };
      const t = setTimeout(() => end(Error('This video took too long to decode.')), 15000);
      probe.onloadeddata = () => end();
      probe.onerror = () =>
        end(
          Error(
            download
              ? 'The download may be incomplete. Try recovering the available video or reopen it after it finishes.'
              : 'This browser could not decode the video.'
          )
        );
      probe.src = url;
    });
    if (
      !probe.videoWidth ||
      !probe.videoHeight ||
      !Number.isFinite(probe.duration) ||
      !probe.duration
    )
      throw Error('This file has no playable video track.');
    return file;
  } finally {
    probe.removeAttribute('src');
    probe.load();
    URL.revokeObjectURL(url);
  }
}
let conversion = null;
function stopConversion() {
  if (!conversion) return;
  conversion.terminate();
  conversion = null;
}
function convertDialog(file, returnTo, done, reason = '') {
  if (downloadInfo.get(file)?.missingIndex) {
    error(
      'This download is missing the MP4 index. Finish downloading and reopen the completed file.'
    );
    return;
  }
  if (file.size >= 2147483648) {
    error('This video needs conversion and exceeds the 2 GB browser limit. Try a compatible MP4.');
    return;
  }
  dialog(
    'Prepare video',
    '<b id="convertName"></b><p id="convertReason"></p><p>The converter runs on this device. It downloads a 32 MB engine the first time. Large videos can be slow and need extra memory.</p><div id="progressBox" hidden><progress id="convertProgress" max="100"></progress><small id="progressStatus"></small></div>' +
      btn('doConvert', 'Convert to MP4', 'Film') +
      btn('doRemux', 'Keep video, convert audio', 'RefreshCw', 'outline') +
      btn('cancelConvert', 'Cancel', null, 'quiet')
  );
  $('convertName').textContent = file.name;
  $('convertReason').textContent =
    reason ||
    'Try audio conversion for missing sound, or convert the full video for broader compatibility.';
  $('cancelConvert').onclick = () => {
    stopConversion();
    returnTo();
  };
  function begin(mode) {
    stopConversion();
    $('error').textContent = '';
    $('progressBox').hidden = false;
    $('doConvert').disabled = $('doRemux').disabled = true;
    $('progressStatus').textContent = 'Loading converter…';
    $('convertProgress').removeAttribute('value');
    const worker = (conversion = new Worker('/convert-worker.js'));
    const fail = (message) => {
      if (conversion !== worker) return;
      stopConversion();
      $('doConvert').disabled = $('doRemux').disabled = false;
      $('progressBox').hidden = true;
      error(message);
    };
    worker.onerror = () => fail('This device could not run the converter. Try a smaller video.');
    worker.onmessage = async ({ data }) => {
      if (conversion !== worker) return;
      if (data.failure) {
        fail(
          downloadInfo.has(file)
            ? 'This partial file could not be recovered. Finish downloading the video, then open it again.'
            : data.failure
        );
        return;
      }
      if ('pct' in data) {
        $('convertProgress').value = data.pct;
        $('progressStatus').textContent = 'Converting on this device · ' + data.pct + '%';
        return;
      }
      const prepared = new File([data.data], file.name.replace(/\.[^.]+$/, '') + '.mp4', {
        type: 'video/mp4',
      });
      try {
        await inspect(prepared);
        if (conversion !== worker) return;
        stopConversion();
        originalMovies.set(prepared, originalMovies.get(file) || file);
        done(prepared);
      } catch {
        fail('This video codec is unsupported. Try full conversion to MP4.');
      }
    };
    worker.postMessage({ file, mode, partial: downloadInfo.has(file) });
  }
  $('doConvert').onclick = () => begin('full');
  $('doRemux').onclick = () => begin('remux');
}
