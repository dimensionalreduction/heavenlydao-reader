// What a press in the popup is to do when the browser asks first whether the extension may read a site. Chrome closes the popup as its question appears, so nothing in
// the popup is there to go on after the answer: the popup tells the background what was pressed before the browser is asked, and once the site is allowed
//   - the background starts what it can start itself (Calibrate, Detect with AI, the page loaded again after the popup's Allow);
//   - for what the popup does (Import to library, Refresh, Translate: "popup:go"), it opens the popup again, which goes on with it (popup.js). Where the popup can't be
//     opened from here (Firefox, where it mostly stays open; a Chrome before 127), it goes on when the person opens it.
// Runs in both backgrounds, after site-access.js.
//
//   start:ask { patterns, start }   what to do, kept until the answer. start: { type, tabId, url: the page's, … }
//   start:go                        allowed, and the popup is still there: started now, or already, and how that went
//   start:drop                      refused, or the popup, still there, goes on itself: over
//   start:resume { tabId }          the popup opened: { start } when it is to go on with something, { refused: start } when the site was not allowed. Either way it is over
//
// Kept in storage: the question may stand for longer than Chrome keeps the background running.
(function (root) {
  const KEY = "startWhenAllowed";
  const KEEP_MS = 5 * 60 * 1000; // a question nobody answered (the popup never opened again): the site allowed later by another button starts nothing
  const POPUP = "popup:go";
  const TYPES = ["calibrate:start", "startDetect", "tab:reload", POPUP];

  // run(start): starts it, a promise that fails with what went wrong. reopen(tabId): opens the popup over that tab; not given where the browser can't
  function create(ext, run, { reopen = null, now = () => Date.now() } = {}) {
    let line = Promise.resolve(); // one after the other: the browser's answer comes from the popup and from the browser, and it is started once
    let last = { ok: true }; // how the last start went, for the one who asks after it
    const inLine = (f) => { const p = line.then(f); line = p.catch(() => {}); return p; };
    const kept = async () => (await ext.storage.local.get(KEY))[KEY] || null;
    const forget = () => ext.storage.local.remove(KEY);
    const allowed = (note) => ext.permissions.contains({ origins: note.patterns }).catch(() => false);
    const hostOf = (url) => { try { return new URL(url).hostname; } catch (e) { return ""; } };
    // why what is kept can't be started any more, "" when it can: it was asked too long ago, or its tab is closed or shows another site
    const over = async (note) => {
      if (now() - note.at > KEEP_MS) return "asked too long ago";
      const tab = await ext.tabs.get(note.start.tabId).catch(() => null);
      return tab && hostOf(tab.url) && hostOf(tab.url) === hostOf(note.start.url) ? "" : "the page is gone";
    };
    const drop = () => inLine(forget);
    const ask = (patterns, start) => inLine(async () => {
      if (!start || !TYPES.includes(start.type) || !Array.isArray(patterns) || !patterns.length) throw new Error("nothing to start");
      last = { ok: true };
      await ext.storage.local.set({ [KEY]: { patterns, start, at: now() } });
    });
    const go = () => inLine(async () => {
      const note = await kept();
      if (!note) return last;
      if (!(await allowed(note))) return { error: "the site is not allowed" }; // (another site was: this one still waits)
      const why = await over(note);
      if (note.start.type === POPUP && !why) { // (kept for the popup, which asks for it as it opens)
        if (reopen) Promise.resolve(reopen(note.start.tabId)).catch(() => {});
        return { ok: true };
      }
      await forget();
      if (why) return (last = { error: why });
      return (last = await Promise.resolve(run(note.start)).then(() => ({ ok: true }), (e) => ({ error: String((e && e.message) || e) })));
    });
    const resume = (tabId) => inLine(async () => {
      const note = await kept();
      if (!note) return {};
      await forget();
      if (note.start.type !== POPUP || note.start.tabId !== tabId || (await over(note))) return {};
      return (await allowed(note)) ? { start: note.start } : { refused: note.start };
    });
    ext.permissions.onAdded.addListener(() => { go().catch(() => {}); });
    // the popup's messages: a promise of the reply, or null for one that is not of these
    function answer(message) {
      const fail = (e) => ({ error: String((e && e.message) || e) });
      if (message.type === "start:ask") return ask(message.patterns, message.start).then(() => ({ ok: true }), fail);
      if (message.type === "start:go") return go().catch(fail);
      if (message.type === "start:drop") return drop().then(() => ({ ok: true }), fail);
      if (message.type === "start:resume") return resume(message.tabId).catch(() => ({}));
      return null;
    }
    return { answer, ask, go, drop, resume };
  }

  const api = { KEY, KEEP_MS, create };
  root.StartWhenAllowed = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
