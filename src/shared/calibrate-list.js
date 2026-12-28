// Calibrate, the chapter list on the page: rows that are no links, a list under a tab or folded in volumes, its order, chapters that are locked or there more than once;
// and what is kept of a list for the steps after it.
function calibrateList(cal) {
  const { ext, state } = cal;
  const { norm, qa, bare, hrefOf, listIn, pageKey } = cal; // calibrate-read.js
  const { step } = cal; // calibrate-steps.js
  const { stableClass, selectorFor, shape } = cal; // calibrate-selectors.js

  // ---------- a list whose rows are no links ----------
  // The page's script opens a chapter when its row is clicked (fictionzone.net). Rows: boxes of one kind beside each other, numbered one after the other, with no link in
  // them. (Not the volumes a list is folded in, nor its parts, "1 - 100")
  const PART_SAYS = /^\D{0,20}\d{1,5}\s*(?:[-–—~〜～]|to|至|到)\s*\D{0,6}\d{1,5}\D{0,8}$/i; // (a part of the list: "101 - 200", "Chapters 101–200", "第101-200章")
  const VOLUME = /^\W*(?:volume|vol|book|arc|part|season|tome?|том|卷|第\s*\S{1,5}\s*卷)\b/i;
  const chapterNumber = (t) => { const m = /(?:chapter|chap|ch|episode|ep)\W{0,3}(\d+(?:\.\d+)?)/i.exec(t); return m ? Number(m[1]) : RawSources.numberOf(t); };
  let rowsSeen = { t: null, at: 0, got: null }; // (asked again at every move of the mouse)
  function rowsAround(t) {
    if (rowsSeen.t !== t || Date.now() - rowsSeen.at > 1000) rowsSeen = { t, at: Date.now(), got: rowsLike(t) };
    return rowsSeen.got;
  }
  function rowsLike(t) {
    for (let row = t, up = 0; row && row.parentElement && row !== document.body && up < 8; row = row.parentElement, up++) {
      if (row.closest("a[href], [role='tab'], summary, [aria-expanded], nav, dialog, [role='dialog'], select")) return null;
      const box = row.parentElement;
      const like = [...box.children].filter((x) => x.tagName === row.tagName);
      if (like.length < 3) continue;
      const said = like.map((x) => norm(x.textContent));
      const named = said.filter((s) => /\p{L}{2}/u.test(s) && !PART_SAYS.test(s) && !(VOLUME.test(s) && !/\bch(?:apter|ap)?\b|\bep/i.test(s)) && s.length < 400);
      const nums = named.map(chapterNumber).filter((n) => n !== null);
      if (nums.length < 3 || nums.length < like.length * 0.6 || like.some((x) => x.querySelector("a[href]"))) continue;
      const steps = nums.slice(1).map((n, i) => n - nums[i]);
      const one = steps.filter((d) => d && Math.abs(d) <= 2);
      if (one.length < steps.length * 0.7 || Math.max(one.filter((d) => d > 0).length, one.filter((d) => d < 0).length) < one.length * 0.9) continue;
      const shared = [...row.classList].filter((c) => stableClass(c) && like.filter((x) => x.classList.contains(c)).length >= like.length * 0.9);
      const best = selectorFor(box) + " > " + row.tagName.toLowerCase();
      const withName = shared.length ? best + "." + CSS.escape(shared[0]) : best;
      return { box, sel: qa(document, withName).includes(row) ? withName : best };
    }
    return null;
  }
  // Their addresses: two of them are pressed in the extension's own tab of this page, and what the two addresses are made of is found in the rows (UserRules.rowRule)
  const putRows = (sel, rule) => ext.runtime.sendMessage({ type: "calibrate:rows", selector: sel, rule }).then((r) => (r && r.rows) || 0, () => 0);
  async function rowsLead(sel) {
    const rows = await ext.runtime.sendMessage({ type: "calibrate:rows", selector: sel }).then((r) => (r && r.rows) || [], () => []);
    const els = qa(document, sel);
    const free = rows.map((r, i) => i).filter((i) => els[i] && rows[i].words && !lockedRow(els[i]));
    const url = location.href.split("#")[0];
    const went = [];
    for (const i of [...new Set([free[0], free[Math.floor(free.length / 2)], free[free.length - 1], free[1]])].filter((x) => x !== undefined)) {
      for (const open of cal.opens.length ? [null, cal.opens] : [null]) {
        const r = await ext.runtime.sendMessage({ type: "site:shown", url, want: { list: sel, rows: true, frames: true, goes: rows[i].words, ...(open ? { open } : {}) } }).catch(() => null);
        if (!r || !r.ok) continue;
        if (r.went) went.push({ url: r.went, fields: rows[i].fields, at: i });
        break;
      }
      if (went.length === 2) break;
    }
    const rule = went.length === 2 ? UserRules.rowRule(went, url, rows.map((r) => r.fields)) : null;
    if (!rule || (await putRows(sel, rule)) < Math.max(3, rows.length * 0.8)) return null;
    const now = qa(document, sel);
    return went.every((w) => now[w.at] && bare(hrefOf(now[w.at], url)) === bare(w.url)) ? rule : null;
  }

  // ---------- a list under a tab ----------
  // What was pressed on this page before the list was picked: the tab it is under. The extension's own tab of the page has to press it too, when the list is not there
  // before (opensFor, user-rules.js toc.open)
  const CLOSES = /^(?:close|dismiss|got it|no,? thanks|not now|[x×✕✖⨯╳])(?:$|\s)/i;
  function noteOpen(t) {
    if (!t || !t.closest || step().kind !== "list") return;
    const c = t.closest("button, [role='tab'], [role='button'], summary, label, a") || (getComputedStyle(t).cursor === "pointer" ? t : null);
    if (!c || c.closest("dialog, [role='dialog'], [role='alertdialog'], [aria-modal='true']") || CLOSES.test(norm(c.getAttribute("aria-label") || c.textContent))) return;
    const saysOf = (e) => String(e.innerText || e.textContent || "").replace(/[\d\s,.()]+/g, " ").trim().slice(0, 40);
    const says = saysOf(c), exact = selectorFor(c), any = exact.replace(/:nth-of-type\(\d+\)/g, "");
    const selector = says && qa(document, any).find((e) => saysOf(e) === says) === c ? any : exact;
    cal.opens = cal.opens.filter((o) => o.selector !== selector || o.says !== says).concat({ selector, ...(says ? { says } : {}), el: c }).slice(-40);
  }
  async function opensFor(sel, n) {
    // (a volume opened by hand is one of them all; what was pressed besides, the tab they are under)
    const tabs = cal.opens.filter((o) => !cal.volumes || !(o.el.matches(cal.volumes.heading) || cal.volumes.parts.some((p) => p.el.contains(o.el)))).slice(-3).map(({ selector, says }) => ({ selector, ...(says ? { says } : {}) }));
    const each = cal.volumes ? [{ selector: cal.volumes.press, each: true }] : [];
    if (!tabs.length && !each.length) return null;
    const url = location.href.split("#")[0];
    const count = async (open) => {
      const r = await ext.runtime.sendMessage({ type: "site:shown", url, want: { list: sel, frames: true, ...(state.rows ? { rows: state.rows } : {}), ...(open ? { open } : { within: 6000 }) } }).catch(() => null);
      return r && r.ok ? listIn(new DOMParser().parseFromString(RawSources.stripScripts(r.html), "text/html"), sel, url).length : 0;
    };
    const had = await count(null);
    if (had >= n * 0.9) return null;
    const last = tabs.slice(-1);
    const ways = each.length ? [[...last, ...each], each, [...tabs.slice(-2), ...each]] : [last, tabs];
    let best = null, most = had;
    for (const some of ways.filter((w, i) => ways.findIndex((x) => x.length === w.length) === i)) {
      const got = await count(some);
      if (got >= n * 0.9 || (!each.length && got > had)) return some;
      if (got > most) [best, most] = [some, got];
    }
    return best;
  }

  // ---------- a list folded in volumes ----------
  // The parts of a list that each open from a heading of their own, all made alike, when the chapter clicked is in one of them (wuxiaworld.com: a volume's chapters are
  // asked for when it is opened). -> { box: what holds them all, parts: [{ el, heading }], heading: what finds a heading, press: the same, on this page only theirs }
  const FOLD = "[aria-expanded]:not([aria-haspopup]), summary";
  const likeIn = (el, a) => [...el.querySelectorAll("a[href]")].filter((l) => shape(l.href) === shape(a.href));
  function volumesAround(a) {
    for (let m = a.parentElement; m && m !== document.body && m !== document.documentElement; m = m.parentElement) {
      const pressed = cal.opens.map((o) => o.el).filter((e) => m.contains(e));
      const head = [...m.querySelectorAll(FOLD), ...pressed].find((h) => !h.contains(a) && h.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (!head || new Set(likeIn(m, a).map((l) => l.href.split("#")[0])).size < 2) continue;
      const names = [...head.classList].filter(stableClass).map((c) => "." + CSS.escape(c));
      const tag = head.tagName.toLowerCase(), says = tag !== "summary" && head.matches(FOLD) ? "[aria-expanded]" : "";
      const beside = [...m.parentElement.children].filter((e) => e.tagName === m.tagName);
      for (const heading of [names.slice(0, 2).join(""), ...names, ""].map((n) => tag + n + says)) {
        if (!says && heading === tag && tag !== "summary") continue;
        const parts = beside.map((el) => ({ el, heading: el.querySelector(heading) })).filter((p) => p.heading);
        if (parts.length < 2 || !parts.some((p) => p.el === m)) continue;
        // (never a button that sends a form, or a link to another page)
        if (parts.some((p) => p.heading.closest("a[href]") && !/^\s*(#|javascript:)/i.test(p.heading.closest("a[href]").getAttribute("href")))) return null;
        if (parts.some((p) => p.heading.tagName === "BUTTON" && p.heading.form && p.heading.type === "submit")) return null;
        const others = qa(document, heading).some((h) => !m.parentElement.contains(h));
        return { box: m.parentElement, parts, heading, press: others ? selectorFor(m.parentElement) + " " + heading : heading };
      }
    }
    return null;
  }
  // Opens those that have no chapters yet, and waits for them. -> false when the site keeps only one open at a time (the one there was is open again)
  async function openVolumes(v, a) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const has = (p) => likeIn(p.el, a).length > 0;
    const until = async (ok, ms) => { for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await sleep(100); return ok(); };
    const open = (p) => { if (!(p.heading.getAttribute("aria-expanded") === "true" || (p.heading.tagName === "SUMMARY" && p.heading.parentElement.open))) p.heading.click(); };
    const closed = v.parts.filter((p) => !has(p));
    if (!closed.length || closed.length > 100) return !closed.length;
    const mine = v.parts.find((p) => p.el.contains(a));
    const top = a.getBoundingClientRect().top;
    open(closed[0]);
    await until(() => has(closed[0]), 8000);
    await sleep(400); // (the one before closes with a movement)
    if (!has(mine)) {
      open(mine);
      await until(() => has(mine), 8000);
      return false;
    }
    for (const p of closed.slice(1)) {
      open(p);
      await sleep(200);
    }
    for (let left = closed.length, since = Date.now(); left && Date.now() - since < 8000; await sleep(100)) {
      const now = closed.filter((p) => !has(p)).length;
      if (now !== left) since = Date.now();
      left = now;
    }
    if (a.isConnected) scrollBy(0, a.getBoundingClientRect().top - top); // (what was clicked stays where it was)
    return true;
  }

  // ---------- a list with its chapters more than once ----------
  // How many there are with one of each kept, or null for a list that is not such a one
  const onceOf = (down) => RawSources.repeated(down);

  // ---------- the list's order ----------
  // A list the page's HTML has out of order and its script puts right on screen (oop.tw: 1 2 3 5 4 6 7 8 10 9 ..., CSS order): the screen reads in
  // the chapters' numbers' order and the HTML does not. Then the list is sorted by number (toc.sort). A list whose numbers start again (volumes) is out
  // of order on screen too, and is left as it is.
  function orderCheck(sel, down) {
    const visible = qa(document, sel).filter((a) => a.getClientRects().length);
    const seen = new Set();
    const onScreen = visible.map((a) => ({ a, r: a.getBoundingClientRect(), href: hrefOf(a, location.href) }))
      .filter((x) => !seen.has(x.href) && seen.add(x.href))
      .sort((x, y) => (Math.abs(x.r.top - y.r.top) > 4 ? x.r.top - y.r.top : x.r.left - y.r.left));
    const byHref = new Map(down.map((c) => [c.href, c.title]));
    const nums = (titles) => titles.map((t) => RawSources.numberOf(t));
    const rising = (ns) => {
      const k = ns.filter((n) => n !== null);
      return k.length >= Math.max(4, ns.length * 0.8) && k.every((n, i) => !i || n >= k[i - 1]);
    };
    const falling = (ns) => rising([...ns].reverse());
    const html = nums(down.map((c) => c.title));
    const screen = nums(onScreen.map((x) => byHref.get(x.href) || norm(x.a.textContent)));
    const sorted = (ns) => rising(ns) || falling(ns);
    return { fix: !sorted(html) && sorted(screen), sample: html.slice(0, 8).map((n) => (n === null ? "?" : n)).join(", ") };
  }

  // ---------- what is kept of it for the steps after ----------
  function keepList(all) {
    const chapters = state.once ? RawSources.oneOfEach(all) : all;
    const first = firstToOpen(chapters);
    // (a very long list: the 5,000 the chapter to open is among)
    const some = first && chapters.findIndex((c) => c.href === first.href) >= 5000 ? chapters.slice(-5000) : chapters.slice(0, 5000);
    state.list = some.map((c) => c.href);
    state.listNums = some.map((c) => RawSources.numberOf(c.title));
    state.listForms = some.map((c) => RawSources.numberForm(c.title));
    state.first = first;
  }
  // The list page's address made from the book's page's and a chapter's (toc.listUrl), kept when it gives this page back from both
  function listPageRule(bookPage, chapters) {
    const here = location.href.split("#")[0];
    for (const c of [chapters[0], chapters[Math.floor(chapters.length / 2)]]) {
      const rule = c && UserRules.listUrlRule(here, c.href, false, bookPage);
      if (!rule) continue;
      const from = (u) => { const m = new RegExp(rule.match).exec(u); return m ? UserRules.expand(rule.to, m, u).split(/[?#]/)[0].replace(/\/$/, "") : ""; };
      const want = here.split("?")[0].replace(/\/$/, "");
      if (from(bookPage) === want && from(c.href) === want) return rule;
    }
    return null;
  }
  // The chapter to open for the chapter's steps: the story's first (a list can be newest first) that has no lock on its row
  const LOCK = /(?:^|[^a-z])(?:locked|lock|premium|paywall(?:ed)?|vip)(?:[^a-z]|$)/i;
  function lockedRow(a) {
    const around = a.closest("li, tr") || a.parentElement;
    const alone = around && new Set([...around.querySelectorAll("a[href]")].map((x) => pageKey(x.href))).size === 1;
    const row = alone ? around : a;
    if (/[🔒🔐🔏]/u.test(row.textContent)) return true;
    const said = (e) => ["class", "title", "aria-label", "alt", "src", "href", "xlink:href", "data-icon", "name"].some((k) => {
      if (e.tagName === "A" && (k === "title" || k === "href")) return false; // (the chapter's own name: "The Lock")
      const v = e.getAttribute(k);
      return v && LOCK.test(v) && !/unlock|lock[-_]?open|open[-_]?lock/i.test(v);
    });
    return [row, ...row.querySelectorAll("*")].some(said);
  }
  function firstToOpen(chapters) {
    if (!chapters.length) return null;
    const links = new Map();
    for (const a of document.querySelectorAll("a[href], [data-p2pread-href]")) {
      const k = pageKey(a.href || a.getAttribute("data-p2pread-href"));
      if (links.has(k)) links.get(k).push(a); else links.set(k, [a]);
    }
    const all = chapters.map((c) => ({ href: c.href, title: c.title.slice(0, 60), n: RawSources.numberOf(c.title) }));
    const numbered = all.filter((c) => Number.isFinite(c.n));
    if (numbered.length > all.length / 2) {
      if (numbered[0].n > numbered[numbered.length - 1].n) numbered.reverse();
      numbered.sort((a, b) => a.n - b.n);
    }
    const inOrder = numbered.length > all.length / 2 ? numbered : all;
    const c = inOrder.find((x) => !(links.get(pageKey(x.href)) || []).some(lockedRow)) || inOrder[0];
    return { href: c.href, title: c.title };
  }
  // Which way the list runs, from where this chapter and the next one are in it
  function orderBy(nextHref) {
    const list = state.list || [];
    const here = location.href.split("#")[0];
    const strip = (u) => u.replace(/\/$/, "");
    const i = list.findIndex((h) => strip(h) === strip(here));
    const j = list.findIndex((h) => strip(h) === strip(nextHref));
    if (i < 0 || j < 0) return "";
    return j === i + 1 ? "asc" : j === i - 1 ? "desc" : "";
  }
  // ... or, with no next link to say it, from the chapters' own numbers: they fall down the page (newest first), or rise
  function orderByNumbers(nums) {
    const known = (nums || []).filter((n) => n !== null && n !== undefined);
    if (known.length < 3 || known.length < nums.length / 2) return "";
    let up = 0, down = 0;
    for (let i = 1; i < known.length; i++) known[i] > known[i - 1] ? up++ : known[i] < known[i - 1] && down++;
    return down > (up + down) * 0.8 ? "desc" : up > (up + down) * 0.8 ? "asc" : "";
  }
  const orderNow = () => state.order || orderByNumbers(state.listNums);

  Object.assign(cal, {
    rowsAround, putRows, rowsLead, CLOSES, noteOpen, opensFor, likeIn, volumesAround, openVolumes, onceOf, orderCheck, PART_SAYS, keepList,
    listPageRule, orderBy, orderNow
  });
}
