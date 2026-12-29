# SyncRoom Web 2.5

Watch a file from your laptop with someone on a phone. Both people use their browser. The host controls playback and can give one friend the same playback controls. The other person can pick stream quality, sound and subtitles independently.

## Updating an existing Render deployment

This archive has no enclosing folder. Copy its contents into the existing repository so that package.json and the public and src folders sit directly in the project root. Preserve the existing .git directory. Commit to the branch connected to Render. Deploying ends active rooms.

After Render marks the new commit Live, open /version on the same domain as your room. It should say "SyncRoom join3 verified". A missing page or a different result means you should check the deployed commit and root directory. Close old tabs and start a fresh room. No extra setting is required.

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
3. On the laptop, press play. If your phone blocks audio, tap the speaker to enable sound. Keep the host tab visible. If you want to prevent more joins, open **People → Lock room**.
4. To test streaming, host your own movie and join from a phone. Start on **Auto** and try **720p** and **1080p** using the quality button beside **CC**. The sample normally plays from a local copy on each device.

### Share control with one friend

As host, open **People → Give control** next to the person you want. Choose **Take back** to stop sharing, or **Transfer** beside someone else to switch directly. Your controls always stay available. The selected person can play, pause and seek. Only the host can change the movie, manage the room or change the shared subtitle track. Control ends when the selected person leaves or their session expires.

Everyone sees a **Paused** badge when playback stops. The host and selected friend also see a play button. For a first remote play, the host browser may require a local click to allow playback with sound.

| Control | Action |
| --- | --- |
| Double-tap the left or right side of the picture | Back or forward 5 seconds |
| Left or right arrow | Back or forward 5 seconds |
| Up or down arrow | Change movie volume on your device by 5% |
| Fit icon next to fullscreen | Toggle between the whole frame and a cropped, screen-filling view |
| Space or F | Play or pause, or toggle fullscreen |

Seeking and play or pause require playback control. Volume, fit, audio language and fullscreen are personal. Tap once to reveal the controls on a phone. **Join call** requests only a microphone. The server blocks camera access. Video sharing comes from the movie you choose.

### Player changes in 2.5

The desktop player reserves space for reactions below the video. Chat, member lists and menus scroll with touch, a mouse wheel or a trackpad even though the scrollbars are hidden. You can also focus chat and use its arrow keys. The large play button stays centered when a friend pauses with subtitles on. The small Paused badge stays in the corner.

Use the upper-left exit button, then **Stay**, **Leave room** as a viewer or **End for everyone** as the host. Press Escape or click outside to dismiss. Turn on **Reduce transparency** in Settings for solid panels.

### Playback and chat

On desktop the filename and **Join call** sit in the top bar. Hover over a long filename to see it in full. On mobile the filename is in the header and the microphone is beside the reactions. In fullscreen, the latest incoming chat appears at the top left for 4.5 seconds. The preview shows up to two lines and can be seen by anyone looking at your screen. Full messages stay in Chat.

Sharing starts automatically once the host has a decoded frame. SyncRoom draws the picture on a canvas and sends that stream to viewers. People watching at the same resolution share one capture loop. Audio still uses the selected track for each listener. A background worker helps when the browser pauses frame callbacks. A fully suspended tab cannot stream, so keep the host tab visible if switching tabs interrupts playback.

On supported browsers the viewer requests an 800 ms buffer for both movie audio and video. Repeated delivery problems or a major stall can raise the target to 1,200 ms. It gradually returns to 800 ms on a stable connection. The browser controls actual delay. SyncRoom uses measured buffering for subtitle timing when available. Voice chat and local playback keep their own timing.

After updating, reload both devices and start a fresh room with **Auto** selected. If playback still skips, try **720p**. When both people have the film, use **Invite** → **Open same file** on the phone to play it locally with synchronized controls.

### Quality

Use the quality button next to **CC** in the player. You can change the setting at any time. Each new room starts on **Auto**. During local playback, choosing a stream quality starts a live connection to the host.

- **Auto** starts each live stream at 720p. It checks conditions roughly every two seconds. An upgrade to 1080p requires about eight stable seconds and an estimated 6 Mbps of available outgoing bandwidth. With no bandwidth estimate, Auto stays at 720p. Congestion, slow encoding or decoding, freezes and dropped frames can bring it back to 720p. After a downgrade it waits longer before upgrading again.
- **720p** uses less upload and download bandwidth.
- **1080p** requests the highest available target. Select **Auto** again to resume automatic switching.

Manual requests apply for the current room. The host can set a default for guests who haven't chosen yet. A 720p host limit always takes priority. The host watches their source at its original resolution. Each live viewer adds to the host's upload usage. The menu contains only Auto, 720p and 1080p. The player shows the active resolution during automatic playback.

