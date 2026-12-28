// A page read as its tab shows it (BookVisit.shown in src/shared/book-visit.js), with the browser stubbed, and the rule fields that ask for it (user-rules.js: toc.shown,
// a list paged by a button, shown, scroll). Run: node test/shown.test.js
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const shared = path.join(__dirname, "..", "src", "shared");
const plain = (x) => JSON.parse(JSON.stringify(x));

// tabAt(url, n) -> { title, status, url }: the tab as it is at the n-th look at that page; answer(op, want, state) -> what the page's own script says (look, html, press, scroll)
function load({ tabAt = () => ({}), answer }) {
  let clock = 1e6;
  const state = { log: [], tabs: new Map(), looks: 0, registered: new Set(), idle: null, next: 5 };
  const ctx = {
    console, URL, Promise, JSON, clearTimeout: (id) => { if (id === 3) state.paging = null; else state.idle = null; },
    // pauses move the clock instead of waiting; the one that closes an unused tab is kept to be run by hand
    setTimeout: (f, ms) => { if (ms === 20000) { state.idle = f; return 1; } if (ms === 4000) { state.paging = f; return 3; } clock += ms; setImmediate(f); return 2; },
    Date: { now: () => clock },
    chrome: {
      runtime: { onMessage: { addListener: () => {} } },
      tabs: {
        create: async (o) => { const id = state.next++; state.tabs.set(id, o.url); state.log.push(["create", o.url, o.active]); state.looks = 0; return { id, url: o.url }; },
        update: async (id, o) => { if (o.active) state.log.push(["front"]); else { state.tabs.set(id, o.url); state.looks = 0; state.log.push(["go", o.url]); } },
        reload: async () => { state.looks = 0; state.log.push(["reload"]); },
        remove: async (id) => { state.tabs.delete(id); state.log.push(["close"]); },
        get: async (id) => { if (!state.tabs.has(id)) throw new Error("No tab with id " + id); return { id, url: state.tabs.get(id), title: "A book", status: "complete", ...tabAt(state.tabs.get(id), state.looks) }; }
      },
      scripting: {
        executeScript: async (o) => {
          if (o.world === "MAIN") return [{ result: null }];
          const [op, want] = o.args;
          if (op === "look") state.looks++;
          if (op !== "look" && op !== "mark") state.log.push([op, ...(op === "press" ? [want.page] : [])]);
          return [{ result: answer(op, want, state) }];
        },
        getRegisteredContentScripts: async ({ ids }) => ids.filter((i) => state.registered.has(i)).map((id) => ({ id })),
        registerContentScripts: async ([s]) => { state.registered.add(s.id); state.log.push(["frames", s.matches[0], s.js[0], s.runAt, s.world]); },
        unregisterContentScripts: async ({ ids }) => { for (const i of ids) if (!state.registered.delete(i)) throw new Error("Nonexistent script ID"); }
      },
      cookies: { getAll: async () => [], set: async () => {} },
      storage: { local: { get: async () => ({}), set: async () => {} } }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(shared, "book-visit.js"), "utf8"), ctx, { filename: "book-visit.js" });
  return { shown: async (...a) => plain(await ctx.BookVisit.shown(...a)), state };
}
const at = (state) => state.tabs.get([...state.tabs.keys()][0]);

