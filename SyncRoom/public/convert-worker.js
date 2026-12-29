'use strict';
// Keep the source in WORKERFS. Only the output is materialized in browser memory.
self.onmessage = async (event) => {
  const { file, mode, partial } = event.data;
  let phase = 'engine';
  try {
    importScripts('/engine/ffmpeg-core.js');
    const response = await fetch('/engine/ffmpeg-core.wasm');
    if (!response.ok) throw Error();
    const core = await createFFmpegCore({ wasmBinary: await response.arrayBuffer() });
    phase = 'convert';
    const fs = core.FS;
    const ext = file.name.toLowerCase().match(/\.([a-z0-9]{1,6})$/)?.[1] || 'video';
    const source = 'input.' + ext;
    fs.mkdir('/input');
    fs.mount(fs.filesystems.WORKERFS, { blobs: [{ name: source, data: file }] }, '/input');
    let last = -1;
    core.setProgress(({ progress }) => {
      const pct = Math.max(0, Math.min(99, Math.floor(progress * 100)));
      if (Number.isFinite(pct) && pct > last) {
        postMessage({ pct });
        last = pct;
      }
    });
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'file',
      ...(partial ? ['-fflags', '+discardcorrupt'] : []),
      '-i',
      '/input/' + source,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-sn',
      '-dn',
      '-map_metadata',
      '-1',
    ];
    const encode = [
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '23',
      '-threads',
      '1',
      '-vf',
      'scale=w=min(1920\\,iw):h=min(1080\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2',
      '-pix_fmt',
      'yuv420p',
    ];
    const audio = ['-c:a', 'aac', '-b:a', '160k', '-ac', '2'];
    const result = core.exec(
      ...args,
      ...(mode === 'remux' ? ['-c:v', 'copy'] : encode),
      ...audio,
      '-fs',
      '734003200',
      '/output.mp4'
    );
    if (result !== 0) throw Error();
    if (fs.stat('/output.mp4').size >= 734003200) {
      phase = 'large';
      throw Error();
    }
    const data = fs.readFile('/output.mp4');
    postMessage({ data }, [data.buffer]);
  } catch {
    postMessage({
      failure:
        phase === 'engine'
          ? 'Converter could not load. Check the internet connection and retry.'
          : phase === 'large'
            ? 'Converted video exceeds the browser memory limit. Use a smaller file.'
            : 'This file could not be converted here. Try a smaller, unprotected video or an H.264 MP4.',
    });
  }
};
