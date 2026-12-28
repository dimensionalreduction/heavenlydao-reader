// Calibrate, the bar at the foot of the page and the outlines on it: what each step shows, and its buttons.
function calibrateBar(cal) {
  const { state, save } = cal;
  const { q, qa, norm, STATUS } = cal; // calibrate-read.js
  const { step, stepAt, kindNow, labelOf, STEPS, askOf } = cal; // calibrate-steps.js

  // ---------- on the page: the outline of the pick, the links found or not found in the download ----------
  const style = document.createElement("style");
  style.textContent =
    ".p2pcal-pick{outline:3px solid #4288c9!important;outline-offset:2px!important}" +
    ".p2pcal-ok{outline:2px solid #2e9d5b!important;outline-offset:1px!important}" +
    ".p2pcal-through{pointer-events:none!important}" +
    ".p2pcal-only{outline:2px solid #e8891a!important;outline-offset:1px!important;background:rgba(232,137,26,.12)!important}" +
    ".p2pcal-junk{outline:2px dashed #d04437!important;background:rgba(208,68,55,.12)!important}";
  document.documentElement.append(style);
  const marked = new Set();
  const mark = (el, cls) => { el.classList.add(cls); marked.add(el); };
  const unmarkAll = () => {
    for (const el of marked) el.classList.remove("p2pcal-pick", "p2pcal-ok", "p2pcal-only");
    marked.clear();
  };
  const hover = document.createElement("div");
  hover.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #4288c9;background:rgba(66,136,201,.15);border-radius:3px;display:none";
  document.documentElement.append(hover);

  // ---------- the bar (its own shadow root: the page's styles do not reach it) ----------
  const barHost = document.createElement("div");
  barHost.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483647";
  const shadow = barHost.attachShadow({ mode: "closed" });
  shadow.innerHTML = `<style>
    :host{all:initial}
    .bar{font:13px/1.45 "Segoe UI",system-ui,sans-serif;background:#16191e;color:#eef1f4;box-shadow:0 -6px 20px rgba(0,0,0,.35);padding:12px 16px;display:grid;gap:8px}
    :host(.up) .bar{box-shadow:0 6px 20px rgba(0,0,0,.35)}
    .top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    .step{font-weight:700}.of{color:#9aa6b2}
    .ask{flex:1;min-width:180px;color:#cdd5dd}
    .res{display:grid;gap:4px}
    .row{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
    .k{color:#9aa6b2;min-width:110px}
    .v{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:70vw}
    .chip{display:inline-block;padding:2px 9px;border-radius:999px;font-weight:700;font-size:12px}
    .same{background:#1f5f3a;color:#d7f5e2}.differ,.screen{background:#6b4a12;color:#ffe9c2}.missing,.check,.error{background:#6e221c;color:#ffd9d4}
    .acts{display:flex;gap:8px;flex-wrap:wrap}
    button{font:inherit;border:1px solid #3a434d;background:#232a32;color:#eef1f4;border-radius:8px;padding:6px 12px;cursor:pointer;min-height:32px}
    button:hover{background:#2c353f}
    button.go{background:#ffd84a;color:#16191e;border-color:#ffd84a;font-weight:700}
    button.quiet{background:none;border-color:transparent;color:#9aa6b2}
    code{font:12px ui-monospace,Consolas,monospace;color:#cdd5dd}
    .hint{color:#9aa6b2}
    .picks{display:flex;gap:6px;flex-wrap:wrap}.picks button{min-height:26px;padding:2px 10px;font:12px ui-monospace,Consolas,monospace}.picks button.on{border-color:#4288c9;background:#1d3247}
    .thumbs{display:flex;gap:6px}.thumbs img{height:56px;max-width:120px;object-fit:cover;object-position:top;border-radius:4px;background:#232a32}
  </style><div class="bar"><div class="top"><span class="step"></span><span class="of"></span><span class="ask"></span><span class="nav"></span></div><div class="res"></div><div class="acts"></div></div>`;
  document.documentElement.append(barHost);
  // Room for the bar on the page, as tall as the bar, so the page scrolls far enough to bring what is at its very end (a next link) out from under it:
  // at the end of the page, or at its start when the bar is moved to the top (state.barTop, the bar's Move up: for a part fixed to the bottom of the
  // window, which no scrolling brings out)
  const room = document.createElement("div");
  room.setAttribute("aria-hidden", "true");
  room.dataset.p2pcalRoom = "";
  room.style.cssText = "display:block;flex:none;margin:0;padding:0;border:0;pointer-events:none";
  const fitRoom = () => { room.style.height = barHost.offsetHeight + "px"; };
  const roomWatch = typeof ResizeObserver === "function" ? new ResizeObserver(fitRoom) : null;
  if (roomWatch) roomWatch.observe(barHost);
  function placeBar() {
    const up = !!(state && state.barTop);
    barHost.style.top = up ? "0" : "";
    barHost.style.bottom = up ? "" : "0";
    barHost.classList.toggle("up", up);
    if (document.body) up ? document.body.prepend(room) : document.body.append(room);
    fitRoom();
  }
  // (a page whose script draws all of it anew)
  function keepBar() {
    for (const e of [barHost, hover, style]) if (!e.isConnected) document.documentElement.append(e);
  }
  function removeBar() {
    unmarkAll();
    barHost.remove();
    if (roomWatch) roomWatch.disconnect();
    room.remove();
    hover.remove();
    style.remove();
  }
  function moveBtn() {
    const b = btn(state.barTop ? "Move down" : "Move up", () => {
      state.barTop = !state.barTop;
      save();
      placeBar();
      b.textContent = state.barTop ? "Move down" : "Move up";
    }, "quiet");
    return b;
  }
  const $ = (s) => shadow.querySelector(s);
  const el = (tag, attrs = {}, text = "") => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    return e;
  };
  const btn = (label, onClick, cls = "") => {
    const b = el("button", cls ? { class: cls } : {}, label);
    b.onclick = onClick;
    return b;
  };
  const row = (k, v, chipClass) => {
    const r = el("div", { class: "row" });
    r.append(el("span", { class: "k" }, k));
    if (chipClass) r.append(el("span", { class: "chip " + chipClass }, v));
    else r.append(el("span", { class: "v" }, v));
    return r;
  };

  // ---------- what the bar says ----------
  const short = (kind, v) => {
    if (kind === "list" && cal.oneMode) return "One chapter, " + (v.length === 1 ? "1 link" : v.length + " pages");
    if (kind === "list") return v.length + " chapters" + (v.length ? ": " + v[0].title.slice(0, 30) + " … " + v[v.length - 1].title.slice(0, 30) : "");
    if (kind === "box") return v.chars.toLocaleString() + " characters, " + v.lines + " lines";
    if (kind === "pictures") return v.length + (v.length === 1 ? " picture" : " pictures");
    if (kind === "cover" || kind === "link") return v ? v.replace(/^https?:\/\/[^/]+/, "") : "—";
    return v ? (v.length > 90 ? v.slice(0, 90) + "…" : v) : "—";
  };
  const pagesSaid = (p = state.pages) => (p === null ? "One page" : !p ? "" : p.kind === "options" ? "Page menu" + (p.url ? " (" + p.url + ")" : "") : p.kind === "next" ? "Next page link" : p.kind === "button" ? "Next page button" : p.kind === "numbered" || p.kind === "counted" ? "Page numbers" : "Page links");
  function drawNav(onBack) {
    const nav = $(".nav");
    nav.replaceChildren(moveBtn());
    if (cal.canGoBack()) nav.append(btn("Back", onBack, "quiet"));
    nav.append(btn("Cancel", cal.cancel, "quiet"));
  }

  // ---------- drawing the bar ----------
  // (a list with its chapters more than once: one of each, or all)
  function onceRow(once, allOn = cal.result.keepAll, set = (all) => { cal.result.keepAll = all; render(); }) {
    const r = el("div", { class: "row" });
    const picks = el("div", { class: "picks" });
    const one = btn("One of each: " + once.n.toLocaleString(), () => set(false), allOn ? "" : "on");
    const all = btn("All " + once.of.toLocaleString(), () => set(true), allOn ? "on" : "");
    picks.append(one, all);
    r.append(el("span", { class: "k" }, "Uploads"), picks);
    return r;
  }
  function render() {
    const s = step();
    if (s.kind === "review") return;
    const i = stepAt(s.id);
    const kind = kindNow();
    $(".step").textContent = labelOf(s);
    $(".of").textContent = i + 1 + "/" + STEPS.length;
    $(".ask").textContent = cal.picking ? askOf(s) : "";
    const res = $(".res");
    res.replaceChildren();
    const acts = $(".acts");
    acts.replaceChildren();
    if (cal.result && cal.result.status === "error") res.append(row("", cal.result.note, "error"));
    if (state.charset && state.charsetWas) res.append(row("Encoding", "Read as " + state.charset + ", not " + state.charsetWas, "differ"));
    if (s.kind === "junk") {
      const r = el("div", { class: "row" });
      r.append(el("span", { class: "k" }, "Ads"));
      if (state.junk.length || (state.junkLines || []).length) {
        const box = q(document, state.picks.text || "");
        const picks = el("div", { class: "picks" });
        for (const sel of state.junk) {
          const n = box ? qa(box, sel).length : 0;
          const b = btn("✕ " + sel + (n > 1 ? " ×" + n : ""), () => cal.dropJunk(sel));
          b.title = "Remove";
          picks.append(b);
        }
        for (const line of state.junkLines || []) {
          const test = RawSources.lineTest([line]);
          const n = box ? [...box.querySelectorAll("p, div, li")].filter((e) => test(norm(e.textContent))).length : 0;
          const b = btn("✕ “" + (line.length > 50 ? line.slice(0, 49) + "…" : line) + "”" + (n > 1 ? " ×" + n : ""), () => cal.dropJunk("", line));
          b.title = "Remove";
          picks.append(b);
        }
        r.append(picks);
      } else r.append(el("span", { class: "v" }, "None yet"));
      res.append(r);
      if (cal.junkCount && (state.junk.length || (state.junkLines || []).length)) res.append(row("Story", cal.junkCount.before.toLocaleString() + " → " + cal.junkCount.after.toLocaleString() + " characters"));
      acts.append(btn("Done", () => { for (const j of document.querySelectorAll(".p2pcal-junk")) j.classList.remove("p2pcal-junk"); cal.next(); }, "go"));
    } else if (s.kind === "pages") {
      if (cal.result && cal.result.pages) {
        res.append(row("Found", pagesSaid(cal.result.pages) + "  ·  " + (cal.result.pages.selector || cal.result.pages.url)));
        if (cal.result.pager && cal.result.pager.note) res.append(row("", cal.result.pager.note, "differ"));
        if (cal.result.status === "testing") res.append(row("", STATUS.testing, "differ"));
        else if (cal.result.status === "same") {
          res.append(row("", "Page 2 has " + cal.result.fresh + " more chapters", "same"));
          res.append(row("Pages", cal.result.pages.kind === "next" || (cal.result.pages.kind === "button" && !cal.result.count) ? "Followed one by one" : cal.result.count + (cal.result.beyond ? "+" : "")));
        } else res.append(row("", cal.result.note || STATUS[cal.result.status] || "", cal.result.status === "covered" ? "same" : cal.result.status));
        if (cal.result.status === "same") acts.append(btn("Use", cal.use, "go"));
      }
      if (cal.result && cal.result.whole) {
        const w = cal.result.whole;
        res.append(row("Found", "The whole list"), row("", w.note, "same"), row(w.source.json ? "In the data" : "In the answer", short("list", w.down) + (w.total > w.down.length ? "  ·  " + w.total + " in all" : "")));
        if (w.once) res.append(onceRow(w.once));
        acts.append(btn("Use", cal.use, "go"));
      }
      if (!cal.picking) acts.append(btn("Pick it myself", cal.startPicking));
      acts.append(btn("One page", () => { state.pages = null; cal.next(); }, cal.result && cal.result.status === "covered" ? "go" : ""));
    } else if (cal.picking) {
      res.append(el("div", { class: "hint" }, s.kind === "list" ? "Under a tab? Open it. On another page? Click anything, then go to it." : "Under a tab, or on another page? Click anything, then go to it."));
    } else if (cal.result && (cal.result.sel || (s.kind === "link" && cal.result.live))) {
      res.append(row("Selector", cal.result.sel || "None needed"));
      if (cal.result.status === "testing") res.append(row("", STATUS.testing, "differ"));
      else {
        res.append(row("", cal.result.note || STATUS[cal.result.status] || "", cal.result.status));
        if (cal.result.live !== undefined) res.append(row("On screen", short(kind, cal.result.live) + (cal.result.scroll ? ", more as it scrolls" : cal.result.turn ? ", more as its pages turn" : "")));
        const inData = cal.result.data && (cal.result.data.selector || cal.result.data.images ? "In the answer" : "In the data");
        if (inData) res.append(row(inData, kind === "pictures" ? short(kind, cal.result.down) : cal.result.chars.toLocaleString() + " characters"));
        else if (cal.result.shown) res.append(row("In the download", cal.result.sent.status === "check" ? STATUS.check : short(kind, cal.result.sent.down || (kind === "box" ? { chars: 0, lines: 0 } : []))));
        else if (cal.result.down !== undefined) res.append(row(cal.result.source ? (cal.result.source.json ? "In the data" : "In the answer") : "In the download", short(kind, cal.result.down) + (cal.result.total > cal.result.down.length ? "  ·  " + cal.result.total + " in all" : "")));
        if (kind === "pictures" && cal.result.down && cal.result.down.length) {
          const l = cal.result.loads;
          if (!l) res.append(row("Pictures", "Loading…"));
          else {
            const z = l.size;
            res.append(row("Pictures", l.ok + " of " + l.of + " load" + (z ? "  ·  " + z.w + " × " + z.h + "  ·  " + (z.h > z.w * 2.2 ? "Long strips" : "Pages") : ""), l.ok === l.of ? "same" : "missing"));
            const strip = el("div", { class: "thumbs" });
            for (const u of l.urls) strip.append(el("img", { src: u, alt: "" }));
            res.append(strip);
          }
        }
        if (s.kind === "link" && cal.result.live) {
          const plain = RawSources.nextChapter(document, location.href);
          if (plain && plain.split("#")[0] === cal.result.live) res.append(row("", "Found with no rule too", "same"));
        }
        if (cal.result.sent && cal.result.sent.down && (cal.result.sent.down.chars || cal.result.sent.down.length)) {
          const r = el("div", { class: "row" });
          const picks = el("div", { class: "picks" });
          picks.append(btn("Download", () => cal.readAs(false), cal.result.shown ? "" : "on"), btn("As shown", () => cal.readAs(true), cal.result.shown ? "on" : ""));
          r.append(el("span", { class: "k" }, "Read"), picks);
          res.append(r);
        }
        if (s.kind === "list" && cal.result.status !== "check" && !cal.result.source && !cal.result.shown) res.append(row("", "Green: in the download · Orange: only on screen"));
        if (s.kind === "list" && cal.result.once) res.append(onceRow(cal.result.once));
        if (s.kind === "list" && cal.result.order && cal.result.order.fix) res.append(row("Order", "Out of order in the download (" + cal.result.order.sample + " …): sorted by chapter number", "differ"));
        if ((s.kind === "box" || s.kind === "list") && cal.result.sample) {
          res.append(row("On screen", cal.result.sample.screen.slice(0, 80)));
          res.append(row("Downloaded", cal.result.sample.download.slice(0, 80) || "—"));
        }
        if (s.kind === "link" && cal.result.parts) {
          res.append(row("This chapter", cal.result.parts.pages + " pages: they are joined", "same"));
          res.append(row("Next chapter", cal.result.parts.next ? cal.result.parts.next.replace(/^https?:\/\/[^/]+/, "") : cal.result.parts.note || "—"));
        }
      }
      if (cal.result.status !== "missing" && cal.result.status !== "check" && cal.result.status !== "testing") acts.append(btn("Use", cal.use, "go"));
      if (["text", "cover", "list", "box"].includes(s.kind) && cal.result.status !== "testing" && cal.locked && cal.locked.tagName !== "CANVAS" && !cal.rowBox) acts.append(btn("Wider", cal.wider), btn("Narrower", cal.narrower));
      acts.append(btn("Pick again", cal.startPicking));
      if (cal.result.status !== "testing") res.append(el("div", { class: "hint" }, "Not it? Go to the tab or page it's on, then Pick again."));
    } else {
      // an error, or Esc: the page takes clicks until Pick
      res.append(el("div", { class: "hint" }, cal.result ? "Not it? Go to the tab or page it's on, then Pick again." : "Go to the tab or page it's on, then Pick."));
      acts.append(btn(cal.result ? "Pick again" : "Pick", cal.startPicking, "go"));
    }
    if (s.kind === "list" && !(cal.result && cal.result.status === "testing")) acts.append(cal.oneMode ? btn("Chapter list", cal.startList) : btn("One chapter", cal.startOne));
    // (begun at the chapter's steps on a page the popup took for a chapter: novelarchive.st's book)
    if (s.id === "text" && state.cameFrom !== "book" && !state.picks.title && !(cal.result && cal.result.status === "testing")) acts.append(btn("I'm on the book's page", () => cal.goTo("title")));
    acts.append(btn("Skip", cal.next, "quiet"));
    drawNav(cal.back);
    if (!room.isConnected) placeBar(); // (a page whose script redraws its body)
  }

  Object.assign(cal, {
    mark, unmarkAll, hover, barHost, room, placeBar, keepBar, removeBar, $, el, btn, row, pagesSaid, drawNav, onceRow, render
  });
}
