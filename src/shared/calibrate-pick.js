// Calibrate, picking: the mouse on the page, and a pick tried until it is known how the extension will read it (evaluate).
function calibratePick(cal) {
  const { state } = cal;
  const { norm, qa, test, download, inPage, listIn, hrefOf } = cal; // calibrate-read.js
  const { step, kindNow } = cal; // calibrate-steps.js
  const { onePagesSel, listSel, picturesSel, linkSel, selectorFor, listBoxOf, ownPagesBox, onePagesFrom, pictureUnder, folderOf, pictureBoxOf, textBoxOf, selectorsFor, addressOf } = cal; // calibrate-selectors.js
  const { rowsAround, CLOSES, openVolumes, likeIn, noteOpen, volumesAround, rowsLead, opensFor, onceOf, orderCheck } = cal; // calibrate-list.js
  const { listAsSent, listBehind, textBehind, picturesBehind, finders } = cal; // calibrate-behind.js
  const { moreAsScrolled, moreAsTurned, nextThatHolds, partsAhead, followParts, loadCheck } = cal; // calibrate-chapter.js
  const { barHost, hover, unmarkAll, render, mark } = cal; // calibrate-bar.js
  const { chapterMenu, pagerPicked } = cal; // calibrate-pages.js
  const { addJunk } = cal; // calibrate-ads.js

  const selOf = (kind, el) => (kind === "list" && cal.rowBox ? cal.rowBox.sel : kind === "list" ? (cal.oneMode ? onePagesSel(el) : listSel(el)) : kind === "pictures" ? picturesSel(el) : kind === "link" ? linkSel(el) : selectorFor(el));

  // ---------- picking ----------
  let trail = []; // the elements Wider left, for Narrower
  const inBar = (e) => e.composedPath().includes(barHost);
  // An empty see-through layer over the whole window (comix.li's, an ad's: it takes the click wherever it lands): the pointer goes through it to the page while
  // the steps are open
  function emptyLayer(e) {
    if (!e || /^(?:HTML|BODY|IFRAME|IMG|CANVAS|VIDEO|INPUT|OBJECT|EMBED)$/.test(e.tagName) || e === hover || e === barHost) return false;
    const r = e.getBoundingClientRect();
    if (r.width < innerWidth * 0.9 || r.height < innerHeight * 0.9) return false;
    if (norm(e.textContent) || e.querySelector("img, picture, canvas, video, svg, iframe, input, button")) return false;
    const c = getComputedStyle(e);
    return /^(?:fixed|absolute|sticky)$/.test(c.position) && (Number(c.opacity) < 0.05 || (c.backgroundImage === "none" && /^(?:transparent|rgba\(.*,\s*0\))$/.test(c.backgroundColor)));
  }
  function letThrough(x, y) {
    for (let i = 0; i < 5; i++) {
      const t = document.elementFromPoint(x, y);
      if (!emptyLayer(t)) return;
      t.classList.add("p2pcal-through");
    }
  }
  function onMove(e) {
    if (!cal.picking || inBar(e)) return;
    letThrough(e.clientX, e.clientY);
    const t = document.elementFromPoint(e.clientX, e.clientY);
    if (!t || t === cal.hovered || t === hover) return;
    cal.hovered = t;
    const r = t.getBoundingClientRect();
    Object.assign(hover.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  }
  // Clicks the page gets while picking, as they can't be the pick: a notice's buttons and anything that closes (chikari.moe's "What's new" over its book), and,
  // when a chapter is asked for, the tab the list is under or a "Show all" button (novelping.com's tabs were taken for its chapters): the list comes up, and a
  // chapter in it is the next click
  function opensHere(t) {
    if (!t || !t.closest) return false;
    if (step().kind === "list" && !cal.oneMode && rowsAround(t)) return false; // (a chapter, though it is no link)
    const button = t.closest("button, [role='button'], input[type='button'], input[type='submit']");
    if (button && (button.closest("dialog, [role='dialog'], [role='alertdialog'], [aria-modal='true']") || CLOSES.test(norm(button.getAttribute("aria-label") || button.title || button.textContent || button.value)))) return true;
    if (t.closest("[role='tab']:not([aria-selected='true'])")) return true; // (a tab is what the pick is under, at any step)
    if (step().kind !== "list") return false;
    const elsewhere = (a) => /^https?:$/.test(a.protocol) && a.href.replace(/#.*$/, "") !== location.href.replace(/#.*$/, "");
    const c = t.closest("a, button, summary, select, input, label, [role='tab'], [role='button']");
    if (c && c.tagName === "SELECT" && chapterMenu(c)) return false; // (the list itself)
    // (a tab that is a plain box with a hand for a pointer: mangataro.org's)
    if (!c) return !t.querySelector("a[href]") && getComputedStyle(t).cursor === "pointer";
    const a = c.closest("a[href]") || c.querySelector("a[href]");
    return !a || !elsewhere(a) || toList(a);
  }
  // A link to the page the list is on (novelphoenix.com's "Novel chapters": /novel/<book>/chapters), not to a chapter: followed, and the step goes on there
  const LIST_PAGE = /^(?:chapters|chapter[-_]?list|all[-_]?chapters|episodes|catalog(?:ue)?|toc|contents|table[-_]of[-_]contents|mulu)(?:\.\w+)?$/i;
  const LIST_WORDS = /^(?:(?:novel|all|full|view|see|show|the)\s+)*(?:chapters|chapter\s*list|table of contents|contents|toc|episodes|full index|目录|目錄|章节列表|章節列表|全部章节|全部章節|目次|もくじ|목차|оглавление|содержание|список глав|все главы|índice|cap[ií]tulos|sommaire|table des mati[èe]res|chapitres|inhaltsverzeichnis|kapitel|daftar isi|daftar bab|mục lục|danh sách chương|สารบัญ)(?:\s*\(?\d*\)?)$/i;
  const toList = (a) => a.origin === location.origin && (LIST_PAGE.test(a.pathname.split("/").filter(Boolean).pop() || "") || LIST_WORDS.test(norm(a.textContent)));
  // while picking, the page gets no clicks (a link is not followed, a button not pressed)
  let passing = false; // (a click the page gets is the page's to its end: a notice gone when the button goes down leaves the rest of the click on what was under it)
  const pagesClick = (e) => {
    if (e.type === "pointerdown") passing = opensHere(e.target);
    return passing || opensHere(e.target);
  };
  function swallow(e) {
    if (!cal.picking || !e.isTrusted || inBar(e) || pagesClick(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }
  async function pickInVolumes(v, a) {
    unmarkAll();
    const was = (cal.result = { status: "testing" });
    render();
    const all = await openVolumes(v, a).catch(() => false);
    if (cal.result !== was) return; // (picked again meanwhile)
    if (!a.isConnected) a = [...document.querySelectorAll("a[href]")].find((l) => l.href === a.href) || a;
    cal.clicked = a;
    cal.locked = listBoxOf(a);
    if (all) {
      cal.volumes = v;
      const got = new Set(qa(document, listSel(cal.locked)));
      if (v.parts.some((p) => likeIn(p.el, a).length && !likeIn(p.el, a).some((l) => got.has(l)))) cal.locked = v.box;
    }
    evaluate();
  }

  function onClick(e) {
    if (!cal.picking && e.isTrusted && !inBar(e)) noteOpen(e.target);
    if (!cal.picking || !e.isTrusted || inBar(e)) return; // (a click the page's own script makes is no pick: danke.moe's reader makes one as it opens)
    if (pagesClick(e)) {
      noteOpen(e.target);
      passing = false;
      return;
    }
    swallow(e);
    const t = cal.hovered || e.target;
    if (!t) return;
    cal.lastX = e.clientX;
    cal.lastY = e.clientY;
    if (step().kind !== "junk") {
      cal.picking = false;
      hover.style.display = "none";
    }
    picked(t);
  }
  // (on the window, before anything the page put on its document: novelping.com's own handler there opened the next chapter in place of the one being picked on)
  for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup"]) window.addEventListener(type, swallow, true);
  window.addEventListener("click", onClick, true);
  document.addEventListener("mousemove", onMove, true);
  const onScroll = () => { cal.hovered = null; hover.style.display = "none"; }; // (the outline is where the thing was)
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  const onKey = (e) => { if (e.key === "Escape" && cal.picking && step().kind !== "junk") { cal.picking = false; hover.style.display = "none"; render(); } };
  document.addEventListener("keydown", onKey, true);
  function stopPicking() {
    cal.picking = false;
    for (const j of document.querySelectorAll(".p2pcal-through")) j.classList.remove("p2pcal-through");
    for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup"]) window.removeEventListener(type, swallow, true);
    window.removeEventListener("click", onClick, true);
    document.removeEventListener("mousemove", onMove, true);
    document.removeEventListener("scroll", onScroll, true);
    document.removeEventListener("keydown", onKey, true);
  }

  function startPicking() {
    unmarkAll();
    cal.locked = null;
    trail = [];
    cal.result = null;
    cal.picking = true;
    letThrough(innerWidth / 2, innerHeight / 3);
    render();
  }
  // "One chapter": the links to the book's own pages, found by themselves when they are its address with a number after it, else one is clicked
  function startOne() {
    cal.oneMode = true;
    cal.rowBox = state.rows = cal.volumes = null;
    startPicking();
    const box = ownPagesBox();
    if (!box) return;
    cal.picking = false;
    cal.locked = box;
    evaluate();
  }
  function startList() {
    cal.oneMode = false;
    startPicking();
  }
  function picked(t) {
    const kind = step().kind;
    if (kind === "junk") return addJunk(t);
    if (kind === "pages") return pagerPicked(t);
    if (kind === "list") {
      const menu = cal.oneMode ? null : t.closest("select");
      const its = menu && chapterMenu(menu);
      state.option = (its && its.option) || null;
      cal.rowBox = state.rows = cal.volumes = null;
      if (its) {
        cal.clicked = null;
        cal.locked = menu;
        trail = [];
        return evaluate();
      }
      const a = t.closest("a[href]") || t.querySelector("a[href]");
      cal.rowBox = a || cal.oneMode ? null : rowsAround(t);
      if (cal.rowBox) {
        cal.clicked = null;
        cal.locked = cal.rowBox.box;
        trail = [];
        return evaluate();
      }
      if (!a) return show({ status: "error", note: cal.oneMode ? "No link there: click a page's picture, or the link that opens the chapter" : "No link there: click a chapter's name" });
      cal.clicked = cal.oneMode ? null : a;
      const folded = cal.oneMode ? null : volumesAround(a);
      if (folded) {
        trail = [];
        return pickInVolumes(folded, a);
      }
      cal.locked = cal.oneMode ? onePagesFrom(a) : listBoxOf(a);
    } else if (kind === "box") {
      const pic = pictureUnder(t, cal.lastX, cal.lastY);
      if (state.gallery && !pic) return show({ status: "error", note: "No picture there" });
      cal.pictureMode = !!pic;
      if (pic && pic.tagName === "CANVAS") {
        unmarkAll();
        cal.locked = pic;
        mark(pic, "p2pcal-pick");
        return show({ sel: selectorFor(pic), status: "missing", note: "Drawn on a canvas: it can't be read" });
      }
      // (a page of one picture: that picture, whatever else is big on the page; else the box of them all)
      const alone = pic && state.gallery && [...document.images].filter((i) => folderOf(i) && folderOf(i) === folderOf(pic)).length < 2;
      cal.locked = alone ? pic : pic ? pictureBoxOf(pic) : textBoxOf(t);
    }
    else if (kind === "link") cal.locked = t.closest("a[href]") || t;
    else if (kind === "cover") cal.locked = t.tagName === "IMG" ? t : t.querySelector("img") || document.elementsFromPoint(cal.lastX, cal.lastY).find((e) => e.tagName === "IMG") || t; // (under a layer over it, as an "enlarge" button that shows on hover)
    else cal.locked = step().id === "description" ? synopsisOf(t) : t;
    trail = [];
    evaluate();
  }
  // A synopsis of several paragraphs, one of them clicked: all of them, when the box they are in holds little else (not danke.moe's <article>, with the title and
  // the chapters in it too)
  function synopsisOf(t) {
    const p = t.closest("p");
    const box = p && p.parentElement;
    if (!box || box === document.body || box.querySelector("h1, table")) return t;
    const said = [...box.querySelectorAll(":scope > p")];
    return said.length > 1 && said.reduce((n, x) => n + norm(x.textContent).length, 0) >= norm(box.textContent).length * 0.7 ? box : t;
  }

  // ---------- a pick tried ----------
  async function evaluate() {
    unmarkAll();
    const kind = kindNow();
    mark(cal.locked, "p2pcal-pick");
    let sel = selOf(kind, cal.locked);
    cal.result = { sel, status: "testing" };
    render();
    if (kind === "list" && cal.rowBox) {
      const was = cal.result;
      const rule = await rowsLead(sel);
      if (cal.result !== was) return; // (picked again meanwhile)
      if (!rule) return show({ status: "error", note: "No link there, and the chapters' addresses weren't found" });
      state.rows = rule;
    }
    let tested = { sel, ...(await test(kind, sel)) };
    // (a name that finds something else first in the download, noveldex.io's logo for its cover: a longer chain of names that finds the same there)
    if ((kind === "text" || kind === "cover") && (tested.status === "differ" || tested.status === "screen")) {
      for (const longer of selectorsFor(cal.locked, 8).filter((x) => x !== sel)) {
        const again = await test(kind, longer);
        if (again.status !== "same") continue;
        sel = longer;
        tested = { sel, ...again };
        break;
      }
    }
    const absent = tested.status === "missing" || tested.status === "check";
    if (kind === "list" && !cal.oneMode && tested.live.length && (absent || (tested.status === "differ" && tested.down.length < tested.live.length * 0.9))) {
      const was = cal.result;
      const sent = await listAsSent(tested.live);
      const got = sent ? null : await listBehind(sel);
      if (cal.result !== was) return; // (picked again meanwhile)
      if (sent) tested = { ...sent, seen: sel, live: tested.live, status: "same" };
      else if (got && got.source) tested = { sel, live: tested.live, status: "same", ...got };
      else if (got) tested.note = got.note;
    } else if (kind === "box" && (absent || (tested.status === "differ" && tested.down.chars < tested.live.chars * 0.5))) {
      const was = cal.result;
      const d = await download(location.href);
      const got = await textBehind(d.doc || new DOMParser().parseFromString("", "text/html"), tested.live.all.join(" "));
      if (cal.result !== was) return;
      if (got) tested = { sel, live: tested.live, status: "same", note: got.data.selector ? "Found in what the page asks the site for" : "Found in the site's data", data: got.data, dataNext: got.next, chars: got.chars };
    } else if (kind === "pictures" && !state.gallery && tested.live && tested.live.length && (absent || tested.status === "differ")) {
      const was = cal.result;
      const got = await picturesBehind(tested.live);
      if (cal.result !== was) return;
      if (got) tested = { sel, live: tested.live, status: "same", note: got.data.images ? "Found in what the page asks the site for" : "Found in the site's data", data: got.data, dataNext: got.next, down: got.down };
    }
    // Only on the screen, or less of it in the download, and nothing the page asks for has it: read as shown
    const some = (v) => (kind === "box" ? v && v.chars : v && v.length);
    if ((kind === "box" || kind === "pictures" || (kind === "list" && !cal.oneMode)) && !tested.source && !tested.data && ["missing", "check", "differ"].includes(tested.status) && some(tested.live)) {
      const less = kind === "box" ? !some(tested.down) || tested.down.chars < tested.live.chars * 0.5 : !some(tested.down) || tested.down.length < tested.live.length * 0.9;
      tested.sent = { status: tested.status, down: tested.down, note: tested.note, sample: tested.sample }; // (what the download has, if the person keeps to it)
      if (less) Object.assign(tested, asShown(tested));
      if (kind === "list" && less && (cal.opens.length || cal.volumes)) {
        const was = cal.result;
        const open = await opensFor(sel, tested.live.length);
        if (cal.result !== was) return;
        if (open) tested.open = open;
      }
      if (kind === "pictures" && !state.gallery) {
        const was = cal.result;
        const urls = await moreAsScrolled(sel);
        if (cal.result !== was) return;
        if (urls.length > tested.live.length) {
          tested.live = urls;
          Object.assign(tested, asShown(tested), { scroll: true, note: "Read as shown, scrolled through" });
        } else if (less && tested.live.length <= 4) {
          const pages = await moreAsTurned(sel);
          if (cal.result !== was) return;
          if (pages) {
            tested.live = pages.urls;
            Object.assign(tested, asShown(tested), { turn: pages.key, note: "Read as shown, page by page" });
          }
        }
      }
    }
    // (the names without the date or the like beside them, when every row has one)
    const namesOf = (f, els) => {
      const drop = f ? f.titleDropFor(els) : "";
      const inn = f ? f.titleInFor(els, drop) : "";
      return inn ? { drop: "", inn } : { drop, inn };
    };
    if (kind === "list" && !cal.oneMode && inPage(tested.source)) {
      // (kept for a list whose other pages turn out to be only on the screen)
      const { drop, inn } = namesOf(await finders(), qa(document, sel));
      Object.assign(tested, { titleDrop: drop, titleIn: inn });
    } else if (kind === "list" && !cal.oneMode && tested.shown) {
      const { drop, inn } = namesOf(await finders(), qa(document, sel));
      const named = drop || inn ? listIn(document, sel, location.href, drop, inn) : [];
      if (named.length && named.every((c) => c.title.length >= 2)) Object.assign(tested, { titleDrop: drop, titleIn: inn, live: named, down: named });
    } else if (kind === "list" && !cal.oneMode && !tested.source && tested.down && tested.down.length) {
      const f = await finders();
      const d = f && (await download(location.href));
      const { drop, inn } = d && d.doc ? namesOf(f, qa(d.doc, tested.sel || sel)) : {};
      const named = drop || inn ? listIn(d.doc, tested.sel || sel, d.url, drop, inn) : [];
      if (named.length && named.every((c) => c.title.length >= 2)) Object.assign(tested, { titleDrop: drop, titleIn: inn, down: named, live: tested.live && listIn(document, tested.seen || sel, location.href, drop, inn) });
    }
    cal.result = tested;
    if (kind === "list" && cal.result.down && cal.result.down.length) {
      const have = new Set(cal.result.down.map((c) => c.href));
      unmarkAll();
      for (const a of qa(document, sel)) mark(a, have.has(hrefOf(a, location.href)) ? "p2pcal-ok" : "p2pcal-only");
      if (!cal.oneMode) cal.result.once = onceOf(cal.result.down);
      if (!cal.oneMode && !cal.result.once && !(cal.result.source && cal.result.source.json)) cal.result.order = orderCheck(sel, cal.result.down); // (sel: the one that finds them on screen)
    }
    if (kind === "link" && cal.result.live && (cal.result.status === "same" || cal.result.status === "differ")) {
      const r = cal.result;
      const held = await nextThatHolds(cal.locked.closest("a[href]") || cal.locked, sel, cal.result.live);
      if (cal.result !== r) return; // (picked again meanwhile)
      sel = cal.result.sel = held.sel;
      if (!held.ok) Object.assign(cal.result, { status: "missing", note: "On the next chapter it leads back to this one" });
    }
    if (kind === "link" && cal.result.live && cal.result.status !== "missing" && partsAhead(cal.result.live)) {
      render();
      const parts = await followParts(sel);
      if (parts.pages > 1) cal.result.parts = parts;
    }
    if (kind === "pictures" && cal.result.down && cal.result.down.length) {
      const have = new Set(cal.result.down);
      unmarkAll();
      mark(cal.locked, "p2pcal-pick");
      for (const img of qa(document, sel)) if (img.tagName === "IMG") mark(img, have.has(addressOf(img)) ? "p2pcal-ok" : "p2pcal-only");
      const r = cal.result;
      render();
      r.loads = await loadCheck(r.down);
      if (cal.result !== r) return; // (picked again meanwhile)
    }
    render();
  }
  // A pick read as the screen shows it, or as the download has it (the bar's Read)
  const asShown = (r) => ({ shown: true, status: "screen", note: "Read as shown", down: r.live, sample: undefined });
  function readAs(shown) {
    const r = cal.result;
    if (!r || !r.sent) return;
    Object.assign(r, shown ? asShown(r) : { shown: false, titleDrop: "", titleIn: "", ...r.sent });
    r.once = kindNow() === "list" && r.down && r.down.length ? onceOf(r.down) : undefined;
    render();
  }
  function wider() {
    if (!cal.locked || !cal.locked.parentElement || cal.locked.parentElement === document.body) return;
    trail.push(cal.locked);
    cal.locked = cal.locked.parentElement;
    evaluate();
  }
  function narrower() {
    if (trail.length) cal.locked = trail.pop();
    else {
      const size = kindNow() === "pictures" ? (x) => x.querySelectorAll("img").length : (x) => norm(x.textContent).length;
      const child = [...cal.locked.children].sort((a, b) => size(b) - size(a))[0];
      if (!child) return;
      cal.locked = child;
    }
    evaluate();
  }
  function show(r) {
    cal.result = r;
    cal.picking = r.status === "error" && step().kind === "junk" ? true : cal.picking;
    render();
  }

  Object.assign(cal, { startPicking, startOne, startList, stopPicking, readAs, wider, narrower, show });
}
