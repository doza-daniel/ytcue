# YouTube Cue

A Firefox extension that saves a cue point in a YouTube video. **Press Space to jump to that cue and start playing**, including while the video is already playing.

## Load in Firefox

Requires Firefox 142 or newer. No build step is needed.

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `extension/manifest.json` from this folder.
4. Open or refresh a YouTube video. If Firefox asks, allow the extension to run on YouTube.

Temporary add-ons are unloaded when Firefox closes. For permanent installation in standard Firefox, the extension needs to be signed through [Mozilla Add-ons](https://addons.mozilla.org/developers/); an unlisted, signed version can be installed privately.

## Use

1. Play or seek to the moment you want to mark.
2. Click **Set cue** in the small panel at the top-left of the player, or press **Shift+C**.
3. Press **Space** whenever you want to play from that exact moment again.

| Control | Action |
| --- | --- |
| **Set cue** / **Shift+C** | Save or replace the cue at the current playback position |
| **Space** / **↻ Play** | Jump to the cue and play |
| **K** | YouTube's normal play/pause shortcut |
| **×** | Delete this video's cue and restore normal Space behavior |

Each video has its own cue, saved locally in Firefox. Without a cue, Space keeps its normal behavior. Shortcuts leave text fields, comments, and focused buttons/controls alone. After a mouse click on **Set cue**, you can immediately press Space.

The panel follows YouTube's player controls: move the mouse over the video to reveal it. It also works in theater and fullscreen mode. It supports regular recorded `/watch` videos; cues are unavailable during ads or for live streams with an unbounded duration.

## Development

The extension is plain JavaScript and CSS, with no runtime dependencies. Development tools require Node.js 22.22.2+, 24.15+, or 26+.

```sh
npm install
npm test
npm run lint
npm run build
```

`npm start` opens a development Firefox instance with the extension loaded. `npm run build` creates `dist/youtube_cue-0.1.0.zip` for packaging/signing. Reload the extension in `about:debugging` and refresh the YouTube tab after editing files.

Tests exercise the real content script against a simulated YouTube DOM and media/storage APIs. For a live check, set a cue, seek elsewhere, press Space, then try a second video and navigate back. Also check fullscreen, typing a comment, and clearing a cue.

## Privacy

Only the `storage` permission and access to `youtube.com` / `www.youtube.com` are requested. Video IDs and cue timestamps stay in the extension's local storage. There are no network requests, analytics, accounts, or external services.
