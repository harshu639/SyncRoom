import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const engine = '../node_modules/@ffmpeg/core/dist/umd/';
const factory = require(engine + 'ffmpeg-core.js');
const wasm = readFileSync(new URL(engine + 'ffmpeg-core.wasm', import.meta.url));

// Exercise the same converter and WORKERFS reads as a browser without an external codec install.
test('local converter produces a playable MP4 from AVI with audio', async () => {
  globalThis.self = { location: { href: 'http://localhost/convert-worker.js' } };
  const ff = await factory({ wasmBinary: wasm });
  ff.FS.writeFile('/sample.mp4', readFileSync('public/assets/sample.mp4'));
  assert.equal(
    ff.exec(
      '-loglevel',
      'error',
      '-i',
      '/sample.mp4',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-t',
      '0.4',
      '-vf',
      'scale=240:134',
      '-c:v',
      'mpeg4',
      '-c:a',
      'pcm_s16le',
      '/short.avi'
    ),
    0
  );
  const avi = ff.FS.readFile('/short.avi');
  const file = {
    name: 'short.avi',
    size: avi.length,
    slice(from, to) {
      const data = avi.slice(from, to);
      return { data, size: data.length };
    },
  };
  let result;
  const worker = {
    self: {},
    importScripts() {},
    createFFmpegCore: factory,
    fetch: async () => ({ ok: true, arrayBuffer: async () => wasm }),
    FileReaderSync: class {
      readAsArrayBuffer(blob) {
        return blob.data.buffer;
      }
    },
    postMessage(msg) {
      if (msg.failure || msg.data) result = msg;
    },
  };
  globalThis.FileReaderSync = worker.FileReaderSync;
  vm.runInNewContext(readFileSync('public/convert-worker.js', 'utf8'), worker);
  await worker.self.onmessage({ data: { file, mode: 'full' } });
  assert.ok(result?.data, result?.failure);
  const mp4 = Buffer.from(result.data);
  assert.equal(mp4.toString('ascii', 4, 8), 'ftyp');
  assert.ok(mp4.includes('avc1') && mp4.includes('mp4a'));
  ff.FS.writeFile('/converted.mp4', result.data);
  ff.reset();
  assert.equal(
    ff.exec(
      '-v',
      'error',
      '-xerror',
      '-i',
      '/converted.mp4',
      '-map',
      '0:v:0',
      '-map',
      '0:a:0',
      '-f',
      'null',
      '-'
    ),
    0
  );
});