The live targets are 1280 × 720 and 1920 × 1080, reversed for portrait video, at up to 30 frames per second. Lower resolution sources gain no extra detail when enlarged. A slow device or network can reduce actual resolution, image clarity or frame rate. A direct connection can also fail.

### Video formats

Try the original file first. MP4 with H.264 video and AAC sound is a good starting point. Browser support for WebM, MKV, AVI, MOV and other containers depends on the codecs inside.

In **Create room**, choose a file, then **Convert video or fix missing audio**. Use **Keep video, convert audio** if the picture works. For unsupported video, choose **Convert to MP4**. The browser downloads an approximately 32 MB engine on first use and processes the file locally. Conversion can take time, so use the laptop.

Conversion uses the first video and first available audio track. It requires an input under 2 GiB and an output under 700 MiB. Memory limits can be lower on a phone. These conversion limits do not apply to direct playback. Encrypted or DRM-protected files and some codecs cannot be converted. When converting inside SyncRoom, the player keeps the original file available for track selection during the session.

### Partial Chrome downloads

You can select a .crdownload file directly. SyncRoom looks for a readable video container and leaves the original file unchanged. A complete video can play with its temporary name. If an incomplete MP4 has a usable index, try **Keep video, convert audio** to recover the available section. The normal conversion memory limits still apply.

This is a snapshot of the available data. It does not keep downloading. If the file is locked, changes during playback, lacks its index, or is missing required frames, finish downloading and open the completed movie.

### Choose the audio language

SyncRoom automatically selects the marked default audio track or the first one it finds. If decoding fails it tries remaining tracks before falling back to browser audio. A new movie resets language selection. Live viewers follow the host unless they choose another language. If your browser requires a tap for sound, use the speaker button.

When a movie loads, SyncRoom checks its embedded audio and subtitle tracks on the device that opened the file. First use downloads about 32 MB for the media engine. Detection works with supported MKV and MP4 tracks and depends on the file and codec. Files without language metadata show track names or numbers. The built-in silent sample has no audio selector choices.

- **Laptop** — Click the headphones next to **CC** and choose a language. **Original audio** uses whatever track the browser plays by default. The word **Default** on a numbered or named track is a label from the file.
- **Live viewer** — Tap the headphones to pick a language just for your device. Select **Follow host** to switch back to the host’s choice. Audio track names and language labels are sent to the live viewers. Muting the host’s speaker does not mute the stream.
- **Local playback** — Each person can choose from their own file. The sample does not require a track scan.

Alternate audio is decoded on demand in short stereo blocks. It may take a moment after switching or seeking. More simultaneous languages require more processing on the host. If a track cannot be decoded, try the original audio or another language.

### Subtitles

Captions use white Manrope text with Poppins for Devanagari, centered lines and a soft dark shadow. The host’s default supported text track starts automatically. If there is no default, SyncRoom tries the first regular text track. The selected track appears for connected viewers and later arrivals. **CC** lets the host change languages, choose **Add & share file**, or turn shared subtitles **Off**. Viewers may turn captions off for themselves, use a personal subtitle file, adjust the delay or change the text size under **Size & timing**.

The host’s browser reads embedded text in overlapping sections near playback and reuses the media engine. The first scan can still take time on slower devices. The server temporarily receives the selected subtitle text. Viewers can keep a copy. Large tracks are sent in sections. Changing the movie or ending the room clears the server copy.

External UTF-8 SRT, WebVTT, ASS and SSA files up to 3 MiB are supported. Text is rendered without complex styling. Image tracks such as PGS or VobSub need a separate text file. SyncRoom does not generate captions for videos without subtitles.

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

The hosted page is public even with a private repository. Anyone with the website address can create a room. Share room links only with trusted people. Rooms hold up to six people including the host. The Node service processes room details, names, file metadata, chat, playback timing, WebRTC signaling and automatically shared subtitles. Personal videos stay on the host and stream over WebRTC. Voice is optional. Peers may learn network addresses.

The default connection helper is Google's public STUN server. Render hosts the room service and does not provide a TURN media relay here. For restricted networks an operator can configure `ICE_SERVERS` as a JSON array of WebRTC ICE server objects. This replaces the default list and is sent to room participants. Use only credentials suitable for distribution to clients. A separate relay may cost money.

Run `npm test` for room, subtitle, quality and conversion checks, including two-language audio and subtitle tests using generated MKV and MP4 files. For the optional local WebRTC test on a supported system, run `npm install --no-save --ignore-scripts @roamhq/wrtc@0.10.0` then `npm run test:live`. It uses synthetic video, silent audio and loopback UDP port 3478. This test package is unnecessary for hosting.

The track reader and optional converter use [FFmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) through [@ffmpeg/core 0.12.10](https://www.npmjs.com/package/@ffmpeg/core/v/0.12.10), installed by npm. See the dependency for its license and source information. Font and interface asset notices are in `public/licenses`.
