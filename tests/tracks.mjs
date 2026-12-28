import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const dir = '../node_modules/@ffmpeg/core/dist/umd/';
const factory = require(dir + 'ffmpeg-core.js');
const wasm = readFileSync(new URL(dir + 'ffmpeg-core.wasm', import.meta.url));
globalThis.self = { location: { href: 'http://localhost/tracks-worker.js' } };
globalThis.FileReaderSync = class {
  readAsArrayBuffer(blob) {
    return blob.data.buffer;
  }
};

test('MKV and MP4 language detection, text extraction and separate audio after seeking', async () => {
  const ff = await factory({ wasmBinary: wasm });
  const fs = ff.FS;
  fs.writeFile('/sample.mp4', readFileSync('public/assets/sample.mp4'));
  fs.writeFile('/en.srt', '1\n00:00:00,150 --> 00:00:03,000\nA test\n\n');
  fs.writeFile('/hi.srt', '1\n00:00:00,150 --> 00:00:03,000\nनमस्ते\n\n');
  const logs = [];
  ff.setLogger(({ message }) => logs.push(message));
  function exec(...args) {
    ff.reset();
    const code = ff.exec('-v', 'error', ...args);
    assert.equal(code, 0, logs.join(' ').slice(-500));
  }
  exec(
    '-i',
    '/sample.mp4',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=10',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=880:duration=10',
    '-i',
    '/en.srt',
    '-i',
    '/hi.srt',
    '-map',
    '0:v',
    '-map',
    '1:a',
    '-map',
    '2:a',
    '-map',
    '3',
    '-map',
    '4',
    '-t',
    '10',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-c:s',
    'srt',
    '-metadata:s:a:0',
    'language=eng',
    '-metadata:s:a:1',
    'language=hin',
    '-metadata:s:s:0',
    'language=eng',
    '-metadata:s:s:1',
    'language=hin',
    '-disposition:s:1',
    'default',
    '/movie.mkv'
  );
  exec('-i', '/movie.mkv', '-map', '0', '-c', 'copy', '-c:s', 'mov_text', '/movie.mp4');
  for (const ext of ['mkv', 'mp4']) {
    const bytes = fs.readFile('/movie.' + ext);
    const file = {
      name: 'movie.' + ext,
      size: bytes.length,
      slice(a, b) {
        const data = bytes.slice(a, b);
        return { data, size: data.length };
      },
    };
    let response;
    const context = {
      self: {},
      importScripts() {},
      createFFmpegCore: factory,
      fetch: async () => ({ ok: true, arrayBuffer: async () => wasm }),
      postMessage(msg) {
        response = msg;
      },
    };
    vm.runInNewContext(readFileSync('public/tracks-worker.js', 'utf8'), context);
    const call = async (data) => {
      response = null;
      await context.self.onmessage({ data });
      assert.ok(response && !response.failure, response?.failure);
      return response;
    };
    const { tracks } = await call({ kind: 'scan', file });
    assert.deepEqual(
      Array.from(tracks, (t) => t.language),
      ['eng', 'hin', 'eng', 'hin']
    );
    assert.equal(tracks[3].primary, true);
    assert.equal(tracks[3].codec, ext === 'mp4' ? 'mov_text' : 'subrip');
    for (const [id, line] of [
      [3, 'A test'],
      [4, 'नमस्ते'],
    ]) {
      const cc = await call({ kind: 'caption', id });
      assert.ok(new TextDecoder().decode(cc.bytes).includes(line));
    }
    for (const [id, at, hz] of [
      [1, 0, 440],
      [2, 8, 880],
      [2, 0, 880],
    ]) {
      const data = await call({ kind: 'audio', id, at });
      const samples = new Float32Array(data.bytes.buffer);
      assert.ok(samples.length > 96000 && samples.length <= 8 * 48000 * 2);
      let crossings = 0;
      for (let i = 24000; i < 72000; i += 2) if (samples[i - 2] <= 0 && samples[i] > 0) crossings++;
      assert.ok(Math.abs(2 * crossings - hz) < 10);
    }
  }
});
