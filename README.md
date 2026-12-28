# SyncRoom Web 2.2

Watch a file from your laptop with someone on a phone. Both people use their browser. The host controls playback. The other person can pick stream quality, sound and subtitles independently.

## Moving from 2.0 or 2.1

Replace the files in the existing repository with the extracted 2.2 files, including the new JavaScript files and the server changes. Keep the same build and start commands. Once the service restarts, reload the site on both devices and create a new room.

## Put it online for free with Render

1. Extract the ZIP. Create a [GitHub repository](https://github.com/new). A private repository works. Upload the extracted files and folders together. Check that `package.json`, `package-lock.json`, `src`, `drizzle`, `public` and `render.yaml` appear at the top level. Keep personal videos out of the repository.
2. In the [Render dashboard](https://dashboard.render.com/), select **New → Web Service**. Connect the GitHub repository and choose a service name and a nearby region.
3. Choose **Node** and the **Free** instance type. Leave the root directory empty. Set the build command to `npm ci --omit=dev` and the start command to `npm start`. Use `/health` if asked for a health check path. Click **Deploy Web Service**.
4. Open your new HTTPS address ending in `.onrender.com`. Render starts the room server automatically. Keep the host browser open and the laptop awake while watching. Your guests need only the invite link.

The included `render.yaml` also defines these settings for Render Blueprint users. Choose one deployment method and run a single instance. The server uses Node.js 24 and an in-memory database. No external database or API key is required.

Render's free service sleeps after 15 minutes without incoming traffic. Allow about a minute for the first visit after that. Monthly limits apply. Restarting or redeploying the server clears rooms. See [Render web services](https://render.com/docs/web-services) and [free service limits](https://render.com/docs/free).

## Watch together

1. On the laptop, use Chrome or Edge. Choose **Create room**, enter your name and select a video. For a quick test, use the silent 30-second sample.
2. Open **Invite**. Scan the QR code on the phone or open the link in Chrome. Enter a name and join. Use a fresh code from the same website on both devices. Old codes belong to their original server.
3. On the laptop, press play. On the phone, tap the speaker to enable sound. Keep the host tab visible. If you want to prevent more joins, open **People → Lock room**.
4. For a real stream test, use your own file or tap **Quality** below the video on the phone while playing the sample and select **720p**. Then try **1080p**. Look below the video for the received resolution. By default the sample plays from a synchronized copy on each device.

### Quality

Tap **Quality** below the filename or use the quality button next to **CC** in the player. You can change the setting at any time. Each new room starts on **Auto**. During local playback, choosing any stream quality starts a live connection to the host.

- **Auto** starts each live stream at 720p. It checks connection quality and playback roughly every two seconds. It can move to 1080p after about eight seconds of good conditions. Packet loss, high latency, encoder load, freezes or dropped frames can bring it back to 720p. After that it waits for a longer stable period before upgrading again.
- **720p** uses less upload and download bandwidth.
- **1080p** requests the highest available target. Select **Auto** again to resume automatic switching.

Manual requests apply for the current room. The host can set a default for guests who haven't chosen yet. A 720p host limit always takes priority. The host watches their source at its original resolution. Each live viewer adds to the host's upload usage. The quality menu shows what is currently being sent or received.

The live targets are 1280 × 720 and 1920 × 1080, reversed for portrait video, at up to 30 frames per second. Lower resolution sources gain no extra detail when enlarged. A slow device or network can reduce actual resolution, image clarity or frame rate. A direct connection can also fail.

### Video formats

Try the original file first. MP4 with H.264 video and AAC sound is a good starting point. Browser support for WebM, MKV, AVI, MOV and other containers depends on the codecs inside.

In **Create room**, choose a file, then **Convert video or fix missing audio**. Use **Keep video, convert audio** if the picture works. For unsupported video, choose **Convert to MP4**. The browser downloads an approximately 32 MB engine on first use and processes the file locally. Conversion can take time, so use the laptop.

Conversion uses the first video and first available audio track. It requires an input under 2 GiB and an output under 700 MiB. Memory limits can be lower on a phone. These conversion limits do not apply to direct playback. Encrypted or DRM-protected files and some codecs cannot be converted. When converting inside SyncRoom, the player keeps the original file available for track selection during the session.

### Choose the audio language

When a movie loads, SyncRoom checks its embedded audio and subtitle tracks on the device that opened the file. First use downloads about 32 MB for the media engine. Detection works with supported MKV and MP4 tracks and depends on the file and codec. Files without language metadata show track names or numbers. The built-in silent sample has no audio selector choices.

- **Laptop** — Click the headphones next to **CC** and choose a language. **Original audio** uses whatever track the browser plays by default. The word **Default** on a numbered or named track is a label from the file.
- **Live viewer** — Tap the headphones to pick a language just for your device. Select **Follow host** to switch back to the host’s choice. Audio track names and language labels are sent to the live viewers. Muting the host’s speaker does not mute the stream.
- **Local playback** — Each person can choose from their own file. The sample does not require a track scan.

Alternate audio is decoded on demand in short stereo blocks. It may take a moment after switching or seeking. More simultaneous languages require more processing on the host. If a track cannot be decoded, try the original audio or another language.

### Subtitles

Choose **CC** to see the embedded languages. Select a language to extract its text locally. Detection is automatic and captions start off. Extraction can take longer on large movies. The host can select **Share with room** for one subtitle track at a time. Live viewers can use that track, turn it off or open their own file. With **Open same file**, they can browse the embedded languages on their own device.

Text tracks such as SubRip, mov_text and supported ASS or WebVTT streams are shown as plain text. Image subtitles such as PGS and VobSub require a separate text file. Embedded extraction is limited to less than 3 MiB of subtitle text.

Open **CC → Open subtitle file** and select a UTF-8 SRT, WebVTT, ASS or SSA file up to 3 MiB. ASS and SSA show plain dialogue. Pick a text size, adjust timing in half-second steps, or choose **Off**. The sample has an English track for testing.

Subtitles stay on your device unless the host chooses **Share with room**. Shared text up to 512 KiB goes to the room server. Viewers can save a copy. **Stop sharing** removes that track from the service. Each viewer controls size and timing independently.

## Troubleshooting

- **Room not found** — Open the exact invite from the current host. The room ends when the host leaves, the server restarts or the host stops checking in for two minutes.
- **Cannot reach the server** — Open the site's `/health` address. Wait for the service to wake up. If needed, check the Render logs and confirm you deployed a Web Service with all four folders.
- **Room connects but video is missing** — Keep the host tab visible. Tap **Resync with host**. Some mobile and campus networks block direct WebRTC connections. Try another network or choose **Open same file** on the phone with the same playable file. Playback controls stay synchronized without a live stream. The sample falls back automatically.
- **Stuttering** — Choose **720p** on the phone and check the laptop's upload speed. A stronger Wi-Fi connection can help. If both devices already have the file, synced local playback needs very little bandwidth.
- **No sound** — The sample is silent. Unmute the viewer and test a file that contains audio. For a file with unsupported audio, try the audio conversion option on the laptop.

## Optional local test on Windows

Install [Node.js 24](https://nodejs.org/en/download) on the host only. In the extracted folder, open Command Prompt and run these commands.

```sh
npm ci
npm start
```

Open [localhost on port 8787](http://localhost:8787/) for a single-device test. For a phone on the same trusted Wi-Fi, open the **LAN address printed in the terminal on both devices** before creating a room. A localhost invite on the phone points to the phone itself. Allow Node.js on private networks if Windows asks. Keep the terminal open and press Ctrl+C to stop. Voice chat requires microphone permission and a secure connection such as the Render HTTPS address.

## Hosting notes

The hosted page is public even with a private repository. Anyone with the website address can create a room. Share room links only with trusted people. Rooms hold up to six people including the host. The Node service processes room details, names, file metadata, chat, playback timing, WebRTC signaling and optional shared subtitles. Personal videos stay on the host and stream over WebRTC. Voice is optional. Peers may learn network addresses.

The default connection helper is Google's public STUN server. Render hosts the room service and does not provide a TURN media relay here. For restricted networks an operator can configure `ICE_SERVERS` as a JSON array of WebRTC ICE server objects. This replaces the default list and is sent to room participants. Use only credentials suitable for distribution to clients. A separate relay may cost money.

Run `npm test` for room, subtitle, quality and conversion checks, including two-language audio and subtitle tests using generated MKV and MP4 files. For the optional local WebRTC test on a supported system, run `npm install --no-save --ignore-scripts @roamhq/wrtc@0.10.0` then `npm run test:live`. It uses synthetic video, silent audio and loopback UDP port 3478. This test package is unnecessary for hosting.

The track reader and optional converter use [FFmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) through [@ffmpeg/core 0.12.10](https://www.npmjs.com/package/@ffmpeg/core/v/0.12.10), installed by npm. See the dependency for its license and source information. Font and interface asset notices are in `public/licenses`.
