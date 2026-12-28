'use strict';
async function inspect(file) {
  if (!file?.size) throw Error('The selected file is empty.');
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
      probe.onerror = () => end(Error('This browser could not decode the video.'));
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
        fail(data.failure);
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
    worker.postMessage({ file, mode });
  }
  $('doConvert').onclick = () => begin('full');
  $('doRemux').onclick = () => begin('remux');
}