(async () => {
  // ---- opened in a tab in the background, read once it stays as it is ----
  let keys = ["a", "a", "b", "b", "b", "b"];
  let { shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: s.looks < 2 ? 0 : 3, key: keys[Math.min(s.looks - 1, 5)] } : op === "html" ? "<p>" + s.looks + "</p>" : null) });
  let r = await shown("https://a.example/book/1#part", { list: ".list" });
  assert.deepStrictEqual([r.ok, r.url, r.html, r.empty], [true, "https://a.example/book/1", "<p>5</p>", undefined], "three looks alike: that is the page");
  assert.deepStrictEqual(state.log, [["create", "https://a.example/book/1", false], ["html"]]);
  // the site's next page goes in the same tab, two asked at once one after the other; the tab is closed when nothing has used it for a while
  await Promise.all([shown("https://a.example/book/2", { list: ".list" }), shown("https://a.example/book/2", { list: ".list" })]);
  assert.deepStrictEqual(state.log.slice(2), [["go", "https://a.example/book/2"], ["html"], ["reload"], ["html"]], "one tab for the site; the same page again is loaded again");
  assert.ok(state.idle);
  state.idle();
  assert.deepStrictEqual(state.log.pop(), ["close"]);

  // ---- a site's check: the tab is brought to the person once it stays, and what they were let through to is read ----
  ({ shown, state } = load({
    tabAt: (u, n) => (n < 20 ? { title: "Just a moment..." } : {}),
    answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: s.looks < 20 ? 0 : 1, key: s.looks < 20 ? "check" : "page" } : "<p>in</p>")
  }));
  r = await shown("https://a.example/1", { text: ".text" });
  assert.deepStrictEqual([r.ok, r.html, state.log.filter((l) => l[0] === "front").length], [true, "<p>in</p>", 1]);
  // (a chapter that is only named like a check is not one)
  ({ shown, state } = load({ tabAt: () => ({ title: "Just a moment of peace | A book" }), answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 1, key: "k" } : "<p>x</p>") }));
  assert.strictEqual((await shown("https://a.example/1", { text: ".text" })).ok, true);
  assert.strictEqual(state.log.some((l) => l[0] === "front"), false);
  // one that says no to the browser too
  ({ shown, state } = load({ tabAt: () => ({ title: "403 Forbidden" }), answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 0, key: "" } : "") }));
  r = await shown("https://a.example/1", { text: ".text" });
  assert.deepStrictEqual([r.ok, /refuses the browser too/.test(r.error)], [false, true]);

  // a check the site puts up in its own page, over what is looked for: the person's too; one that comes while a chapter is scrolled ends the reading (no chapter
  // with some of its pictures)
  ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 3, key: "k", check: s.looks < 20 } : "<p>in</p>") }));
  assert.deepStrictEqual([(await shown("https://a.example/1", { images: "img" })).html, state.log.filter((l) => l[0] === "front").length], ["<p>in</p>", 1]);
  let steps = 0;
  ({ shown } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 3, key: "k" } : op === "scroll" ? (++steps < 4 ? { urls: ["https://i.example/" + steps + ".png"], end: false } : { check: true }) : "<p></p>") }));
  r = await shown("https://a.example/1", { images: "img", scroll: true });
  assert.deepStrictEqual([r.ok, r.pictures, /check while/.test(r.error)], [false, undefined, true]);

  // ---- a list under a tab of its page: pressed first, then read ----
  let pressed = 0;
  ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: pressed ? 5 : 0, key: "k" + pressed } : op === "open" ? s.looks > 2 && !!++pressed : op === "html" ? "<p>list</p>" : null) }));
  r = await shown("https://a.example/book", { list: ".list", open: [{ selector: ".tabs button", says: "Chapters" }] });
  assert.deepStrictEqual([r.html, r.empty, pressed, state.log.filter((l) => l[0] === "create" || l[0] === "reload").length], ["<p>list</p>", undefined, 1, 1], "pressed once it is there, once");

  // the volumes a list is folded in: opened a few at a time until none is left, and waited for while their chapters are on their way; one that never comes is gone
  // past, and what is after it is pressed all the same
  let left = 7, waits = 0;
  ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 9, key: "k" + left, coming: left === 0 && waits++ < 30 ? 1 : 0 } : op === "open" ? (want.at === 0 ? false : left > 0 ? ((left = Math.max(0, left - 3)), "more") : true) : op === "html" ? "<p>" + waits + "</p>" : null) }));
  r = await shown("https://a.example/book", { list: ".list", open: [{ selector: ".gone" }, { selector: ".vol", each: true }] });
  assert.deepStrictEqual([r.ok, r.html, left, state.log.filter((l) => l[0] === "create" || l[0] === "reload").length], [true, "<p>33</p>", 0, 1], "read once all of them have their chapters");

  // ---- a button to the list's next page ----
  let page = 1;
  ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 5, key: "p" + page } : op === "press" ? page < 2 && !!++page : op === "html" ? "<p>page " + page + "</p>" : null) }));
  await shown("https://a.example/book", { list: ".list", next: ".next" });
  r = await shown("https://a.example/book", { list: ".list", next: ".next" }, { page: 2 });
  assert.deepStrictEqual([r.ok, r.html, r.end], [true, "<p>page 2</p>", undefined], "pressed in the tab as it is, read when the list is another");
  r = await shown("https://a.example/book", { list: ".list", next: ".next" }, { page: 3 });
  assert.deepStrictEqual([r.ok, r.end], [true, true], "no button to press: the end");
  assert.deepStrictEqual(state.log.filter((l) => l[0] !== "html"), [["frames", "https://a.example/*", "shown-frames.js", "document_start", "MAIN"], ["create", "https://a.example/book#p2pread-shown", false], ["press", 2], ["press", 3]], "in a tab that draws: a button may only work there");
  assert.strictEqual((await load({ answer: () => null }).shown("https://a.example/book", {}, { page: 2 })).ok, false, "(no tab to press in)");
  // (another read of the site waits until the list has been paged: it would open its own page in the tab the buttons are in)
  page = 1;
  ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 5, key: at(s) + page } : op === "press" ? page < 3 && !!++page : op === "html" ? "<p>" + at(s).replace(/^.*\/|#.*$/g, "") + " " + page + "</p>" : null) }));
  const list = { list: ".list", next: ".next" };
  await shown("https://a.example/book", list);
  const chapter = shown("https://a.example/c1", { text: "p" }), again = shown("https://a.example/book", list);
  assert.deepStrictEqual([(await shown("https://a.example/book", list, { page: 2 })).html, (await shown("https://a.example/book", list, { page: 3 })).html, (await shown("https://a.example/book", list, { page: 4 })).end], ["<p>book 2</p>", "<p>book 3</p>", true], "its pages one after the other");
  assert.strictEqual((await chapter).html, "<p>c1 3</p>", "then the chapter");
  await again;
  const late = shown("https://a.example/c2", { text: "p" });
  await new Promise((go) => setTimeout(go, 20));
  assert.ok(state.paging && !state.log.some((l) => /c2/.test(l[1])), "(a list whose next page is not asked for keeps the others waiting a few seconds only)");
  state.paging();
  assert.strictEqual((await late).html, "<p>c2 3</p>");

  // ---- a page of the list the site refuses for now (429): not its end ----
  // a button that only says next: back and on again after a while, until a list not seen yet (the page counted the refused one as turned to)
  const turning = (refusals) => {
    const s = { at: 3, list: 3, refused: 0, left: refusals };
    const turn = (d) => { s.at += d; if (d > 0 && s.at > 3 && s.left > 0) { s.left--; s.refused = 1; } else { s.list = s.at; s.refused = 0; } };
    return { s, answer: (op, want, st) => (op === "look" ? { url: at(st), ready: "complete", n: 5, key: "p" + s.list, refused: s.refused } : op === "press" ? (want.again ? (turn(-1), "back") : (turn(1), true)) : op === "html" ? "<p>page " + s.list + "</p>" : null) };
  };
  for (const [refusals, said] of [[1, "<p>page 4</p>"], [2, "<p>page 4</p>"], [99, undefined]]) {
    const site = turning(refusals);
    ({ shown, state } = load({ answer: site.answer }));
    await shown("https://a.example/book", { list: ".list", next: ".next" });
    r = await shown("https://a.example/book", { list: ".list", next: ".next" }, { page: 4 });
    assert.deepStrictEqual([r.ok, r.html, r.end, /refused page 4/.test(r.error || "")], [!!said, said, undefined, !said], refusals + " refusals");
  }
  r = await shown("https://a.example/book", { list: ".list", next: ".next" }, { page: 5 });
  assert.deepStrictEqual([r.ok, /refused page 4/.test(r.error)], [false, true], "no button is pressed after that: which page it leads to is not known");
  // (a list that stays with nothing refused is at its end, as before)
  ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 5, key: "same", refused: 0 } : op === "press" ? true : "<p></p>") }));
  await shown("https://a.example/book", { list: ".list", next: ".next" });
  assert.strictEqual((await shown("https://a.example/book", { list: ".list", next: ".next" }, { page: 2 })).end, true);

  // ---- pictures that come as the page is scrolled ----
  let step = 0;
  const pics = (n) => "https://i.example/" + n + ".png";
  ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 2, key: "k" } : op === "scroll" ? (step++, { urls: [pics(Math.min(step, 6)), pics(Math.min(step + 1, 6))], end: step >= 5 }) : op === "html" ? "<p></p>" : null) }));
  r = await shown("https://a.example/read/1", { images: ".pages img", scroll: true });
  assert.deepStrictEqual([r.url, r.pictures], ["https://a.example/read/1", [1, 2, 3, 4, 5, 6].map(pics)], "each once, in order, until no more come at the end");
  assert.deepStrictEqual(state.log.slice(0, 2), [["frames", "https://a.example/*", "shown-frames.js", "document_start", "MAIN"], ["create", "https://a.example/read/1#p2pread-shown", false]], "the frames are there before the page is opened, with the marker they look for");
  step = 0;
  const before = state.log.length;
  await shown("https://a.example/read/1", { images: ".pages img", scroll: true });
  assert.deepStrictEqual(state.log.slice(before).filter((l) => l[0] !== "scroll" && l[0] !== "html"), [["reload"]], "put in once for the site");
  state.idle();
  assert.strictEqual(state.registered.size, 0, "and taken away with the tab");

  // ---- a box for each picture (each): all of them, or an error that says which did not come ----
  // (rounds: how many pictures are in their boxes at each look; the boxes that never get one)
  const boxed = (rounds, never = [], check = 0) => {
    let n = 0;
    return load({ answer: (op, want, s) => {
      if (op === "look") return { url: at(s), ready: "complete", n: 3, key: "k" };
      if (op === "html") return "<p>" + n + "</p>";
      if (op !== "scroll") return null;
      assert.strictEqual(want.each, ".box");
      const have = rounds[Math.min(n++, rounds.length - 1)];
      return check && n === check ? { check: true } : { boxes: Array.from({ length: 12 }, (_, i) => (i < have && !never.includes(i + 1) ? pics(i + 1) : "")), end: n >= rounds.length };
    } });
  };
  const eachWant = { images: ".box img", scroll: true, each: ".box" };
  r = await boxed([3, 7, 7, 12]).shown("https://a.example/read/1", eachWant);
  assert.deepStrictEqual([r.ok, r.pictures, r.html], [true, Array.from({ length: 12 }, (_, i) => pics(i + 1)), "<p>4</p>"], "all twelve in order; the page's words as they are after the scrolling");
  r = await boxed([3, 12], [5]).shown("https://a.example/read/1", eachWant);
  assert.deepStrictEqual([r.ok, r.pictures, /picture 5 of 12 did not come/.test(r.error)], [false, undefined, true], "one that never came: " + r.error);
  r = await boxed([3, 12], [2, 5]).shown("https://a.example/read/1", eachWant);
  assert.ok(!r.ok && /pictures 2, 5 of 12 did not come/.test(r.error), r.error);
  r = await boxed([3, 7, 12], [], 2).shown("https://a.example/read/1", eachWant);
  assert.ok(!r.ok && /its check/.test(r.error), r.error);

  // ---- an address the site sends on to another of its own: its frames are for that one ----
  {
    const to = (s) => at(s).replace("https://old.example", "https://new.example");
    ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: to(s), ready: "complete", n: s.registered.size > 1 ? 1 : 0, key: "k" } : op === "scroll" ? { urls: [pics(1)], end: true } : op === "html" ? "<p>there</p>" : null) }));
    r = await shown("https://old.example/read/1", { images: ".pages img", scroll: true });
    assert.deepStrictEqual([r.ok, r.url, r.html, r.pictures], [true, "https://new.example/read/1", "<p>there</p>", [pics(1)]]);
    const did = state.log.filter((l) => l[0] === "frames" || l[0] === "reload" || l[0] === "create").map((l) => l.slice(0, 2).join(" "));
    assert.deepStrictEqual(did, ["frames https://old.example/*", "create https://old.example/read/1#p2pread-shown", "frames https://new.example/*", "reload"]);
    await shown("https://old.example/read/2", { images: ".pages img", scroll: true });
    assert.strictEqual(state.log.filter((l) => l[0] === "frames").length, 2, "known from then on");
    state.idle();
    assert.strictEqual(state.registered.size, 0, "both taken away with the tab");
  }

  // ---- a check the site puts up over a list being paged: the person's, and never the list's end ----
  // (passes: the look at which it is passed; after: the list goes on by itself, or only when the button is pressed again)
  const guarded = (passes, after) => {
    const s = { page: 1, up: false, looks: 0, presses: 0 };
    return { s, answer: (op, want, st) => {
      if (op === "look") {
        if (s.up && ++s.looks >= passes) { s.up = false; if (after === "goes on") s.page = 2; }
        return { url: at(st), ready: "complete", n: 5, key: "p" + s.page, refused: 0, check: s.up };
      }
      if (op === "press") {
        s.presses++;
        if (!s.looks) s.up = true; else s.page = 2;
        return true;
      }
      return op === "html" ? "<p>page " + s.page + "</p>" : null;
    } };
  };
  for (const [passes, after, said] of [[30, "goes on", "<p>page 2</p>"], [30, "pressed again", "<p>page 2</p>"], [1e9, "", undefined]]) {
    const site = guarded(passes, after);
    ({ shown, state } = load({ answer: site.answer }));
    await shown("https://a.example/book", { list: ".list", next: ".next" });
    r = await shown("https://a.example/book", { list: ".list", next: ".next" }, { page: 2 });
    assert.deepStrictEqual([r.ok, r.html, r.end], [!!said, said, undefined], after + ": " + JSON.stringify(r));
    assert.strictEqual(state.log.filter((l) => l[0] === "front").length, 1, "the tab comes to the front for the person, once");
    if (!said) assert.ok(/check was not passed/.test(r.error), r.error);
  }
  // (put up as the page opens, and passed, with nothing after it: an error, not an empty list)
  {
    let looks = 0;
    ({ shown } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: 0, key: "0", check: ++looks < 30 } : "<p></p>") }));
    r = await shown("https://a.example/book", { list: ".list", next: ".next" });
    assert.ok(!r.ok && /after the site's check/.test(r.error), JSON.stringify(r));
  }

  // ---- a reader turned page by page: its key pressed until the chapter ends ----
  const reader = (pages, urlOf, ahead) => {
    let n = 1;
    return load({ answer: (op, want, s) => {
      if (op === "look") return { url: at(s), ready: "complete", n: 1, key: "k" };
      if (op === "html") return "<p></p>";
      if (op !== "turn") return null;
      if (want.go) n = Math.min(n + 1, pages.length);
      return { urls: pages.slice(0, Math.min(pages.length, n + ahead)).filter((p, i) => pages[n - 1][0] === p[0] || i < n).map((p) => pics(p)), url: urlOf(n) };
    } });
  };
  // (the address says the page; after chapter 1's four the key leads to chapter 2)
  const two = ["a1", "a2", "a3", "a4", "b1", "b2"];
  ({ shown, state } = reader(two, (n) => "https://a.example/read/1/" + n.toString().replace(/[56]/, (d) => "x" + d) + "/", 0));
  r = await shown("https://a.example/read/1/1/", { images: "img", turn: "ArrowRight" });
  assert.deepStrictEqual(r.pictures, ["a1", "a2", "a3", "a4"].map(pics));
  assert.strictEqual(state.log[0][0], "frames", "in a tab that draws, as when it is scrolled");
  ({ shown } = reader(two, (n) => "https://a.example/read/" + (n < 5 ? "1/" + n : "2/" + (n - 4)) + "/", 0));
  assert.deepStrictEqual((await shown("https://a.example/read/1/1/", { images: "img", turn: "ArrowRight" })).pictures, ["a1", "a2", "a3", "a4"].map(pics), "/2/1/ is chapter 2");
  ({ shown } = reader(two, (n) => "https://a.example/read/1" + (n < 5 ? (n > 1 ? "?page=" + n : "") : "2"), 0));
  assert.deepStrictEqual((await shown("https://a.example/read/1", { images: "img", turn: "ArrowRight" })).pictures, ["a1", "a2", "a3", "a4"].map(pics), "a page number put after it");
  // (an address that says no page: another one is another chapter's; and one that never changes ends when nothing more comes)
  ({ shown } = reader(two, (n) => "https://a.example/read/" + (n < 5 ? "11" : "12"), 0));
  assert.deepStrictEqual((await shown("https://a.example/read/11", { images: "img", turn: "ArrowLeft" })).pictures, ["a1", "a2", "a3", "a4"].map(pics));
  ({ shown } = reader(["a1", "a2", "a3"], () => "https://a.example/read/11", 1));
  assert.deepStrictEqual((await shown("https://a.example/read/11", { images: "img", turn: "ArrowRight" })).pictures, ["a1", "a2", "a3"].map(pics));

  // ---- a page that shows nothing in a background tab is opened again with the frames ----
  ({ shown, state } = load({ answer: (op, want, s) => (op === "look" ? { url: at(s), ready: "complete", n: /#p2pread-shown$/.test(at(s)) ? 4 : 0, key: "k" } : "<p>drawn</p>") }));
  r = await shown("https://a.example/read/1", { text: ".text" });
  assert.deepStrictEqual([r.ok, r.url, r.html, r.empty], [true, "https://a.example/read/1", "<p>drawn</p>", undefined]);
  assert.strictEqual((await shown("http://a.example/1", {})).ok, false, "only https");

  // ---- the rule ----
  const RS = (globalThis.RawSources = require("../src/shared/raw-sources.js"));
  void RS;
  const UR = require("../src/shared/user-rules.js");
  const base = { host: "a.example", toc: { list: ".list", listUrl: "https://a.example/book/{id}", chapterUrl: "https://a.example/read/{id}" } };
  let v = UR.validate({ ...base, images: ".pages img", shown: true, scroll: true, toc: { ...base.toc, shown: true, pages: { kind: "button", selector: ".next" } } });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepStrictEqual([v.spec.shown, v.spec.scroll, v.spec.toc.shown, v.spec.toc.pages.kind], [true, true, true, "button"]);
  v = UR.validate({ ...base, images: ".pages img", scroll: true });
  assert.strictEqual(v.spec.scroll, undefined, "scrolled through only when it is read as shown");
  v = UR.validate({ ...base, selector: ".text", shown: true, scroll: true });
  assert.deepStrictEqual([v.spec.shown, v.spec.scroll], [true, undefined], "and only for pictures");
  v = UR.validate({ ...base, images: "img", shown: true, scroll: true, turn: "ArrowLeft" });
  assert.deepStrictEqual([v.ok, v.spec.turn, v.spec.scroll], [true, "ArrowLeft", undefined], "turned, not scrolled");
  assert.deepStrictEqual(plain(UR.toRule(v.spec, null).shown), { text: "", images: "img", turn: "ArrowLeft" });
  assert.strictEqual(UR.validate({ ...base, images: "img", shown: true, turn: "Enter" }).ok, false, "a key that turns a page, no other");
  v = UR.validate({ ...base, selector: ".text", toc: { ...base.toc, pages: { kind: "button", selector: ".next" } } });
  assert.deepStrictEqual(UR.validate({ ...base, selector: ".text", toc: { ...base.toc, shown: true, open: [{ selector: ".tabs button", says: "Chapters" }, { says: "x" }] } }).spec.toc.open, [{ selector: ".tabs button", says: "Chapters" }]);
  assert.deepStrictEqual(UR.validate({ ...base, selector: ".text", toc: { ...base.toc, shown: true, open: [{ selector: ".vol button", each: true, x: 1 }, { selector: ".b", each: "yes" }] } }).spec.toc.open, [{ selector: ".vol button", each: true }, { selector: ".b" }]);
  assert.strictEqual(UR.validate({ ...base, selector: ".text", toc: { ...base.toc, open: [{ selector: ".tabs button" }] } }).spec.toc.open, undefined, "pressed only in a page read as shown");
  assert.strictEqual(v.ok, false, "a button can only be pressed in a list read as shown");
  console.log("OK — shown pages checks passed");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
