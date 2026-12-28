// Calibrate, Save: the rule made of the picks, tried by the extension itself on this book and another one, and kept or copied.
function calibrateSave(cal) {
  const { state, ext, save, host, KEY } = cal;
  const { norm, pageKey, abs, download, q, isShown, inPage, pageOf, STATUS, linkIn } = cal; // calibrate-read.js
  const { step, STEPS, skipped, labelOf } = cal; // calibrate-steps.js
  const { orderNow } = cal; // calibrate-list.js
  const { picturesIn, chapterRead } = cal; // calibrate-chapter.js
  const { el, btn, $, row, pagesSaid, onceRow } = cal; // calibrate-bar.js

  // ---------- another book of the site ----------
  // How many chapters a page says its book has ("354 chapters", "Chapters (354)", "共1234章"), the first it says, links aside (another book's card says its own); 0 when it says none
  const COUNT_WORDS = "chapters|episodes|глав[аы]?|chapitres|cap[ií]tulos|chương|章|화|話|话";
  const COUNT_SAID = [new RegExp("(?<!第\\s?)(?<![\\d.,])(\\d{1,3}(?:[,.\\s]\\d{3})+|\\d+)\\s*(?:" + COUNT_WORDS + ")(?![\\p{L}\\d])", "iu"), new RegExp("(?:^|\\s)(?:chapters|episodes|章节数|总章节)\\s*[:：(]?\\s*(\\d{1,3}(?:[,.\\s]\\d{3})+|\\d+)\\s*\\)?$", "iu")];
  function chaptersSaid(doc) {
    const word = new RegExp(COUNT_WORDS + "|章节", "i");
    const walk = doc.createTreeWalker(doc.body || doc.documentElement, 4);
    for (let n = walk.nextNode(), seen = 0; n && seen < 400; n = walk.nextNode()) {
      if (!word.test(n.nodeValue)) continue;
      seen++;
      const p = n.parentElement;
      if (!p || p.closest("script, style, noscript, option, a[href]:not([href^='#'])")) continue;
      for (let e = p, up = 0; e && up < 3; up++, e = e.parentElement) {
        const t = norm(e.textContent);
        if (t.length > 40) break;
        const m = COUNT_SAID.map((r) => r.exec(t)).find(Boolean);
        const k = m ? Number(m[1].replace(/\D/g, "")) : 0;
        if (k > 0 && k < 20000) return k;
      }
    }
    return 0;
  }
  // Links to the site's other books on a page: addresses made as the book's own is (/novel/8kL3 beside /novel/pdQ0), those whose card names the highest chapter first
  function otherBooks(doc, base, book) {
    const parts = (u) => { try { const x = new URL(u, base); return x.host === location.host && !x.search ? x.pathname.split("/").filter(Boolean) : null; } catch (e) { return null; } };
    const own = parts(book);
    if (!own || own.length < 2) return []; // (/some-name: every page of the site is made so)
    const like = (a, b) => /^\d+$/.test(a) === /^\d+$/.test(b) && (/\.\w{3,5}$/.exec(a) || [""])[0] === (/\.\w{3,5}$/.exec(b) || [""])[0];
    const listed = new Set((state.list || []).map(pageKey));
    const got = new Map();
    for (const a of doc.querySelectorAll("a[href]")) {
      const s = parts(a.getAttribute("href"));
      if (!s || s.length !== own.length || s[0] !== own[0] || !s.every((x, i) => like(x, own[i])) || s.every((x, i) => x === own[i])) continue;
      if (own.length > 2 && s[1] === own[1] && !own.slice(0, -1).every((x) => /^[a-z]{2,}$/i.test(x))) continue; // (a page of this book: /novel/<id>/reviews; /en/novel/<id> has the site's folders before it)
      const url = pageKey(abs(a.getAttribute("href"), base));
      if (!url || listed.has(url) || /\/(?:page|genre|tag|category|author)\//i.test(url)) continue;
      const card = norm((a.closest("li, article, tr") || a.parentElement || a).textContent).slice(0, 400);
      const most = Math.max(0, ...[...card.matchAll(/(?:ch(?:ap(?:ter)?)?s?\.?\s*#?\s*)(\d{1,5})|(\d{1,5})\s*(?:chapters|chs?\b)/gi)].map((m) => Number(m[1] || m[2])));
      const was = got.get(url) || { url: abs(a.getAttribute("href"), base).split("#")[0], name: "", most: 0 };
      // (the longest of its texts: a card's rating and views are beside the name)
      const texts = [...a.querySelectorAll("*"), a].flatMap((e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => norm(n.nodeValue)));
      const name = texts.sort((x, y) => y.length - x.length)[0] || norm((a.querySelector("img") || { alt: "" }).alt);
      got.set(url, { url: was.url, name: was.name || name.slice(0, 60), most: Math.max(was.most, most) });
    }
    return [...got.values()].sort((a, b) => b.most - a.most).slice(0, 5);
  }
  // The rule on another book, read by the extension: its list (against what its page says it has) and its first chapter. A rule made on a short book can hold for less
  // of a long one (atsu.moe: 40 of 3,281), or say this book's name somewhere.
  async function anotherBook(spec, res, mine) {
    const on = () => mine === trials && step().kind === "review";
    if (!(state.others || []).length) {
      const d = await download(new URL("/", location.href).href).catch(() => null);
      if (!on()) return;
      state.others = d && d.doc ? otherBooks(d.doc, d.url || location.origin + "/", (state.bookPages || [])[0] || state.bookAt) : [];
    }
    const book = (state.others || [])[0];
    if (!book) return;
    const r = el("div", { class: "row" });
    r.append(el("span", { class: "k" }, "Another book"), el("span", { class: "v" }, "Testing…"));
    res.append(r);
    const [got, page] = await Promise.all([
      ext.runtime.sendMessage({ type: "rule:try", spec, list: book.url, first: true }).catch((e) => ({ error: e.message })),
      download(book.url).catch(() => null)
    ]);
    if (!on() || !r.isConnected) return;
    const out = (got && got.result) || {};
    const l = out.list || { error: (got && got.error) || "No answer" }, c = out.chapter;
    if (l.once && !state.once && !state.repeats) {
      // (that book has each chapter from more than one uploader)
      state.repeats = l.once;
      state.once = true;
      return void save().then(review);
    }
    const said = page && page.doc ? chaptersSaid(page.doc) : 0;
    const chips = el("div", { class: "picks" });
    const chip = (kind, text) => chips.append(el("span", { class: "chip " + kind }, text));
    const titled = page && page.doc && state.picks.title ? q(page.doc, state.picks.title) : null;
    const name = (titled && norm(titled.textContent)) || book.name || decodeURIComponent(book.url.split("/").pop());
    chips.append(el("span", {}, name.length > 40 ? name.slice(0, 39) + "…" : name));
    const less = !l.error && !l.more && fewer(l.count, said);
    chip(l.error ? "error" : less ? "missing" : "same", l.error ? "Chapter list: " + l.error : l.count.toLocaleString() + (l.more ? "+" : "") + " chapters" + (less ? ", its page says " + said.toLocaleString() : ""));
    if (c) chip(c.error ? "error" : "same", c.error ? "Chapter: " + c.error : c.pictures ? c.pictures + (c.pictures === 1 ? " picture" : " pictures") : c.chars.toLocaleString() + " characters");
    if (l.error || less) chips.append(btn("Pick its list", () => {
      // (what is picked stays; the list is picked again there)
      Object.assign(state, { step: "list", relist: true, nextChapter: "", bookAt: "", home: "", bookPages: [], others: [{ url: state.home || state.bookAt, name: "", most: 0 }], said: 0, onChapter: false, chapterHere: false });
      save().then(() => { location.href = book.url; });
    }));
    r.lastChild.replaceWith(chips);
  }
  // (a few less than a page says is a chapter not out yet, or one counted twice)
  const fewer = (n, said) => said > n * 1.1 + 3;

  // ---------- review and save ----------
  // The folders of the site this book and its chapters are in ("/novels/"), for a site with books of another kind in another folder; [] when the addresses do not say
  function foldersHere() {
    const folderOf = (u) => {
      let parts = [];
      try {
        parts = new URL(u).pathname.split("/").filter(Boolean).slice(0, -1);
      } catch (e) {
        return "";
      }
      const n = /^[a-z]{2}(?:-[a-z]{2})?$/i.test(parts[0] || "") ? 2 : 1; // (/en/novels/)
      return parts.length >= n && parts.slice(0, n).every((p) => /^[a-z][a-z_]*(?:-[a-z]{1,8})?$/i.test(p)) ? "/" + parts.slice(0, n).join("/") + "/" : "";
    };
    const pages = [state.bookAt, (state.first && state.first.href) || (state.list && state.list[0]), state.nextChapter].filter(Boolean).map(folderOf);
    return pages.length > 1 && pages.every(Boolean) ? [...new Set(pages)] : [];
  }
  // Was the site's rule made for its books in another folder? (then this one is kept beside it: user-rules.js sections)
  function madeElsewhere(rule, base, under) {
    const among = (s) => (s.under || []).some((f) => under.includes(f));
    if (!under.length) return false;
    if (!rule) return !!(base && base.toc && typeof base.toc.url === "function" && !state.pictures && (base.pictures || base.images) && !base.toc.url(state.bookAt)); // (a built-in rule of a comics site, and a novel)
    if ((rule.sections || []).some(among)) return true;
    if (rule.under) return !among(rule);
    // (a rule for comics and a novel now, or the other way round: asurascans.com)
    const j = rule.json || {};
    const pics = !!(rule.images || rule.scriptPictures || j.pictures || j.images || (rule.toc && rule.toc.gallery));
    const now = !!(state.pictures || state.gallery);
    if ((pics || rule.selector || j.text) && (now || state.picks.text) && pics !== now) return true;
    const at = rule.toc && rule.toc.listUrl && rule.toc.listUrl.match;
    try {
      return !!at && !new RegExp(at).test(state.bookAt);
    } catch (e) {
      return false;
    }
  }
  function specOf(old) {
    const p = state.picks;
    const spec = { ...(old || {}), host };
    const book = {};
    for (const f of ["title", "cover", "author", "description"]) if (p[f]) book[f] = p[f];
    if (Object.keys(book).length) spec.book = { ...((old && old.book) || {}), ...book };
    if (state.gallery) {
      // one chapter, the book's own page: its links to its pages in place of any list (only the pause between requests stays)
      const gap = old && old.toc && old.toc.gap;
      spec.toc = { ...(gap ? { gap } : {}), gallery: state.gallery.selector, ...(state.gallery.listUrl ? { listUrl: state.gallery.listUrl } : {}) };
    } else if (p.list) {
      spec.toc = { ...((old && old.toc) || {}), list: p.list };
      delete spec.toc.gallery;
      delete spec.toc.boxes;
      delete spec.toc.pick;
      delete spec.toc.json;
      delete spec.toc.post;
      if (state.source) {
        const from = state.source;
        if (from.listUrl) spec.toc.listUrl = from.listUrl;
        else delete spec.toc.listUrl;
        delete spec.toc.titleDrop;
        delete spec.toc.titleIn;
        if (from.json) {
          spec.toc.json = from.json;
          delete spec.toc.list;
        } else {
          spec.toc.list = from.list;
          if (from.post) spec.toc.post = true;
          if (from.titleDrop) spec.toc.titleDrop = from.titleDrop;
        }
        spec.toc.reverse = !!from.reverse;
      } else if (state.listUrl) spec.toc.listUrl = state.listUrl;
      else delete spec.toc.listUrl;
      if (isShown("list") && !state.source) spec.toc.shown = true;
      else delete spec.toc.shown;
      if (state.rows && spec.toc.shown) spec.toc.rows = state.rows;
      else delete spec.toc.rows;
      if (state.option && !state.source) spec.toc.option = state.option;
      else delete spec.toc.option;
      if (spec.toc.shown && state.open) spec.toc.open = state.open;
      else delete spec.toc.open;
      if (state.sort) spec.toc.reverse = false; // (sorted by number: the oldest first, whatever the HTML's order)
      else if (orderNow()) spec.toc.reverse = orderNow() === "desc";
      if (state.sort) spec.toc.sort = state.sort;
      else delete spec.toc.sort;
      if (state.once) spec.toc.once = true;
      else delete spec.toc.once;
      if (!state.source && (state.titleDrop || state.titleIn || !(old && old.toc && old.toc.list === p.list))) { // (the list as it was: what the rule had stays)
        for (const k of ["titleDrop", "titleIn"]) {
          if (state[k]) spec.toc[k] = state[k];
          else delete spec.toc[k];
        }
      }
    }
    if (state.pages && !state.gallery) spec.toc = { ...(spec.toc || {}), pages: state.pages };
    else if (state.pages === null && spec.toc) delete spec.toc.pages; // ("One page")
    if (state.dataText) {
      spec.json = state.dataText;
      for (const k of ["selector", "images", "scriptPictures"]) delete spec[k];
    } else if (state.pictures && (p.images || state.scriptPictures)) {
      // a comic: its pictures, the engine's picture branch (p2p-host.js readChapter); no text selector
      if (p.images) spec.images = p.images;
      if (state.scriptPictures) spec.scriptPictures = state.scriptPictures;
      else delete spec.scriptPictures;
      delete spec.selector;
      delete spec.json;
    } else if (p.text) {
      spec.selector = p.text;
      delete spec.images;
      delete spec.scriptPictures;
      delete spec.json;
    }
    if (state.dataText || state.pictures || p.text) {
      if (isShown("text") && !state.dataText) spec.shown = true;
      else delete spec.shown;
      if (isShown("text") && isShown("scroll") && state.pictures) spec.scroll = true;
      else delete spec.scroll;
      if (isShown("text") && isShown("turn") && state.pictures) spec.turn = state.shown.turn;
      else delete spec.turn;
    }
    if (state.charset) spec.charset = state.charset;
    if (state.junk.length) spec.junk = [...new Set([...String((old && old.junk) || "").split(/\s*,\s*/).filter(Boolean), ...state.junk])].join(", ");
    if ((state.junkLines || []).length) spec.junkLines = [...new Set([...((old && old.junkLines) || []), ...state.junkLines])];
    if (p.next) spec.nav = { ...((old && old.nav) || {}), next: p.next };
    if (state.parts) spec.parts = true;
    else if (state.parts === false) delete spec.parts;
    return spec;
  }
  async function review() {
    cal.picking = false;
    const saved = (await ext.storage.local.get("userRules")).userRules || {};
    const rule = saved[host] && saved[host].spec;
    const under = foldersHere();
    const elsewhere = madeElsewhere(rule, UserRules.baseFor(host), under);
    const only = under.length > 0 && (state.only === undefined ? elsewhere : state.only);
    // (what the rule had for this part of the site stays where nothing was picked now)
    const had = rule && UserRules.partAt(rule, state.bookAt || location.href);
    const mine = specOf(only && had && !((rule.sections || []).length && UserRules.sectionAt(rule, state.bookAt) >= 0) ? null : had);
    if (under.length) mine.under = under;
    else delete mine.under;
    const spec = only ? UserRules.withPart(rule || { host }, mine) : UserRules.withPart(rule || {}, mine, true);
    const v = UserRules.validate(spec, UserRules.baseFor(host));
    $(".step").textContent = "Save";
    $(".of").textContent = STEPS.length + "/" + STEPS.length;
    $(".ask").textContent = host;
    const res = $(".res");
    res.replaceChildren();
    for (const s of STEPS.slice(0, -1)) {
      if (skipped(s.id)) continue;
      if (s.id === "list" && state.gallery) {
        res.append(row("One chapter", (state.gallery.count > 1 ? state.gallery.count + " pages  ·  " : "") + state.gallery.selector));
        continue;
      }
      const sel = s.id === "junk" ? [...state.junk, ...(state.junkLines || []).map((l) => "“" + (l.length > 40 ? l.slice(0, 39) + "…" : l) + "”")].join(", ") : s.id === "pages" ? pagesSaid() : s.id === "text" && state.dataText ? "The site's data: " + state.dataText.to.replace(/^https?:\/\/[^/]+/, "")
        : s.id === "text" && state.pictures ? (state.scriptPictures ? "The page's script: " + state.scriptPictures.name : state.picks.images)
        : s.id === "list" && state.source ? inPage() ? "The page's data: " + state.source.json.script : (state.source.json ? "The site's data: " : state.source.list + "  ·  ") + state.source.listUrl.to.replace(/^https?:\/\/[^/]+/, "")
        : state.picks[s.id];
      res.append(row(labelOf(s), sel || "—"));
    }
    if (under.length && (rule || elsewhere)) {
      const r = row("For", ""), picks = el("div", { class: "picks" });
      const pick = (to) => () => { state.only = to; save().then(review); };
      picks.append(btn(host + under[0], pick(true), only ? "on" : ""), btn("All of " + host, pick(false), only ? "" : "on"));
      r.lastChild.replaceWith(picks);
      res.append(r);
    }
    if (state.charset) res.append(row("Encoding", state.charset));
    if (state.repeats) res.append(onceRow(state.repeats, !state.once, (all) => { state.once = !all; save().then(review); })); // (seen in the whole list, read below)
    else if (state.once) res.append(row("Uploads", "One of each"));
    if (!state.once && !state.gallery) res.append(row("Order", (state.sort ? "By chapter number" : orderNow() === "desc" ? "Newest first" : orderNow() === "asc" ? "Oldest first" : "—")));
    if (state.parts) res.append(row("Chapter pages", "Joined"));
    // a book of one chapter: its last page tried, as downloaded (the same picture as the first page's is the site's, not the story's)
    if (state.gallery && state.picks.images && state.gallery.count > 1) {
      const n = state.gallery.count;
      const r = el("div", { class: "row" });
      r.append(el("span", { class: "k" }, "Page " + n), el("span", { class: "v" }, "Testing…"));
      res.append(r);
      Promise.all([pageOf(state.list[0], "text"), pageOf(state.list[state.list.length - 1], "text")]).then(([a, b]) => {
        const got = b.doc ? picturesIn(b) : [];
        const same = got.length && a.doc && picturesIn(a).includes(got[0]);
        r.lastChild.replaceWith(b.check ? el("span", { class: "chip check" }, STATUS.check) : b.error ? el("span", { class: "chip error" }, b.error) : !got.length ? el("span", { class: "chip missing" }, "No picture found")
          : same ? el("span", { class: "chip missing" }, "The same picture as page 1") : el("span", { class: "chip same" }, got.length === 1 ? "1 picture" : got.length + " pictures"));
      });
    }
    // the text selector tried on the next chapter, as downloaded (all its pages, when the chapter goes on over more)
    const nextHref = state.nextChapter || (state.picks.next ? linkIn(document, state.picks.next, location.href) : "");
    if ((state.picks.text || state.dataText || (state.pictures && (state.picks.images || state.scriptPictures))) && nextHref) {
      const r = el("div", { class: "row" });
      r.append(el("span", { class: "k" }, "Next chapter"), el("span", { class: "v" }, "Testing…"));
      res.append(r);
      chapterRead(nextHref).then((c) => {
        const got = state.pictures ? c.pictures : c.chars;
        const said = (state.pictures ? c.pictures + " pictures" : c.chars.toLocaleString() + " characters") + (c.pages > 1 ? ", " + c.pages + " pages" : "");
        r.lastChild.replaceWith(c.check ? el("span", { class: "chip check" }, STATUS.check) : got ? el("span", { class: "chip same" }, said) : el("span", { class: "chip missing" }, state.pictures ? "No pictures found" : "No text found"));
      });
    }
    if (!v.ok) for (const e of v.errors) res.append(row(e.field, e.message, "missing"));
    else trial(v.spec, nextHref, res);
    const acts = $(".acts");
    acts.replaceChildren();
    const saveBtn = btn("Save rule", async () => {
      await UserRules.keep(ext, v.spec);
      ext.storage.onChanged.removeListener(cal.onStored); // (the bar says Saved before it goes)
      await ext.storage.local.remove([KEY, "calibrateTab"]);
      res.replaceChildren(row("Saved", "Rule for " + host + (only ? under[0] : ""), "same"));
      acts.replaceChildren();
      setTimeout(cal.close, 1600);
    }, "go");
    // the same rule as text, for someone else to paste (the popup's Paste calibration)
    const copyBtn = btn("Copy calibration", async () => {
      copyBtn.textContent = (await copyText(UserRules.shareText(v.spec))) ? "Copied" : "Couldn't copy";
      setTimeout(() => { copyBtn.textContent = "Copy calibration"; }, 1600);
    });
    saveBtn.disabled = copyBtn.disabled = !v.ok;
    acts.append(saveBtn, copyBtn, btn("Back", cal.back), btn("Cancel", cal.cancel, "quiet"));
  }
  // What the extension reads with the rule, by its own requests (the steps ask as the page does, and a site can answer the two differently): the list, and a chapter.
  // What it does not get is read as shown, if the person says so.
  let trials = 0;
  async function trial(spec, nextHref, res) {
    const mine = ++trials;
    const list = state.picks.list || state.gallery ? state.home || state.bookAt || "" : "";
    const chapter = !state.gallery && (state.picks.text || state.picks.images || state.scriptPictures || state.dataText) ? nextHref || (state.first && state.first.href) || "" : "";
    if (!list && !chapter) return;
    const r = el("div", { class: "row" });
    r.append(el("span", { class: "k" }, "The extension"), el("span", { class: "v" }, "Testing…"));
    res.append(r);
    const got = await ext.runtime.sendMessage({ type: "rule:try", spec, list, chapter }).catch((e) => ({ error: e.message }));
    if (mine !== trials || step().kind !== "review" || !r.isConnected) return;
    const chips = el("div", { class: "picks" });
    const say = (what, x, said, part) => {
      if (!x) return;
      chips.append(el("span", { class: "chip " + (x.error ? "error" : "same") }, x.error ? what + ": " + x.error : said(x)));
      if (x.error && !isShown(part) && !(part === "text" ? state.dataText : state.source && !inPage()) && !state.gallery) chips.append(btn("Read as shown", () => {
        state.shown = { ...(state.shown || {}), [part]: true };
        if (part === "list" && state.listSeen) state.picks.list = state.listSeen;
        if (part === "list") state.source = null;
        if (part === "text") state.scriptPictures = null;
        save().then(review);
      }));
    };
    const out = (got && got.result) || {};
    if (!got || got.error) chips.append(el("span", { class: "chip error" }, (got && got.error) || "No answer"));
    const l = out.list, c = out.chapter;
    say("Chapter list", l, (x) => (x.count === 1 ? "1 chapter" : x.count.toLocaleString() + (x.more ? "+" : "") + " chapters"), "list");
    say("Chapter", c, (x) => (x.pictures ? x.pictures + (x.pictures === 1 ? " picture" : " pictures") : x.chars.toLocaleString() + " characters"), "text");
    r.lastChild.replaceWith(chips);
    const short = (n) => { if (fewer(n, state.said || 0)) chips.append(el("span", { class: "chip missing" }, "The page says " + state.said.toLocaleString())); };
    if (l && !l.error && !l.more) short(l.count);
    if (l && !state.gallery) anotherBook(spec, res, mine);
    // the rest of a list on many pages: how many there are, and whether its chapters come more than once further on (mangafire.to: from its third page)
    if (!l || !l.more) return;
    const count = (n, more) => { chips.firstChild.textContent = n.toLocaleString() + (more ? "+" : "") + " chapters"; };
    if (state.repeats) return count(state.once ? state.repeats.n : state.repeats.of);
    const whole = await ext.runtime.sendMessage({ type: "rule:try", spec, list, whole: true }).catch(() => null);
    if (mine !== trials || step().kind !== "review" || !r.isConnected) return;
    const w = whole && whole.result && whole.result.list;
    if (!w || w.error) return;
    count(w.count, w.more);
    if (!w.more) short(w.count);
    if (w.once && !state.once && !state.repeats) {
      state.repeats = w.once;
      state.once = true;
      save().then(review);
    }
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      // (an http page has no clipboard, and a site may keep its pages from it: copied from a box in the bar)
      const box = el("textarea");
      box.value = text;
      $(".acts").append(box);
      box.select();
      const done = document.execCommand("copy");
      box.remove();
      return done;
    }
  }

  Object.assign(cal, { chaptersSaid, otherBooks, review });
}
