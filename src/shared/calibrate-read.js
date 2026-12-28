// Calibrate, reading: what a selector finds on the screen and in the page as downloaded (its scripts not run), beside each other; the page's encoding; a page as its tab
// shows it, in place of its download. How the parts of Calibrate fit together: calibrate.js.
function calibrateRead(cal) {
  const { state, ext, save } = cal;

  // ---------- reading: the screen, and the page as downloaded ----------
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim();
  const abs = (u, base) => {
    try {
      return u ? new URL(u, base).href : "";
    } catch (e) {
      return "";
    }
  };
  const q = (doc, sel) => {
    try {
      return doc.querySelector(sel);
    } catch (e) {
      return null;
    }
  };
  const qa = (doc, sel) => {
    try {
      return [...doc.querySelectorAll(sel)];
    } catch (e) {
      return [];
    }
  };
  // (Firefox: content.fetch is the page's own fetch, with its cookies; Chrome's content script fetch is the page's origin already)
  const pageFetch = typeof content !== "undefined" && content && typeof content.fetch === "function" ? content.fetch.bind(content) : fetch.bind(window);
  // The site's check in place of the page: by its title or Cloudflare's own marks, or a captcha with hardly a link, a line or a picture beside it. A captcha alone says
  // nothing: a page has one in its comment form (mangakatana.com's chapters), and Cloudflare puts a script of its own in the pages it lets through.
  const CHECK_TITLE = /just a moment|attention required|checking your browser|verify(?:ing)? you are human|security check|one more step|making sure you.{1,8}re not a bot|请稍候|請稍候|ddos protection/i;
  function isCheck(html) {
    const told = html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
    if ((html.match(/<a\s[^>]*href/gi) || []).length >= 12 || (html.match(/<img\b/gi) || []).length >= 4 || told.length > 1500) return false;
    const title = (/<title[^>]*>([^<]*)/i.exec(html) || [])[1] || "";
    return CHECK_TITLE.test(title) || /_cf_chl_opt|cf-chl-|cf-turnstile|g-recaptcha|h-captcha|hcaptcha\.com/i.test(html);
  }
  const fetched = new Map(); // address -> its bytes as the site sent them
  function fetchRaw(url) {
    if (!fetched.has(url)) fetched.set(url, (async () => {
      let res, bytes;
      try {
        res = await pageFetch(url, { credentials: "include" });
        // (copied: in Firefox the bytes of the page's own fetch are the page's, and a part of them can't be taken: "Permission denied")
        const got = new Uint8Array(await res.arrayBuffer());
        bytes = new Uint8Array(got.length);
        bytes.set(got);
      } catch (e) {
        return { error: "The download failed: " + e.message };
      }
      return { bytes, type: res.headers.get("content-type"), status: res.status, ok: res.ok, url: res.url || url };
    })());
    return fetched.get(url);
  }
  // The rule's own reading of a page's bytes, with the encoding the steps found (state.charset) in place of the extension's guess
  const ruleHere = (url) => ({ ...(RawSources.ruleFor(url) || {}), ...(state.charset ? { charset: state.charset } : {}) });
  const downloads = new Map(); // address + encoding -> { doc, html, url, charset } (doc: its scripts taken out, as the engine reads it; html: as sent)
  async function download(url) {
    url = String(url).split("#")[0];
    await cal.encodingChecked;
    const key = url + " " + (state.charset || "");
    if (!downloads.has(key)) downloads.set(key, (async () => {
      const r = await fetchRaw(url);
      if (r.error) return r;
      const charset = RawSources.charsetOf(r.bytes, r.type, ruleHere(url));
      const html = RawSources.decode(r.bytes, r.type, ruleHere(url));
      if (r.status === 403 || r.status === 503 || isCheck(html)) return { check: true };
      if (!r.ok) return { error: "The download answered " + r.status };
      return { doc: new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html"), html, url: r.url, charset };
    })().catch((e) => ({ error: "The download can't be read: " + e.message }))); // (said in the bar, which would wait for it forever)
    return downloads.get(key);
  }
  // the screen as it is now, as a document of its own (readText changes what it reads)
  const snapshot = () => new DOMParser().parseFromString("<!doctype html>" + document.documentElement.outerHTML, "text/html");

  // ---------- read as shown ----------
  // What the download does not have, or the site refuses, but the screen shows: the rule reads those pages as a tab of the site shows them (user-rules.js toc.shown for
  // the list, shown for the chapters; book-visit.js shown). From the pick on, the steps read this page's screen where they read its download, and another page
  // through a tab opened in the background, as the extension will.
  const isShown = (part) => !!(state.shown && state.shown[part]); // (part: "list" or "text")
  const wantOf = (part) => (part === "list" ? { list: state.picks.list || "", ...(state.open ? { open: state.open } : {}), ...(state.rows ? { rows: state.rows } : {}) } : { text: state.pictures ? "" : state.picks.text || "", images: state.pictures ? state.picks.images || "" : "", ...(state.pictures && isShown("scroll") ? { scroll: true } : {}), ...(state.pictures && isShown("turn") ? { turn: state.shown.turn } : {}) });
  const inTabs = new Map(); // address -> the page as its tab showed it
  function pageOf(url, part) {
    url = String(url).split("#")[0];
    if (!isShown(part)) return download(url);
    if (url === location.href.split("#")[0]) {
      const html = "<!doctype html>" + document.documentElement.outerHTML;
      return Promise.resolve({ doc: new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html"), html, url, charset: "utf-8" });
    }
    const key = url + " " + JSON.stringify(wantOf(part));
    if (!inTabs.has(key)) inTabs.set(key, ext.runtime.sendMessage({ type: "site:shown", url, want: wantOf(part) }).catch((e) => ({ ok: false, error: e.message }))
      .then((r) => (r && r.ok ? { doc: new DOMParser().parseFromString(RawSources.stripScripts(r.html), "text/html"), html: r.html, url: r.url, charset: "utf-8", pictures: r.pictures || null } : { error: "Its tab: " + ((r && r.error) || "no answer") })));
    return inTabs.get(key);
  }

  // ---------- the page's encoding ----------
  // A page that says no encoding (or says it wrong) is read by the extension in the one its bytes read best in (RawSources.charsetOf); the browser makes its
  // own guess, and the screen is what the person sees. When the page as downloaded reads like the screen only in the browser's encoding, that encoding is
  // the rule's (charset) and every download is read in it. (GBK and GB18030 read the same.)
  const canon = (cs) => {
    try {
      const e = new TextDecoder(cs).encoding;
      return e === "gbk" ? "gb18030" : e;
    } catch (e) {
      return "";
    }
  };
  const brokenIn = (t) => (String(t || "").match(/\uFFFD/g) || []).length;
  // the screen's lines (those with letters outside ASCII, when there are enough: they are what an encoding changes)
  function screenLines() {
    const seen = new Set();
    const lines = String(document.body ? document.body.innerText : "").split("\n").map(norm).filter((l) => l.length >= 4 && !seen.has(l) && seen.add(l));
    const wide = lines.filter((l) => /[^\x00-\x7f]/.test(l));
    return (wide.length >= 5 ? wide : lines).slice(0, 200);
  }
  function readsLike(html, lines) {
    const body = new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html").body;
    const text = norm(body ? body.textContent : "");
    return { found: lines.filter((l) => text.includes(l)).length, broken: brokenIn(text) };
  }
  async function checkEncoding() {
    const shown = canon(document.characterSet);
    const url = location.href.split("#")[0];
    if (!shown) return;
    const r = await fetchRaw(url);
    if (r.error || !r.ok) return;
    const guessed = canon(RawSources.charsetOf(r.bytes, r.type, ruleHere(url)));
    if (!guessed || guessed === shown) return;
    const lines = screenLines();
    if (!lines.length) return;
    const ours = readsLike(new TextDecoder(guessed).decode(r.bytes), lines);
    const theirs = readsLike(new TextDecoder(shown).decode(r.bytes), lines);
    if (theirs.found >= ours.found + Math.max(2, lines.length * 0.15) || (theirs.found >= ours.found && ours.broken > theirs.broken + 10)) {
      state.charset = new TextDecoder(document.characterSet).encoding;
      state.charsetWas = new TextDecoder(guessed).encoding;
      await save();
    }
  }

  const LAZY = ["data-src", "data-original", "data-lazy-src", "data-url", "src"];
  function coverIn(el, base, live) {
    if (!el) return "";
    if (el.tagName === "META") return abs(el.getAttribute("content"), base);
    const img = el.tagName === "IMG" ? el : el.querySelector("img");
    if (img) for (const a of LAZY) {
      const v = img.getAttribute(a);
      if (v && !/^data:/i.test(v)) return abs(v, base);
    }
    const style = live ? getComputedStyle(el).backgroundImage : el.getAttribute("style") || "";
    const bg = /url\(["']?([^"')]+)/.exec(style);
    return bg ? abs(bg[1], base) : "";
  }
  // (a chapter in a menu: UserRules.leadsTo)
  const hrefOf = (a, base) => abs(UserRules.leadsTo(a, base, state.option), base).split("#")[0];
  // (each address once, the first link's title or the first with words in it, as the engine reads a list: RawSources linksUnder)
  function listIn(doc, sel, base, titleDrop, titleIn) {
    const seen = new Map();
    const wordless = new Set();
    for (const a of qa(doc, sel)) {
      const c = { title: UserRules.nameIn(a, titleDrop, titleIn), href: hrefOf(a, base) };
      if (!/^https?:/.test(c.href)) continue;
      const words = !!norm(a.textContent);
      const had = seen.get(c.href);
      if (!had) { seen.set(c.href, c); if (!words) wordless.add(c.href); }
      else if (words && wordless.delete(c.href)) had.title = c.title;
    }
    return [...seen.values()];
  }
  function linkIn(doc, sel, base) {
    const el = q(doc, sel);
    const a = el && (el.closest("a") || el.querySelector("a"));
    return a ? abs(a.getAttribute("href"), base).split("#")[0] : "";
  }
  const junkSel = () => ["script, style, ins, iframe", ...state.junk].join(", ");
  function boxIn(doc, sel) {
    const t = RawSources.readText(doc.cloneNode(true), { selector: sel, junk: junkSel(), junkLines: state.junkLines }).text; // (readText changes what it reads: the download is kept as it came)
    const all = t ? t.split("\n").map(norm).filter(Boolean) : [];
    return { chars: t.length, lines: all.length, first: all[0] || "", all };
  }
  // What a pick reads, from a document: the screen (live) or the download
  function readWith(kind, doc, sel, base, live) {
    if (kind === "text") {
      const el = q(doc, sel);
      return el ? norm(el.textContent) : "";
    }
    if (kind === "cover") return coverIn(q(doc, sel), base, live);
    if (kind === "list") return listIn(doc, sel, base);
    if (kind === "link") return linkIn(doc, sel, base);
    if (kind === "box") return boxIn(doc, sel);
    return null;
  }
  const empty = (kind, v) => (kind === "list" ? !v.length : kind === "box" ? !v.chars : !v);
  // The same picture in another size: /_next/image?url=<it>&w=1200 and &w=640, or cover.jpg?w=200
  function samePicture(a, b) {
    const of = (t) => {
      try {
        const u = new URL(t, location.href);
        const rest = [];
        u.searchParams.forEach((v, k) => { if (!/^(?:w|h|q|s|width|height|size|quality|resize|fit|crop|dpr|format|fm|auto|v|ver|t|ts|time)$/i.test(k)) rest.push(k + "=" + v); });
        return u.origin + u.pathname + "?" + rest.sort().join("&");
      } catch (e) {
        return t;
      }
    };
    return !!a && !!b && of(a) === of(b);
  }
  // (what a pick tried is, in the bar's words)
  const STATUS = { same: "Same in the download", screen: "Only on screen", differ: "Different in the download", missing: "Not in the download", check: "The download is the site's check page", error: "", testing: "Testing…" };
  // -> { status: "same" | "differ" | "missing" | "check" | "error", live, down, note }
  async function test(kind, sel) {
    if (kind === "pictures") return testPictures(sel);
    const live = kind === "box" ? readWith(kind, snapshot(), sel, location.href, false) : readWith(kind, document, sel, location.href, true);
    const d = await (kind === "link" ? pageOf(location.href, "text") : download(location.href));
    // (a book's title, cover, author or synopsis only on the screen will do: Import to library reads them from the open page, book-capture.js)
    const shown = (kind === "text" || kind === "cover") && live;
    if (d.check) return { status: shown ? "screen" : "check", live };
    if (d.error) return { status: "error", live, note: d.error };
    const down = readWith(kind, d.doc, sel, d.url, false);
    if (empty(kind, down)) return { status: shown ? "screen" : "missing", live, down };
    let same;
    const textOf = (v) => (typeof v === "string" ? v : v && v.all ? v.all.join("\n") : "");
    if ((kind === "text" || kind === "box") && brokenIn(textOf(down)) > brokenIn(textOf(live)) + 2) return { status: "differ", live, down, note: "Broken characters (\uFFFD) in the download" };
    if (kind === "list") {
      const have = new Set(down.map((c) => c.href));
      same = down.length >= live.length && live.every((c) => have.has(c.href));
      // the same chapters with other titles: the page read in another encoding than the screen's, or titles its script puts there
      const titled = new Map(down.map((c) => [c.href, c.title]));
      const both = live.filter((c) => c.title && titled.has(c.href));
      const off = both.filter((c) => titled.get(c.href) !== c.title);
      if (same && both.length && off.length > both.length * 0.2) return { status: "differ", live, down, note: "Titles differ in the download", sample: { screen: off[0].title, download: titled.get(off[0].href) } };
    } else if (kind === "box") {
      // the words themselves, not only how many: a page whose script changes its text after it loads (oop.tw turns the last paragraphs round)
      const have = new Set(down.all);
      const lines = live.all.filter((l) => l.length >= 6);
      const off = lines.filter((l) => !have.has(l));
      same = down.chars >= live.chars * 0.9 && off.length <= lines.length * 0.1;
      if (off.length > lines.length * 0.1) {
        const at = live.all.indexOf(off[0]);
        return { status: "differ", live, down, note: off.length + " of " + lines.length + " lines on screen are not in the download", sample: { screen: off[0], download: down.all[at] || "" } };
      }
    } else same = down === live || (kind === "cover" && samePicture(down, live));
    if (kind === "link" && isShown("text")) return { status: same ? "same" : "differ", live, note: "Read as shown" }; // (the screen itself)
    return { status: same ? "same" : "differ", live, down };
  }

  // The chapter's pictures on screen and in the download: the download's <img>s, else the page's own data (an Astro island), else a list in its script that
  // names the pictures the screen shows (UserRules.scriptPicturesFor; also when the download's <img>s are fewer than the list's)
  async function testPictures(sel) {
    const live = ImageChapter.urlsOf(document, sel, location.href);
    const made = qa(document, sel).filter((i) => i.tagName === "IMG" && /^(blob|data):/i.test(i.currentSrc || i.getAttribute("src") || "") && !ImageChapter.imgUrl(i, location.href)).length;
    const d = await download(location.href);
    if (d.check) return { status: "check", live };
    if (d.error) return { status: "error", live, note: d.error };
    const down = ImageChapter.urlsOf(d.doc, sel, d.url);
    const have = new Set(down);
    const off = live.filter((u) => !have.has(u)).length;
    if (down.length && !off) return { status: "same", live, down };
    const found = live.length ? UserRules.scriptPicturesFor(d.html, live, location.href) : null;
    if (found && found.count > down.length) return { status: "same", live, down: UserRules.picturesInScript(d.html, found.scriptPictures, d.url), scriptPictures: found.scriptPictures, note: "Listed in the page's script (" + found.scriptPictures.name + ")" };
    if (down.length) return { status: "differ", live, down, note: off + " of " + live.length + " pictures on screen are not in the download" };
    const props = ImageChapter.urlsFromProps(d.doc, d.url);
    if (props.length) return { status: "same", live, down: props, note: "In the page's data" };
    return { status: "missing", live, down, note: made ? "The page's script makes these pictures" : "" };
  }

  // (a list that is data in the page itself, window.__DATA__ or __NEXT_DATA__: its other pages are the page's own, so they are still asked for)
  const inPage = (source = state.source) => !!(source && source.json && source.json.script);

  // ---------- addresses ----------
  const bare = (u) => String(u || "").split("#")[0].replace(/\/$/, "");
  const pageKey = (u) => String(u || "").replace(/#(?![!/]).*$/, "").replace(/\/$/, ""); // (#/ and #! are a page's address on a site drawn by its script)

  Object.assign(cal, {
    norm, abs, q, qa, download, isShown, pageOf, checkEncoding, hrefOf, listIn, linkIn, junkSel, boxIn, test, inPage, bare, STATUS, pageKey
  });
}
