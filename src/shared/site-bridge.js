// Injected into the library site's own tab (see the content_scripts entry for it in the manifests). It lets the page and the extension talk
// directly when they are in the same browser: no trackers, no WebRTC, nothing leaves the computer, and it works offline.
//
// The page cannot reach the extension by itself, so this script relays: page <-> window.postMessage <-> this script <-> runtime port <-> the
// extension page that runs the sync (p2p-host.js). What crosses is the sync protocol (chapters, requests, progress), which the
// sync code validates.
//
// Page -> this script: { source: "p2pread-page", type: "connect" | "msg" | "close" | "lib" | "img", data }
// This script -> page: { source: "p2pread-ext",  type: "hello" | "connected" | "msg" | "close" | "lib" | "img", data }
// "img" is a call for a chapter's pictures ({ id, op, args } -> { id, result | error }, one picture a message).
// "lib" is a call to your library ({ id, op, args } -> { id, result | error }): the library tab in the same browser reads and changes the
// library the extension keeps, the way the popup does.
// "fish" ({ id, op: "speak" | "credit", text, voice, model, key } -> { id, audio, type | credit | error, needsAccess }): Listen with a Fish Audio key (fish-speech.js).
// "imp" ({ id, op: "ping" | "read" | "list" | "add" | "calibrate" | "detect" | "allow" | "rule" | "offer" | "take" | "back" | "chapter" | "picture" | "cover", url, title, host, since, edits, rule } -> { id, result | error }): Import › From a link
// (list: how far the chapter list read reads; edits: { title, author, cover, synopsis } typed over the page's). ping is answered here
// (an older extension answers nothing: the page says to update it); read and add are the engine's
// (p2p-host.js readLink, addLink); calibrate and detect open the link's page in a tab and start there (import-open.js); allow brings up the Allow card for a site;
// rule, offer, take and back are a share link's calibration (import-open.js rule; ping says `rules` when they are here).
// chapter, picture and cover are the engine's too (linkChapter): a chapter for an EPUB alone, kept nowhere (since: the picture's number; ping says `epub`).
// (read: what the popup read from the page itself, importSeen, stands in for a book page that refused the engine's request.)
// "imports" (page -> extension only): this site has a window for the popup's Import to library (#/import/page/<address>), noted as importSite (popup.js).
// This script -> page, unasked: "rules" (the extension's site rules changed: one was saved by Calibrate or Detect) and "allowed" ({ declined }: the Allow card was answered).
// "access" (page -> extension only): { keys, token }, the keys this page keeps for translation profiles and the playground's sign-in for this extension, so
// that the chapters a watch fetches are translated with the novel's profile while no page is open (profile-translate.js).
(function () {
  const ext = typeof browser !== "undefined" ? browser : chrome;
  if (window.__p2preadBridge) return; // injected twice: the first one is enough
  window.__p2preadBridge = true;

  let port = null;
  const post = (type, data) => window.postMessage({ source: "p2pread-ext", type, data }, location.origin);

  // The Allow card: when the extension needs a site it has not been allowed to read, the background tells this tab ("site:allow": { hosts }) and the card (access.html, a
  // page of the extension: the browser asks the person only on a click there) comes up over the bottom of the page. It goes when answered; "Not now" is told to the
  // background, which does not offer those sites again for a while.
  let card = null;
  const closeCard = () => { if (card) { card.remove(); card = null; } };
  window.addEventListener("message", (ev) => {
    const d = ev.data;
    if (!card || ev.source !== card.contentWindow || !d || d.p2pread !== "access") return;
    if (d.done) {
      if (Array.isArray(d.declined) && d.declined.length) Promise.resolve(ext.runtime.sendMessage({ type: "access:muted", hosts: d.declined })).catch(() => {});
      closeCard();
      post("allowed", { declined: Array.isArray(d.declined) ? d.declined.filter((h) => typeof h === "string").slice(0, 5) : [] });
    }
  });
  ext.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || msg.type !== "site:allow" || !sender || sender.id !== ext.runtime.id || window.top !== window || !Array.isArray(msg.hosts)) return;
    const hosts = msg.hosts.filter((h) => /^[a-z0-9.-]{3,100}$/i.test(h)).slice(0, 5);
    if (!hosts.length) return;
    closeCard();
    const theme = document.documentElement.dataset.theme;
    const dark = theme === "dark" || (theme !== "light" && theme !== "sepia" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    card = document.createElement("iframe");
    card.src = ext.runtime.getURL("access.html") + "?" + hosts.map((h) => "h=" + encodeURIComponent(h)).join("&") + "&t=" + (dark ? "dark" : "light");
    card.setAttribute("title", "Allow");
    card.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:max(12px,env(safe-area-inset-bottom));width:min(420px,calc(100vw - 16px));height:150px;border:0;border-radius:16px;box-shadow:0 10px 36px rgba(0,0,0,.4);z-index:2147483647;color-scheme:light dark;background:transparent;";
    document.documentElement.append(card);
  });
  // a site rule saved (Calibrate, Detect with AI, the rules page): Import › From a link reads its link again
  if (ext.storage && ext.storage.onChanged) ext.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.userRules) post("rules"); });
  // the page is up: if something is waiting to be allowed, the card is offered here
  Promise.resolve(ext.runtime.sendMessage({ type: "access:check" })).catch(() => {});

  function connect() {
    if (port) return post("connected"); // asked again (the page restarted its side): the link is already up
    try {
      port = ext.runtime.connect({ name: "p2p-local" });
    } catch (e) {
      return post("close"); // the extension was reloaded under this page, or is not reachable
    }
    port.onMessage.addListener((m) => post("msg", m));
    port.onDisconnect.addListener(() => {
      port = null;
      post("close");
    });
    post("connected");
  }

  // Import to library from the popup: the page was open in front of the person, so what it said is used when the engine's own request for it was refused, or has the
  // page's heading only
  async function withSeen(r) {
    const book = r && r.result, had = (book && book.book) || {};
    if (!book || (book.book && !had.guessed) || book.needsAccess || book.wtr) return r;
    const { importSeen: seen } = await ext.storage.local.get("importSeen");
    if (!seen || seen.url !== book.url || !seen.title || Date.now() - seen.at > 30 * 60 * 1000) return r;
    return { ...r, result: { ...book, book: { ...had, title: seen.title, author: seen.author || had.author || "", cover: seen.cover || had.cover || "", synopsis: had.synopsis || String(seen.synopsis || "").slice(0, 3000), seen: true }, bookError: "" } };
  }

  window.addEventListener("message", (ev) => {
    const d = ev.data;
    // only this page itself, and only our own envelope
    if (ev.source !== window || ev.origin !== location.origin || !d || d.source !== "p2pread-page") return;
    if (d.type === "connect") connect();
    else if (d.type === "msg" && port) {
      try {
        port.postMessage(d.data);
      } catch (e) {
        // the port closed meanwhile: onDisconnect tells the page
      }
    } else if (d.type === "close" && port) {
      const p = port;
      port = null;
      p.disconnect();
    } else if (d.type === "lib" && d.data && typeof d.data.op === "string") {
      // The page asks your library (library-host.js), which the extension keeps: this browser's library tab is its window onto it.
      const { id, op, args } = d.data;
      const ask = async () => {
        await Promise.resolve(ext.runtime.sendMessage({ type: "lib:wake" })).catch(() => {}); // (Chrome: the offscreen page that keeps it)
        return ext.runtime.sendMessage({ target: "lib", op, args: Array.isArray(args) ? args : [] });
      };
      ask().then(
        (r) => post("lib", { id, result: r && r.result, error: r ? r.error : "the extension did not answer", status: r && r.status }),
        (e) => post("lib", { id, error: String((e && e.message) || e) })
      );
    } else if (d.type === "fish" && d.data && d.data.id != null && (d.data.op === "speak" || d.data.op === "credit")) {
      // Listen with a Fish Audio key kept in the page: the extension makes the call (fish-speech.js), the audio comes back in base64
      const { id, op, text, voice, model, key } = d.data;
      Promise.resolve(ext.runtime.sendMessage(op === "speak" ? { type: "fish:speak", text, voice, model, key } : { type: "fish:credit", key })).then(
        (r) => post("fish", Object.assign({ id }, r || { error: "the extension did not answer" })),
        (e) => post("fish", { id, error: String((e && e.message) || e) })
      );
    } else if (d.type === "access" && d.data && typeof d.data === "object") {
      Promise.resolve(ext.runtime.sendMessage({ type: "profile:access", keys: d.data.keys, token: d.data.token, rules: d.data.rules, comicPrompts: d.data.comicPrompts })).catch(() => {});
    } else if (d.type === "imports") {
      Promise.resolve(ext.storage.local.set({ importSite: location.origin + (location.pathname || "/") })).catch(() => {});
    } else if (d.type === "imp" && d.data && d.data.id != null && d.data.op === "ping") {
      post("imp", { id: d.data.id, result: { ok: true, rules: true, epub: true } });
    } else if (d.type === "imp" && d.data && d.data.id != null && /^(read|list|add|calibrate|detect|allow|rule|offer|take|back|chapter|picture|cover)$/.test(String(d.data.op))) {
      const { id, op, url, title, host, since } = d.data;
      const typed = d.data.edits && typeof d.data.edits === "object" ? d.data.edits : null;
      const edits = typed ? Object.fromEntries(["title", "author", "cover", "synopsis"].filter((k) => typeof typed[k] === "string").map((k) => [k, typed[k].slice(0, k === "synopsis" ? 5000 : 500)])) : null;
      const ask = async () => {
        if (op === "allow") return ext.runtime.sendMessage({ type: "access:ask", host: String(host || "") });
        if (op === "calibrate" || op === "detect") return ext.runtime.sendMessage({ type: "import:open", what: op, url: String(url || "") });
        if (op === "rule" || op === "offer" || op === "take" || op === "back") return ext.runtime.sendMessage({ type: "import:rule", what: op, url: String(url || ""), rule: String(d.data.rule || "").slice(0, 60000) });
        // (Chrome: the offscreen page the engine runs in. Just made, it is there before it listens, and the message reaches nobody: no answer at all. Sent again then, for 10 s)
        for (let n = 0; ; n++) {
          await Promise.resolve(ext.runtime.sendMessage({ type: "lib:wake" })).catch(() => {});
          const r = await ext.runtime.sendMessage({ target: "import", op, url: String(url || ""), title: String(title || ""), since: Number(since) || 0, edits });
          if (r != null || n >= 20) return op === "read" ? withSeen(r) : r;
          await new Promise((res) => setTimeout(res, 500));
        }
      };
      ask().then(
        (r) => post("imp", r && "result" in r ? { id, result: r.result, error: r.error } : { id, result: r || null, error: r ? r.error : "the extension did not answer" }),
        (e) => post("imp", { id, error: String((e && e.message) || e) })
      );
    } else if (d.type === "img" && d.data && typeof d.data.op === "string") {
      // A chapter's pictures, kept by the extension (p2p-host.js): { id, op: "info" | "page", args: [chapter key, page] } -> { id, result | error }.
      const { id, op, args } = d.data;
      const ask = async () => {
        await Promise.resolve(ext.runtime.sendMessage({ type: "lib:wake" })).catch(() => {}); // (Chrome: the offscreen page that keeps them)
        return ext.runtime.sendMessage({ target: "img", op, args: Array.isArray(args) ? args : [] });
      };
      ask().then(
        (r) => post("img", { id, result: r && r.result, error: r ? r.error : "the extension did not answer" }),
        (e) => post("img", { id, error: String((e && e.message) || e) })
      );
    }
  });

  post("hello"); // the page may already be waiting; if it starts later it asks with "connect"
  // where the site is, for the extension's notifications: clicking one with no page of the site open opens this address (notice-bg.js)
  Promise.resolve().then(() => ext.runtime.sendMessage({ type: "site:seen", url: location.origin + (location.pathname || "/") })).catch(() => {});
})();
