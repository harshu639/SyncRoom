'use strict';
// A worker is scoped to one source file. WORKERFS reads slices of the original
// on demand, including when the visible video is a converted MP4.
let engine;
let source;
async function openMovie(file) {
  importScripts('/engine/ffmpeg-core.js');
  const response = await fetch('/engine/ffmpeg-core.wasm');
  if (!response.ok) throw Error('Could not load the media engine.');
  engine = await createFFmpegCore({ wasmBinary: await response.arrayBuffer() });
  const fs = engine.FS;
  const ext = file.name.toLowerCase().match(/\.([a-z0-9]{1,6})$/)?.[1] || 'video';
  const name = 'movie.' + ext;
  fs.mkdir('/input');
  fs.mount(fs.filesystems.WORKERFS, { blobs: [{ name, data: file }] }, '/input');
  source = '/input/' + name;
}
function scan() {
  engine.reset();
  // The WASM probe's return value can be -1 even on success. Read its JSON.
  engine.ffprobe(
    '-v',
    'error',
    '-protocol_whitelist',
    'file',
    '-show_entries',
    'stream=index,codec_type,codec_name,channels:stream_tags=language,title:stream_disposition=default,forced',
    '-of',
    'json',
    '-o',
    '/streams.json',
    source
  );
  const info = JSON.parse(engine.FS.readFile('/streams.json', { encoding: 'utf8' }));
  engine.FS.unlink('/streams.json');
  if (!Array.isArray(info.streams) || !info.streams.length) throw Error('No streams found.');
  return info.streams
    .filter((t) => ['audio', 'subtitle'].includes(t.codec_type))
    .map((t) => ({
      id: t.index,
      kind: t.codec_type,
      codec: t.codec_name || '',
      channels: t.channels || 0,
      language: (t.tags?.language || '').slice(0, 30),
      title: (t.tags?.title || '').slice(0, 80),
      primary: !!t.disposition?.default,
      forced: !!t.disposition?.forced,
    }));
}
function readTrack(kind, id, at) {
  if (!Number.isSafeInteger(id) || id < 0) throw Error('Bad track number');
  const audio = kind === 'audio';
  if (!Number.isSafeInteger(at) || at < 0) throw Error('Bad timestamp');
  const path = audio ? '/block.pcm' : '/captions.srt';
  engine.reset();
  try {
    const result = engine.exec(
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      ...(at ? ['-ss', String(at)] : []),
      ...(!audio ? ['-t', '90'] : []),
      '-i',
      source,
      '-map',
      '0:' + id,
      '-map_metadata',
      '-1',
      '-threads',
      '1',
      ...(audio
        ? [
            '-t',
            '8',
            '-ac',
            '2',
            '-ar',
            '48000',
            '-af',
            'aresample=async=1:first_pts=0',
            '-c:a',
            'pcm_f32le',
            '-f',
            'f32le',
          ]
        : ['-c:s', 'srt', '-t', '90', '-output_ts_offset', String(at), '-fs', '3145728']),
      path
    );
    if (result !== 0 || engine.FS.stat(path).size >= 3145728) throw Error('Track unavailable.');
    return engine.FS.readFile(path);
  } finally {
    try {
      engine.FS.unlink(path);
    } catch {}
  }
}
self.onmessage = async ({ data: { kind, file, id, at = 0, request } }) => {
  try {
    if (file) await openMovie(file);
    if (kind === 'scan') {
      postMessage({ kind, tracks: scan() });
      return;
    }
    if (kind !== 'audio' && kind !== 'caption') throw Error('Unknown action.');
    const bytes = readTrack(kind, id, at);
    postMessage({ kind, id, at, request, bytes }, [bytes.buffer]);
  } catch {
    const failure =
      kind === 'scan'
        ? 'Could not read embedded tracks. Check your connection or try a different file.'
        : kind === 'audio'
          ? 'Could not decode this audio track. Try another language or the original audio.'
          : 'Could not extract this subtitle track. Try another track or open a subtitle file.';
    postMessage({ kind, id, at, request, failure });
  }
};
