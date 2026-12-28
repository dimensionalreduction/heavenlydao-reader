// Calibrate, the list's other pages: a menu of them, numbers, a next link or button, "Load more", each tried before it is offered.
function calibratePages(cal) {
  const { state, host } = cal;
  const { norm, qa, hrefOf, download, abs, isShown, pageOf, q, listIn, inPage } = cal; // calibrate-read.js
  const { step } = cal; // calibrate-steps.js
  const { selectorFor, listBoxOf, shape } = cal; // calibrate-selectors.js
  const { PART_SAYS, putRows, onceOf } = cal; // calibrate-list.js
  const { finders, chaptersOn, wholeList } = cal; // calibrate-behind.js
  const { unmarkAll, mark, render } = cal; // calibrate-bar.js

  // ---------- the list's other pages ----------
  // What leads to the list's other pages, as the engine reads it (user-rules.js toc.pages): a menu of the pages (kind "options"; an option that says
  // only its number gets its address from the menu's own script: url "?p={value}"), a bar of page numbers ("numbered"), or a next-page link ("next").
  const ONCHANGE = /(['"])((?:(?!\1).)*)\1\s*\+\s*(?:this|[\w$]+)(?:\.options\[[^\]]*\])?\.value\s*(?:\+\s*(['"])((?:(?!\3).)*)\3)?/;
  const urlish = (v) => /^(https?:|\/|\?|\.)|\.html?\b|\//i.test(v);
  // A menu that is the book's chapters (FanFiction.net), not its pages: most of its options have a chapter's number, and what is chosen in it has an address.
  // -> { option: how its values become addresses, or null when they are ones } or null
  function chapterMenu(sel) {
    const opts = [...sel.options].filter((o) => o.value);
    const names = opts.map((o) => norm(o.textContent));
    if (opts.length < 2 || names.filter((n) => RawSources.numberOf(n) !== null && !/^(?:page|pages?|chapters?)?\s*\d+\s*(?:[-–—~]|to)\s*\d+|^(?:page|p\.?|第)\s*\d+\s*页?$/i.test(n)).length < opts.length * 0.6) return null;
    if (names.every((n, i) => /^\d+$/.test(n)) && !/chap|chp|episode/i.test(sel.id + " " + sel.name + " " + sel.className + " " + (sel.getAttribute("aria-label") || ""))) return null; // (bare numbers: the list's pages, unless it says so)
    if (opts.every((o) => urlish(o.value))) return { option: null };
    const m = ONCHANGE.exec(sel.getAttribute("onchange") || "");
    const option = m && UserRules.optionRule(m[2] + "{value}" + (m[4] || ""), location.href.split("#")[0]);
    return option ? { option } : null;
  }
  function menuPager(sel) {
    const opts = [...sel.options].filter((o) => o.value);
    if (opts.length < 2) return null;
    const optionSel = selectorFor(sel) + " option";
    if (opts.every((o) => urlish(o.value))) return { kind: "options", selector: optionSel, attr: "value", el: sel };
    const m = ONCHANGE.exec(sel.getAttribute("onchange") || "");
    if (!m) return { kind: "button", selector: selectorFor(sel), el: sel, note: "The menu's options don't say an address" }; // (chosen in the list's tab)
    let url = m[2] + "{value}" + (m[4] || "");
    // (from the list page's own address: the same rule then reads every book's list, not only this one's; one that is from it already, "?p=" + value, is so)
    const path = location.pathname;
    const relative = !/^(\/|[a-z][\w+.-]*:)/i.test(url);
    const own = relative || (url.startsWith(path) && url.length > path.length);
    if (own && !relative) url = url.slice(path.length);
    return { kind: "options", selector: optionSel, attr: "value", url, el: sel, ...(own ? {} : { note: "The address may be this book's only" }) };
  }
  // The box of links a clicked page link is in
  const pagerBox = (a) => {
    let box = a.parentElement;
    while (box && box !== document.body && box.querySelectorAll("a[href]").length < 2) box = box.parentElement;
    return box && box !== document.body ? box : a.parentElement;
  };
  function linkPager(a) {
    if (UserRules.nextPageIn([a], location.href)) {
      // (the links beside the next one: the engine takes the one among them that says next)
      const near = a.parentElement && a.parentElement !== document.body ? a.parentElement : a;
      return { kind: "next", selector: near === a ? selectorFor(a) : selectorFor(near) + " a", el: near };
    }
    const box = pagerBox(a);
    const selector = selectorFor(box) + " a";
    const found = UserRules.pagerOf(qa(document, selector).map((x) => x.getAttribute("href")), location.href);
    if (found && found.urls.length) return { kind: "numbered", selector, el: box };
    return null;
  }
  // The bar as the screen has it, when its links are the list's own address with a number: { kind: "counted", url: "?toc={n}" }, and how many pages it names
  function countedPager(p) {
    let box = p.el;
    for (let up = 0; box && up < 4 && box.querySelectorAll("a[href]").length < 2; up++) box = box.parentElement;
    if (!box || box === document.body) return null;
    const hrefs = [...box.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
    const url = UserRules.countedFrom(hrefs, location.href);
    return url ? { kind: "counted", url, el: box, shown: UserRules.pagerOf(hrefs.map((h) => h.split("#")[0]), location.href).max } : null;
  }
  // A bar whose pages have no address (buttons the page's script answers): the one that says next, or the next number, or more, is pressed in the list's tab
  // (user-rules.js toc.pages "button"; book-visit.js presses one that says so, never another)
  const PAGE_BUTTONS = "button, [role='button'], a:not([href]), a[href^='#'], a[href^='javascript:']";
  const buttonSays = (b) => [b.innerText || b.textContent, b.getAttribute("aria-label"), b.title].map(norm).filter(Boolean).join(" ");
  const NEXT_SAYS = new RegExp(UserRules.NEXT_PAGE.source + "|^>+$", "i");
  const MORE_SAYS = /\b(?:load|show|view|see)\b.*\b(?:more|all)\b|^more$|加载更多|載入更多|更多|もっと|더 ?보기/i;
  // which of them is on: it says so, or its class is another than all the rest's; else the first
  function partOn(list) {
    const said = list.findIndex((b) => b.disabled || ["aria-selected", "aria-expanded", "aria-pressed", "aria-current"].some((k) => /^(?:true|page|step)$/.test(b.getAttribute(k) || "")) || /^(?:open|active|on)$/.test(b.getAttribute("data-state") || ""));
    if (said >= 0) return said;
    const names = list.map((b) => (b.getAttribute("class") || "") + "|" + ((b.parentElement && b.parentElement.getAttribute("class")) || ""));
    return new Set(names).size === 2 ? Math.max(0, names.findIndex((n) => names.filter((x) => x === n).length === 1)) : 0;
  }
  const isPageButton = (b) => {
    const said = buttonSays(b);
    if (!said ? !/\bnext\b/i.test(b.getAttribute("class") || "") : said.length > 40 || UserRules.PREV_PAGE.test(said)) return false;
    return /^\d{1,4}$/.test(norm(b.innerText || b.textContent)) || PART_SAYS.test(said) || NEXT_SAYS.test(said || b.getAttribute("class")) || MORE_SAYS.test(said);
  };
  function buttonPager(b) {
    if (!isPageButton(b)) return null;
    const tag = b.tagName === "BUTTON" ? "button" : b.getAttribute("role") === "button" ? "[role='button']" : "a";
    let box = b.parentElement;
    while (box && box !== document.body && box.querySelectorAll(tag).length < 2) box = box.parentElement;
    // (one alone, a Load more: itself)
    const alone = MORE_SAYS.test(buttonSays(b)) || !box || box === document.body || ![...box.querySelectorAll(tag)].some((x) => x !== b && isPageButton(x));
    return { kind: "button", selector: alone ? selectorFor(b) : selectorFor(box) + " " + tag, el: alone ? b : box };
  }
  function pagerFrom(t) {
    const sel = t.closest("select");
    if (sel) return menuPager(sel);
    const a = t.closest("a[href]");
    const b = t.closest(PAGE_BUTTONS);
    return (a && linkPager(a)) || (b ? buttonPager(b) : null);
  }
  // Looked for at the start of the step: a page menu, a next-page link, a page-number bar, near the list (in the boxes around it), else anywhere
  // (every one that could be, the nearest first: a book beside the list with "next" in its title is found to be none when it is tried)
  function pagersNearList() {
    const out = [];
    const add = (p) => { if (p && !out.some((x) => x.selector === p.selector)) out.push(p); };
    const links = qa(document, state.listSeen || state.picks.list || "");
    const listBox = !links.length ? null : state.rows ? links[0].parentElement : listBoxOf(links[0]);
    const listed = new Set(links);
    const chapters = new Set(links.map((a) => hrefOf(a, location.href))); // (a link to one of them elsewhere: "Start reading ›")
    // (in one of the list's rows: a bar can be in the list's own box, after its last row: ranobes.com)
    const rows = new Map();
    const inRow = (x) => {
      if (!listBox || !listBox.contains(x) || x === listBox) return false;
      let row = x;
      while (row.parentElement !== listBox) row = row.parentElement;
      if (!rows.has(row)) rows.set(row, links.some((l) => row.contains(l)));
      return rows.get(row);
    };
    let around = listBox;
    for (let up = 0; up < 5 && around && (around !== document.body || up === 1); up++, around = around.parentElement) {
      for (const sel of around.querySelectorAll("select")) {
        const p = menuPager(sel);
        if (p && !p.note) add(p);
      }
      const others = [...around.querySelectorAll("a[href]")].filter((a) => !listed.has(a) && !chapters.has(a.href.split("#")[0]) && !inRow(a) && !a.closest("[id*='comment'], [class*='comment'], [id*='disqus']")); // (nor in the comments)
      for (const a of others.filter((x) => UserRules.nextPageIn([x], location.href)).slice(0, 4)) add(linkPager(a));
      // (a bar of numbers alone, whose links are this page's own address with a number)
      const numbers = others.filter((x) => /^\d{1,4}$/.test(norm(x.textContent)));
      if (numbers.length > 1 && UserRules.countedFrom(numbers.map((x) => x.getAttribute("href")), location.href)) add(linkPager(numbers[0]));
      // (buttons with no address: the numbers of a bar, two of them at least, or one that says next)
      const pressed = [...around.querySelectorAll(PAGE_BUTTONS)].filter((b) => !(listBox && listBox.contains(b) && b.closest("li, tr, a[href]")) && !b.closest("[id*='comment'], [class*='comment'], [id*='disqus']") && b.getClientRects().length && isPageButton(b));
      const bar = pressed.filter((b) => /^\d{1,4}$/.test(norm(b.innerText || b.textContent)));
      const parts = pressed.filter((b) => PART_SAYS.test(norm(b.innerText || b.textContent)));
      const on = parts.length > 1 ? parts[0] : bar.length > 1 ? bar[0] : pressed.find((b) => NEXT_SAYS.test(buttonSays(b) || b.getAttribute("class")));
      if (on) add(buttonPager(on));
    }
    return out.slice(0, 5);
  }
  // ... and in the page as downloaded, where the page's script has taken it off the screen (wuxia.click: links to ?page=2 ... under a list that scrolls)
  async function pagersAsSent() {
    const d = await download(location.href);
    const f = d.doc ? await finders() : null;
    if (!f) return [];
    const path = (u) => { try { return new URL(u, d.url).pathname.replace(/\/$/, ""); } catch (e) { return ""; } };
    const here = path(location.href);
    const listed = new Set([location.href.split("#")[0], ...(state.list || [])]);
    const links = [...d.doc.querySelectorAll("a[href]")].filter((a) => path(a.getAttribute("href")).startsWith(here) && !listed.has(abs(a.getAttribute("href"), d.url).split("#")[0]));
    const out = [];
    const numbered = UserRules.pagerOf(links.map((a) => a.getAttribute("href")), d.url);
    const named = numbered && new Set(numbered.urls.map((u) => u.split("#")[0]));
    const barred = named ? new Set(links.map((a) => abs(a.getAttribute("href"), d.url).split("#")[0]).filter((u) => named.has(u))) : new Set();
    const bar = barred.size ? f.selectorOfLinks(d.doc, d.url, barred) : "";
    if (bar) out.push({ kind: "numbered", selector: bar });
    const on = links.find((a) => UserRules.nextPageIn([a], d.url));
    const onSel = on ? f.selectorOfLinks(d.doc, d.url, new Set([abs(on.getAttribute("href"), d.url).split("#")[0]])) : "";
    if (onSel) out.push({ kind: "next", selector: onSel });
    return out;
  }
  async function pagerPicked(t) {
    const p = pagerFrom(t);
    if (!p) return cal.show({ status: "error", note: "That isn't a page menu, a page number or a next-page link" });
    await evaluatePager(p);
  }
  // The pager tried the engine's way on the list page as downloaded: the pages it names, the second page read, its chapters not on the first
  async function evaluatePager(p) {
    unmarkAll();
    if (p.el) mark(p.el, "p2pcal-pick");
    if (p.kind === "button") return evaluateButton(p);
    const pages = p.kind === "counted" ? { kind: p.kind, url: p.url } : { kind: p.kind, selector: p.selector, ...(p.attr ? { attr: p.attr } : {}), ...(p.url ? { url: p.url } : {}) };
    cal.result = { pager: p, pages, status: "testing" };
    cal.picking = false;
    render();
    const base = UserRules.baseFor(host);
    const v = UserRules.validate({ host, toc: { list: state.picks.list, pages, shown: isShown("list"), ...(state.rows ? { rows: state.rows } : {}) } }, base);
    if (!v.ok) return cal.show({ pager: p, pages, status: "error", note: v.errors.map((e) => e.message).join(" ") });
    const rule = UserRules.toRule(v.spec, base);
    const d = await pageOf(location.href, "list");
    if (d.check || d.error) return cal.show({ pager: p, pages, status: d.check ? "check" : "error", note: d.error });
    let urls = [];
    try {
      urls = rule.toc.pages(d.doc, d.url) || [];
    } catch (e) {
      urls = [];
    }
    const first = new Set(chaptersOn(d).map((c) => c.href));
    const others = urls.filter((u) => u.split("#")[0] !== location.href.split("#")[0]);
    if (!others.length) {
      // (a bar the page's script draws: its links say what the pages' addresses are like, and they are asked for one after another)
      const counted = p.kind === "counted" ? null : countedPager(p);
      if (counted) {
        await evaluatePager(counted);
        if (cal.result && cal.result.pager === counted && cal.result.status === "same") return;
      }
      return cal.show({ pager: p, pages, status: "missing", note: "No other page found in the download" });
    }
    // (the menu's first page may be this one under another address: /book/ and /book/?p=1. The next one, then)
    let second = "", d2 = null, got = [], fresh = [], again = 0;
    for (const u of others.slice(0, 2)) {
      second = u;
      d2 = await pageOf(u, "list");
      got = d2.doc ? chaptersOn(d2) : [];
      fresh = got.filter((c) => !first.has(c.href));
      if (fresh.length || d2.check) break;
      if (got.length) again = 1;
    }
    // (a page with another title than this one's, or whose chapters are at other addresses than this list's: another book's)
    const nameOn = (doc) => (state.picks.title && q(doc, state.picks.title) ? norm(q(doc, state.picks.title).textContent) : "");
    const shapes = new Set([...first].map(shape));
    if (fresh.length && ((nameOn(d.doc) && nameOn(d2.doc) && nameOn(d.doc) !== nameOn(d2.doc)) || !fresh.some((c) => shapes.has(shape(c.href))))) return cal.show({ pager: p, pages, status: "error", note: "It leads to another book" });
    const count = p.kind === "counted" ? p.shown : others.length + 1 - again; // (this page, and the others but the one that is this page again)
    cal.result = { pager: p, pages, urls, second, count, got: got.length, fresh: fresh.length, status: d2.check ? "check" : fresh.length ? "same" : "missing", note: d2.error || "" };
    cal.picking = false;
    render();
  }
  // A button tried: pressed on the page itself, and the list is other chapters (or more of them) after it
  async function evaluateButton(p) {
    const pages = { kind: "button", selector: p.selector };
    cal.result = { pager: p, pages, status: "testing" };
    cal.picking = false;
    render();
    const mine = cal.result;
    const listSel = state.listSeen || state.picks.list;
    const now = () => listIn(document, listSel, location.href).map((c) => c.href);
    const known = new Set([...(state.list || []), ...now()]);
    const was = now().join(" ");
    const all = qa(document, p.selector).filter((b) => b.getClientRects().length);
    const numberOn = (b) => (/^\d{1,4}$/.test(norm(b.innerText || b.textContent)) ? Number(norm(b.innerText || b.textContent)) : 0);
    const parts = all.filter((b) => PART_SAYS.test(norm(b.innerText || b.textContent)));
    const menu = p.el && p.el.tagName === "SELECT" ? p.el : null;
    const hit = menu ? (menu.options.length > 1 ? menu : null) : parts.length > 1 ? parts[partOn(parts) ? 0 : 1] : all.find((b) => numberOn(b) === 2) || all.find((b) => !numberOn(b) && isPageButton(b));
    if (!hit || hit.disabled || hit.getAttribute("aria-disabled") === "true") return cal.show({ pager: p, pages, status: "missing", note: "No other page" });
    if (menu) {
      menu.selectedIndex = menu.selectedIndex > 0 ? menu.selectedIndex - 1 : 1;
      for (const type of ["input", "change"]) menu.dispatchEvent(new Event(type, { bubbles: true }));
    } else hit.click();
    let fresh = [], covered = 0; // (covered: other chapters came, all of them in the list already: data in the page that has the whole list, fictionzone.net)
    for (let i = 0; i < 40 && !fresh.length && covered < 4; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (state.rows) await putRows(listSel, state.rows); // (rows with new words in them)
      if (cal.result !== mine) return; // (gone on, or picked meanwhile)
      if (now().join(" ") !== was) fresh = now().filter((h) => !known.has(h));
      covered = !fresh.length && now().length && now().join(" ") !== was ? covered + 1 : 0;
    }
    // (the site's data the button asked for may have the whole list, its pages at addresses: read from there, no button is pressed: novelnice.com)
    if (fresh.length) {
      const got = await Promise.race([wholeList(listSel), new Promise((r) => setTimeout(r, 15000))]);
      if (cal.result !== mine) return;
      const mark1 = new Set([...known, ...now()]);
      if (got && got.source.json && !inPage(got.source) && got.down.some((c) => mark1.has(c.href))) return showWhole(got);
    }
    cal.show({ pager: p, pages, count: menu ? [...menu.options].filter((o) => o.value && !o.disabled).length : parts.length > 1 ? parts.length : Math.max(0, ...all.map(numberOn)), beyond: all.some((x) => /\blast\b|^\s*(?:»|>>)\s*$|末[页頁]|尾[页頁]|最[后後]/i.test(buttonSays(x)) && !x.disabled), got: now().length, fresh: fresh.length, status: fresh.length ? "same" : covered ? "covered" : "missing", note: fresh.length ? "" : covered ? "The list has its chapters already" : "The list stayed the same" });
  }
  function showWhole(got) {
    unmarkAll();
    cal.picking = false;
    got.once = onceOf(got.down);
    cal.show({ whole: got, status: "same" });
  }
  async function startPages() {
    cal.startPicking();
    const all = pagersNearList();
    for (const p of all) {
      await evaluatePager(p);
      if (step().kind !== "pages" || !cal.result || cal.result.status === "same" || cal.result.pager !== p) return; // (gone on, or picked meanwhile)
    }
    if (all.length > 1) await evaluatePager(all[0]);
    if (step().kind !== "pages") return;
    if (cal.result && cal.result.note === "It leads to another book") cal.startPicking(); // (found by itself, and not it: nothing was found)
    // none that works: the page may show a part of a list its script has all of (novelbuddy.me: 20 of 766 chapters, the rest as one scrolls)
    let was = cal.result;
    const sent = all.length ? [] : await pagersAsSent().catch(() => []);
    for (const p of sent) {
      if (step().kind !== "pages" || cal.result !== was) return;
      await evaluatePager(p);
      if (step().kind !== "pages" || !cal.result || cal.result.pager !== p || cal.result.status === "same") return;
      cal.startPicking();
      was = cal.result;
    }
    const got = await wholeList(state.listSeen || state.picks.list);
    if (step().kind === "pages" && cal.result === was && got) showWhole(got);
  }

  Object.assign(cal, { chapterMenu, pagerPicked, startPages });
}
