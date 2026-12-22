const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { setImmediate: nextTurn } = require("node:timers/promises");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");

const script = readFileSync(`${__dirname}/../extension/content.js`, "utf8");
const VIDEO_A = "abcdefghijk";
const VIDEO_B = "lmnopqrstuv";
const storageKey = (id) => `ytcue.cue.${id}`;

async function flush() {
  await nextTurn();
  await nextTurn();
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture(t, { saved = {}, get, set, play } = {}) {
  const dom = new JSDOM(`
    <!doctype html>
    <ytd-watch-flexy video-id="${VIDEO_A}">
      <div id="movie_player" tabindex="0">
        <video class="html5-main-video"></video>
      </div>
    </ytd-watch-flexy>
  `, {
    url: `https://www.youtube.com/watch?v=${VIDEO_A}`,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const { document } = window;
  const storage = { ...saved };
  const plays = [];
  let closed = false;
  t.after(() => {
    closed = true;
    window.close();
  });
  window.requestAnimationFrame = (callback) => {
    queueMicrotask(() => { if (!closed) callback(0); });
    return 1;
  };
  window.browser = {
    storage: {
      local: {
        get: get ?? (async (key) => ({ [key]: storage[key] })),
        set: async (values) => {
          if (set) await set(values);
          Object.assign(storage, values);
        },
        remove: async (key) => { delete storage[key]; },
      },
    },
  };

  function media(node, time = 42.375) {
    Object.defineProperties(node, {
      currentTime: { configurable: true, writable: true, value: time },
      duration: { configurable: true, writable: true, value: 600 },
      readyState: { configurable: true, writable: true, value: 4 },
    });
    node.play = async () => {
      plays.push({ node, time: node.currentTime });
      if (play) await play();
    };
    return node;
  }

  const video = media(document.querySelector("video"));

  function key(type = "keydown", options = {}, target = document.body) {
    const event = new window.KeyboardEvent(type, {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
      composed: true,
      ...options,
    });
    target.dispatchEvent(event);
    return event;
  }

  function navigate(id) {
    document.dispatchEvent(new window.Event("yt-navigate-start"));
    window.history.pushState({}, "", id ? `/watch?v=${id}` : "/");
    document.querySelector("ytd-watch-flexy").setAttribute("video-id", id ?? "");
    document.dispatchEvent(new window.Event("yt-navigate-finish"));
  }

  window.eval(script);
  return {
    window, document, storage, plays, video, media, key, navigate,
    find: (selector) => document.querySelector(selector),
  };
}

test("Space stays native until a cue is set; the exact cue is saved and replayed", async (t) => {
  const app = fixture(t);
  await flush();
  assert.equal(app.find(".ytcue-time").textContent, "No cue");
  assert.equal(app.key().defaultPrevented, false);
  assert.equal(app.plays.length, 0);

  app.find(".ytcue-set").click();
  await flush();
  assert.equal(app.storage[storageKey(VIDEO_A)], 42.375);
  assert.equal(app.find(".ytcue-time").textContent, "0:42.375");

  app.video.currentTime = 120;
  let youtubeEvents = 0;
  for (const type of ["keydown", "keypress", "keyup"]) {
    app.document.addEventListener(type, () => { youtubeEvents += 1; });
  }
  assert.equal(app.key().defaultPrevented, true);
  assert.equal(app.video.currentTime, 42.375);
  assert.equal(app.plays.length, 1);
  assert.equal(app.key("keypress").defaultPrevented, true);
  assert.equal(app.key("keydown", { repeat: true }).defaultPrevented, true);
  assert.equal(app.plays.length, 1, "holding Space should only replay once");
  assert.equal(app.key("keyup").defaultPrevented, true);
  assert.equal(youtubeEvents, 0, "YouTube must not toggle playback after the seek");

  app.video.currentTime = 70;
  app.key();
  app.key("keyup");
  assert.equal(app.video.currentTime, 42.375);
  assert.equal(app.plays.length, 2, "a second press should restart even while playing");
});

test("Shift+C updates the cue; C, K, and modified Space keep their native behavior", async (t) => {
  const app = fixture(t);
  await flush();
  const shortcut = { key: "C", code: "KeyC", shiftKey: true };
  assert.equal(app.key("keydown", shortcut).defaultPrevented, true);
  app.key("keyup", shortcut);
  await flush();
  assert.equal(app.storage[storageKey(VIDEO_A)], 42.375);

  app.video.currentTime = 19.125;
  app.key("keydown", shortcut);
  app.key("keyup", shortcut);
  await flush();
  assert.equal(app.storage[storageKey(VIDEO_A)], 19.125);

  for (const options of [
    { key: "c", code: "KeyC" },
    { key: "k", code: "KeyK" },
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { shiftKey: true },
    { isComposing: true },
  ]) {
    assert.equal(app.key("keydown", options).defaultPrevented, false);
  }
  assert.equal(app.plays.length, 0);
});

test("a cue at zero restores correctly, and clearing it restores native Space", async (t) => {
  const app = fixture(t, { saved: { [storageKey(VIDEO_A)]: 0 } });
  await flush();
  assert.equal(app.find(".ytcue-time").textContent, "0:00.000");
  app.key();
  app.key("keyup");
  assert.equal(app.video.currentTime, 0);
  app.find(".ytcue-clear").click();
  await flush();
  assert.equal(storageKey(VIDEO_A) in app.storage, false);
  assert.equal(app.find(".ytcue-play").disabled, true);
  assert.equal(app.key().defaultPrevented, false);
});

test("shortcuts do not interfere with typing, focused controls, or shadow-DOM inputs", async (t) => {
  const app = fixture(t, { saved: { [storageKey(VIDEO_A)]: 10 } });
  await flush();
  const container = app.document.createElement("div");
  container.innerHTML = `
    <input><textarea></textarea><select><option>One</option></select>
    <button>Press</button><a href="#">Link</a><summary>Details</summary>
    <div contenteditable="true"><span>Edit a comment</span></div>
    <div role="textbox"></div><div role="slider"></div>
  `;
  app.document.body.append(container);
  const targets = [...container.children, container.querySelector("span")];
  const host = app.document.createElement("div");
  app.document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const input = app.document.createElement("input");
  shadow.append(input);
  targets.push(input);

  for (const target of targets) {
    assert.equal(app.key("keydown", {}, target).defaultPrevented, false, target.outerHTML);
    assert.equal(
      app.key("keydown", { key: "C", code: "KeyC", shiftKey: true }, target).defaultPrevented,
      false,
    );
  }
  assert.equal(app.plays.length, 0);
  assert.equal(app.storage[storageKey(VIDEO_A)], 10);
});

test("mouse setting releases focus for Space, while keyboard activation retains focus", async (t) => {
  const app = fixture(t);
  await flush();
  const button = app.find(".ytcue-set");
  let playerClicks = 0;
  app.find("#movie_player").addEventListener("click", () => { playerClicks += 1; });
  button.focus();
  button.dispatchEvent(new app.window.MouseEvent("click", { bubbles: true, detail: 1 }));
  assert.notEqual(app.document.activeElement, button);
  assert.equal(playerClicks, 0);
  assert.equal(app.key("keydown", {}, app.document.activeElement).defaultPrevented, true);
  app.key("keyup");

  button.focus();
  button.click();
  assert.equal(app.document.activeElement, button);
  assert.equal(app.key("keydown", {}, button).defaultPrevented, false);
});

test("YouTube navigation restores per-video cues and removes the panel outside watch pages", async (t) => {
  const app = fixture(t, {
    saved: { [storageKey(VIDEO_A)]: 11, [storageKey(VIDEO_B)]: 22 },
  });
  await flush();
  assert.equal(app.find(".ytcue-time").textContent, "0:11.000");
  app.navigate(VIDEO_B);
  assert.equal(app.key().defaultPrevented, false, "do not play a previous video's cue while loading");
  await flush();
  app.key();
  app.key("keyup");
  assert.equal(app.video.currentTime, 22);
  assert.equal(app.document.querySelectorAll(".ytcue-panel").length, 1);

  app.navigate(VIDEO_A);
  await flush();
  assert.equal(app.find(".ytcue-time").textContent, "0:11.000");
  app.navigate(null);
  await flush();
  assert.equal(app.find(".ytcue-panel"), null);
  assert.equal(app.key().defaultPrevented, false);
  app.navigate(VIDEO_A);
  await flush();
  assert.equal(app.document.querySelectorAll(".ytcue-panel").length, 1);
});

test("a replacement player is discovered and playback targets its new video", async (t) => {
  const app = fixture(t, { saved: { [storageKey(VIDEO_A)]: 18.5 } });
  await flush();
  const replacement = app.document.createElement("div");
  replacement.id = "movie_player";
  const nextVideo = app.media(app.document.createElement("video"), 99);
  replacement.append(nextVideo);
  app.find("#movie_player").replaceWith(replacement);
  await flush();
  assert.equal(app.find(".ytcue-panel").parentElement, replacement);
  app.key();
  app.key("keyup");
  assert.equal(nextVideo.currentTime, 18.5);
  assert.equal(app.video.currentTime, 42.375);
  assert.equal(app.plays[0].node, nextVideo);
});

test("a late storage response from the previous video cannot replace the current cue", async (t) => {
  const firstRead = deferred();
  const app = fixture(t, {
    get: async (key) => key === storageKey(VIDEO_A)
      ? firstRead.promise
      : { [key]: 55 },
  });
  await flush();
  app.navigate(VIDEO_B);
  await flush();
  assert.equal(app.find(".ytcue-time").textContent, "0:55.000");
  firstRead.resolve({ [storageKey(VIDEO_A)]: 12 });
  await flush();
  assert.equal(app.find(".ytcue-time").textContent, "0:55.000");
  app.key();
  assert.equal(app.video.currentTime, 55);
});

test("rapid saves and clears are ordered, including navigation back during a pending save", async (t) => {
  const pendingSave = deferred();
  const app = fixture(t, { set: () => pendingSave.promise });
  await flush();
  app.find(".ytcue-set").click();
  app.video.currentTime = 90;
  app.find(".ytcue-set").click();
  app.find(".ytcue-clear").click();
  app.navigate(VIDEO_B);
  app.navigate(VIDEO_A);
  await flush();
  assert.equal(app.find(".ytcue-set").disabled, true);
  pendingSave.resolve();
  await flush();
  assert.equal(storageKey(VIDEO_A) in app.storage, false);
  assert.equal(app.find(".ytcue-time").textContent, "No cue");
  assert.equal(app.key().defaultPrevented, false);
});

test("ads, unready media, and live streams do not get seeked or saved", async (t) => {
  const app = fixture(t, { saved: { [storageKey(VIDEO_A)]: 10 } });
  await flush();
  const player = app.find("#movie_player");
  const shiftC = { key: "C", code: "KeyC", shiftKey: true };
  player.classList.add("ad-showing");
  await flush();
  assert.equal(app.find(".ytcue-set").disabled, true);
  assert.equal(app.key().defaultPrevented, false);
  assert.equal(app.key("keydown", shiftC).defaultPrevented, false);
  player.classList.remove("ad-showing");
  app.video.readyState = 0;
  app.video.dispatchEvent(new app.window.Event("emptied"));
  assert.equal(app.key().defaultPrevented, false);
  app.video.readyState = 4;
  app.video.duration = Infinity;
  app.video.dispatchEvent(new app.window.Event("durationchange"));
  assert.equal(app.find(".ytcue-play").disabled, true);
  assert.equal(app.key().defaultPrevented, false);
  assert.equal(app.plays.length, 0);
  assert.equal(app.storage[storageKey(VIDEO_A)], 10);
  app.video.duration = 600;
  app.video.dispatchEvent(new app.window.Event("loadedmetadata"));
  assert.equal(app.find(".ytcue-play").disabled, false);
});

test("storage failures are visible while a newly set cue still works in this tab", async (t) => {
  const app = fixture(t, {
    get: async () => { throw new Error("Storage unavailable"); },
    set: async () => { throw new Error("Disk full"); },
  });
  await flush();
  assert.match(app.find(".ytcue-hint").textContent, /Could not load/);
  app.find(".ytcue-set").click();
  await flush();
  assert.match(app.find(".ytcue-hint").textContent, /could not save/);
  app.video.currentTime = 70;
  app.key();
  assert.equal(app.video.currentTime, 42.375);
  assert.equal(app.plays.length, 1);
});

test("invalid stored values are ignored and a playback rejection gives a useful message", async (t) => {
  const app = fixture(t, {
    saved: { [storageKey(VIDEO_A)]: "not a timestamp" },
    play: async () => { throw new Error("NotAllowedError"); },
  });
  await flush();
  assert.equal(app.find(".ytcue-time").textContent, "No cue");
  assert.equal(app.key().defaultPrevented, false);
  app.find(".ytcue-set").click();
  app.key();
  await flush();
  assert.match(app.find(".ytcue-hint").textContent, /Playback could not start/);
});

test("navigation and mismatched player metadata prevent a cue affecting the wrong video", async (t) => {
  const app = fixture(t, { saved: { [storageKey(VIDEO_A)]: 10 } });
  await flush();
  app.document.dispatchEvent(new app.window.Event("yt-navigate-start"));
  assert.equal(app.key().defaultPrevented, false);
  assert.equal(app.find(".ytcue-panel").hidden, true);
  app.document.dispatchEvent(new app.window.Event("yt-page-data-updated"));
  assert.equal(app.key().defaultPrevented, false, "page data can arrive before navigation finishes");
  app.document.dispatchEvent(new app.window.Event("yt-navigate-finish"));
  app.find("ytd-watch-flexy").setAttribute("video-id", VIDEO_B);
  assert.equal(app.key().defaultPrevented, false);
  assert.equal(app.plays.length, 0);
});

test("blur clears held shortcuts, and cues beyond a shortened video's end are not played", async (t) => {
  const app = fixture(t, { saved: { [storageKey(VIDEO_A)]: 20 } });
  await flush();
  app.key();
  app.window.dispatchEvent(new app.window.Event("blur"));
  app.video.currentTime = 50;
  app.key();
  app.key("keyup");
  assert.equal(app.video.currentTime, 20);
  assert.equal(app.plays.length, 2);
  app.video.duration = 15;
  app.key();
  await flush();
  assert.equal(app.plays.length, 2);
  assert.match(app.find(".ytcue-hint").textContent, /past the end/);
});
