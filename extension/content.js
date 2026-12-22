(() => {
  "use strict";

  const STORAGE_PREFIX = "ytcue.cue.";
  const state = {
    videoId: null,
    cue: null,
    loading: false,
    navigating: false,
    revision: 0,
    message: "",
  };
  const heldKeys = new Set();
  let player = null;
  let video = null;
  let panel = null;
  let controls = null;
  let mediaEvents = null;
  let refreshScheduled = false;
  let writes = Promise.resolve();

  function currentVideoId() {
    const url = new URL(location.href);
    const id = url.searchParams.get("v");
    return url.pathname === "/watch" && /^[\w-]{11}$/.test(id ?? "") ? id : null;
  }

  function validCue(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
  }

  function timestamp(seconds) {
    const milliseconds = Math.floor(seconds * 1000);
    const hours = Math.floor(milliseconds / 3600000);
    const minutes = Math.floor(milliseconds / 60000) % 60;
    const wholeSeconds = Math.floor(milliseconds / 1000) % 60;
    const fraction = String(milliseconds % 1000).padStart(3, "0");
    const prefix = hours ? `${hours}:${String(minutes).padStart(2, "0")}` : minutes;
    return `${prefix}:${String(wholeSeconds).padStart(2, "0")}.${fraction}`;
  }

  async function loadCue(id, revision) {
    try {
      // A quick return to a video must wait for its previous save/clear.
      await writes;
      const key = STORAGE_PREFIX + id;
      const saved = await browser.storage.local.get(key);
      if (state.videoId !== id || state.revision !== revision) return;
      state.cue = validCue(saved[key]) ? saved[key] : null;
    } catch {
      if (state.videoId !== id || state.revision !== revision) return;
      state.message = "Could not load the saved cue. You can set a new one.";
    }
    state.loading = false;
    render();
  }

  function saveCue(cue) {
    const id = state.videoId;
    const revision = ++state.revision;
    const key = STORAGE_PREFIX + id;
    state.cue = cue;
    state.loading = false;
    state.message = "";
    render();

    // Preserve the order of rapid Set / Clear actions.
    writes = writes
      .then(() =>
        cue === null
          ? browser.storage.local.remove(key)
          : browser.storage.local.set({ [key]: cue }),
      )
      .catch(() => {
        if (state.videoId !== id || state.revision !== revision) return;
        state.message = "Changed in this tab, but could not save to Firefox.";
        render();
      });
  }

  function unavailableReason() {
    if (state.navigating || state.loading) return "Loading video and saved cue…";
    if (!player || !video || !state.videoId) return "Waiting for the video…";
    const watchPage = player.closest("ytd-watch-flexy");
    const playerVideoId = watchPage?.getAttribute("video-id");
    if (playerVideoId && playerVideoId !== state.videoId) return "Loading video…";
    if (player.matches(".ad-showing, .ad-interrupting")) return "Available after the ad.";
    if (video.readyState < 1 || !video.duration) return "Waiting for the video…";
    if (!Number.isFinite(video.duration)) return "Cue points need a recorded video.";
    return "";
  }

  function setCue() {
    refreshPage();
    if (unavailableReason() || !Number.isFinite(video.currentTime)) return;
    // A cue at the exact end would immediately end playback again.
    saveCue(Math.max(0, Math.min(video.currentTime, video.duration - 0.05)));
  }

  async function replayCue() {
    refreshPage();
    if (unavailableReason() || state.cue === null) return;
    const revision = state.revision;
    if (state.cue >= video.duration) {
      state.message = "The cue is past the end of this video. Set a new cue.";
      render();
      return;
    }
    try {
      video.currentTime = state.cue;
      state.message = "";
      render();
      await video.play();
    } catch {
      if (state.revision !== revision) return;
      state.message = "Playback could not start. Try the video’s play button.";
      render();
    }
  }

  function clearCue() {
    refreshPage();
    if (state.videoId && !state.loading) saveCue(null);
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(className, text, title, action) {
    const node = element("button", className, text);
    node.type = "button";
    node.title = title;
    node.setAttribute("aria-label", title);
    node.addEventListener("click", (event) => {
      action();
      // Mouse users can press Space immediately; keyboard users keep focus.
      if (event.detail > 0) node.blur();
    });
    return node;
  }

  function createPanel() {
    panel = element("section", "ytcue-panel");
    panel.setAttribute("aria-label", "YouTube cue point");
    const row = element("div", "ytcue-row");
    const label = element("span", "ytcue-label", "YT CUE");
    const time = element("span", "ytcue-time", "No cue");
    time.setAttribute("aria-label", "Saved cue timestamp");
    const set = button("ytcue-set", "Set cue", "Set cue at the current time (Shift+C)", setCue);
    const play = button("ytcue-play", "↻ Play", "Play from the cue (Space)", replayCue);
    const clear = button("ytcue-clear", "×", "Clear the saved cue", clearCue);
    const hint = element("p", "ytcue-hint");
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    row.append(label, time, set, play, clear);
    panel.append(row, hint);
    controls = { time, set, play, clear, hint };

    // Interacting with the panel must not toggle YouTube playback underneath.
    for (const type of ["click", "dblclick", "pointerdown", "mousedown"]) {
      panel.addEventListener(type, (event) => event.stopPropagation());
    }
  }

  function text(node, value) {
    if (node.textContent !== value) node.textContent = value;
  }

  function render() {
    if (!panel) return;
    panel.hidden = !state.videoId || state.navigating;
    const reason = unavailableReason();
    const hasCue = state.cue !== null;
    text(controls.time, state.loading ? "Loading…" : hasCue ? timestamp(state.cue) : "No cue");
    controls.set.disabled = Boolean(reason);
    controls.play.disabled = Boolean(reason) || !hasCue;
    controls.clear.disabled = state.loading || !hasCue;
    panel.classList.toggle("ytcue-has-cue", hasCue);
    text(
      controls.hint,
      reason || state.message || (hasCue
        ? "Space replays · K pauses · Shift+C updates"
        : "Mark this moment with Set cue or Shift+C"),
    );
  }

  const playerObserver = new MutationObserver(render);

  function refreshPage() {
    refreshScheduled = false;
    const id = currentVideoId();
    if (id !== state.videoId) {
      state.videoId = id;
      state.cue = null;
      state.message = "";
      state.loading = Boolean(id);
      const revision = ++state.revision;
      if (id) void loadCue(id, revision);
    }

    const nextPlayer = id ? document.querySelector("#movie_player") : null;
    const nextVideo = nextPlayer?.querySelector("video.html5-main-video, video") ?? null;
    if (nextPlayer !== player) {
      playerObserver.disconnect();
      player = nextPlayer;
      if (player) {
        playerObserver.observe(player, { attributes: true, attributeFilter: ["class"] });
      }
    }
    if (nextVideo !== video) {
      mediaEvents?.abort();
      video = nextVideo;
      if (video) {
        mediaEvents = new AbortController();
        for (const type of ["loadedmetadata", "durationchange", "emptied"]) {
          video.addEventListener(type, render, { signal: mediaEvents.signal });
        }
      }
    }

    if (!player || !id) {
      panel?.remove();
      return;
    }
    if (!panel) createPanel();
    if (panel.parentElement !== player) player.append(panel);
    render();
  }

  function scheduleRefresh() {
    if (refreshScheduled) return;
    refreshScheduled = true;
    requestAnimationFrame(refreshPage);
  }

  function keyboardTargetIsInteractive(event) {
    const selector = [
      "input", "textarea", "select", "button", "a[href]", "summary",
      '[contenteditable]:not([contenteditable="false"])',
      '[role="textbox"]', '[role="searchbox"]', '[role="combobox"]',
      '[role="button"]', '[role="link"]', '[role="slider"]',
      '[role="menuitem"]', '[role="checkbox"]', '[role="switch"]',
    ].join(",");
    return event.composedPath().some((node) =>
      node instanceof Element && (node.isContentEditable || node.matches(selector)),
    );
  }

  function shortcutKey(event) {
    if (event.code === "Space" || event.key === " ") return "Space";
    if (event.key?.toLowerCase() === "c") return "C";
    return null;
  }

  function consume(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  // Capture before YouTube handles Space so it cannot toggle playback afterward.
  window.addEventListener("keydown", (event) => {
    const key = shortcutKey(event);
    if (!key) return;
    if (heldKeys.has(key)) {
      consume(event);
      return;
    }
    if (
      event.defaultPrevented || event.isComposing || event.repeat ||
      event.ctrlKey || event.altKey || event.metaKey ||
      keyboardTargetIsInteractive(event)
    ) return;

    const setting = key === "C" && event.shiftKey;
    const replaying = key === "Space" && !event.shiftKey;
    if (!setting && !replaying) return;
    const dialog = document.querySelector('dialog[open], [aria-modal="true"], tp-yt-paper-dialog[opened]');
    if (dialog?.getClientRects().length) return;
    refreshPage();
    if (unavailableReason() || (replaying && state.cue === null)) return;

    consume(event);
    heldKeys.add(key);
    if (setting) setCue();
    else void replayCue();
  }, true);

  for (const type of ["keypress", "keyup"]) {
    window.addEventListener(type, (event) => {
      const key = shortcutKey(event);
      if (!heldKeys.has(key)) return;
      consume(event);
      if (type === "keyup") heldKeys.delete(key);
    }, true);
  }
  window.addEventListener("blur", () => heldKeys.clear());

  document.addEventListener("yt-navigate-start", () => {
    state.navigating = true;
    render();
  });
  document.addEventListener("yt-navigate-finish", () => {
    state.navigating = false;
    refreshPage();
  });
  document.addEventListener("yt-page-data-updated", refreshPage);
  window.addEventListener("popstate", refreshPage);
  window.addEventListener("pageshow", refreshPage);

  // YouTube replaces players and navigates without a full page reload.
  const pageObserver = new MutationObserver((mutations) => {
    if (mutations.some((mutation) => !panel?.contains(mutation.target))) scheduleRefresh();
  });
  pageObserver.observe(document, { childList: true, subtree: true });
  refreshPage();
})();
