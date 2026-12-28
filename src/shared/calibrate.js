// Calibrate: the site's rule made by the person, step by step, on the page itself. Each pick is shown the way the extension will read it,
// the page as downloaded (its scripts not run), beside what the screen shows: a part that only the page's script puts there is seen at once ("Not in the
// download") and picked another way, or skipped.
//
//   A book's page   title, cover, author, synopsis, the chapter list (and whether its HTML has it out of order), the list's other pages
//   A chapter's     its text (or, a comic's, its pictures), the ads in it (as many as there are), the link to the next chapter (which also says which way the
//                   list runs, and whether the chapter goes on over more pages)
//   A book that is one chapter (the chapter list's "One chapter": a doujin gallery, a one-shot): no list. The links on its page to its own pages, or the one link
//                   that opens it, then the picture on one of those pages; the list's pages, ads and next link are not asked for (toc.gallery)
//   The page's encoding, as the browser reads it: when the download reads better that way than the way the extension guesses it, the rule says it (charset).
//   Then the rule is saved as the person's own for the site (user-rules.js), on top of the built-in one.
//
// The steps go on across pages: what was picked is kept in storage.local.calibration, and the background puts these files in again when the tab loads
// another page of the site (background.js "calibrate:start", tabs.onUpdated). Needs raw-sources.js, user-rules.js and image-chapter.js in the tab first.
// Something behind a tab, a button or on another page: once anything is picked the page takes clicks again (only picking swallows them), so the
// person opens the tab or goes to the page, then presses Pick again; the bar says so. The ads step stays in picking: each click adds one more.
//
// The files, in the order they are put in the tab (background.js CALIBRATE_FILES). This one is last: it begins, makes the others' parts, goes from step to step, and ends.
//   calibrate-read.js       what a selector finds on the screen and in the download
//   calibrate-steps.js      the steps, and which of them a book has none of
//   calibrate-selectors.js  from what was clicked to the box that is meant, and its selector
//   calibrate-list.js       the chapter list on the page: rows that are no links, tabs, volumes, order, locks
//   calibrate-behind.js     what is not in the download, found in what the page's script asked for
//   calibrate-chapter.js    a chapter's pictures, its other pages, its next link
//   calibrate-bar.js        the bar and the outlines
//   calibrate-pages.js      the list's other pages
//   calibrate-ads.js        the ads in the story
//   calibrate-pick.js       the mouse on the page, and a pick tried
//   calibrate-save.js       the rule, tried on this book and another, and kept
(async function () {
  const ext = typeof browser !== "undefined" ? browser : chrome;
  if (window.__p2preadCalibrate) return;
  // Calibrate pressed again over a page that has the bar: the older one goes (told through the page, as one from before the extension was updated is not in this window)
  document.dispatchEvent(new CustomEvent("p2pread:calibrate"));
  window.__p2preadCalibrate = true;
  let gone = false, shown = false;
  const giveWay = () => {
    gone = true;
    if (shown) close();
  };
  document.addEventListener("p2pread:calibrate", giveWay, { once: true });
  const KEY = "calibration";
  // (a page lists only its first 250 requests, and a tab opened after them asks for the list: chikari.moe. listBehind looks for it among them)
  if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(3000);
  const host = location.hostname.replace(/^www\./, "");
  const fresh = window.__P2PREAD_CAL_MODE; // set by the background on a new start: "book" or "chapter"
  window.__P2PREAD_CAL_MODE = null;
  // (gone on to a page that is still loading: its own scripts are given a moment, not until its last picture or ad is there)
  if (!fresh && document.readyState !== "complete") await new Promise((ok) => { window.addEventListener("load", ok, { once: true }); setTimeout(ok, 2500); });

  const kept = (await ext.storage.local.get(KEY).catch(() => ({})))[KEY] || null;
  const state = !fresh ? kept : { host, step: fresh === "chapter" ? "text" : "title", picks: {}, junk: [], at: Date.now() };
  if (gone) return;
  if (!state || state.host !== host) {
    document.removeEventListener("p2pread:calibrate", giveWay);
    window.__p2preadCalibrate = false;
    return;
  }
  const save = () => ext.storage.local.set({ [KEY]: state }).catch(() => {});
  await save();
  if (gone) return;

  // What the files share. Each has what it needs of the others from `cal`, at its top, and puts what they need of it there, at its end. `state` is what is kept
  // between pages (storage.local.calibration), one object for as long as the bar is here; the rest is this page's
  const cal = {
    ext, host, KEY, state, save,
    encodingChecked: Promise.resolve(), // (the page's encoding is known: downloads wait for it)
    // the pick:
    picking: false, // the page's clicks are picks
    hovered: null, // what is under the mouse
    lastX: 0, lastY: 0, // where the last pick was clicked
    locked: null, // what the pick is now (for a list: the box of its links; for text: the box of the story)
    result: null, // the pick tried, as the bar shows it (evaluate)
    // for a list:
    clicked: null, // the chapter's link that was clicked
    rowBox: null, // rows that are no links: { box, sel }, rowsAround
    opens: [], // what was pressed before it was picked: { selector, says, el }, noteOpen
    volumes: null, // the volumes it is folded in, volumesAround
    oneMode: false, // the pick is the links to the pages of a book that is one chapter, not to its chapters
    // for a chapter:
    pictureMode: false, // the pick is pictures (a comic), not text
    junkCount: null // the story's characters in the download, without and with the ads taken out
  };
  // (in this order: each needs those before it when it is made, and the others only when something is pressed. test/calibrate-files.test.js)
  calibrateRead(cal);
  calibrateSteps(cal);
  calibrateSelectors(cal);
  calibrateList(cal);
  calibrateBehind(cal);
  calibrateChapter(cal);
  calibrateBar(cal);
  calibratePages(cal);
  calibrateAds(cal);
  calibratePick(cal);
  calibrateSave(cal);
  const { inPage, pageKey, checkEncoding } = cal; // calibrate-read.js
  const { step, skipped, nextStep, stepAt, STEPS, stepBefore } = cal; // calibrate-steps.js
  const { keepList, listPageRule, orderBy } = cal; // calibrate-list.js
  const { unmarkAll, hover, $, btn, drawNav, room, placeBar, render, keepBar, removeBar } = cal; // calibrate-bar.js
  const { startPages } = cal; // calibrate-pages.js
  const { hiddenJunk, markJunk, junkResult } = cal; // calibrate-ads.js
  const { startPicking, stopPicking } = cal; // calibrate-pick.js
  const { review, otherBooks, chaptersSaid } = cal; // calibrate-save.js

  // ---------- the steps ----------
  async function use() {
    const s = step();
    if (cal.result && cal.result.sel && s.id === "text") {
      // a chapter's text, or its pictures (and the list in the page's script that names them)
      state.pictures = cal.pictureMode;
      delete state.picks.text;
      delete state.picks.images;
      state.picks[cal.pictureMode ? "images" : "text"] = cal.result.sel;
      state.scriptPictures = (cal.pictureMode && !cal.result.data && cal.result.scriptPictures) || null;
      state.dataText = cal.result.data || null;
      if (state.dataText) {
        // (its next chapter is in the data, or the list says it)
        state.junk = [];
        state.nextChapter = cal.result.dataNext || "";
      }
    } else if (cal.result && cal.result.sel && !(s.id === "list" && cal.oneMode)) state.picks[s.id] = cal.result.sel;
    if (s.id === "text" || s.id === "list") state.shown = { ...(state.shown || {}), [s.id]: !!(cal.result && cal.result.shown), ...(s.id === "text" ? { scroll: !!(cal.result && cal.result.shown && cal.result.scroll), turn: (cal.result && cal.result.shown && cal.result.turn) || "" } : {}) };
    if (s.id === "list") state.listSeen = (cal.result && cal.result.seen) || ""; // (what finds the list on screen, when the download's markup is another)
    if (s.id === "list") for (const k of ["titleDrop", "titleIn"]) state[k] = (!cal.oneMode && cal.result && cal.result[k]) || "";
    if (s.id === "list") state.repeats = null;
    if (s.id === "list") state.open = (cal.result && cal.result.shown && cal.result.open) || null;
    if (s.id === "list") state.once = !cal.oneMode && !!(cal.result && cal.result.once) && !cal.result.keepAll;
    if (s.id === "list") state.source = (!cal.oneMode && cal.result && cal.result.source) || null;
    if (state.source && !inPage()) state.pages = null; // (all of it: the data's parts are read by the rule)
    if (s.id === "list" && cal.oneMode && cal.result && cal.result.sel) {
      // one chapter: no list (its links lead to the chapter's pages), one page of it to open for the picture
      const pages = cal.result.down && cal.result.down.length ? cal.result.down : cal.result.live;
      delete state.picks.list;
      delete state.picks.next;
      delete state.picks.text;
      const first = pages[0].href;
      state.gallery = { selector: cal.result.sel, count: pages.length, listUrl: UserRules.galleryHome(host, cal.result.sel, location.href.split("#")[0], first) };
      state.list = pages.map((c) => c.href).slice(0, 400);
      state.listNums = state.listForms = null;
      state.first = { href: first, title: pages.length === 1 ? "the chapter" : "page 1" };
      state.sort = state.order = state.nextChapter = "";
      state.junk = [];
      state.pages = null;
      state.parts = false;
    } else if (s.id === "list" && cal.result && (cal.result.down || cal.result.live)) {
      if (state.gallery) state.pages = undefined;
      state.gallery = null;
      const chapters = cal.result.down && cal.result.down.length ? cal.result.down : cal.result.live;
      keepList(chapters);
      state.sort = cal.result.order && cal.result.order.fix ? "number" : "";
      // a list on a page of its own (a "Chapters" link on the book's page, /novel/<book>/chapters): how that page is reached from the book's address
      const own = (state.bookPages || [])[0];
      state.listUrl = (!state.source || inPage()) && own && own !== pageKey(location.href) ? listPageRule(own, chapters) : null;
      if (inPage() && state.listUrl && (!/\$\d/.test(state.source.json.link) || !state.source.listUrl || state.source.listUrl.to === state.listUrl.to)) state.source.listUrl = state.listUrl;
    }
    if (s.id === "pages" && cal.result && cal.result.whole) {
      // (the whole list in place of the part the page shows)
      state.source = cal.result.whole.source;
      state.pages = state.listUrl = null;
      state.sort = "";
      state.once = !!cal.result.whole.once && !cal.result.keepAll;
      state.repeats = null;
      keepList(cal.result.whole.down);
    } else if (s.id === "pages" && cal.result && cal.result.pages) {
      state.pages = cal.result.pages;
      if (cal.result.pages.kind === "button") {
        state.shown = { ...(state.shown || {}), list: true };
        state.source = null; // (data in the page is its first part only)
      }
      state.pageCount = cal.result.pages.kind === "next" || cal.result.pages.kind === "button" ? 0 : cal.result.count || 0;
    }
    if (s.id === "next" && cal.result) {
      if (!cal.result.sel) delete state.picks.next; // (found with no rule)
      state.parts = !!cal.result.parts;
      state.nextChapter = (cal.result.parts ? cal.result.parts.next : cal.result.live || cal.result.down) || "";
      state.order = orderBy(state.nextChapter);
    }
    next();
  }
  let wasOnBook = false; // (the page the step shown was drawn on: pageWatch)
  function goTo(id) {
    wasOnBook = onBook();
    if (skipped(id)) id = nextStep(id);
    cal.oneMode = false;
    if (id === "text") cal.pictureMode = !!state.pictures;
    state.step = id;
    cal.result = null;
    save();
    unmarkAll();
    cal.junkCount = null;
    if (id === "junk") {
      hiddenJunk();
      markJunk();
    }
    const s = step();
    if (s.kind === "review") return review();
    // a chapter's step on a book's page (gone back to it, too): a chapter is opened first
    if (s.page === "chapter" && state.cameFrom === "book" && !(onBook() ? state.chapterHere : state.onChapter)) return askChapter();
    if (s.kind === "junk") { cal.picking = true; junkResult(); return; }
    if (s.kind === "pages") return startPages();
    startPicking();
  }
  function next() {
    const i = stepAt(state.step);
    if (STEPS[i].page === "book") {
      state.cameFrom = "book";
      state.bookAt = location.href;
      state.home = (state.bookPages || []).length ? state.home || state.bookPages[0] : location.href.replace(/#(?![!/]).*$/, ""); // (the first of them as it is asked for: its last / can matter)
      state.bookPages = [...new Set([...(state.bookPages || []), pageKey(location.href)])].slice(-10);
      if (!(state.others || []).length) state.others = otherBooks(document, location.href, state.bookPages[0]);
      state.said = state.said || chaptersSaid(document);
    }
    const to = nextStep(state.step);
    if (state.relist && STEPS[i].page === "book" && STEPS[stepAt(to)].page !== "book") {
      // (only the list was to be picked again, on another book: Save's Pick its list)
      state.relist = false;
      return goTo(STEPS[STEPS.length - 1].id);
    }
    goTo(to);
  }

  // The pages the book's steps were done on (its own, its list's): a chapter's step there is not on a chapter, unless the person says so (state.chapterHere)
  // (the list's other pages, ?p=2, are the book's too; a chapter whose address differs from the book's by its ? only is in the list)
  const noQuery = (k) => k.replace(/\?[^#]*/, "");
  function onBook() {
    const here = pageKey(location.href);
    const pages = state.bookPages || [];
    return pages.includes(here) || (pages.some((p) => noQuery(p) === noQuery(here)) && !(state.list || []).some((u) => pageKey(u) === here));
  }
  function back() {
    const i = stepAt(state.step);
    if (i < 1) return;
    if (STEPS[i].page === "chapter" && STEPS[i - 1].page === "book") return toBook(state.step);
    goTo(stepBefore(state.step));
  }
  // From the chapter's first step back to the book's page, to open another chapter (a locked one was opened); from there to the book's last step
  function toBook(id) {
    state.onChapter = state.chapterHere = false;
    if (!state.bookAt || pageKey(state.bookAt) === pageKey(location.href)) return goTo(id);
    state.step = id;
    save().then(() => { location.href = state.bookAt; });
  }
  const canGoBack = () => { const i = stepAt(state.step); return i > 0 && (STEPS[i - 1].page === STEPS[i].page || state.cameFrom === "book"); };
  function askChapter() {
    cal.picking = false;
    hover.style.display = "none";
    const one = !!state.gallery; // (a book of one chapter: one of its pages)
    $(".step").textContent = !one ? "Open a chapter" : state.gallery.count > 1 ? "Open a page" : "Open the chapter";
    $(".of").textContent = "";
    $(".ask").textContent = one ? "" : "Click one on the page that isn't locked";
    const res = $(".res");
    res.replaceChildren();
    const acts = $(".acts");
    acts.replaceChildren();
    const first = state.first;
    if (first) acts.append(btn("Open " + (first.title || first.href.replace(/^https?:\/\/[^/]+/, "").slice(0, 50)), () => { state.onChapter = true; state.chapterHere = (state.bookPages || []).includes(pageKey(first.href)); save().then(() => { location.href = first.href; }); }, "go"));
    acts.append(btn(one ? "I'm on it" : "I'm on a chapter", () => { state.onChapter = state.chapterHere = true; goTo(state.step); }));
    drawNav(() => toBook(stepBefore("text")));
    if (!room.isConnected) placeBar();
  }

  // ---------- beginning and end ----------
  async function cancel() {
    await ext.storage.local.remove([KEY, "calibrateTab"]).catch(() => {});
    close();
  }
  // the calibration pasted in the popup in place of these steps (it takes them away): the bar goes
  function onStored(changes, area) {
    if (area === "local" && changes[KEY] && !changes[KEY].newValue) close();
  }
  ext.storage.onChanged.addListener(onStored);
  // the step goes on on the page that is here now: any page but the book's is the chapter's
  function arrive() {
    if (step().page === "chapter" && !onBook()) state.onChapter = true;
    goTo(state.step);
  }
  // a page the browser kept and shows again (its Back button): the steps went on on another page since
  async function onShown(e) {
    if (!e.persisted) return;
    const now = (await ext.storage.local.get(KEY).catch(() => ({})))[KEY];
    if (!now || now.host !== host) return close();
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, now); // (the same object: every file has it)
    arrive();
  }
  window.addEventListener("pageshow", onShown);
  // a site whose script changes the page with no load: onto the book's page during a chapter's step, or off it
  const pageWatch = setInterval(() => {
    keepBar();
    if (cal.hovered && !cal.hovered.isConnected) { cal.hovered = null; hover.style.display = "none"; } // (what was under the mouse went with the page before)
    if (step().page === "chapter" && onBook() !== wasOnBook) arrive();
  }, 500);
  function close() {
    clearInterval(pageWatch);
    window.removeEventListener("pageshow", onShown);
    ext.storage.onChanged.removeListener(onStored);
    document.removeEventListener("p2pread:calibrate", giveWay);
    for (const j of document.querySelectorAll(".p2pcal-junk")) j.classList.remove("p2pcal-junk");
    stopPicking();
    removeBar();
    window.__p2preadCalibrate = false;
  }

  Object.assign(cal, { use, goTo, next, back, canGoBack, cancel, onStored, close });
  placeBar();
  shown = true;
  cal.encodingChecked = checkEncoding().catch(() => {});
  arrive(); // (a chapter's page that was opened from the book's steps: the chapter's steps go on here)
  cal.encodingChecked.then(() => { if (state.charsetWas) render(); });
})();
