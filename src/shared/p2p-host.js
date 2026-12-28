// Runs the sync core (p2p-core.js: the chapters and the library's records, passed to the library site's tab in this browser) and the fetching,
// inside an extension page that has a DOM:
//   Firefox (MV2): the background page, which also has storage access -> "direct" adapter.
//   Chrome (MV3):  an offscreen document, which has NO chrome.storage -> "proxy" adapter that asks the
//                  service worker (background.js) to do storage calls and forwards cache writes back.
(function () {
  const ext = typeof browser !== "undefined" ? browser : chrome;
  const PREFIX = "translation:";
  const INDEX_KEY = "p2pIndex";
  const direct = !!(ext.storage && ext.storage.local);
  // Every request in this page is to a novel site (or the site): the browser has to have allowed the site (site-access.js; the person's click in the popup). A site
  // not allowed yet is noted for the popup and refused here with an error that says so, instead of failing like a network error.
  const fetch = (url, options) => (typeof SiteAccess !== "undefined" ? SiteAccess.fetch(url, options) : globalThis.fetch(url, options));

  // (the last lines are kept too: the popup's support view and the end-to-end tests read them with the message p2p:log)
  const recent = [];
  const log = (...a) => {
    recent.push(new Date().toISOString().slice(11, 19) + " " + a.map((x) => String((x && x.message) || x)).join(" ").slice(0, 400));
    if (recent.length > 200) recent.shift();
    console.debug("[p2p]", ...a);
  };
  if (typeof UserRules !== "undefined") UserRules.start(ext); // the rules the person added (this page has no storage in Chrome: it asks the service worker)

  function light(entry) {
    return { savedAt: (entry && entry.savedAt) || 0, translated: !!(entry && entry.translated), ...(entry && entry.model === "images" ? { images: true } : {}) }; // (images: a chapter of pictures's stand-in)
  }

  // (the index in parts: a change saves its part, not the whole index; P2PCore.bucketedIndex)
  const storedIndex = direct ? P2PCore.bucketedIndex({ get: (k) => ext.storage.local.get(k), set: (o) => ext.storage.local.set(o), remove: (k) => ext.storage.local.remove(k), base: INDEX_KEY }) : null;
  const directAdapter = {
    getConfig: async () => ({}),
    getIndex: () => storedIndex.getIndex(),
    setIndex: (index) => storedIndex.setIndex(index),
    putIndex: (changes) => storedIndex.putIndex(changes),
    async getTranslation(key) {
      return (await ext.storage.local.get(key))[key];
    },
    async setTranslation(key, entry) {
      await ext.storage.local.set({ [key]: entry });
    },
    async listTranslations() {
      const all = await ext.storage.local.get(null);
      return Object.keys(all)
        .filter((k) => k.startsWith(PREFIX))
        .map((k) => [k, light(all[k])]);
    }
  };

  function call(op, ...args) {
    return ext.runtime.sendMessage({ target: "p2p-bg", op, args }).then((r) => {
      if (r && r.error) throw new Error(r.error);
      return r && r.result;
    });
  }
  const proxyAdapter = {
    getConfig: async () => ({}),
    getIndex: () => call("getIndex"),
    setIndex: (i) => call("setIndex", i),
    putIndex: (c) => call("putIndex", c),
    getTranslation: (k) => call("getTranslation", k),
    setTranslation: (k, e) => call("setTranslation", k, e),
    listTranslations: () => call("listTranslations")
  };

  // ---------- original (untranslated) chapter text ----------
  // The site cannot download from a reader site (no CORS, and Cloudflare challenges anything but a real browser), but this extension
  // can: it runs in the browser that passed the challenge. The text is stored under "<chapter key>#original" so it never gets mistaken
  // for a translation of the chapter itself. Which sites can be read, and how, is in raw-sources.js.
  const inflight = new Set();
  // One download at a time with a pause between them (the sources ask for a gentle pace), so asking for a few chapters stays polite.
  const RAW_GAP_MS = 1000;
  const MAX_PARTS = 12; // some sites split a chapter into several pages
  // Two lines: the chapters of a long list (an import's, Download ahead's: meta.behind, said with their key) go only when nothing else is waiting, so a chapter opened
  // in another novel meanwhile is next, not after hundreds.
  const first = [], behind = [];
  let turning = false;
  const turn = (gap, key) => new Promise((go) => { (key ? behind : first).push({ go, key, gap: gap || RAW_GAP_MS }); nextTurn(); });
  function nextTurn() {
    if (turning) return;
    const t = first.shift() || behind.shift();
    if (!t) return;
    turning = true;
    setTimeout(() => { turning = false; t.go(); nextTurn(); }, t.gap);
  }
  // One of a long list asked for again by itself (it was opened): it goes with the first
  const hurry = (key) => { const at = behind.findIndex((t) => t.key === key); if (at >= 0) first.push(...behind.splice(at, 1)); };

  // A source site's page. A site behind a bot check (Cloudflare) answers the extension's own request with HTTP 403 (or its check with a 503). When the browser has passed the check, the
  // pass is often kept where only the site's own pages send it: it is brought over (BookVisit.bringPass, what WebToEpub does) and the request made again, with
  // no tab at all. When there is no pass yet, the page is asked for from inside a tab of the site (BookVisit.fetchIn: the tab opens in the background, the person
  // may be asked to tick a box in it; passing brings the pass over too, so the requests after it are the extension's own again). A site that refuses even then
  // has its pages asked for through its tab for the next half hour, without asking in vain first. onCheck is told when a tab is needed. A 403 that nothing got
  // round comes back with why (res.refusal).
  const VIA_TAB_MS = 30 * 60 * 1000;
  const TAB_AGAIN_MS = 2 * 60 * 1000;
  const viaTab = new Map(); // host -> until when its pages are asked for through its tab
  const tabHelped = new Map(); // host -> when its tab last got a page the extension was refused
  const bringPass = (url) => Promise.resolve(direct && typeof BookVisit !== "undefined" ? BookVisit.bringPass(url) : ext.runtime.sendMessage({ type: "site:pass", url })).then((r) => !!(r && r.copied), () => false);
  const bytesOf = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  // { res } (what fetch would have given, as far as the readers here use it) or { error }
  async function tabFetch(url) {
    const r = await Promise.resolve(direct && typeof BookVisit !== "undefined" ? BookVisit.fetchIn(url) : ext.runtime.sendMessage({ type: "site:fetch", url })).catch((e) => ({ ok: false, error: e && e.message }));
    if (!r || !r.ok || typeof r.status !== "number") return { error: (r && r.error) || "the site's tab did not answer" };
    const bytes = bytesOf(r.body || "");
    const type = r.type || "";
    return { res: { ok: r.status >= 200 && r.status < 300, status: r.status, url: r.url || url, headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? type : null) }, arrayBuffer: async () => bytes.buffer, text: async () => new TextDecoder().decode(bytes) } };
  }
  // (a check sent with "too many requests" or "unavailable" is no site that asks to be left alone for a while: ranobes.com after ten pages)
  async function sentCheck(res) {
    if (res.status !== 503 && res.status !== 429) return false;
    try {
      return RawSources.isCheckPage(new TextDecoder().decode(await (res.clone ? res.clone() : res).arrayBuffer()), res.status);
    } catch (e) {
      return false;
    }
  }
  const refused = async (res) => res.status === 403 || (await sentCheck(res));
  async function fetchSite(url, options, onCheck) {
    const host = RawSources.hostOf(url);
    const get = !(options && options.method && options.method !== "GET"); // (the site's tab asks with a GET: a POST is the extension's own, with the pass)
    if (get && (viaTab.get(host) || 0) > Date.now()) {
      const got = await tabFetch(url);
      if (got.res && !(await sentCheck(got.res))) return got.res;
      viaTab.delete(host); // the tab did not help this time: the extension asks by itself again
    }
    const res = await fetch(url, options);
    if (!(await refused(res))) return res;
    if (await bringPass(url)) {
      const again = await fetch(url, options); // the browser had passed the check: with the pass, the site answers
      if (!(await refused(again))) return again;
    }
    if (!get) {
      if (res.status !== 403) res.refusal = CHECK_SAID;
      return res;
    }
    if (onCheck) await onCheck();
    const got = await tabFetch(url);
    if (got.res && !(await sentCheck(got.res))) {
      // (the tab passed the check and the pass came over: the next request is the extension's own again. Refused again so soon, the tab it is.)
      if (Date.now() - (tabHelped.get(host) || 0) < TAB_AGAIN_MS) viaTab.set(host, Date.now() + VIA_TAB_MS);
      tabHelped.set(host, Date.now());
      return got.res;
    }
    res.refusal = got.error || CHECK_SAID;
    return res;
  }
  const said = (res) => (res.status ? "HTTP " + res.status + (res.refusal ? " (" + res.refusal + ")" : "") : res.refusal);

  // A site's page read as its own tab shows it (BookVisit.shown): for a site whose rule says so (toc.shown: its list; shown: its chapters), and for one that refuses its
  // own tab's requests too, whose pages the browser shows all the same. want: what is looked for on it ({ list, text, images }: selectors). Answers what fetch would.
  const SHOWN_NEXT = /#p2pread-next=(\d+)$/; // (the next page of a list that pages with a button: no address of its own, UserRules toc.pages "button")
  async function shownPage(url, want) {
    const press = SHOWN_NEXT.exec(url);
    const at = String(url).replace(SHOWN_NEXT, "");
    if (typeof SiteAccess !== "undefined") await SiteAccess.guard(at);
    const args = [at, want || {}, press ? { page: Number(press[1]) } : undefined];
    const r = await Promise.resolve(direct && typeof BookVisit !== "undefined" ? BookVisit.shown(...args) : ext.runtime.sendMessage({ type: "site:shown", url: args[0], want: args[1], press: args[2] })).catch((e) => ({ ok: false, error: e && e.message }));
    const head = { headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null) }, shown: true };
    if (!r || !r.ok) return { ...head, ok: false, status: 0, url: at, refusal: (r && r.error) || "the site's tab did not answer", arrayBuffer: async () => new ArrayBuffer(0) };
    if (r.end) return { ...head, ok: false, status: 404, url, arrayBuffer: async () => new ArrayBuffer(0) }; // (no page after that one)
    return { ...head, ok: true, status: 200, url: press ? url : r.url || at, empty: !!r.empty, pictures: r.pictures || null, arrayBuffer: async () => new TextEncoder().encode(r.html || "").buffer };
  }
  const asShown = new Map(); // host -> until when its pages are read as its tab shows them (it refuses them any other way)
  // shown: the rule says its pages are read so (what is looked for on them), or nothing: asked for, and read so only when the site refuses every other way
  async function fetchPageOf(url, shown, want, onCheck) {
    const host = RawSources.hostOf(url);
    if (shown || (asShown.get(host) || 0) > Date.now()) {
      if (onCheck && !shown) await onCheck();
      return shownPage(url, shown || want);
    }
    const res = await fetchSite(url, { credentials: "include" }, onCheck);
    if (res.status !== 403 || !/refuses its own tab/.test(res.refusal || "")) return res; // (a check that was not passed in the tab, or a site that says no to the browser too: said as it is)
    const seen = await shownPage(url, want);
    if (!seen.ok || seen.empty) return res;
    asShown.set(host, Date.now() + VIA_TAB_MS);
    return seen;
  }
  // ... a chapter's page, for its site's rule
  const chapterWant = (rule) => ({ text: (rule && !rule.images && rule.selector) || (rule && rule.textToo && rule.selector) || "", images: (rule && rule.images) || "" });
  const fetchChapterPage = (url) => {
    const rule = RawSources.ruleFor(url);
    return fetchPageOf(url, rule && rule.shown, chapterWant(rule));
  };
  // The site's bot check sent in place of a page, with a status that says all is well (requiemtls.com): said as what it is, not as a page with nothing on it
  const isCheckPage = (html) => RawSources.isCheckPage(html);
  const CHECK_SAID = "the site sent its bot check instead of the page";

  // Where a chapter's text is read from when it is not its page: the site's data for it (a rule's textUrl, for a site whose pages a script fills in), else null.
  const textAddress = (url) => {
    const rule = RawSources.ruleFor(url);
    return (rule && rule.textUrl && rule.textUrl(url)) || null;
  };
  // (a rule that reads its chapters in a tab of their own, rule.ownTab: nothing is fetched for it here, readChapter hands it the address)
  const fetchChapter = (url) => {
    const rule = RawSources.ruleFor(url);
    if (rule && rule.ownTab && typeof rule.readOwn === "function") return Promise.resolve({ ok: true, status: 200, url, own: true, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) });
    const data = textAddress(url);
    return data ? fetchSite(data, { credentials: "include" }) : fetchChapterPage(url);
  };

  // The text of a chapter, from the response for its first page (or for its data: fetchChapter); follows the "next part" links of sites that split chapters.
  // `address`: the chapter's own address, when the response is not for it (its data may be elsewhere on the site, like api.example.com).

  // Does the box the rule reads text from hold pictures (a comic read as text)?
  function picturesIn(doc, rule) {
    try {
      return !!rule.selector && [...doc.querySelectorAll(rule.selector)].some((box) => box.querySelectorAll("img").length >= 3);
    } catch (e) {
      return false;
    }
  }

  // A book of one chapter whose pictures are each on a page of their own (a rule's toc.gallery: nhentai.net/g/<id>/, its pages /g/<id>/1/ ... /26/): every page is
  // fetched, a few at a time and gently, and its picture taken (the rule's `images`, else the page's one big picture). -> the pictures' addresses, in the pages' order.
  // onProgress(done, all): the pages read so far. A site that says it is asked too fast (429, 503: nhentai.net after 20 pages in a row) is given the time it asks for, else
  // 15 seconds, then 30, 60..., with no page asked meanwhile, and asked more slowly after it (onNote says so).
  // early (earlyPictures): told each page's picture as soon as that page is read, so the pictures come while the pages after are still being asked for.
  async function galleryPictures(pages, rule, onProgress, onNote, early) {
    let holdUntil = 0; // (no page is asked before this)
    let nextStart = 0;
    let slower = 0; // the pause between two pages, once the site has asked for one
    const pace = async () => {
      for (;;) {
        const at = Math.max(holdUntil, nextStart);
        if (at <= Date.now()) break;
        await sleep(at - Date.now());
      }
      nextStart = Date.now() + slower;
    };
    const pictureOf = (doc, url) => {
      if (rule.images) {
        const urls = ImageChapter.urlsOf(doc, rule.images, url);
        if (urls.length) return urls;
      }
      // (no selector, or it found nothing: the page's biggest picture by its stated size, when it is a page's worth)
      let best = null;
      for (const img of doc.querySelectorAll("img")) {
        const w = Number(img.getAttribute("width")) || 0;
        const h = Number(img.getAttribute("height")) || 0;
        const u = ImageChapter.imgUrl(img, url);
        if (u && w >= 300 && h >= 300 && !/\.svg(\?|$)/i.test(u) && (!best || w * h > best.size)) best = { u, size: w * h };
      }
      return best ? [best.u] : [];
    };
    const fetchOne = async (u, i) => {
      let res = null;
      for (let attempt = 0; ; attempt++) {
        await pace();
        res = await fetchChapterPage(u);
        if ((res.status !== 429 && res.status !== 503) || res.refusal || attempt >= MAX_TOC_RETRIES) break; // (refusal: its check, not passed)
        if (Date.now() < holdUntil) { attempt--; continue; } // (the other page asked beside this one was told so already: one wait for both)
        const ms = Math.min(retryAfterMs(res) || 15000 * 2 ** attempt, 180000);
        holdUntil = Date.now() + ms;
        slower = Math.min(slower ? Math.round(slower * 1.5) : 1500, 10000);
        log("a book's pages: the site asked to slow down", u, Math.round(ms / 1000) + "s");
        if (onNote) onNote("the site asked to wait " + Math.max(1, Math.ceil(ms / 1000)) + " s (page " + (i + 1) + " of " + pages.length + ")");
      }
      if (!res.ok) throw Object.assign(new Error(said(res) + " for page " + (i + 1) + " of " + pages.length), { fatal: [404, 410, 429, 503].includes(res.status) });
      const html = RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers && res.headers.get && res.headers.get("content-type"), rule);
      const urls = pictureOf(new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html"), res.url || u);
      if (!urls.length) throw new Error("no picture on page " + (i + 1) + " of " + pages.length + " (open it once in the browser to pass the site's check)");
      if (early) early.add(i, urls);
      return urls;
    };
    const got = await ImageChapter.fetchPages(pages, fetchOne, { parallel: 2, gap: PICTURE_GAP_MS, onProgress });
    const out = [];
    for (const u of got.flat()) if (!out.includes(u) && out.length < ImageChapter.MAX_PAGES) out.push(u);
    return out;
  }

  // A comic whose script draws its pictures from a list in the page (rule.scriptPictures), when the rule no longer finds them: the site lists them in another
  // variable or encoding now, or has them on another server. The chapter is opened in a background tab, where its script draws them, and the list found again
  // (BookVisit.relearnPictures, which saves it in the site's rule): { urls: the chapter's pictures, from its tab (else from `html`, the page as the extension
  // was sent it), why: what went wrong when there are none }. `had`: the rule's list as it was. onNote(text): what is going on, for the site's status line.
  const relearn = (url, had) => Promise.resolve(direct && typeof BookVisit !== "undefined" ? BookVisit.relearnPictures(url, had) : ext.runtime.sendMessage({ type: "pictures:relearn", url, had })).catch((e) => ({ ok: false, error: (e && e.message) || String(e) }));
  async function picturesAgain(html, url, had, onNote) {
    if (onNote) onNote("opening the chapter to find its pictures again");
    const r = await relearn(url, had);
    if (!r || !r.ok) return { urls: [], why: (r && r.error) || "the extension did not answer" };
    const bare = (u) => String(u || "").split("#")[0];
    const fromTab = bare(r.url) === bare(url) && Array.isArray(r.urls) ? r.urls : []; // (the tab was this chapter's own)
    const urls = fromTab.length ? fromTab : UserRules.picturesInScript(html, r.scriptPictures, url);
    return { urls, why: urls.length ? "" : "its page lists them in " + r.scriptPictures.name + " now, and the page the extension was sent does not" };
  }
  // What is said when that did not work either: what to do about a site that has changed
  const changed = (sp, why) => "this chapter's pictures are not where the site's rule says (the list " + sp.name + " in the page's script), and opening the chapter did not find them (" + why + "). If the site has changed, run Detect with AI on the book's page again";

  // ---------- a chapter's next pages that the list does not have; chapters the list is missing ----------
  // A rule with parts reads a next page as more of the chapter when its address is the chapter's own with a page number put in (RawSources.partOf). Any
  // rule reads the pages after those with the novel's chapter list (a site that names each page anew: /novel/3434 -> /novel/9xk2; one whose rule does not
  // know it splits chapters): the pages from the next link on that the list does not have are more of this chapter when
  //   - the list numbers this chapter and its next one after the other (2 -> 3; or neither has a number): they lead to the list's next chapter;
  //   - the list skips (3 -> 5): their heading says this chapter's number (3). One whose heading says a number the list skips (4) is a chapter the list is
  //     missing: it is added to the list after this one (the library's addFoundChapter), whatever the rule (missingAfter);
  //   - this is the list's last chapter: their heading says its number.
  // A heading says a number only the way the list's titles say theirs (RawSources.numberForm: "Chapter 4", not a page count "4/5").
  const MAX_UNLISTED = 3; // such pages in one chapter
  const sameAddress = (u, plain) => {
    try {
      const x = new URL(RawSources.canonicalUrl(u) || u);
      x.hash = "";
      if (plain) x.search = ""; // (a list whose addresses have no query: one on a link is only tracking)
      return x.host.replace(/^www\./, "") + x.pathname.replace(/\/$/, "") + x.search;
    } catch (e) {
      return String(u || "");
    }
  };
  // -> { has(url), after, same(u, v), a, b, gap, last, forms, row } for the chapter at `url` in the list [{ url, title }], or null (not in it; numbers that go
  // back; its last chapter, when that says no number)
  function listContext(chapters, url) {
    const plain = !chapters.some((c) => /\?/.test(c.url));
    const all = chapters.map((c) => sameAddress(c.url, plain));
    const i = all.indexOf(sameAddress(url, plain));
    if (i < 0) return null;
    const a = RawSources.numberOf(chapters[i].title);
    const forms = new Set(chapters.slice(i, i + 2).map((c) => RawSources.numberForm(c.title)).filter((f) => f !== null)); // (how the list says its numbers)
    const set = new Set(all);
    const at = { has: (u) => set.has(sameAddress(u, plain)), same: (u, v) => sameAddress(u, plain) === sameAddress(v, plain), plainOf: (u) => sameAddress(u, plain), a, forms, row: chapters[i].url };
    if (i + 1 >= all.length) return a !== null && forms.size ? { ...at, after: "", b: null, gap: false, last: true, beyond: "" } : null;
    const b = RawSources.numberOf(chapters[i + 1].title);
    const gap = a !== null && b !== null && b > a + 1;
    if (!gap && !(a === null && b === null) && !(a !== null && b !== null && b > a)) return null; // (3, 3.5, 4 are one after the other)
    return { ...at, after: chapters[i + 1].url, b, gap, last: false, beyond: all[i + 2] || "" };
  }
  const listsRead = new Map(); // the chapter index's key -> { at, chapters: [{ url, title }] }
  const unlistedMissed = new Map(); // the chapter index's key -> times the pages it lacks led elsewhere (3: no more tries for that novel)
  async function listRows(url) {
    if (typeof LibraryHost === "undefined" || !LibraryHost.call || typeof Chapters === "undefined") return null;
    const key = Chapters.bindingKeyOfChapter("translation:" + url);
    if (!key) return null;
    let got = listsRead.get(key);
    if (!got || Date.now() - got.at > 60 * 1000) {
      const r = await LibraryHost.call("api", ["GET", "/api/chapter-index?key=" + encodeURIComponent(key)]).catch(() => null);
      const ix = r && Array.isArray(r.indexes) ? r.indexes.find((x) => x.key === key) : null;
      got = { at: Date.now(), chapters: ix && Array.isArray(ix.chapters) ? ix.chapters.map((c) => ({ url: c[2], title: c[3] || c[1] })) : [] };
      listsRead.set(key, got);
    }
    return { key, chapters: got.chapters };
  }
  async function listAround(url) {
    const rule = RawSources.ruleFor(url);
    if (!rule || rule.readOwn || rule.fromHtml) return null; // (a rule that reads a chapter itself)
    if (rule.toc && rule.toc.once) return null; // (a list of one upload of each chapter: a next chapter that is not in it is another group's upload of the next one)
    const l = await listRows(url);
    if (!l || (unlistedMissed.get(l.key) || 0) >= 3) return null;
    const ctx = listContext(l.chapters, url);
    return ctx && { ...ctx, key: l.key, missed: () => unlistedMissed.set(l.key, (unlistedMissed.get(l.key) || 0) + 1) };
  }
  // From `from` (the next link of the chapter's last page so far): the pages the list does not have, each read with readPage(doc, url, html) (null: nothing
  // of the chapter on it). -> { pages, next, missing } (missing: { url, title } of a chapter the list skips, which `next` is) or null (not this chapter's)
  async function unlistedPages(from, list, readPage) {
    const pages = [];
    let at = from;
    for (let n = 0; n < MAX_UNLISTED && at && !list.has(at) && RawSources.ruleFor(at); n++) {
      await turn();
      const res = await fetchChapterPage(at);
      const url = res.url || at;
      if (!res.ok || list.has(url)) break;
      const rule = RawSources.ruleFor(url);
      const html = RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers && res.headers.get && res.headers.get("content-type"), rule);
      const doc = new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html");
      const next = RawSources.nextChapter(doc, url);
      if (list.gap || list.last) {
        // (the list skips, or this is its last chapter: each page says which chapter it is)
        const h = RawSources.headingNumber(doc, list.forms);
        if (list.gap && h && h.n > list.a && h.n < list.b) return { pages, next: at, missing: { url: RawSources.canonicalUrl(url) || url, title: h.title } };
        if (!h || h.n !== list.a) return pages.length ? { pages, next: at } : null;
      }
      const read = readPage(doc, url, html);
      if (!read) break;
      pages.push(read);
      if (next && list.after && list.same(next, list.after)) return { pages, next };
      at = next;
    }
    if ((list.gap || list.last) && pages.length) return { pages, next: at };
    if (list.missed && !list.gap && !list.last) list.missed();
    return null;
  }
  // After a chapter is read: its next link, when the list skips a number after it and does not have that page, is a chapter the list is missing if the page's
  // heading says a number in between (and its own next link is not the chapter after the list's next, which would make it that one under another address)
  async function missingAfter(url, nextUrl, found) {
    if (!nextUrl && !found) return;
    const l = await listRows(url).catch(() => null);
    if (!l) return;
    const ctx = listContext(l.chapters, url);
    if (!ctx || !ctx.gap) return;
    let hit = found || null;
    if (!hit) {
      if (ctx.has(nextUrl) || !RawSources.ruleFor(nextUrl) || RawSources.hostOf(nextUrl) !== RawSources.hostOf(url)) return;
      await turn();
      const res = await fetchChapterPage(nextUrl);
      const at = res.url || nextUrl;
      if (!res.ok || ctx.has(at)) return;
      const html = RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers && res.headers.get && res.headers.get("content-type"), RawSources.ruleFor(at));
      const doc = new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html");
      const h = RawSources.headingNumber(doc, ctx.forms);
      if (!h || h.n <= ctx.a || h.n >= ctx.b) return;
      const own = RawSources.nextChapter(doc, at);
      if (own && ctx.beyond && ctx.plainOf(own) === ctx.beyond) return;
      hit = { url: RawSources.canonicalUrl(at) || at, title: h.title };
    }
    const r = await LibraryHost.call("api", ["POST", "/api/chapter-index/found", { key: l.key, after: ctx.row, url: hit.url, title: hit.title }]).catch((e) => ({ error: e.message }));
    listsRead.delete(l.key);
    log("a chapter the list is missing", hit.url, "after", url, r && r.error ? r.error : "added");
  }

  // The text of a chapter, from the response for its first page; follows the "next part" links of sites that split chapters. A chapter that is pictures
  // (the rule says where they are) comes back as { text: "", urls, next } instead (and again(): the pictures found anew, for a list in the page's script whose
  // pictures did not come). onProgress(done, all): a gallery's pages read so far (galleryPictures). onNote(text): what is going on.
  // list: the chapter's place in the novel's chapter list (listAround): the pages after it that the list does not have are more of it (unlistedPages).
  // early: a gallery's pictures fetched beside its pages (earlyPictures).
  async function readChapter(res, address, onProgress, onNote, list, early) {
    const parts = [];
    const illustrations = []; // the addresses of the pictures between the paragraphs (a rule with illustrations), numbered in the text as ImageChapter.mark
    const page = res.url; // the chapter's first page: the Referer its pictures are asked for with
    let next = null; // the next chapter, from the last part's own link
    let pics = null; // a chapter of pictures over more pages (a rule with parts): the pictures of its pages so far
    let missing = null; // a chapter the list is missing, which the next link leads to (unlistedPages)
    let laid = null; // the words laid over the pictures (a rule with words)
    let url = res.url;
    const rule = RawSources.ruleFor(address || url);
    if (!rule) throw new Error("the source is " + (RawSources.hostOf(url) || "unknown") + ", which this extension cannot read yet");
    if (typeof rule.readOwn === "function") {
      // a rule that reads a chapter itself (rule.readOwn(address, the page's text or null, where it came from) -> { text } or { urls }, and next)
      if (!res.ok) throw new Error(said(res));
      const html = res.own ? null : RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers && res.headers.get && res.headers.get("content-type"), rule);
      const read = await rule.readOwn(address || url, html, url);
      if (read && read.urls && read.urls.length) return { text: "", urls: read.urls, next: read.next || null, page };
      if (!read || !read.text) throw new Error("no chapter text or pictures were found");
      return { text: read.text, next: read.next || null, illustrations: [], page };
    }
    for (let n = 0; n < MAX_PARTS; n++) {
      if (!res.ok) throw new Error(said(res));
      const html = RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers && res.headers.get && res.headers.get("content-type"), rule);
      if (rule.fromHtml) { // the text is not in the page's elements (encrypted, built by a script): the rule reads it from the HTML itself
        const read = await rule.fromHtml(html, url);
        if (read && read.urls && read.urls.length) return { text: "", urls: read.urls, next: read.next || null, page: address || page }; // (a comic's, listed in the site's data)
        if (!read || !read.text) throw new Error("no chapter text on the page (is this browser signed in to " + RawSources.hostOf(url) + "? open the chapter there once)");
        return { text: read.text, next: read.next || null };
      }
      if (!parts.length && !pics && isCheckPage(html)) throw new Error(CHECK_SAID + " (open the chapter once in this browser)");
      const doc = new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html");
      // a book of one chapter, a picture on each of its pages: this is the book's page, and its links lead to them
      const gallery = n === 0 && rule.toc && typeof rule.toc.galleryPages === "function" ? rule.toc.galleryPages(doc, url) : [];
      if (gallery.length) {
        if (early) early.begin(gallery.length, page);
        return { text: "", urls: await galleryPictures(gallery, rule, onProgress, onNote, early), next: null, page };
      }
      const scripted = typeof rule.picturesFromHtml === "function";
      // (the words the site lays over its pictures, picture-words.js: none of the chapter is kept when they were not found)
      if (rule.words && !laid) laid = PictureWords.over(rule.words, rule.junkLines);
      const comic = (read) => { if (laid) laid.check(read.urls); return laid ? { ...read, words: laid } : read; };
      if (rule.images || rule.pictures || scripted || !rule.selector) { // a chapter that is pictures: their addresses, in order (savePictures fetches them)
        // the rule's own <img> elements first, else the list in the page's script (rule.scriptPictures, a page whose script draws them), else the list in the page's
        // own data (an Astro page: ImageChapter.urlsFromProps); a rule with neither a text selector nor pictures' selector (only a chapter list saved) reads such a page too
        let urls = rule.images ? ImageChapter.urlsOf(doc, rule.images, url) : [];
        if (res.pictures && res.pictures.length > urls.length) urls = res.pictures.slice(0, ImageChapter.MAX_PAGES); // (read as shown, the page scrolled through)
        let listed = false; // (they are the list in the page's script)
        // (the longer of the two: mangakatana.com's page is sent with one <img> to hold the place, its 28 pictures in the script)
        const inScript = scripted ? rule.picturesFromHtml(html, url) : [];
        if (inScript.length > urls.length) {
          urls = inScript;
          listed = true;
        }
        if (!urls.length) urls = ImageChapter.urlsFromProps(doc, url);
        if (laid) laid.add(html, urls);
        const pageUrl = url;
        const again = listed ? () => picturesAgain(html, pageUrl, rule.scriptPictures, onNote) : undefined;
        // the chapter's last page: then the pages after it that the list does not have, before its next chapter (a site whose pages' addresses say nothing)
        const picturesOn = (d, u, h) => {
          let x = rule.images ? ImageChapter.urlsOf(d, rule.images, u) : [];
          const y = scripted ? rule.picturesFromHtml(h, u) : [];
          if (y.length > x.length) x = y;
          if (!x.length) x = ImageChapter.urlsFromProps(d, u);
          if (laid) laid.add(h, x);
          return x;
        };
        const finish = async (all, d, u, extra) => {
          const nxt = RawSources.nextChapter(d, u);
          if (list && nxt && !list.has(nxt)) {
            const more = await unlistedPages(nxt, list, (d2, u2, h2) => {
              const got = picturesOn(d2, u2, h2).filter((x) => !all.includes(x));
              return got.length ? got : null;
            });
            if (more) return comic({ text: "", urls: [...all, ...more.pages.flat()].slice(0, ImageChapter.MAX_PAGES), next: more.next, page, missing: more.missing });
          }
          return comic({ text: "", urls: all, next: nxt, page, ...extra });
        };
        if (pics) {
          // a later page of the chapter: its pictures after the others, until a page with none new (the last page again) or none at all
          const fresh = urls.filter((u) => !pics.includes(u));
          pics.push(...fresh.slice(0, ImageChapter.MAX_PAGES - pics.length));
          const more = fresh.length && pics.length < ImageChapter.MAX_PAGES ? RawSources.nextPart(doc, url, rule, page) : null;
          if (!more || !RawSources.ruleFor(more)) return finish(pics, doc, url);
          await turn();
          res = await fetchChapterPage(more);
          url = res.url || more;
          if (!res.ok) return comic({ text: "", urls: pics, next: null, page });
          continue;
        }
        const more = urls.length ? RawSources.nextPart(doc, url, rule, page) : null;
        if (more && RawSources.ruleFor(more)) { // (the chapter goes on over more pages: theirs are read too)
          pics = urls.slice();
          await turn();
          res = await fetchChapterPage(more);
          url = res.url || more;
          if (!res.ok) return comic({ text: "", urls: pics, next: RawSources.nextChapter(doc, pageUrl), page });
          continue;
        }
        if (urls.length) return finish(urls, doc, url, { again });
        const locked = typeof rule.locked === "function" ? rule.locked(doc) : ""; // (a chapter the site keeps for its members for now)
        if (locked) throw new Error(locked);
        if (scripted) {
          // the list its rule names is not in the page: the site lists the pictures another way now. Found again in the chapter's own tab
          const found = await picturesAgain(html, url, rule.scriptPictures, onNote);
          if (found.urls.length) {
            if (laid) laid.add(html, found.urls);
            return comic({ text: "", urls: found.urls, next: RawSources.nextChapter(doc, url), page });
          }
          throw new Error(changed(rule.scriptPictures, found.why));
        }
        if ((rule.images || rule.pictures) && !rule.textToo) throw new Error("no pictures on the page (open it once in the browser to pass the site's check)");
      }
      const read = RawSources.readText(doc, rule, url, illustrations.length);
      const text = read.text;
      illustrations.push(...read.urls);
      if (!text) {
        if (!parts.length && picturesIn(doc, rule)) {
          // a text rule's box that holds the chapter's pictures and no text: a comic on a theme novel sites use too (manhwatop.com, the Madara theme's
          // div.reading-content): the pictures in that box are the chapter
          const urls = ImageChapter.urlsOf(doc, String(rule.selector).split(",").map((s) => s.trim() + " img").join(", "), url);
          if (urls.length) return { text: "", urls, next: RawSources.nextChapter(doc, url), page };
          throw new Error("this chapter is pictures: give its site rule the pictures' selector (Site rule…, \"The chapter's pictures\")");
        }
        if (!parts.length && !rule.selector) {
          // a rule with only a chapter list (saved before any chapter was looked at, or one an Import reused): nothing reads a chapter. A comic whose script draws its
          // pictures from a list in the page (it has one, of 3 pictures or more) has that list found in the chapter's own tab and saved in the rule, and goes on
          if (!scripted && typeof UserRules !== "undefined" && UserRules.scriptLists && UserRules.scriptLists(html).length) {
            const found = await picturesAgain(html, url, null, onNote);
            if (found.urls.length) return { text: "", urls: found.urls, next: RawSources.nextChapter(doc, url), page };
            throw new Error("this site's rule has only its chapter list, and opening the chapter found no pictures from a list in its script (" + found.why + "). Run Detect with AI on the book's page again");
          }
          throw new Error("this site's rule has only its chapter list, nothing that reads a chapter's text or pictures: run Detect with AI on the book's page again");
        }
        if (!parts.length) throw new Error("no chapter text on the page (open it once in the browser to pass the site's check)");
        break;
      }
      if (parts.includes(text)) { // (a page seen before under another address: the chapter is all in)
        next = RawSources.nextChapter(doc, url);
        break;
      }
      parts.push(text);
      const part = RawSources.nextPart(doc, url, rule, page);
      if (!part || !RawSources.ruleFor(part)) {
        next = RawSources.nextChapter(doc, url);
        if (list && next && !list.has(next)) {
          // (the pages after it that the chapter list does not have, before its next chapter: a site whose pages' addresses say nothing)
          let at = illustrations.length;
          const more = await unlistedPages(next, list, (d, u) => {
            const r = RawSources.readText(d, rule, u, at);
            if (!r.text || parts.includes(r.text)) return null;
            at += r.urls.length;
            return r;
          });
          if (more) {
            for (const r of more.pages) { parts.push(r.text); illustrations.push(...r.urls); }
            next = more.next;
            missing = more.missing || null;
          }
        }
        break;
      }
      await turn();
      res = await fetchChapterPage(part);
      url = res.url || part;
    }
    if (pics) { // (more pages than MAX_PARTS)
      if (laid) laid.check(pics);
      return { text: "", urls: pics, next: null, page, ...(laid ? { words: laid } : {}) };
    }
    return { text: parts.join("\n"), next, illustrations, page, missing };
  }

  // When a chapter is asked for together with the ones after it, the next one is requested here, as soon as this one has told us where it
  // is. Its title is only a number until it has been read ("Chapter 3: X" -> "Chapter 4").
  function askAhead(next, meta) {
    if (!next || !(meta.ahead > 0)) return;
    const n = /(\d+)/.exec(meta.pageTitle || "");
    const nextMeta = { ...meta, ahead: meta.ahead - 1, pageTitle: n ? (meta.pageTitle || "").replace(/^(\D*)\d+.*$/, "$1" + (Number(n[1]) + 1)) : "" };
    if (Number.isFinite(meta.notes)) nextMeta.notes = Math.max(0, meta.notes - 1); // the notes reach as far as they were asked for
    saveOriginal("translation:" + next + "#original", nextMeta).catch((e) => log("chapter ahead failed", next, e && e.message));
  }

  // A chapter of a site novel, read from the novel's own source site: the site's "Raw" link (/api/serie/go-to-raw) redirects to
  // that chapter on the source site. This extension runs in the browser that is signed in to the site, so it follows the link,
  // keeps the page's original text under "<source chapter key>#original" (what is sent to Gemini; "Show original text" on the site),
  // and translates it with your terms and the novel's site glossary. The result is saved as that source's own chapter, named
  // like the site one so the two line up by chapter number. Only done when someone asks for that source.
  const WTR_KEY = /^translation:https:\/\/wtr-lab\.com\/([a-z-]{2,8})\/novel\/(\d+)\/[^/?#]+\/chapter-(\d+)#original$/;
  // The site's own text of a chapter: the page's reader loads it from /api/reader/get -> content_url, with the site's glossary terms as
  // numbered placeholders ("※0⛬" is terms[0]'s English; WebToEpub's WtrlabParser does the same). Saved under the chapter's own the site
  // address, exactly like a chapter captured while reading on the site. One chapter, only when someone opens it (never ahead).
  const WTR_OWN = "wtr-lab.com";
  async function saveWtrOwn(key, meta) {
    const m = WTR_KEY.exec(key);
    const [, lang, rawId, chapterNo] = m;
    const ownKey = key.replace(/#original$/, "");
    const store = direct ? directAdapter : proxyAdapter;
    inflight.add(key);
    try {
      const existing = await store.getTranslation(ownKey);
      if (existing && existing.translated) return report(key, "done", meta);
      report(key, "queued", meta);
      await turn(0, meta.behind && key);
      report(key, "downloading", meta);
      const lookup = await fetch("https://wtr-lab.com/api/reader/get", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ translate: "ai", language: lang, raw_id: Number(rawId), chapter_no: Number(chapterNo), retry: false, force_retry: false })
      });
      // What the site answered, said as it is: a browser that has never opened the site (a new profile) is often stopped by its bot check
      // (an HTML page, not JSON) until the site is opened in it once.
      const found = await lookup.json().catch(() => null);
      if (!found) throw new Error("The site did not answer as it should (HTTP " + lookup.status + "): open the site once in the browser that has this extension, then try again");
      // (as WebToEpub's WtrlabParser reads them: its bot check, after too many chapters too fast; a chapter the site has not translated)
      if (found.requireTurnstile || Number(found.code) === 1401) throw new Error("The site asks for its Turnstile check (too many chapters too fast): open a chapter on the site in this browser and pass it");
      if (found.code === "CHAPTER_LOCKED") throw new Error("chapter " + chapterNo + " is not AI-translated on the site yet (it answered CHAPTER_LOCKED)");
      if (!lookup.ok || !found.content_url || !/^\/api\//.test(found.content_url)) {
        const why = String(found.error || found.message || (found.data && found.data.message) || "").slice(0, 200);
        throw new Error("The site gave no text for chapter " + chapterNo + (why ? ": " + why : " (HTTP " + lookup.status + ")") + ". If the site was never opened in the browser that has this extension, open it once and try again");
      }
      const res = await fetch("https://wtr-lab.com" + found.content_url, { credentials: "include" });
      const data = (((await res.json()) || {}).data || {}).data;
      if (!res.ok || !data || !Array.isArray(data.body)) throw new Error("The site did not give this chapter's text");
      const terms = (data.glossary_data && data.glossary_data.terms) || [];
      const fill = (line) => {
        let t = String(line);
        terms.forEach((term, i) => { t = t.split("※" + i + "⛬").join(term[0] || "").split("※" + i + "〓").join(term[0] || ""); });
        for (const p of data.patch || []) if (p && p.zh) t = t.split(p.zh).join(" " + (p.en || ""));
        return t.trim();
      };
      let lines = data.body.filter((l) => l !== "[image]").map(fill).filter(Boolean);
      // The site's title is sometimes not one (a copy of the first paragraph): then the chapter has none, and the library's list names it
      const named = fill(data.title || "");
      const hasTitle = /^Chapter\s+\d+/i.test(named) && named.length <= 200;
      const title = hasTitle ? named : "Chapter " + chapterNo;
      while (hasTitle && lines.length && (lines[0] === named || /^Chapter\s+\d+/i.test(lines[0]))) lines = lines.slice(1); // the title is not a paragraph
      if (!lines.length) throw new Error("The site's text for this chapter is empty");
      await store.setTranslation(ownKey, {
        translated: lines.join("\n"),
        suggestions: [],
        savedAt: Date.now(),
        model: "wtr-lab" + (data.model ? " · " + data.model : ""),
        pageTitle: title,
        novelName: meta.novelName
      });
      report(key, "done", meta);
    } catch (e) {
      log("The site chapter failed", key, e && e.message);
      report(key, "failed", meta, e && e.message);
      throw e;
    } finally {
      inflight.delete(key);
    }
  }

  // A site novel's whole chapter list from one request, /api/chapters/<id> (WebToEpub's getChapterUrls reads the same): [[number, English
  // title, address, original title]] in order. Needs only the novel's id; the slug is for the addresses.
  async function wtrChapterList(lang, rawId, slug) {
    await turn();
    const res = await fetch("https://wtr-lab.com/api/chapters/" + rawId, { credentials: "include" });
    if (!res.ok) throw new Error("The site answered HTTP " + res.status);
    const list = (((await res.json().catch(() => null)) || {}).chapters || []).slice(0, 10000);
    const base = "https://wtr-lab.com/" + lang + "/novel/" + rawId + "/" + slug + "/chapter-";
    const chapters = list
      .filter((c) => c && Number.isInteger(c.order) && c.order >= 0 && typeof c.title === "string")
      .map((c) => [c.order, c.title.trim().slice(0, 300), base + c.order, String(c.name || "").trim().slice(0, 300)])
      .sort((a, b) => a[0] - b[0]);
    if (!chapters.length) throw new Error("The site returned no chapters");
    return chapters;
  }

  // The library asked for this novel's chapter list now (a new chapter came out, or the list was never read): it goes to the library
  // as the novel's chapter index, where every device's library reads it. Asked by a person (the novel page's "Refresh chapters", or Next
  // at the end of the known list), never on a timer.
  // (key: a chapter's "...#original" with findNext, or the novel's own address with "#list": the popup's Import to library and Refresh chapters)
  async function refreshWtrList(key, meta) {
    const lang = (/^translation:https:\/\/wtr-lab\.com\/([a-z-]{2,8})\//.exec(key) || [])[1] || "en";
    const [, rawId, slug] = /\/novel\/(\d+)\/([^/?#]+)/.exec(key);
    if (inflight.has(key)) return;
    inflight.add(key);
    try {
      report(key, "downloading", meta);
      const chapters = await wtrChapterList(lang, rawId, slug);
      const record = { key: "wtr-lab:" + rawId, source: "wtr-lab", url: "https://wtr-lab.com/" + lang + "/novel/" + rawId + "/" + slug, chapters };
      const reply = await Promise.resolve(direct ? GlossaryServer.saveChapterIndex(record) : ext.runtime.sendMessage({ type: "chapterindex:save", record }));
      if (!reply || !reply.ok) throw new Error("the library did not take the chapter list" + (reply && reply.error ? " (" + reply.error + ")" : ""));
      report(key, "done", meta);
    } catch (e) {
      log("chapter list failed", key, e && e.message);
      report(key, "failed", meta, e && e.message);
      throw e;
    } finally {
      inflight.delete(key);
    }
  }

  // The source site a site novel's "Raw" link leads to, as the library knows it (the novel's rawHost, kept when its details were read), or "".
  async function rawHostOf(rawId, meta) {
    if (meta && meta.source && meta.source !== WTR_OWN) return meta.source;
    const id = "wtr-lab:" + rawId;
    const novel = await Promise.resolve(direct ? GlossaryServer.getNovel(id) : ext.runtime.sendMessage({ type: "novel:get", id }).then((r) => (r && r.novel) || null)).catch(() => null);
    return (novel && novel.rawHost) || "";
  }

  async function saveWtrSource(key, meta) {
    const m = WTR_KEY.exec(key);
    if (!meta.behind) hurry(key);
    if (!m || inflight.has(key)) return;
    if (meta.findNext) return refreshWtrList(key, meta); // for a site chapter, "find the next chapter" is: read the novel's list again
    if (meta.source === WTR_OWN) return saveWtrOwn(key, meta);
    const [, lang, rawId, chapterNo] = m;
    const store = direct ? directAdapter : proxyAdapter;
    // Into another language than English the result is a version of the site chapter itself ("<its key>#lang=<code>"), listed with it: the source site's own
    // copy is another book's chapter, which the site chapter's page would not find. (English keeps being the source's own copy.) The text is the source's
    // original, translated with the novel's glossary; when the source cannot be read, the chapter's own English text is translated instead.
    const target = await langOf(meta);
    const ownKey = key.replace(/#original$/, "");
    const ownUrl = target !== "en" ? ownKey.replace(/^translation:/, "") : undefined;
    inflight.add(key);
    try {
      if (ownUrl && !meta.force && !meta.retranslate) {
        const have = await store.getTranslation(withLang(ownKey, target));
        if (have && have.translated) return report(key, "done", meta);
      }
      report(key, "queued", meta);
      await turn(0, meta.behind && key);
      report(key, "downloading", meta);
      const lookup = await fetch("https://wtr-lab.com/api/reader/get", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ translate: "ai", language: lang, raw_id: Number(rawId), chapter_no: Number(chapterNo), retry: false, force_retry: false })
      });
      const chapter = ((await lookup.json()) || {}).chapter;
      if (!lookup.ok || !chapter || !Number.isInteger(chapter.id)) throw new Error("The site did not give this chapter's id");
      // follows the redirect; the browser refuses (a bare "Failed to fetch") when it leads to a site this extension has no permission for
      const rawLink = "https://wtr-lab.com/api/serie/go-to-raw?id=" + chapter.id;
      let res = await fetchSite(rawLink, { credentials: "include" }).catch(async (e) => {
        // (a bare "Failed to fetch" is usually the browser refusing the redirect to a site this extension may not read yet: when the novel's source site is known and not
        // allowed, that is said, and noted for the popup's Allow, rather than a bot check that was never the trouble)
        const host = await rawHostOf(rawId, meta);
        if (host && typeof SiteAccess !== "undefined") await SiteAccess.guard("https://" + host + "/");
        throw new Error("could not follow the site's Raw link" + (e && e.message ? " (" + e.message + ")" : "") + ". The site it leads to may be showing a Cloudflare check, may not be supported, or did not answer. Open " + rawLink + " once in this browser (it passes the check), then try again");
      });
      // a novel of a site that cannot be read but has a mirror (fanqienovel -> tomatomtl.com): the mirror's page for the same chapter
      const mirror = await RawSources.mirrorUrl(res);
      if (mirror) {
        await turn();
        res = await fetchSite(mirror, { credentials: "include" });
      }
      const sourceUrl = mirror || res.url;
      // no site named (the novel's source is not known yet): whichever site the Raw link leads to, if it can be read
      if (meta.source ? RawSources.hostOf(sourceUrl) !== meta.source : !RawSources.ruleFor(sourceUrl)) throw new Error("this chapter's source is " + (RawSources.hostOf(sourceUrl) || "unknown") + (meta.source ? ", not " + meta.source : ", which this extension cannot read"));
      const sourceKey = "translation:" + sourceUrl;
      // already translated from that source: nothing to do
      const existing = ownUrl ? null : await store.getTranslation(sourceKey);
      if (existing && existing.translated && existing.model !== "original") return report(key, "done", meta, undefined, sourceUrl);
      let raw = await store.getTranslation(sourceKey + "#original");
      if (!raw || !raw.translated) {
        const read = textAddress(sourceUrl) ? await readChapter(await fetchChapter(sourceUrl), sourceUrl) : await readChapter(res);
        if (read.urls) throw new Error("this source's chapters are pictures, which are not read from a site novel's Raw link yet");
        if (read.illustrations && read.illustrations.length) await savePictures(sourceKey + "#original", read.illustrations, meta, read.page).catch((e) => log("the chapter's pictures not kept", sourceKey, e && e.message));
        raw = { translated: read.text, suggestions: [], savedAt: Date.now(), model: "original", pageTitle: meta.pageTitle, novelName: meta.novelName, next: read.next || undefined };
        await store.setTranslation(sourceKey + "#original", raw);
      } else if (res.body && res.body.cancel) {
        res.body.cancel().catch(() => {});
      }
      // the new source's chapters use the novel's site glossary, as if you had pressed "Use here" for it
      const bind = direct ? OriginalTranslate.bindSource(sourceUrl, rawId) : ext.runtime.sendMessage({ type: "wtr:bindsource", url: sourceUrl, rawId });
      Promise.resolve(bind).catch((e) => log("could not bind the glossary", e && e.message));
      queueTranslation(key, sourceUrl, raw.translated, { ...meta, next: raw.next, lang: target, ...(ownUrl ? { saveUrl: ownUrl } : {}) });
      askAhead(raw.next, meta);
    } catch (e) {
      // (into another language, with the source out of reach: its bot check, no chapter there: the site's own English text of the chapter is translated)
      if (ownUrl) {
        const english = await store.getTranslation(ownKey).catch(() => null);
        if (english && english.translated) {
          log("source chapter not read, translating the chapter's English instead", key, e && e.message);
          queueTranslation(key, ownUrl, english.translated, { ...meta, lang: target, saveUrl: ownUrl, english: true, next: undefined });
          return;
        }
      }
      log("source chapter failed", key, e && e.message);
      report(key, "failed", meta, e && e.message);
      throw e; // the core tells the device that asked
    } finally {
      inflight.delete(key);
    }
  }

  // Translating goes through the background script (Gemini, your terms, the novel's bound glossaries), one chapter at a time in the
  // order they were asked for. The result is saved as the chapter's normal translation, which then syncs like any other.
  // (a chapter in another language than English is its own entry, "<chapter key>#lang=<code>": a version of the same chapter, translated apart)
  const translating = new Set();
  let lastTranslation = Promise.resolve();
  const withLang = (key, lang) => key + (lang && lang !== "en" ? "#lang=" + lang : "");
  // The language a chapter asked for is translated into: the one the request says, else the library's
  async function langOf(meta) {
    if (meta && meta.lang) return meta.lang;
    try {
      return direct ? await GlossaryServer.targetLanguage() : ((await ext.runtime.sendMessage({ type: "target:language" })) || {}).lang || "en";
    } catch (e) {
      return "en";
    }
  }
  function queueTranslation(key, url, text, meta) {
    const tk = withLang(meta.saveUrl || url, meta.lang);
    if (translating.has(tk)) return;
    translating.add(tk);
    const job = { url, text, pageTitle: meta.pageTitle, novelName: meta.novelName, next: meta.next, force: !!meta.force, retranslate: !!meta.retranslate, ...(meta.lang ? { lang: meta.lang } : {}), ...(meta.saveUrl ? { saveUrl: meta.saveUrl } : {}), ...(meta.english ? { english: true } : {}), ...(Number.isFinite(meta.notes) ? { notes: meta.notes } : {}), ...(meta.custom ? { custom: meta.custom } : {}), ...(meta.watched ? { watched: true } : {}) };
    report(key, "translate-queued", meta);
    lastTranslation = lastTranslation
      .then(() => {
        report(key, "translating", meta);
        return direct ? OriginalTranslate.run(job) : ext.runtime.sendMessage({ type: "original:translate", job });
      })
      .then((r) => {
        if (r && r.error) { log("translation failed", url, r.error); report(key, "failed", meta, r.error); if (meta.watched) untranslated.set(key, { error: String(r.error), stop: !!r.stop }); }
        else { report(key, "done", meta, undefined, meta.saveUrl ? undefined : url); untranslated.delete(key); }
      })
      .catch((e) => { log("translation failed", url, e && e.message); report(key, "failed", meta, e && e.message); if (meta.watched) untranslated.set(key, { error: String((e && e.message) || e) }); })
      .finally(() => translating.delete(tk));
  }
  // Gemini's notes on terms, alone, for a chapter that is already English ("<chapter key>#notes", from the library's reader): taken in the same line
  // as the translations, so a novel's notes are made in the order its chapters were asked for.
  async function queueNotes(key, meta) {
    const url = key.replace(/^translation:/, "").replace(/#notes$/, "");
    if (translating.has(key)) return;
    const store = direct ? directAdapter : proxyAdapter;
    const entry = await store.getTranslation("translation:" + url);
    if (!entry || !entry.translated || entry.model === "original") throw new Error("this chapter's English text is not on this device");
    translating.add(key);
    const job = { url, title: entry.pageTitle || meta.pageTitle, text: typeof ImageChapter !== "undefined" ? ImageChapter.stripIllustrations(entry.translated) : entry.translated, novelName: meta.novelName || entry.novelName, ...(Number.isFinite(meta.notes) ? { notes: meta.notes } : {}), force: !!meta.force, ...(meta.custom ? { custom: meta.custom } : {}) };
    report(key, "notes-queued", meta);
    lastTranslation = lastTranslation
      .then(() => {
        report(key, "writing-notes", meta);
        return direct ? TermNotes.notesOnly(job) : ext.runtime.sendMessage({ type: "original:notes", job });
      })
      .then((r) => {
        if (r && r.error) { log("notes failed", url, r.error); report(key, "failed", meta, r.error); }
        else report(key, "done", meta, undefined, undefined, r && r.skipped ? r.skipped : r && r.saved ? r.saved + " notes" : "no change");
      })
      .catch((e) => { log("notes failed", url, e && e.message); report(key, "failed", meta, e && e.message); })
      .finally(() => translating.delete(key));
    // the chapters after it too, as far as asked (the popup's "Gemini notes" for the next ones): those of them translated here
    if (meta.ahead > 0 && entry.next) queueNotes("translation:" + entry.next + "#notes", { ...meta, ahead: meta.ahead - 1, pageTitle: "" }).catch((e) => log("notes ahead stopped", entry.next, e && e.message));
  }

  // Lets the device that asked (the site) show what the extension is doing with each chapter.
  // `url`: where the finished chapter is saved, when that is not the key (a site chapter read from its source site), so the asker can open it
  // `note`: a few words on how far along it is ("list page 12 of 80"), shown next to the state
  const report = (key, state, meta, error, url, note) => core.announceRaw(key, state, { pageTitle: meta && meta.pageTitle, error, url, note });

  // Lists the library said to stop reading (its "Stop" button, while a list that runs over many pages is being read): the reader looks here before
  // each page, and ends with "stopped". What it has read by then is kept, like a list that failed part way.
  const stopped = new Set();
  const STOPPED = "stopped";

  // The library asked for a source site's chapter list now ("<a chapter's address>#list"): read the list page once, number the chapters by their
  // place in it, and hand it over like the first look of a watch does (titles in English, saved as the novel's chapter list, nothing announced
  // as new). Asked by a person (opening a novel with no list yet, or "Refresh chapters"), never on a timer.
  async function refreshSourceList(key, meta) {
    const chapterUrl = key.replace(/^translation:/, "").replace(/#list$/, "");
    const toc = RawSources.tocFor(chapterUrl);
    if (!toc) throw new Error((RawSources.hostOf(chapterUrl) || "that site") + " has no chapter list reader in this extension");
    if (inflight.has(key)) {
      stopped.delete(key); // asked for again while it is being read: a stop that has not been acted on yet is taken back
      return;
    }
    inflight.add(key);
    let saving = Promise.resolve(); // the saves of the list so far, one after the other
    try {
      report(key, "downloading", meta, undefined, undefined, "reading the list");
      const watch = { source: RawSources.hostOf(chapterUrl), novel: "", known: 0 }; // known 0: a baseline, so nothing is announced
      const apply = (f) => Promise.resolve(direct ? Watcher.apply(watchDeps, watch, f, Date.now()) : ext.runtime.sendMessage({ type: "list:apply", watch, found: f }));
      // A list over many pages is saved as it grows (with the site's own titles, every couple of seconds, without holding up the next page), so the
      // library shows chapters while it is still being read; and when it fails part way, what was read is kept (see the catch below).
      let savedAt = 0;
      let savedCount = 0;
      const chapters = await readList(toc, chapterUrl, async (p) => {
        report(key, "downloading", meta, undefined, undefined, "list page " + p.done + " of " + p.total + " · " + p.count + " chapters" + (p.wait ? " · the site asked to wait, " + p.wait + "s" : "") + (p.check ? " · the site is checking the browser: a tab of the site opened (tick its box if it asks)" : ""));
        if (p.wait || p.check || p.done >= p.total || Date.now() - savedAt < LIST_SAVE_MS) return;
        const part = p.partial();
        if (part.length <= savedCount) return; // (a newest-first list has nothing to show until its second page is in)
        savedAt = Date.now();
        savedCount = part.length;
        const found = { kind: "toc", asked: chapterUrl, tocUrl: part.tocUrl || chapterUrl, chapters: part.map((c) => [c.num, c.title, c.url]), quick: true };
        saving = saving.then(() => apply(found)).then((reply) => { if (reply && reply.error) log("partial chapter list not saved", chapterUrl, reply.error); }, () => {});
      }, () => stopped.has(key));
      await saving; // (so a partial list can never land after the whole one)
      // (a rule the person made on a page that a script fills in: the list was on the page they saw, not on the page the site sends)
      if (!chapters.length) throw new Error("the chapter list page had no chapters" + (toc.rule.user && !toc.rule.toc.data ? " (if a script fills in this site's pages, run Detect with AI on the novel's page again)" : ""));
      const found = { kind: "toc", asked: chapterUrl, tocUrl: chapters.tocUrl, chapters: chapters.map((c) => [c.num, c.title, c.url]) };
      // first with the site's own titles, so the list is in the library at once; then again with the titles translated (minutes for a long list)
      const reply = await apply({ ...found, quick: true });
      if (reply && reply.error) throw new Error(reply.error);
      report(key, "done", meta);
      apply(found).then((r) => { if (r && r.error) log("chapter list titles not translated", chapterUrl, r.error); }, (e) => log("chapter list titles not translated", chapterUrl, e && e.message));
    } catch (e) {
      log("chapter list failed", key, e && e.message);
      let message = e && e.message;
      await saving;
      if (e && e.partial && e.partial.length) {
        // what was read before it failed is still the start of the list: keep it, so the library shows it
        const watch = { source: RawSources.hostOf(chapterUrl), novel: "", known: 0 };
        const found = { kind: "toc", asked: chapterUrl, tocUrl: e.partial.tocUrl || chapterUrl, chapters: e.partial.map((c) => [c.num, c.title, c.url]), quick: true };
        const saved = await Promise.resolve(direct ? Watcher.apply(watchDeps, watch, found, Date.now()) : ext.runtime.sendMessage({ type: "list:apply", watch, found })).catch(() => null);
        if (saved && !saved.error) message += " (the " + e.partial.length + " chapters read so far are in the library; refresh again to read the rest)";
      }
      report(key, "failed", meta, message);
      throw e;
    } finally {
      inflight.delete(key);
      stopped.delete(key);
    }
  }

  // ---------- a novel's details and cover, read again ----------
  // The library asked for a book's details now ("<the book's address>#details"): its page is read again, the way the recording script does when you open
  // it, and the result is kept as the novel's record in the library (title, author, cover, synopsis, genres; titles in English). A person
  // asks by pressing "Refresh details" on the novel's page.

  // The titles and the synopsis in English (one batch, as the library's setting says: translateByMode; what cannot be translated stays as it is).
  async function englishOf(texts) {
    const usable = (r) => r && Array.isArray(r.texts) && r.texts.length === texts.length;
    const reply = await (direct && typeof translateByMode === "function" ? translateByMode(texts, "book").then((t) => ({ texts: t }), () => null) : ext.runtime.sendMessage({ type: "translateBook", texts }).catch(() => null));
    const out = (usable(reply) ? reply.texts : texts).slice();
    // the title as the popup and Import to library name it (each title translated once and kept: gemini.js titlesOnce), not the details' own translation of it
    const named = await (direct && typeof translateByMode === "function" ? translateByMode([texts[0]], "titles")
      : ext.runtime.sendMessage({ type: "translateTitles", texts: [texts[0]] }).then((r) => r && r.texts)).catch(() => null);
    if (Array.isArray(named) && named[0] && named[0] !== texts[0]) out[0] = named[0];
    return out;
  }

  // A book on a source site, from its page: the page's standard metadata completed through the site's selectors (the built-in ones fill what it
  // leaves empty, the person's own picks win), or the selectors alone for a page with no metadata.
  // edits: { title, author, cover, synopsis } typed over what the page says (Import › From a link), put in before the book is translated and kept
  async function sourceDetails(url, look, edits) { // (look: only a look, for Import › From a link: no visit, nothing translated)
    if (typeof BookCapture === "undefined") throw new Error("this extension build cannot read book pages");
    // (a site with only book parts saved for it, from "Detect with AI" on its book's page, has no chapter rule but is read for its details all the same)
    const rule = RawSources.ruleFor(url);
    const hasBook = typeof UserRules !== "undefined" && !!UserRules.bookAt(UserRules.current(), url);
    const any = !!look || !!edits; // (Import › From a link: whatever page the person gives, a rule or not; its title is enough)
    // what the window shows of a book the engine's own reading has nothing of (its page refused, or its details drawn by its script)
    const typedBook = () => (edits && edits.title ? { id: BookCapture.bookIdOf(url), source: RawSources.hostOf(url), url: url.split("#")[0], rawTitle: "", authorRaw: "", category: "", status: "", cover: "", listUrl: url.split("#")[0], synopsis: [] } : null);
    let book = null;
    if (!rule && !hasBook && !any) throw new Error((RawSources.hostOf(url) || "that site") + " is not a site this extension reads (add a rule for it from its popup first)");
    await turn(look ? 1 : 0); // (a look is one request someone is waiting for: no pause of its own, after whatever is already asked)
    let res = null;
    const inTab = rule && rule.toc && rule.toc.shown; // (a site whose book pages are read as their tab shows them)
    try {
      res = inTab ? await shownPage(url, { list: inTab.list }) : await fetch(url, { credentials: "include" });
      if (inTab && !res.ok) res = null;
    } catch (e) {
      res = null; // (a bare network failure: the site may refuse requests that are not a page visit)
    }
    if (look && (!res || res.status === 403 || res.status === 429 || res.status === 503)) throw new Error(res ? "the site answered HTTP " + res.status + " (Import opens the page to read it)" : "the site could not be reached");
    if (!res || res.status === 403 || res.status === 429 || res.status === 503) {
      // A site that refuses the extension's own request (a bot check answers 403) still answers the browser's: the page is opened in a background tab and the
      // recording script records the book there, then the tab is closed. The record, and the cover copy, are made by that script.
      log("details: the site refused the request, visiting the page instead", url, res && res.status);
      const reply = await Promise.resolve(direct && typeof BookVisit !== "undefined" ? BookVisit.visit(url).then((r) => r, (e) => ({ error: e.message })) : ext.runtime.sendMessage({ type: "book:visit", url }));
      if (reply && reply.ok) return { recorded: true, cover: reply.cover || null };
      book = typedBook();
      if (!book) throw new Error((res ? "the site answered HTTP " + res.status : "the site could not be reached") + "; opening the page instead did not work either" + (reply && reply.error ? " (" + reply.error + ")" : ""));
    }
    const edited = async () => {
      if (edits) {
        if (edits.title) book.rawTitle = edits.title;
        if (edits.author) book.authorRaw = edits.author;
        if (edits.cover) book.cover = edits.cover;
        if (typeof edits.synopsis === "string") book.synopsis = edits.synopsis.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
      }
      return BookCapture.toNovelInfo(book, look ? null : await englishOf(BookCapture.textsOf(book)));
    };
    if (book) return edited();
    if (!res.ok) throw new Error("the site answered HTTP " + res.status);
    const html = RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers && res.headers.get && res.headers.get("content-type"), rule);
    const at = res.url || url;
    const doc = new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html");
    const host = RawSources.hostOf(at);
    const base = RawSources.rawRule(host);
    const builtin = (base && base.book) || null;
    const mine = typeof UserRules !== "undefined" ? UserRules.bookAt(UserRules.current(), at) : null;
    const together = { selector: (mine && mine.selector) || (rule && rule.selector), book: { ...(builtin || {}), ...((mine && mine.book) || {}) }, fallback: builtin };
    book = BookCapture.fillGaps(BookCapture.readBook(doc, at, html), doc, at, builtin, mine && mine.book) || BookCapture.readBookByRule(doc, at, together, { asBook: any, titleOnly: any })
      || (any ? BookCapture.pageBook(doc, at) : null) || typedBook();
    if (!book) throw new Error(any ? "this page has no title" : "this page does not look like a book's page (it needs a title and an author, a cover or a synopsis)");
    const info = await edited();
    if (look && info) Object.assign(info, { guessed: !!book.guessed, page: { asked: url, url: at, html } }); // (a look's page is read for the chapter list too, not fetched again: readLink)
    return info;
  }

  // A site novel, from the page data the site itself serves (the build id is in the novel's page, the data file is named from it).
  async function wtrDetails(url) {
    const found = typeof WtrTerms !== "undefined" ? WtrTerms.parseWtrUrl(url) : null;
    if (!found || !found.slug) throw new Error("that is not the address of a site novel");
    const lang = new URL(url).pathname.split("/")[1] || "en";
    const site = "https://wtr-lab.com/" + lang;
    await turn();
    const page = await fetch(site + "/novel/" + found.rawId + "/" + found.slug, { credentials: "include" });
    if (!page.ok) throw new Error("The site answered HTTP " + page.status);
    const build = /"buildId":"([^"]+)"/.exec(await page.text());
    if (!build) throw new Error("The site's page did not name its data (it may have changed)");
    await turn();
    const res = await fetch("https://wtr-lab.com/_next/data/" + build[1] + "/" + lang + "/novel/" + found.rawId + "/" + found.slug + ".json?locale=" + lang + "&raw_id=" + found.rawId + "&serie_slug=" + found.slug, { credentials: "include" });
    if (!res.ok) throw new Error("The site's data answered HTTP " + res.status);
    const novel = WtrTerms.toNovelInfo(await res.json(), found.rawId, found.slug, site);
    if (!novel) throw new Error("The site's data had no novel in it");
    // The site the site's "Raw" link leads to is named in the same data; chapter 1's address needs a lookup, and what the record already knows is kept if it fails
    const lookup = await Promise.resolve(direct ? OriginalTranslate.rawSourceOf(found.rawId, lang, novel.rawSlug) : ext.runtime.sendMessage({ type: "wtr:rawhost", rawId: found.rawId, lang, slug: novel.rawSlug })).catch(() => null);
    const before = await Promise.resolve(direct ? GlossaryServer.getNovel(novel.id) : ext.runtime.sendMessage({ type: "novel:get", id: novel.id }).then((r) => (r && r.novel) || null)).catch(() => null);
    delete novel.rawSlug;
    novel.rawHost = (lookup && lookup.host) || (before && before.rawHost) || undefined;
    novel.rawFirst = (lookup && lookup.first) || (before && before.rawFirst) || undefined;
    return novel;
  }

  async function refreshBookDetails(key, meta, edits) {
    const url = key.replace(/^translation:/, "").replace(/#details$/, "");
    if (inflight.has(key)) return;
    inflight.add(key);
    try {
      report(key, "downloading", meta, undefined, undefined, "reading the book's page");
      const info = RawSources.hostOf(url) === "wtr-lab.com" ? await wtrDetails(url) : await sourceDetails(url, false, edits);
      // what became of the cover, said with "done": a copy is kept in your library, whatever the setting says, since
      // the details were asked for now; a site that refuses the download leaves the cover as its address, and says why
      const coverNote = (c) => (!c ? "" : c.ok ? "cover copied" : "cover not copied: " + String(c.error || "it could not be had").slice(0, 80));
      if (info.recorded) { // the page was visited, and the recording script kept the record (and the cover's copy) itself
        report(key, "done", meta, undefined, undefined, coverNote(info.cover));
        return info;
      }
      const saved = await Promise.resolve(direct ? GlossaryServer.saveNovel(info) : ext.runtime.sendMessage({ type: "novel:save", info }));
      if (!saved || !saved.ok) throw new Error("the library did not take the details" + (saved && saved.error ? " (" + saved.error + ")" : ""));
      let copied = null;
      if (info.cover) {
        copied = await Promise.resolve(direct ? GlossaryServer.copyCover(info.id, info.cover, null, { force: true }) : ext.runtime.sendMessage({ type: "cover:copy", id: info.id, url: info.cover, force: true })).catch((e) => ({ ok: false, error: e.message }));
        if (copied && !copied.ok) log("cover not copied", info.id, copied.error);
      }
      report(key, "done", meta, undefined, undefined, coverNote(copied));
      return info;
    } catch (e) {
      log("book details failed", key, e && e.message);
      report(key, "failed", meta, e && e.message);
      throw e;
    } finally {
      inflight.delete(key);
    }
  }

  // ---------- a book from a link (the library site's Import › From a link) ----------
  // readLink: what the link's page is, with nothing kept: whose rule reads its site (built in, or the person's), the book as its page says it (title, author,
  // cover, synopsis: not translated; guessed: by its heading alone) and how many chapters its list has, read the rule's way. A site with no rule is read for its
  // details, with no list. addLink: the
  // book kept, as Import to library keeps one: its record (Refresh details, which opens the page when the site refuses the request) and its chapter list
  // (Refresh chapters).
  const linkOf = (raw) => {
    let u;
    try { u = new URL(String(raw || "").trim()); } catch (e) { throw new Error("that is not a link"); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("that is not a link to a page");
    u.hash = "";
    return u.href;
  };
  const ruleOfLink = (url) => {
    const rule = RawSources.ruleFor(url);
    const book = typeof UserRules !== "undefined" && !!UserRules.bookAt(UserRules.current(), url);
    return rule ? (rule.user ? "yours" : "built-in") : book ? "yours" : null;
  };
  // -> { url, host, rule, book: { title, author, cover, synopsis, id, listUrl } | null, chapters, first, last, bookError, listError } (needsAccess: the site to
  // allow; wtr: a novel of the translation site: its id, which the site opens itself)
  async function readLink(raw) {
    const url = linkOf(raw);
    const host = RawSources.hostOf(url);
    if (host === "wtr-lab.com") {
      const w = typeof WtrTerms !== "undefined" ? WtrTerms.parseWtrUrl(url) : null;
      return { url, host, wtr: w && w.rawId ? String(w.rawId) : "", slug: (w && w.slug) || "" };
    }
    const out = { url, host, rule: ruleOfLink(url), book: null, chapters: 0, first: "", last: "", bookError: "", listError: "" };
    if (typeof SiteAccess !== "undefined") {
      try {
        await SiteAccess.guard(url);
      } catch (e) {
        if (e && e.needsAccess) return { ...out, needsAccess: e.needsAccess };
        throw e;
      }
    }
    const info = await sourceDetails(url, true).catch((e) => ({ error: (e && e.message) || String(e) }));
    if (info.error) out.bookError = info.error;
    else out.book = { title: info.title || "", author: info.author || "", cover: info.cover || "", synopsis: String(info.synopsis || "").slice(0, 3000), id: info.id || "", listUrl: info.listUrl || "", guessed: !!info.guessed };
    const listUrl = (out.book && out.book.listUrl) || url;
    const toc = RawSources.tocFor(listUrl);
    if (!toc) return { ...out, listError: "no chapter list rule" };
    // The chapter list is read after this answers (the details come up at once): linkList says how far it is, with the chapters read so far
    for (const [u, j] of linkLists) if (j.finished && Date.now() - j.at > 10 * 60 * 1000) linkLists.delete(u);
    const job = { at: Date.now(), done: 0, total: 1, count: 0, wait: 0, rows: null, partial: null, error: "", finished: false };
    linkLists.set(url, job);
    const rowsOf = (list) => list.map((c) => [String(c.title || "").slice(0, 300), c.url]);
    readList(toc, listUrl, (s) => {
      Object.assign(job, { done: s.done || 0, total: s.total || 1, count: s.count || 0, wait: s.wait || 0, partial: s.partial || job.partial });
    }, () => linkLists.get(url) !== job, info.page).then(
      (list) => { job.rows = rowsOf(list); job.done = job.total; },
      (e) => { job.error = String((e && e.message) || e); if (e && e.partial) job.rows = rowsOf(e.partial); }
    ).finally(() => { job.finished = true; job.at = Date.now(); });
    return { ...out, listing: true };
  }
  // -> { finished, done, total (the list's pages), count, wait (seconds the site asked to wait), rows ([[title, url]], in reading order: when there are more than
  // since, or the list is read), error }
  const linkLists = new Map(); // the link's address -> its chapter list being read (readLink)
  function linkList(raw, since) {
    const job = linkLists.get(linkOf(raw));
    if (!job) return { finished: true, error: "the list is not being read" };
    let rows = job.rows;
    if (!rows && job.partial && job.count > (Number(since) || 0)) {
      try { rows = job.partial().map((c) => [String(c.title || "").slice(0, 300), c.url]); } catch (e) { rows = null; }
    }
    return { finished: job.finished, done: job.done, total: job.total, count: job.rows ? job.rows.length : job.count, wait: job.wait, rows, error: job.error };
  }
  // -> { title, bookId, listKey, chapters, listError } (the novel's page on the site: Chapters.numIdOf(listKey || "record:" + bookId))
  // edits: { title, author, cover, synopsis } typed in the window over what the page said (kept: translated as the page's own would be)
  async function addLink(raw, title, edits) {
    const url = linkOf(raw);
    const info = (await refreshBookDetails("translation:" + url + "#details", { novelName: title }, edits || {})) || {};
    if (info.recorded && edits && Object.keys(edits).length) await keepEdits(BookCapture.bookIdOf(url), edits).catch((e) => log("edits not kept", e && e.message));
    const name = info.title || title;
    const listUrl = info.listUrl || url;
    let listError = "";
    if (RawSources.tocFor(listUrl)) await refreshSourceList("translation:" + listUrl + "#list", { novelName: name }).catch((e) => { listError = (e && e.message) || String(e); });
    else listError = "no chapter list rule";
    const got = await LibraryHost.call("api", ["GET", "/api/chapter-index?url=" + encodeURIComponent(listUrl)]).catch(() => null);
    const index = got && Array.isArray(got.indexes) ? got.indexes[0] : null;
    return { title: name, bookId: info.id || BookCapture.bookIdOf(url), listKey: (index && index.key) || "", chapters: index && Array.isArray(index.chapters) ? index.chapters.length : 0, listError };
  }

  // ---------- a chapter for an EPUB alone (the window's Download EPUB with "EPUB only" on): read as saveOriginal reads one, and kept nowhere ----------
  // Asked again and again until it is finished (each answer within LOOSE_WAIT_MS, or as soon as there is news): { finished: false, note } · { finished, text, pictures (how
  // many: linkPicture), comic } · { finished, error } (asked for after that, it is tried again). The last few read stay in memory for their pictures to be taken.
  const LOOSE_WAIT_MS = 2000;
  const loose = new Map(); // the chapter's address -> { finished, note, error, text, pages, comic, news: [resolve] }
  // its place in the list the window read (listAround is for a novel of the library)
  function linkAround(url) {
    const rule = RawSources.ruleFor(url);
    if (!rule || rule.readOwn || rule.fromHtml) return null;
    for (const [book, job] of linkLists) {
      if (!job.rows || !job.rows.some((r) => r[1] === url)) continue;
      const key = "link:" + book;
      if ((unlistedMissed.get(key) || 0) >= 3) return null;
      const ctx = listContext(job.rows.map((r) => ({ title: r[0], url: r[1] })), url);
      return ctx && { ...ctx, key, missed: () => unlistedMissed.set(key, (unlistedMissed.get(key) || 0) + 1) };
    }
    return null;
  }
  async function readLoose(url, note) {
    if (!RawSources.ruleFor(url)) throw new Error("this extension cannot download from " + (RawSources.hostOf(url) || "that address"));
    const key = "translation:" + url + "#original";
    // (a chapter the library has already, as its site has it: not asked for again)
    const have = await (direct ? directAdapter : proxyAdapter).getTranslation(key).catch(() => null);
    if (have && have.translated && (have.model === "original" || have.model === "images")) {
      const comic = have.model === "images";
      const n = pictures && (comic || /\u27e6image:\d+\u27e7/.test(have.translated)) ? ((await pictures.info(key).catch(() => null)) || { pages: 0 }).pages : 0;
      const pages = [];
      for (let i = 0; i < n; i++) pages.push(await lettered(await pictures.page(key, i)));
      if (comic ? n && pages.every(Boolean) : true) return { text: comic ? "" : have.translated, pages: pages.every(Boolean) ? pages : [], comic };
    }
    await turn();
    const early = earlyPictures(key, false);
    try {
      const read = await readChapter(await fetchChapter(url), url, (done, all) => note("pages " + done + " of " + all), note, linkAround(url), early).catch((e) => { early.stop(); throw e; });
      if (read.urls) return { text: "", pages: await comicPictures(read, (urls) => getPictures(key, urls, read.page, note, early, undefined, read.words).then((all) => letteredAll(all, note))), comic: true };
      return await looseText(read, key, url, note);
    } finally {
      early.release();
    }
  }
  // (a book has the pictures alone: the words its site lays over them are lettered on)
  async function letteredAll(all, note) {
    const out = [];
    for (const page of all) {
      if (page.words) note("lettering picture " + (out.length + 1) + " of " + all.length);
      out.push(await lettered(page));
    }
    return out;
  }
  async function looseText(read, key, url, note) {
    // (the pictures between a text chapter's paragraphs: the text goes on without them when they don't come)
    const pages = read.illustrations && read.illustrations.length ? await getPictures(key, read.illustrations, read.page, note).catch((e) => { log("the chapter's pictures not fetched", url, e && e.message); return []; }) : [];
    return { text: read.text, pages, comic: false };
  }
  async function linkChapter(raw) {
    const url = linkOf(raw);
    let job = loose.get(url);
    if (!job) {
      job = { finished: false, note: "", error: "", text: "", pages: [], comic: false, news: [] };
      const tell = () => job.news.splice(0).forEach((f) => f());
      loose.set(url, job);
      for (const [u, j] of loose) if (loose.size > 4 && j.finished) loose.delete(u);
      readLoose(url, (text) => { job.note = text; tell(); })
        .then((r) => Object.assign(job, r), (e) => { job.error = String((e && e.message) || e); })
        .finally(() => { job.finished = true; tell(); });
    }
    if (!job.finished) await new Promise((r) => { job.news.push(r); setTimeout(r, LOOSE_WAIT_MS); });
    if (!job.finished) return { finished: false, note: job.note };
    if (job.error) { loose.delete(url); return { finished: true, error: job.error }; }
    return { finished: true, text: job.text, pictures: job.pages.length, comic: job.comic };
  }
  function linkPicture(raw, i) {
    const job = loose.get(linkOf(raw));
    const page = job && job.pages[Math.floor(Number(i))];
    if (!page) throw new Error("the chapter's pictures are not here any more");
    return { b64: ImageChapter.toB64(page.bytes), type: page.type };
  }
  // the book's cover, for that EPUB (asked for once, with no tab opened for it): { b64, type }
  async function linkCover(raw) {
    const res = await fetch(linkOf(raw), { credentials: "omit", ...(typeof AbortSignal !== "undefined" && AbortSignal.timeout ? { signal: AbortSignal.timeout(PICTURE_MS) } : {}) });
    if (!res.ok) throw new Error(said(res));
    const bytes = new Uint8Array(await res.arrayBuffer());
    const type = ImageChapter.kindOf(bytes);
    if (!type || bytes.length > ImageChapter.MAX_PAGE_BYTES) throw new Error("not a picture");
    return { b64: ImageChapter.toB64(bytes), type };
  }

  // A book the page's visit recorded (the site refused the request): what was typed over it, put in its record as typed (not translated)
  async function keepEdits(id, edits) {
    const got = await Promise.resolve(direct ? GlossaryServer.getNovel(id) : ext.runtime.sendMessage({ type: "novel:get", id }).then((r) => (r && r.novel) || null));
    if (!got) return;
    const next = { ...got };
    if (edits.title) Object.assign(next, { title: edits.title, rawTitle: edits.title });
    if (edits.author) Object.assign(next, { author: edits.author, authorRaw: edits.author });
    if (edits.cover) next.cover = edits.cover;
    if (typeof edits.synopsis === "string") next.synopsis = edits.synopsis;
    await Promise.resolve(direct ? GlossaryServer.saveNovel(next) : ext.runtime.sendMessage({ type: "novel:save", info: next }));
  }

  // ---------- chapters that are pictures (image-chapter.js, docs/IMAGE-CHAPTERS.md) ----------
  // The pictures are fetched one after the other, packed into one bundle and kept here (not in the chapter index, which only holds text): the chapter's
  // "#original" entry is a small stand-in (model "images", the number of pictures as its text) that the library lists and syncs like any other.
  const pictures = typeof ImageChapter !== "undefined" ? ImageChapter.openStore("p2p-images") : null;
  // what is kept of them on this device (the popup's Library tab: GB, 10 by default): the ones read longest ago go first
  const picturesMax = async () => (typeof PictureLimit !== "undefined" ? (await PictureLimit.settings().catch(() => ({ maxGB: 10 }))).maxGB : 10) * 1024 * 1024 * 1024;
  const keepWithinLimit = async (key) => pictures.trim(await picturesMax(), [key]).catch((e) => log("pictures not trimmed", e && e.message));
  // A start every PICTURE_GAP_MS and up to 3 at once (Asura's own extension for Mihon allows 2 requests per 2 seconds); each picture is tried again after 2, 4 and 8
  // seconds. A chapter that still fails keeps the pictures it got in memory for a while, so asking again carries on from there.
  const PICTURE_GAP_MS = 1000;
  const PICTURE_MS = 45 * 1000; // (a picture that has not come in this long is asked for again)
  const PARTIAL_MS = 15 * 60 * 1000;
  const partialPictures = new Map(); // chapter key -> { byUrl: the pictures it got (address -> picture), at }
  const keptPictures = (key) => { const kept = partialPictures.get(key); return kept && Date.now() - kept.at < PARTIAL_MS ? kept.byUrl : new Map(); };
  function keepPartial(key, byUrl) {
    if (!byUrl.size) return;
    partialPictures.set(key, { byUrl, at: Date.now() });
    while (partialPictures.size > 3) partialPictures.delete(partialPictures.keys().next().value);
  }

  // The pictures of the chapters being fetched for the library, so that its page shows and translates the first ones while the rest are still on their way
  // (answerPictures "coming" and "came"; docs/COMICS.md "Translated while it downloads"): chapter key -> { of: how many there will be, pages, limit: the first place
  // whose picture is not certain yet, waiting }
  const comingIn = new Map();
  const COMING_WAIT_MS = 20 * 1000; // (a question is held this long for the next picture: nothing on the page has to run on a timer)
  const coming = {
    count(c) { let n = 0; while (n < c.limit && c.pages[n]) n++; return n; }, // (how many are here from the first one on)
    tell(c) { for (const f of c.waiting.splice(0)) f(); },
    begin(key, of, words) {
      const was = comingIn.get(key);
      const c = { of, words, pages: was ? was.pages.slice(0, coming.count(was)) : [], limit: Infinity, waiting: was ? was.waiting : [] };
      comingIn.set(key, c);
      coming.tell(c);
    },
    put(key, i, page) { const c = comingIn.get(key); if (c && !c.pages[i]) { c.pages[i] = page; coming.tell(c); } },
    unsure(key, i) { const c = comingIn.get(key); if (c) c.limit = Math.min(c.limit, i); },
    end(key) { const c = comingIn.get(key); comingIn.delete(key); if (c) coming.tell(c); },
    // -> { of, n, words? } as soon as more than `had` are here, or a while later; null: none are being fetched (any more). words: as the store's info
    async ask(key, had) {
      const until = Date.now() + COMING_WAIT_MS;
      for (;;) {
        const c = comingIn.get(key);
        if (!c) return null;
        const n = coming.count(c), left = until - Date.now();
        if (n > had || left <= 0) return { of: c.of, n, ...(c.words ? { words: c.words } : {}) };
        await new Promise((go) => { c.waiting.push(go); setTimeout(go, left); });
      }
    },
    page(key, i) { const c = comingIn.get(key); return (c && i < coming.count(c) && c.pages[i]) || null; }
  };

  // One picture of a chapter. n: how many it has; sum: { bytes } of the chapter so far.
  // open: from a server that lets anyone read it (a rule's openPictures): asked for without cookies, and with no question to the browser about that server
  async function fetchPicture(url, i, n, sum, open) {
    // (each picture given PICTURE_MS, its bytes too: a server that holds a request open fails it, and fetchPages asks again, rather than the chapter waiting forever)
    const timeout = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(PICTURE_MS) : undefined;
    const late = (e) => (timeout && timeout.aborted ? new Error("picture " + (i + 1) + " of " + n + " did not come in " + PICTURE_MS / 1000 + " seconds") : e);
    const res = await (open ? globalThis.fetch(url, { credentials: "omit", signal: timeout }) : fetchSite(url, { credentials: "include", signal: timeout })).catch((e) => { throw late(e); });
    if (!res.ok) throw Object.assign(new Error(said(res) + " for picture " + (i + 1) + " of " + n), { fatal: res.status === 404 || res.status === 410, status: res.status });
    const bytes = new Uint8Array(await res.arrayBuffer().catch((e) => { throw late(e); }));
    const type = ImageChapter.kindOf(bytes);
    if (!type) throw new Error("picture " + (i + 1) + " is not a picture (open the chapter on its site once in this browser to pass the site's check)");
    if (bytes.length > ImageChapter.MAX_PAGE_BYTES || (sum.bytes += bytes.length) > ImageChapter.MAX_BUNDLE_BYTES) throw Object.assign(new Error("this chapter's pictures are too big to keep"), { fatal: true });
    const page = await ImageChapter.squeeze(bytes, type);
    if (!page.w) Object.assign(page, ImageChapter.sizeOf(page.bytes, page.type) || {}); // (its size goes in the manifest: the reader lays the picture out before it loads)
    const sent = ImageChapter.sizeOf(bytes, type);
    if (sent && page.w && sent.w !== page.w) page.scaled = page.w / sent.w; // (made smaller: so are the boxes of the words over it)
    return page;
  }
  // A picture with the texts its site lays over it beside it (words: read.words, picture-words.js), and one with them lettered on, for whoever wants the picture alone
  const withWords = (page, url, words) => {
    const texts = page && words && !page.words ? words.of(url) : [];
    return texts.length ? { ...page, words: PictureWords.kept(texts, page.scaled) } : page;
  };
  const lettered = (page) => (page && page.words && page.words.length ? PictureWords.letter(page.bytes, page.type, page.words) : Promise.resolve(page));
  // The site's rule, for the page its pictures are on, says anyone may read them and that they are refused with that page as Referer (openPictures)
  const openFor = (page) => !!(RawSources.ruleFor(page || "") || {}).openPictures;
  const useReferer = (urls, referer) => (typeof Referer !== "undefined" && !openFor(referer) ? Referer.use(urls, referer || "").catch(() => () => {}) : Promise.resolve(() => {})); // (the page they are shown on, as a browser sends it)

  // A gallery's pictures (a page of its own each), fetched while its pages are still being read: PICTURE_GAP_MS apart and up to 3 at once, as getPictures', which then finds
  // them here. Pages first and pictures after took a chapter of 37 pictures 174 s, 74 of them only the pauses of the two (2026-12-28). One that fails is left to getPictures,
  // which tries it again. Only from a server that is not the pages' own (that one is not asked for more at a time than before). show: the library's page is given them as
  // they come.
  function earlyPictures(key, show) {
    const byUrl = new Map(keptPictures(key)), going = new Map(), sum = { bytes: 0 }, firstAt = new Map();
    const queue = [], referers = new Map(); // (a server -> its Referer, set once)
    const serverOf = (u) => { try { return new URL(u).host; } catch (e) { return ""; } };
    let of = 0, referer = "", running = 0, nextAt = 0, over = false;
    const put = (i, page) => { if (show) coming.put(key, i, page); };
    const pump = () => {
      while (!over && running < 3 && queue.length) {
        const { i, url, go } = queue.shift();
        running++;
        (async () => {
          const at = Math.max(Date.now(), nextAt);
          nextAt = at + PICTURE_GAP_MS;
          if (at > Date.now()) await sleep(at - Date.now());
          if (over) return null;
          if (!referers.has(serverOf(url))) referers.set(serverOf(url), useReferer([url], referer));
          await referers.get(serverOf(url));
          const page = await fetchPicture(url, i, of, sum, openFor(referer));
          byUrl.set(url, page);
          put(i, page);
          return page;
        })().catch((e) => {
          log("a picture asked for early did not come", url, e && e.message);
          if (e && (e.status === 429 || e.status === 503)) nextAt = Math.max(nextAt, Date.now() + 15000); // (asked too fast)
          return null;
        }).then((page) => { running--; go(page); pump(); });
      }
    };
    return {
      begin(n, page) { of = n; referer = page; if (show) coming.begin(key, n); },
      add(i, urls) {
        // (a page's place is its picture's only while every page has one of its own: from one that has two, or another's, on, the places are not known before the last page)
        const url = urls[0], twice = firstAt.has(url);
        if (show && (urls.length > 1 || twice)) coming.unsure(key, Math.min(i, twice ? firstAt.get(url) : i));
        for (const u of urls) if (!firstAt.has(u)) firstAt.set(u, i);
        if (twice) return;
        if (byUrl.has(url)) return put(i, byUrl.get(url));
        if (serverOf(url) === serverOf(referer)) return;
        going.set(url, new Promise((go) => { queue.push({ i, url, go }); }));
        pump();
      },
      here: (url) => byUrl.get(url),
      wait: (url) => going.get(url) || Promise.resolve(null),
      // the pages are not all read (a failure): none is asked for any more, and what came is kept for the next try
      stop() { over = true; for (const q of queue.splice(0)) q.go(null); keepPartial(key, byUrl); },
      release() { for (const [k, set] of referers) { referers.delete(k); set.then((free) => free()); } }
    };
  }

  // early: a comic's chapter, with the pictures of it here already: the library's page is given each as it comes (coming; saveOriginal ends it)
  async function savePictures(key, urls, meta, referer, early, words) {
    if (!pictures) throw new Error("pictures cannot be kept on this device");
    if (early) coming.begin(key, urls.length, words && PictureWords.said(urls.flatMap(words.of)));
    const pages = await getPictures(key, urls, referer, (text) => report(key, "downloading", meta, undefined, undefined, text), early, early ? (i, page) => coming.put(key, i, page) : undefined, words);
    report(key, "downloading", meta, undefined, undefined, "keeping " + pages.length + " pictures");
    const bundle = ImageChapter.packBundle({ key, title: meta.pageTitle }, pages);
    const made = await pictures.put(key, bundle);
    await keepWithinLimit(key);
    return { count: made.pages };
  }
  // The pictures themselves, in memory: [{ bytes, type, w, h }]. onNote(text): how far it is. early: the ones fetched already, or on their way (earlyPictures).
  // onPage(i, page): each as it comes. words: the ones the site lays over them (read.words), kept beside them (withWords).
  async function getPictures(key, urls, referer, onNote, early, onPage, words) {
    const kept = keptPictures(key);
    const have = urls.map((u) => withWords((early && early.here(u)) || kept.get(u), u, words));
    const sum = { bytes: have.reduce((n, p) => n + (p ? p.bytes.length : 0), 0) };
    const give = (i, page) => { if (onPage) onPage(i, page); return page; };
    have.forEach((p, i) => { if (p) give(i, p); });
    const fetchOne = async (url, i) => give(i, withWords((early && (await early.wait(url))) || (await fetchPicture(url, i, urls.length, sum, openFor(referer))), url, words));
    let pages;
    const release = await useReferer(urls, referer);
    try {
      pages = await ImageChapter.fetchPages(urls, fetchOne, { have, gap: PICTURE_GAP_MS, onProgress: (done, all) => onNote("pictures " + done + " of " + all) });
    } catch (e) {
      if (e && e.partial) {
        const byUrl = new Map(kept);
        e.partial.forEach((p, i) => { if (p) byUrl.set(urls[i], p); });
        keepPartial(key, byUrl);
        const got = e.partial.filter(Boolean).length;
        e.message += " (" + got + " of " + urls.length + " pictures fetched; asking again carries on from there)";
      }
      throw e;
    } finally {
      release();
    }
    partialPictures.delete(key);
    return pages;
  }
  // A comic's chapter as it was read (readChapter): get(its pictures' addresses). Not one of them came, from the list a page's script draws them from (read.again): the
  // site may have them elsewhere now (another server, another list). Found again in the chapter's own tab, and fetched from there; a list that gives the same pictures is no help
  const comicPictures = (read, get) => get(read.urls).catch(async (e) => {
    if (!read.again || (e && e.partial && e.partial.some(Boolean))) throw e;
    const found = await read.again();
    if (found.urls.length && found.urls.join("\n") !== read.urls.join("\n")) return get(found.urls);
    throw Object.assign(new Error(e.message + (found.urls.length ? "" : ". Opening the chapter did not find them elsewhere (" + found.why + "). If the site has changed, run Detect with AI on the book's page again")), { partial: e.partial });
  });

  // A comic's chapter translated in its page (comic-host.js; the popup's Save to library): the site's pictures kept as the chapter's original and the pictures made as its
  // translation, the same entries the library page makes for a comic it translates: "<key>#original" (the stand-in, model "images") and the chapter's own key (its lines).
  // originals / made: [{ bytes, type }] (made: null where nothing was drawn on that picture).
  async function saveComic({ url, novelName, pageTitle, lang, originals, made, lines, madeWith }) {
    if (!pictures) throw new Error("pictures cannot be kept on this device");
    const store = direct ? directAdapter : proxyAdapter;
    const baseKey = PREFIX + String(url).split("#")[0];
    if (!P2PCore.kindOf(baseKey)) throw new Error("not a chapter's address");
    const pagesOf = async (list) => {
      const out = [];
      for (const p of list) {
        const type = ImageChapter.kindOf(p.bytes);
        if (!type) throw new Error("a picture could not be kept");
        const page = await ImageChapter.squeeze(p.bytes, type);
        if (!page.w) Object.assign(page, ImageChapter.sizeOf(page.bytes, page.type) || {});
        out.push(page);
      }
      return out;
    };
    const keep = async (key, list) => {
      const bundle = ImageChapter.packBundle({ key, title: pageTitle }, await pagesOf(list));
      const put = await pictures.put(key, bundle);
      await keepWithinLimit(key);
      return { pages: put.pages };
    };
    const origKey = baseKey + "#original";
    const was = await keep(origKey, originals);
    await store.setTranslation(origKey, { translated: was.pages + " pictures", suggestions: [], savedAt: Date.now(), model: "images", pageTitle, novelName });
    const outKey = P2PCore.langKey(baseKey, lang || "en");
    const now = await keep(outKey, originals.map((o, i) => (made && made[i]) || o));
    await store.setTranslation(outKey, { translated: lines.map((l) => String(l.en || "").replace(/\s*\n\s*/g, " ")).join("\n\n"), suggestions: [], pageTitle, novelName, savedAt: Date.now(), model: "images",
      pages: now.pages, lines, ...(madeWith ? { madeWith } : {}) });
    return { key: baseKey, pages: now.pages };
  }
  // A text chapter translated in its page from the popup (content.js; the popup's Save to library): its text kept as the chapter's original and the translation as the
  // chapter (in another language than English: its version in it), the same entries a chapter fetched and translated by the extension has.
  async function saveText({ url, novelName, pageTitle, lang, original, translated, model }) {
    const store = direct ? directAdapter : proxyAdapter;
    const baseKey = PREFIX + String(url).split("#")[0];
    if (!P2PCore.kindOf(baseKey)) throw new Error("not a chapter's address");
    if (!String(translated || "").trim()) throw new Error("nothing translated to save: translate it first");
    if (String(original || "").trim()) await store.setTranslation(baseKey + "#original", { translated: String(original), suggestions: [], savedAt: Date.now(), model: "original", pageTitle, novelName });
    await store.setTranslation(P2PCore.langKey(baseKey, lang || "en"), { translated: String(translated), suggestions: [], savedAt: Date.now(), model: String(model || ""), pageTitle, novelName });
    return { key: baseKey };
  }
  globalThis.P2PHostComic = { save: saveComic, saveText };

  // The library site's tab beside this extension reads a chapter's pictures from here (site-bridge.js, target "img"): info -> { pages, size } or null,
  // page(key, i, "words") -> { b64, type, words? }. One picture a message. While the chapter is still being fetched: coming(key, had) -> { of, n } once more than `had` are here
  // (null: it is not being fetched), came(key, i, "words") -> one of them. A page that does not ask for the "words" laid over a picture (one from before 2026-12-28)
  // gets the picture with them lettered on: never an empty bubble.
  async function answerPictures(op, args) {
    const key = String(args[0] || "");
    if (!pictures || !P2PCore.kindOf(key)) return null;
    if (op === "info") {
      pictures.touch(key).catch(() => {}); // (being read: the last to be trimmed)
      return pictures.info(key);
    }
    if (op === "pin") { // "Keep on this device" in the reader
      const on = !!Number(args[1]);
      const kept = await pictures.pin(key, on);
      return { pinned: kept ? on : false };
    }
    const beside = args[2] === "words";
    const sent = async (kept) => {
      const page = beside ? kept : await lettered(kept);
      return page ? { b64: ImageChapter.toB64(page.bytes), type: page.type, ...(page.w ? { w: page.w, h: page.h } : {}), ...(page.words ? { words: page.words } : {}) } : null;
    };
    if (op === "page") return sent(await pictures.page(key, Math.floor(Number(args[1]))));
    // the chapter being fetched now: how many of its pictures are here (coming.ask), and one of those
    if (op === "coming") return coming.ask(key, Math.max(0, Math.floor(Number(args[1])) || 0));
    if (op === "came") return sent(coming.page(key, Math.floor(Number(args[1]))));
    throw new Error("unknown call");
  }


  // ---------- a chapter's original text, a chapter list, a book's details, a chapter's notes: asked for by the site's tab or the popup ----------
  async function saveOriginal(key, meta) {
    if (key.endsWith("#notes")) return queueNotes(key, meta);
    if (key.endsWith("#details")) return refreshBookDetails(key, meta);
    if (key.endsWith("#list")) return /^translation:https:\/\/wtr-lab\.com\/[a-z-]{2,8}\/novel\/\d+\/[^/?#]+/.test(key) ? refreshWtrList(key, meta) : refreshSourceList(key, meta);
    if (WTR_KEY.test(key)) return saveWtrSource(key, meta);
    const baseUrl = key.replace(/^translation:/, "").replace(/#original$/, "");
    if (!meta.behind) hurry(key);
    if (!key.endsWith("#original") || inflight.has(key)) return;
    if (!RawSources.ruleFor(baseUrl)) throw new Error("this extension cannot download from " + (RawSources.hostOf(baseUrl) || "that address"));
    const store = direct ? directAdapter : proxyAdapter;
    inflight.add(key);
    try {
      if (meta.findNext) {
        // A chapter translated before links were kept: read its page once for the address of the next chapter and add it to the
        // saved chapter (a newer version, so it reaches the site's tab). The translation itself is not touched.
        report(key, "queued", meta);
        await turn();
        report(key, "downloading", meta);
        const read = await readChapter(await fetchChapter(baseUrl), baseUrl);
        if (!read.next) throw new Error("the page has no next-chapter link (this may be the last chapter)");
        const saved = await store.getTranslation("translation:" + baseUrl);
        if (saved && saved.translated) await store.setTranslation("translation:" + baseUrl, { ...saved, next: read.next, savedAt: Date.now() });
        const original = await store.getTranslation(key);
        if (original && original.translated) await store.setTranslation(key, { ...original, next: read.next, savedAt: Date.now() });
        report(key, "done", meta);
        return;
      }
      if (meta.translate && !meta.force && !meta.retranslate) {
        // already translated: nothing to do here, but the chapters after it may still be wanted
        const done = await store.getTranslation(withLang("translation:" + baseUrl, await langOf(meta)));
        if (done && done.translated && done.model !== "original") {
          report(key, "done", meta);
          askAhead(done.next, meta);
          return;
        }
      }
      let entry = await store.getTranslation(key);
      // meta.force: read the chapter again from its first page, whatever is saved (a chapter saved with only its first page of several)
      // (a chapter of pictures whose stand-in is here but not its pictures, dropped to keep within the limit: those are fetched again)
      const missing = !!entry && entry.model === "images" && !!pictures && !(await pictures.has(key));
      if (!entry || meta.force || missing) {
        report(key, "queued", meta);
        await turn(0, meta.behind && key);
        report(key, "downloading", meta);
        const note = (text) => report(key, "downloading", meta, undefined, undefined, text);
        const list = await listAround(baseUrl).catch(() => null); // (the chapter's place in the novel's list: its pages the list does not have)
        const early = pictures ? earlyPictures(key, true) : undefined;
        let read, made = { count: 0 };
        try {
          read = await readChapter(await fetchChapter(baseUrl), baseUrl, (done, all) => note("pages " + done + " of " + all), note, list, early).catch((e) => { if (early) early.stop(); throw e; });
          if (read.urls) made = await comicPictures(read, (urls) => savePictures(key, urls, meta, read.page, early, read.words));
        } finally {
          if (early) early.release();
          coming.end(key); // (all kept now, or the chapter failed: the page that shows them asks for the kept ones)
        }
        // a text chapter's pictures (a rule with illustrations): kept as a bundle under this key; the text is kept whether or not they come (the reader says which is missing)
        if (!read.urls && read.illustrations && read.illustrations.length) made = (await savePictures(key, read.illustrations, meta, read.page).catch((e) => log("the chapter's pictures not kept", key, e && e.message))) || made;
        entry = { translated: read.urls ? made.count + " pictures" : read.text, suggestions: [], savedAt: Date.now(), model: read.urls ? "images" : "original", pageTitle: meta.pageTitle, novelName: meta.novelName, next: read.next || undefined };
        await store.setTranslation(key, entry);
        // (a chapter the site's list skips, that this one's next link leads to: added to the list, so it is fetched too)
        missingAfter(baseUrl, read.next, read.missing).catch((e) => log("a missing chapter not checked", baseUrl, e && e.message));
      }
      // a chapter asked for on behalf of a site novel: that novel's glossary applies to this site's chapters too (bound once)
      if (meta.translate && /^\d+$/.test(String(meta.wtrRawId || ""))) {
        const bind = direct ? OriginalTranslate.bindSource(baseUrl, meta.wtrRawId) : ext.runtime.sendMessage({ type: "wtr:bindsource", url: baseUrl, rawId: meta.wtrRawId });
        await Promise.resolve(bind).catch((e) => log("could not bind the glossary", e && e.message));
      }
      // retranslate: translate the saved original text again (no download unless it was never saved); force (re-fetch) also downloaded again above
      if (meta.translate && entry.model !== "images") queueTranslation(key, baseUrl, entry.translated, { ...meta, next: entry.next, force: !!(meta.force || meta.retranslate) }); // (pictures have no text to translate)
      else report(key, "done", meta);
      askAhead(entry.next, meta); // (the chapters after it: translated too when asked, else only their text fetched)
    } catch (e) {
      log("original text failed", key, e && e.message);
      report(key, "failed", meta, e && e.message);
      throw e; // the core tells the device that asked
    } finally {
      inflight.delete(key);
    }
  }

  // ---------- looking for new chapters (the novel page's "New chapters" tab; scheduled by watcher.js) ----------
  // Done here because this page can fetch from the source sites with the person's cookies and has a DOM to read their pages with.
  const MAX_FOLLOW = 25; // new chapters followed in one look, a second apart; the rest is picked up by the next look

  // The next chapter after the one at `url`, as a reader finds it: the link on the last page of that chapter.
  async function nextChapterOf(url) {
    if (textAddress(url)) return (await readChapter(await fetchChapter(url), url)).next; // (the site's data says where the next one is, if it does)
    const own = RawSources.ruleFor(url);
    if (own && own.ownTab && typeof own.readOwn === "function") return (await readChapter(await fetchChapter(url), url)).next; // (a rule that reads its chapters in a tab)
    let res = await fetchChapterPage(url);
    let at = res.url || url;
    const rule = RawSources.ruleFor(at);
    if (!rule) throw new Error("this extension cannot read " + (RawSources.hostOf(at) || "that site"));
    let doc = null;
    const firstAt = at; // (the chapter's first page: a rule's parts are found from it)
    for (let n = 0; n < MAX_PARTS; n++) {
      if (!res.ok) throw new Error(said(res));
      const html = RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers && res.headers.get && res.headers.get("content-type"), rule);
      doc = new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html");
      const part = RawSources.nextPart(doc, at, rule, firstAt);
      if (!part || !RawSources.ruleFor(part)) break;
      await turn();
      res = await fetchChapterPage(part);
      at = res.url || part;
    }
    return doc ? RawSources.nextChapter(doc, at) : null;
  }

  // The chapters of a novel's list: [{ num, title, url }] (with .tocUrl set to where the list was). The list page is where the rule says, or, for a
  // site whose rule cannot tell from an address, found through the "目录" / "Table of Contents" link on the chapter's own page, or the address itself
  // when it is the list (a book's own page). A list that runs over several pages (a page selector, pagination) is read page after page, one request
  // a second (rule.toc.gap: a site that wants longer, and one that answers 429 is slowed down by half again each time), the other pages named by the first (rule.toc.pages); at most MAX_TOC_PAGES of them. A site
  // that answers "too many requests" (429, 503) is waited for (its Retry-After, else longer each time) and asked again.
  // A newest-first list is read from its last (oldest) page back, so what has been read at any moment is the start of the novel, numbered right.
  const MAX_TOC_PAGES = 150;
  const LIST_GAP_MS = 500; // (between the starts of a chapter list's pages; chapters keep RAW_GAP_MS)
  const LIST_AT_ONCE = 3;
  const LIST_SAVE_MS = 2500; // the list so far is saved this often while it is being read (in the background: the next page is not held up by it)
  const MAX_TOC_RETRIES = 5;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const retryAfterMs = (res) => {
    const h = res.headers && res.headers.get && res.headers.get("retry-after");
    if (!h) return 0;
    const secs = Number(h);
    const ms = isNaN(secs) ? Date.parse(h) - Date.now() : secs * 1000;
    return ms > 0 ? ms : 0;
  };
  // `progress({ done, total, count, partial(), wait })` is called after each page of a list that runs over several (`partial()`: the chapters so far;
  // `wait`: seconds the site asked to wait; `check`: the site's bot check is being passed in a tab). A failure in the middle carries what was read: error.partial (the chapters so far, as partial() gives them).
  // `halted()`: true once the person said to stop: no further page is asked for, and it ends as a failure ("stopped") that carries what was read.
  // have: the page at chapterUrl when it was just read ({ asked, url, html }: readLink's look at a book's page), so it is not fetched again
  async function readList(toc, chapterUrl, progress, halted, have) {
    if (typeof toc.rule.toc.readAll === "function") {
      // a rule that reads the whole list itself (toc.readAll(address, { progress, halted }) -> [{ title, url }]): tied to the address it was asked with
      const listed = (await toc.rule.toc.readAll(chapterUrl, { progress, halted })).map((c, i) => ({ num: i + 1, title: c.title, url: c.url }));
      if (!listed.length) throw new Error("the chapter list is empty");
      listed.tocUrl = String(chapterUrl).split("#")[0];
      return listed;
    }
    const decoded = async (res) => RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers && res.headers.get && res.headers.get("content-type"), toc.rule);
    const asDoc = (html) => new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html");
    // where the list is said to be (what the library ties it to the book by): its page, or for a list that is the site's data (/api/...: no page of the
    // book), the address it was asked for
    const listedAt = (url) => (toc.rule.toc.data ? chapterUrl : url);
    // The list's pages: LIST_AT_ONCE at a time, LIST_GAP_MS apart (a rule that sets its own gap: one at a time, that far apart). The gap grows when the site
    // says it is being asked too fast, and stays so for the rest of the list.
    let gap = toc.rule.toc.gap || LIST_GAP_MS;
    const atOnce = toc.rule.toc.gap ? 1 : LIST_AT_ONCE;
    // (the gap is between starts: a page waits for the one before it to begin, not to end; each takes its start time when it is asked for, so they start in
    // the order they were asked for)
    let nextStart = 0;
    const pace = async () => {
      const at = Math.max(Date.now(), nextStart);
      nextStart = at + gap;
      if (at > Date.now()) await sleep(at - Date.now());
    };
    let status = { done: 0, total: 1, count: 0, partial: () => [] };
    const halt = () => { if (halted && halted()) throw new Error(STOPPED); };
    // (`post`: the list's address is asked as the site's own script asks it, a POST: the Madara theme's <book>/ajax/chapters/, rule toc.post)
    const fetchPage = async (u, post) => {
      for (let attempt = 0; ; attempt++) {
        await pace();
        await turn(1); // (after whatever else is being asked of the sites, with no pause of its own)
        halt();
        const checking = () => progress && progress({ ...status, check: true });
        const res = post ? await fetchSite(u, { method: "POST", credentials: "include", headers: { "X-Requested-With": "XMLHttpRequest" } }, checking)
          : toc.rule.toc.data ? await fetchSite(u, { credentials: "include" }, checking) : await fetchPageOf(u, toc.rule.toc.shown, toc.rule.toc.look, checking);
        if ((res.status !== 429 && res.status !== 503) || res.refusal || attempt >= MAX_TOC_RETRIES) return res; // (refusal: its check, not passed)
        const ms = Math.min(retryAfterMs(res) || 15000 * 2 ** attempt, 180000);
        gap = Math.min(Math.round(gap * 1.5), 10000);
        log("chapter list: the site asked to slow down", u, Math.round(ms / 1000) + "s");
        if (progress) await progress({ ...status, wait: Math.max(1, Math.ceil(ms / 1000)) });
        for (let left = ms; left > 0; left -= 500) { // (a wait can be minutes: a stop is noticed during it)
          halt();
          await sleep(Math.min(left, 500));
        }
      }
    };
    // A list its page does not hold (the page's script fills it in after it comes), read where the rule says the script asks for it (toc.orAt(address) ->
    // { url, post }: the Madara theme's POST to <book>/ajax/chapters/, sources/families.js). Tied to the book's page, as a list on it would be. Null when none.
    const elsewhere = async (from) => {
      const at = typeof toc.rule.toc.orAt === "function" ? toc.rule.toc.orAt(from) : null;
      if (!at || !at.url) return null;
      const res = await fetchPage(at.url, !!at.post);
      if (!res.ok) return null;
      const html = await decoded(res);
      const listed = RawSources.tocChapters(asDoc(html), { rule: toc.rule, url: res.url || at.url }, html);
      if (!listed.length) return null;
      listed.tocUrl = listedAt(from);
      return listed;
    };
    let tocUrl = toc.url;
    let first = null; // the list's first page, when the address turned out to be the list itself
    if (!tocUrl) {
      const had = have && have.html && have.asked === chapterUrl ? have : null;
      const page = had ? { url: had.url } : await fetchPage(chapterUrl);
      if (!had && !page.ok) throw new Error("the page answered " + said(page));
      const pageHtml = had ? had.html : await decoded(page); // (scripts are taken out of the document, but a list a script holds as data is read from the text)
      const pageDoc = asDoc(pageHtml);
      // (a book of one chapter, a picture a page: its own page is its list)
      const gallery = !!toc.rule.toc.gallery;
      const listedHere = () => {
        try {
          return typeof toc.rule.toc.parse === "function" ? [] : RawSources.tocChapters(pageDoc, { rule: toc.rule, url: page.url || chapterUrl }, pageHtml);
        } catch (e) {
          return [];
        }
      };
      tocUrl = gallery ? null : RawSources.tocLinkOf(pageDoc, page.url || chapterUrl); // a chapter's own link to the list wins ...
      // (not a link that is one of the chapters listed here: a book's page with its list in <ul class="toc">, where ".toc a" is the first chapter)
      if (tocUrl) {
        const own = listedHere(), to = RawSources.canonicalUrl(tocUrl);
        if (own.length >= 3 && own.some((c) => c.url === tocUrl || c.url === to)) tocUrl = null;
      }
      // (the book's page that link leads to is not where its list is, when the rule says: weebcentral.com's /series/<id>/full-chapter-list)
      if (tocUrl && typeof toc.rule.toc.url === "function") tocUrl = toc.rule.toc.url(tocUrl) || tocUrl;
      if (!tocUrl) {
        // ... and without one, the page may be the list itself (a book's own page): if the rule finds chapters on it, that is the list
        const own = listedHere();
        if (own.length < (gallery ? 1 : 3)) {
          const other = gallery ? null : await elsewhere(page.url || chapterUrl);
          if (other) return other;
          // ... or the page names its book in a link the rule knows as a book's (the only one, or the one whose list has this chapter: others are books it recommends)
          const books = gallery ? [] : RawSources.booksLinked(pageDoc, toc.rule, page.url || chapterUrl);
          const mine = RawSources.canonicalUrl(page.url || chapterUrl);
          for (const at of books.slice(0, 3)) {
            const listed = await readList({ rule: toc.rule, url: at }, chapterUrl, progress, halted).catch((e) => { if (e && e.message === STOPPED) throw e; return null; });
            if (listed && listed.length && (books.length === 1 || listed.some((c) => c.url === mine))) return listed;
          }
          if (isCheckPage(pageHtml)) throw new Error(CHECK_SAID + " (open the site once in this browser)");
          throw new Error(gallery ? "the book's page has no links to its pages" : "the chapter has no link to the chapter list"); // (a chapter page may have a link or two that look like entries; a list has more)
        }
        first = { doc: pageDoc, url: page.url || chapterUrl, html: pageHtml };
      }
    }
    if (!first) {
      const res = await fetchPage(tocUrl, typeof toc.rule.toc.post === "function" && toc.rule.toc.post(tocUrl, chapterUrl));
      if (!res.ok) throw new Error("the chapter list answered " + said(res));
      const html = await decoded(res);
      if (typeof toc.rule.toc.parse === "function") { // a list that is JSON, not a page
        const listed = RawSources.tocChaptersFromText(html, { rule: toc.rule, url: res.url || tocUrl });
        listed.tocUrl = res.url || tocUrl;
        return listed;
      }
      if (isCheckPage(html)) throw new Error(CHECK_SAID + " (open the site once in this browser)");
      first = { doc: asDoc(html), url: res.url || tocUrl, html };
    }
    const here = { rule: toc.rule, url: first.url };
    const more = RawSources.tocPageUrls(first.doc, here, first.html).slice(0, MAX_TOC_PAGES);
    let chapters;
    if (!more.length) {
      chapters = RawSources.tocChapters(first.doc, here, first.html);
      if (!chapters.length) {
        const other = await elsewhere(first.url); // (the list page the chapter linked to, sent without its list)
        if (other) return other;
      }
    } else {
      const read = toc.rule.toc.read || toc.rule.toc.list;
      const newestFirst = !!toc.rule.toc.reverse;
      const got = new Map([[0, read(first.doc, first.url, first.html)]]); // the pages read, by their place in the site's order (0 is the first)
      // In the site's order. A newest-first list leaves its first page out until the rest is in: it is the newest end, so without the pages between
      // it and the others the numbers would be wrong.
      const sofar = (all) => [...got.keys()].filter((k) => all || !newestFirst || k > 0).sort((x, y) => x - y).map((k) => got.get(k));
      // (what is kept of a list that failed on the way. Followed one by one from the newest: its start is not known, so no chapter's number is)
      const kept = () => (newestFirst && toc.rule.toc.chain ? [] : RawSources.tocJoin(sofar(false), here));
      const count = () => new Set([...got.values()].flat().map((c) => c.url)).size;
      status = { done: 1, total: more.length + 1, count: count(), partial: () => RawSources.tocJoin(sofar(false), here) };
      const note = async () => progress && (await progress(status));
      await note();
      // A pagination bar often shows only a window of the pages (1 ... 10 of 22: wfwf528.com): the last page named is read, and its bar names the next window
      // (RawSources.tocMorePages); each page read on the way is kept like the others (the position of a page is its place in `more`, from 1).
      try {
        if (toc.rule.toc.windowed) await RawSources.tocMorePages({ first: first.url, more, max: MAX_TOC_PAGES, chain: !!toc.rule.toc.chain, read: async (u) => {
          const res = await fetchPage(u);
          // (pages counted, with nothing on them that says how many there are: the first with no new chapter, or none at all, is past the end)
          const pastEnd = () => { if (toc.rule.toc.counted) more.splice(more.indexOf(u), 1); return null; };
          if (!res.ok) return res.status === 404 || res.status === 410 ? pastEnd() : null;
          const html = await decoded(res);
          const doc = asDoc(html);
          const links = read(doc, res.url || u, html);
          if (toc.rule.toc.counted) {
            const had = new Set([...got.values()].flat().map((c) => c.url));
            if (!links.some((c) => !had.has(c.url))) return pastEnd();
          }
          got.set(more.indexOf(u) + 1, links);
          status = { ...status, total: more.length + 1, done: got.size, count: count() };
          await note();
          return RawSources.tocPageUrls(doc, { rule: toc.rule, url: res.url || u }, html);
        } });
      } catch (e) {
        const part = kept();
        if (part.length) {
          part.tocUrl = listedAt(first.url);
          e.partial = part;
        }
        throw e;
      }
      status = { ...status, total: more.length + 1 };
      const order = more.map((u, i) => [i + 1, u]).filter(([at]) => !got.has(at));
      if (newestFirst) order.reverse(); // the oldest page first
      try {
        let next = 0;
        let failed = null;
        const worker = async () => {
          while (!failed && next < order.length) {
            const [at, u] = order[next++];
            try {
              const res = await fetchPage(u);
              if (!res.ok) throw new Error("list page " + u + " answered " + said(res));
              const html = await decoded(res);
              got.set(at, read(asDoc(html), res.url || u, html));
              status = { ...status, done: got.size, count: count() };
              await note();
            } catch (e) {
              failed = failed || e;
            }
          }
        };
        await Promise.all(Array.from({ length: Math.max(1, Math.min(atOnce, order.length)) }, worker));
        if (failed) {
          // what was read stops at the first page missing in reading order (a page read after it would leave a hole in the numbers)
          const seq = order.map(([at]) => at);
          const hole = seq.findIndex((at) => !got.has(at));
          if (hole >= 0) for (const at of seq.slice(hole)) got.delete(at);
          throw failed;
        }
      } catch (e) {
        const part = kept();
        if (part.length) {
          part.tocUrl = listedAt(first.url);
          e.partial = part;
        }
        throw e;
      }
      chapters = RawSources.tocJoin(sofar(true), here);
    }
    chapters.tocUrl = listedAt(first.url);
    return chapters;
  }

  // watch -> what was found. A source that lists its chapters (the site) answers with the whole list; any other site is followed from the
  // latest chapter known there, page by page, and answers with the addresses found after it.
  async function checkWatch(w) {
    if (!w || !w.source) throw new Error("no source named");
    if (w.source === "wtr-lab.com") {
      const m = /^https:\/\/wtr-lab\.com\/([a-z-]{2,8})\/novel\/(\d+)\/([^/?#]+)/.exec(w.url || "");
      if (!m) throw new Error("the novel's site address is not known yet (open the novel on the site once)");
      return { kind: "list", chapters: await wtrChapterList(m[1], m[2], m[3]) };
    }
    if (!RawSources.ruleFor(w.from || "")) throw new Error("no chapter to start from yet: read one chapter of this source first");
    // A site with a chapter-list page (uuread.tw, twkan.com, and the ones WebToEpub reads a list from): one request gives every chapter,
    // instead of following the pages one by one. If the list cannot be found or read, the pages are followed after all.
    const toc = RawSources.tocFor(w.from);
    if (toc) {
      try {
        const chapters = await readList(toc, w.from);
        if (chapters.length) return { kind: "toc", tocUrl: chapters.tocUrl, chapters: chapters.map((c) => [c.num, c.title, c.url]) };
      } catch (e) {
        log("chapter list not read, following the pages instead", w.from, e && e.message);
      }
    }
    const urls = [];
    let at = w.from;
    let more = false;
    while (true) {
      await turn();
      const next = await nextChapterOf(at);
      if (!next || urls.includes(next)) break;
      urls.push(next);
      at = next;
      if (urls.length >= MAX_FOLLOW) {
        more = true;
        break;
      }
    }
    return { kind: "follow", urls, more };
  }
  // What a watch set to fetch found (watcher.js, then: "fetch"), or its whole list (then: "all", opts.batch): [{ num, title, url }], each chapter not
  // here asked for as a person's Download would ask, one after another (turn() spaces them out). A source site's chapter is translated in Gemini's
  // turn; a site one is the site's own English. Saved under the novel's name in the library (the watch's `name`), so they land in its list.
  // With opts.batch: at most that many, and none while the watch's batch before is still being fetched or translated (so what a person opens
  // waits behind a few at most); a chapter that batch did not get is left alone for FAILED_WAIT_MS. A site that refuses (a bot check, as the site's
  // Turnstile after a few dozen chapters; a limit) refuses every chapter, so its refusal pauses the watch's fetching instead, PAUSE_MS then twice
  // as long each time up to PAUSE_MAX_MS, and the same chapters are asked for after it; so does a run of EMPTY_RUN batches that brought nothing.
  // Not waited for: -> { asked, busy, complete, paused, reason }
  const FAILED_WAIT_MS = 6 * 3600 * 1000;
  const REFUSED = /turnstile|captcha|challenge|cloudflare|too many requests|rate.?limit|HTTP 429|did not answer as it should/i;
  // A batch's chapters are asked for one at a time, apart (so what a person opens meanwhile waits behind one of them at most), the wait between two
  // being: the novel's own for that source (the watch's `wait`, seconds: its Triggers tab), else the person's for the site (settings.siteWaits:
  // Settings › Limits), else the site's own (RawSources.waitFor: 12 seconds for the site); never below a second in a batch. For the site (nothing
  // to translate) a paced batch is as many as fit in a minute at that wait, so that it is done by the next pass.
  const isSeconds = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0;
  async function waitOf(w) {
    if (isSeconds(w.wait)) return Number(w.wait) * 1000;
    try {
      const st = typeof LibraryHost !== "undefined" && LibraryHost.call ? await LibraryHost.call("api", ["GET", "/api/settings"]) : null;
      const site = st && st.siteWaits && st.siteWaits[w.source];
      if (isSeconds(site)) return Number(site) * 1000;
    } catch (e) {
      // (the settings could not be read: the site's own)
    }
    return RawSources.waitFor(w.source);
  }
  let bulkScale = 1; // (tests: shorter gaps)
  const pending = new Set(); // "<chapter key>#original" of a batch, not asked for yet
  const PAUSE_MS = 10 * 60 * 1000;
  const PAUSE_MAX_MS = 2 * 3600 * 1000;
  const EMPTY_RUN = 3;
  const fills = new Map(); // watch id -> { at, asked, got, empty, pause, pausedUntil, reason }: how its fetching goes (library-host.js "schedule")
  const lastError = new Map(); // "<chapter key>#original" -> why it did not come, until its batch is looked at
  // "<chapter key>#original" -> { error, stop } of a watch's chapter that came but was not translated (stop: its novel's profile cannot be used here until something is
  // changed: a key, the sign-in, tickets), until its batch is looked at
  const untranslated = new Map();
  const EXT_BUILD = 2; // said to the site's tab (p2p-core.js "hi"): 2, the watches fetch what they find (then: "fetch", "all")
  const held = new Set(); // chapters known to be here (their translation), so the list is not read through again
  const fetchFailed = new Map(); // "<chapter key>#original" -> when it was asked for and did not come
  const batches = new Map(); // watch id -> the keys of its batch
  const working = (k) => {
    const url = k.replace(/^translation:/, "").replace(/#original$/, "");
    return pending.has(k) || inflight.has(k) || [...translating].some((t) => t === url || t.startsWith(url + "#lang="));
  };
  async function fetchFound(items, w, opts = {}) {
    const novelName = String((w && w.name) || (/^name:/.test((w && w.novel) || "") ? w.novel.slice(5) : "")).slice(0, 300);
    if (!novelName) throw new Error("the watch has no novel name yet: open the novel's page and set it again");
    const store = direct ? directAdapter : proxyAdapter;
    const isHere = async (k) => {
      const own = k.replace(/#original$/, "");
      if (held.has(own)) return true;
      const e = await store.getTranslation(own);
      if (e && e.translated && e.model !== "original") held.add(own);
      return held.has(own);
    };
    const gapMs = await waitOf(w);
    const wtrSource = w.source === WTR_OWN;
    let batch = Math.max(0, Math.min(50, Math.floor(Number(opts.batch) || 0)));
    if (batch && wtrSource && opts.paced) batch = Math.max(1, Math.min(50, Math.floor(60 * 1000 / Math.max(gapMs, 1000)))); // (watcher.js: as many as the pace fits in a pass)
    const f = batch ? fills.get(w.id) || fills.set(w.id, { at: 0, asked: 0, got: 0, empty: 0, pause: 0, pausedUntil: 0, reason: "", translating: false }).get(w.id) : null;
    if (batch) {
      const before = batches.get(w.id);
      if (before && [...before].some(working)) return { asked: 0, busy: true };
      if (before) {
        // how the batch before went: what did not come (fetching or translating it failed), and why
        const missed = [];
        for (const k of before) if (!(await isHere(k))) missed.push(k);
        const whys = missed.map((k) => lastError.get(k) || (untranslated.get(k) || {}).error || "");
        // (its novel's profile cannot be used here: no use asking again before something is changed)
        const stuck = missed.map((k) => untranslated.get(k)).find((x) => x && x.stop);
        for (const k of before) { lastError.delete(k); untranslated.delete(k); }
        batches.delete(w.id);
        f.got += before.size - missed.length;
        f.empty = missed.length === before.size ? f.empty + 1 : 0;
        const refused = whys.find((m) => REFUSED.test(m)) || "";
        if (refused || stuck || f.empty >= EMPTY_RUN) {
          f.pause = Math.min(f.pause ? f.pause * 2 : PAUSE_MS, PAUSE_MAX_MS);
          f.pausedUntil = Date.now() + f.pause;
          f.reason = (refused || (stuck && stuck.error) || whys.find(Boolean) || "nothing of the last " + EMPTY_RUN + " batches came").slice(0, 300);
          f.translating = !refused && !!stuck; // (the site's Triggers tab says it so: it is not the source that refused)
          f.empty = 0;
          // (refused, not missing: the same chapters are asked for after the pause; their text already here, only translated then)
          for (const k of missed) if (refused || stuck) fetchFailed.delete(k); else fetchFailed.set(k, Date.now());
          log("fetching paused for", w.id, "until", new Date(f.pausedUntil).toISOString(), f.reason);
        } else {
          for (const k of missed) fetchFailed.set(k, Date.now());
          if (missed.length < before.size) { f.pause = 0; f.reason = ""; f.translating = false; } // (it works again: the next refusal waits the shortest time)
        }
      }
      if (f.pausedUntil > Date.now()) return { asked: 0, paused: f.pausedUntil, reason: f.reason };
    }
    const wtr = w.source === WTR_OWN;
    const picked = [];
    for (const it of Array.isArray(items) ? items : []) {
      if (picked.length >= (batch || 50)) break;
      const key = "translation:" + String((it && it.url) || "") + "#original";
      const m = WTR_KEY.exec(key);
      if (wtr ? !m : !RawSources.ruleFor(it.url)) continue;
      if (working(key) || Date.now() - (fetchFailed.get(key) || 0) < FAILED_WAIT_MS || (await isHere(key))) continue;
      picked.push({ key, m, pageTitle: String(it.title || "").slice(0, 300) });
    }
    if (batch && picked.length) {
      batches.set(w.id, new Set(picked.map((p) => p.key)));
      Object.assign(f, { at: Date.now(), asked: f.asked + picked.length });
    }
    const gap = (batch ? Math.max(gapMs, 1000) : gapMs) * bulkScale;
    picked.forEach(({ key, m, pageTitle }, i) => {
      const meta = wtr ? { novelName, pageTitle, source: WTR_OWN, wtrRawId: m[2] } : { novelName, pageTitle, translate: true, watched: true }; // (watched: with its novel's profile, OriginalTranslate.run)
      const ask = () => {
        pending.delete(key);
        saveOriginal(key, meta).catch((e) => {
          fetchFailed.set(key, Date.now());
          if (batch) lastError.set(key, String((e && e.message) || e));
          log("found chapter not fetched", key, e && e.message);
        });
      };
      if (!gap || !i) return ask();
      pending.add(key);
      setTimeout(ask, i * gap);
    });
    return { asked: picked.length, complete: !picked.length };
  }
  // (the site's Triggers tab: how each watch's fetching goes, and "Try again now" once the person passed the site's check)
  const fillsNow = () => Object.fromEntries([...fills].map(([id, x]) => [id, Object.assign({}, x)]));
  function resumeFill(id) {
    const x = fills.get(id);
    if (!x) return false;
    Object.assign(x, { pausedUntil: 0, pause: 0, empty: 0, reason: "", translating: false });
    return true;
  }
  // Firefox: the background page is this page, so the scheduler calls these directly; in Chrome it asks over a message (below).
  self.__checkWatch = checkWatch;
  self.__fetchFound = fetchFound;
  self.__fills = fillsNow; // (tests)
  self.__bulkScale = (x) => { bulkScale = x; };
  self.__resumeFill = resumeFill;
  // (e2e/live-sites.test.js, in the dev browser: what Import to library reads, the same way, with nothing saved: a source's chapter list, and one chapter)
  self.__readListDry = async (url) => {
    const toc = RawSources.tocFor(url);
    if (!toc) throw new Error((RawSources.hostOf(url) || "that site") + " has no chapter list reader in this extension");
    return (await readList(toc, String(url).split("#")[0])).map((c) => c.url);
  };
  self.__readChapterDry = async (url) => {
    const read = await readChapter(await fetchChapter(url), url, undefined, undefined, await listAround(url).catch(() => null));
    return { chars: (read.text || "").length, pictures: (read.urls || []).length, next: read.next || null, missing: read.missing || null };
  };
  // Calibrate's look, before a rule is saved: a list (its first two pages) and a chapter read with it the way Import to library will read them, in the extension's own
  // requests; nothing is kept. -> { list: { count, first, last } (more: true, there are more pages) or { error }, chapter: { chars, pictures } or { error } } (each when it was asked for)
  // whole: the list to its end (up to TRY_PAGES of its pages), and whether it has its chapters more than once
  const TRY_PAGES = 60;
  // first: that list's first chapter read too (another book of the site than the one the rule was made on)
  async function tryRule({ spec, list, chapter, whole, first }) {
    const v = UserRules.validate(spec, UserRules.baseFor(UserRules.cleanHost(spec && spec.host)));
    if (!v.ok) throw new Error(v.errors.map((e) => e.message).join(" "));
    const mine = (u) => u && RawSources.hostOf(u) === v.spec.host;
    return UserRules.trying(v.spec, async () => {
      const out = {};
      if (mine(list)) {
        let at = { done: 1, total: 1, count: 0 };
        try {
          const toc = RawSources.tocFor(list);
          if (!toc) throw new Error("the rule has no chapter list");
          const got = await readList(toc, String(list).split("#")[0], (s) => { at = s; }, () => at.done >= (whole ? TRY_PAGES : 2));
          const once = whole || first ? RawSources.repeated(got) : null;
          out.list = { count: got.length, first: got.length ? got[0].title : "", last: got.length ? got[got.length - 1].title : "", ...(once ? { once } : {}) };
          if (!got.length) out.list = { error: "no chapters found" };
          else if (first) chapter = got[0].url;
        } catch (e) {
          out.list = at.count && e && e.message === STOPPED ? { count: at.count, more: true } : { error: String((e && e.message) || e) };
          if (first && out.list.more && typeof at.partial === "function") {
            // (the lowest number of what was read: a site's newest are the ones it may keep locked)
            const low = (c) => { const n = RawSources.numberOf(c.title); return n === null ? Infinity : n; };
            const rows = at.partial().slice().sort((x, y) => low(x) - low(y));
            if (rows.length) chapter = rows[0].url;
          }
        }
      }
      if (mine(chapter)) {
        try {
          const read = await readChapter(await fetchChapter(chapter), chapter);
          out.chapter = { chars: (read.text || "").length, pictures: (read.urls || []).length };
        } catch (e) {
          out.chapter = { error: String((e && e.message) || e) };
        }
      }
      return out;
    });
  }
  self.__tryRule = tryRule;
  self.__missingAfter = missingAfter; // (tests)
  // What reads the sites, for another file of the extension loaded in this page (the whole of a book as one file): the list, a chapter, a page or picture of a site
  self.ReaderEngine = { readList, readChapter, fetchChapter, fetchSite, turn, said, log, listAround, listContext };
  // A source's chapter list read once, the way the library's "Refresh chapters" reads it, and kept as the novel's list (the editions of your novels: LibraryHost.readList).
  const readSourceList = (url) => refreshSourceList("translation:" + url + "#list", {});

  const core = P2PCore.createP2P({
    adapter: direct ? directAdapter : proxyAdapter,
    log,
    role: "extension",
    build: EXT_BUILD, // (what the site's Triggers tab asks of it: watcher.js then "fetch" and "all"; a device that says less is an older build)
    library: typeof LibraryHost !== "undefined" ? LibraryHost.roomLink : undefined, // your library's records
    onRawRequest: saveOriginal,
    onRawStop: (key) => { if (inflight.has(key) && key.endsWith("#list")) stopped.add(key); }
  });

  if (typeof LibraryHost !== "undefined") {
    LibraryHost.room = core;
    LibraryHost.fetchChapter = saveOriginal; // (for the editions of your novels: a new chapter fetched and translated)
    LibraryHost.fills = fillsNow;
    LibraryHost.resumeFill = resumeFill;
    LibraryHost.readList = readSourceList;
    LibraryHost.setChapters(direct ? directAdapter : proxyAdapter);
  }
  const chapterSaved = (key, entry) => { if (typeof LibraryHost !== "undefined") LibraryHost.chapterSaved(key, entry); };
  core.start().catch((e) => log("start failed", e));

  if (direct) {
    ext.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const key of Object.keys(changes)) {
        if (key.startsWith(PREFIX) && changes[key].newValue) { core.onLocalSave(key, changes[key].newValue); chapterSaved(key, changes[key].newValue); }
      }
    });
  }

  // The library site's own tab (through site-bridge.js) connects directly: one more peer for the sync, with no network between the two.
  ext.runtime.onConnect.addListener((port) => {
    if (port.name !== "p2p-local" || typeof LibraryHost === "undefined" || !LibraryHost.fromSite(port.sender)) return; // only site-bridge.js, in a tab of the library site
    // (the site in this browser: its tab keeps a copy of this library, the records it writes come here, and what it tells of them is passed on)
    const link = core.addLocalPeer({ send: (obj) => port.postMessage(obj) }, { trusted: true });
    port.onMessage.addListener((m) => link.receive(m));
    port.onDisconnect.addListener(() => link.close());
  });

  ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    // the library site's tab reads a chapter's pictures
    if (msg.target === "img") {
      const ownPage = !sender.tab || (typeof sender.url === "string" && sender.url.startsWith(ext.runtime.getURL("")));
      if (typeof LibraryHost === "undefined" || (!ownPage && !LibraryHost.fromSite(sender))) { sendResponse({ error: "not the library's site" }); return; }
      answerPictures(String(msg.op || ""), Array.isArray(msg.args) ? msg.args : []).then((result) => sendResponse({ result }), (e) => sendResponse({ error: String((e && e.message) || e) }));
      return true; // answered later
    }
    // the library site's Import › From a link (site-bridge.js): read a book's link, or keep it
    if (msg.target === "import") {
      const ownPage = !sender.tab || (typeof sender.url === "string" && sender.url.startsWith(ext.runtime.getURL("")));
      if (typeof LibraryHost === "undefined" || (!ownPage && !LibraryHost.fromSite(sender))) { sendResponse({ error: "not the library's site" }); return; }
      const edits = msg.edits && typeof msg.edits === "object" ? msg.edits : null;
      const job = msg.op === "read" ? readLink(msg.url) : msg.op === "list" ? Promise.resolve().then(() => linkList(msg.url, msg.since))
        : msg.op === "add" ? addLink(msg.url, String(msg.title || "").slice(0, 300), edits)
        : msg.op === "chapter" ? linkChapter(msg.url) : msg.op === "picture" ? Promise.resolve().then(() => linkPicture(msg.url, msg.since)) : msg.op === "cover" ? linkCover(msg.url)
        : Promise.reject(new Error("not something Import does"));
      job.then((result) => sendResponse({ result }), (e) => sendResponse({ error: String((e && e.message) || e) }));
      return true; // answered later
    }
    if (msg.type === "p2p:log") return void sendResponse(recent.slice());
    if (msg.type === "p2p:status") {
      sendResponse(core.status());
      return; // sync response
    }
    if (msg.target === "p2p-host" && msg.type === "watch:check") {
      checkWatch(msg.watch).then((found) => sendResponse({ found }), (e) => sendResponse({ error: String((e && e.message) || e) }));
      return true; // answered later
    }
    if (msg.target === "p2p-host" && msg.type === "watch:fetch") {
      fetchFound(msg.items, msg.watch || {}, msg.opts || {}).then((r) => sendResponse(r), (e) => sendResponse({ error: String((e && e.message) || e) }));
      return true; // answered later
    }
    if (msg.target === "p2p-host" && msg.type === "rule:try") {
      tryRule(msg).then((result) => sendResponse({ result }), (e) => sendResponse({ error: String((e && e.message) || e) }));
      return true; // answered later
    }
    // The popup's Refresh details: fetch a chapter's text, its notes or a novel's details.
    if (msg.target === "p2p-host" && msg.type === "work") {
      const key = String(msg.key || "");
      const m = msg.meta || {};
      if (!P2PCore.kindOf(key)) { sendResponse({ error: "not a chapter's address" }); return; }
      const meta = { novelName: String(m.novelName || "").slice(0, 300), pageTitle: String(m.pageTitle || "").slice(0, 300), ahead: Math.max(0, Math.min(50, Math.floor(Number(m.ahead) || 0))),
        translate: !!m.translate, force: !!m.force, ...(Number.isFinite(m.notes) ? { notes: Math.max(0, Math.min(11, Math.floor(m.notes))) } : {}) };
      saveOriginal(key, meta).then(() => sendResponse({ ok: true }), (e) => sendResponse({ error: String((e && e.message) || e) }));
      return true; // answered later
    }
    // Chrome only: the service worker forwards storage events here.
    if (msg.target === "p2p-host") {
      if (msg.type === "changed") { core.onLocalSave(msg.key, msg.entry); chapterSaved(msg.key, msg.entry); }
    }
  });
})();
