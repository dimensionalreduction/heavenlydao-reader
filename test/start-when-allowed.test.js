// What is pressed in the popup on a site the browser asks about first (start-when-allowed.js): Chrome closes the popup as it asks, so the background is told what was
// pressed before the question, and does it once, at the answer, or has the popup go on with it. The question itself, in a real browser: e2e/allow-starts.test.js, allow-goes-on.test.js.
// Run: node test/start-when-allowed.test.js
const assert = require("assert");
const path = require("path");
const shared = (f) => path.join(__dirname, "..", "src", "shared", f);
globalThis.SiteAccess = require(shared("site-access.js"));
const { create, KEY, KEEP_MS } = require(shared("start-when-allowed.js"));

const PATTERN = "https://*.novels.test/*", PAGE = "https://novels.test/book/1";
const CAL = { type: "calibrate:start", tabId: 7, url: PAGE, mode: "book" }, DET = { type: "startDetect", tabId: 7, url: PAGE, local: true, hasList: false }, LOAD = { type: "tab:reload", tabId: 7, url: PAGE };
const IMPORT = { type: "popup:go", tabId: 7, url: PAGE, press: { do: "import" } };
const settle = () => new Promise((r) => setTimeout(r, 20));

// A browser with one tab; allow(pattern) is the person's Allow (permissions.onAdded). store given: the background woken again
function world({ url = PAGE, fails = "", store = {}, granted = [], reopens = true } = {}) {
  const heard = [], w = { store, granted, started: [], reopened: [], clock: 1e12, tab: { id: 7, url } };
  const ext = {
    storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => { Object.assign(store, o); }, remove: async (k) => { delete store[k]; } } },
    permissions: { contains: async ({ origins }) => origins.every((o) => SiteAccess.covered(granted, o)), onAdded: { addListener: (f) => heard.push(f) } },
    tabs: { get: async (id) => { if (!w.tab || id !== w.tab.id) throw new Error("no tab"); return w.tab; } }
  };
  w.it = create(ext, async (m) => { w.started.push(m); if (fails) throw new Error(fails); }, { reopen: reopens ? (id) => { w.reopened.push(id); } : null, now: () => w.clock });
  w.say = ({ pattern, ...m }) => w.it.answer(pattern ? { ...m, patterns: [pattern] } : m);
  w.allow = async (p = PATTERN) => { granted.push(p); for (const f of heard) f({ origins: [p] }); await settle(); };
  return w;
}

(async () => {
  // ---- Chrome: the popup is gone at the question; Allow starts it ----
  for (const start of [CAL, DET, LOAD]) {
    const w = world();
    assert.deepStrictEqual(await w.say({ type: "start:ask", pattern: PATTERN, start }), { ok: true });
    assert.deepStrictEqual(w.started, [], "nothing before the answer");
    await w.allow();
    assert.deepStrictEqual(w.started, [start], start.type + " is started at the answer, as it was asked");
    assert.ok(!w.store[KEY], "and is not kept");
    await w.allow("https://*.other.test/*");
    assert.strictEqual(w.started.length, 1, "another site allowed later starts nothing");
  }

  // ---- the background put to sleep while the question stands: what is kept starts it ----
  {
    const w = world();
    await w.say({ type: "start:ask", pattern: PATTERN, start: CAL });
    const woken = world({ store: w.store });
    await woken.allow();
    assert.deepStrictEqual(woken.started, [CAL], "started by the background woken by the answer");
  }

  // ---- Firefox: the popup is still there, and says so too: started once ----
  {
    const w = world();
    await w.say({ type: "start:ask", pattern: PATTERN, start: CAL });
    w.allow();
    assert.deepStrictEqual(await w.say({ type: "start:go" }), { ok: true });
    await settle();
    assert.strictEqual(w.started.length, 1, "the browser's word and the popup's: one start");
  }

  // ---- a site allowed already: no question, the popup's word alone ----
  {
    const w = world({ granted: ["https://*/*"] });
    w.say({ type: "start:ask", pattern: PATTERN, start: DET });
    assert.deepStrictEqual(await w.say({ type: "start:go" }), { ok: true });
    assert.deepStrictEqual(w.started, [DET]);
    // pressed again: started again
    w.say({ type: "start:ask", pattern: PATTERN, start: CAL });
    await w.say({ type: "start:go" });
    assert.deepStrictEqual(w.started, [DET, CAL], "a second press starts again");
  }

  // ---- it could not be started: the popup hears why ----
  {
    const w = world({ granted: [PATTERN], fails: "Cannot access contents of the page" });
    w.say({ type: "start:ask", pattern: PATTERN, start: CAL });
    assert.deepStrictEqual(await w.say({ type: "start:go" }), { error: "Cannot access contents of the page" });
  }

  // ---- refused, or the popup opened again: over, also when the site is allowed later ----
  {
    const w = world();
    await w.say({ type: "start:ask", pattern: PATTERN, start: CAL });
    assert.deepStrictEqual(await w.say({ type: "start:drop" }), { ok: true });
    await w.allow();
    assert.deepStrictEqual(w.started, []);
  }

  // ---- the question left standing, another site allowed, the tab gone on to another site or closed ----
  {
    const late = world();
    await late.say({ type: "start:ask", pattern: PATTERN, start: CAL });
    late.clock += KEEP_MS + 1;
    await late.allow();
    assert.deepStrictEqual(late.started, [], "asked too long ago");

    const other = world();
    await other.say({ type: "start:ask", pattern: PATTERN, start: CAL });
    await other.allow("https://*.other.test/*");
    assert.deepStrictEqual(other.started, [], "another site was allowed");
    await other.allow();
    assert.deepStrictEqual(other.started, [CAL], "this one still waits for its own");

    for (const tab of [{ id: 7, url: "https://elsewhere.test/" }, null]) {
      const gone = world();
      await gone.say({ type: "start:ask", pattern: PATTERN, start: CAL });
      gone.tab = tab;
      await gone.allow();
      assert.deepStrictEqual(gone.started, [], "the page is gone");
    }
    const WWW = { ...CAL, url: "https://www.novels.test/book/1" };
    const www = world({ url: WWW.url });
    await www.say({ type: "start:ask", pattern: PATTERN, start: WWW });
    await www.allow();
    assert.deepStrictEqual(www.started, [WWW], "a page at the site's www address");
  }

  // ---- what the popup does itself (Import, Translate): the popup is opened again, and goes on with it, once ----
  {
    const w = world();
    await w.say({ type: "start:ask", pattern: PATTERN, start: IMPORT });
    await w.allow();
    assert.deepStrictEqual([w.started, w.reopened], [[], [7]], "nothing for the background to start: the popup is opened over the tab");
    assert.deepStrictEqual(await w.say({ type: "start:resume", tabId: 7 }), { start: IMPORT }, "and is told what was pressed");
    assert.deepStrictEqual(await w.say({ type: "start:resume", tabId: 7 }), {}, "once");

    // (Firefox: not opened from here; the person opens it)
    const ff = world({ reopens: false });
    await ff.say({ type: "start:ask", pattern: PATTERN, start: IMPORT });
    await ff.allow();
    assert.deepStrictEqual(await ff.say({ type: "start:resume", tabId: 7 }), { start: IMPORT });

    // (the popup still there: it goes on itself, and nothing is left for the next one)
    const here = world({ reopens: false });
    await here.say({ type: "start:ask", pattern: PATTERN, start: IMPORT });
    await here.allow();
    await here.say({ type: "start:drop" });
    assert.deepStrictEqual(await here.say({ type: "start:resume", tabId: 7 }), {});

    // refused, then the popup opened again: told so, and over
    const no = world();
    await no.say({ type: "start:ask", pattern: PATTERN, start: IMPORT });
    assert.deepStrictEqual(await no.say({ type: "start:resume", tabId: 7 }), { refused: IMPORT });
    await no.allow();
    assert.deepStrictEqual([no.reopened, await no.say({ type: "start:resume", tabId: 7 })], [[], {}]);

    // all the sites it asked for have to be allowed (a comic's pictures on two)
    const two = world();
    await two.it.ask([PATTERN, "https://*.pictures.test/*"], IMPORT);
    await two.allow();
    assert.deepStrictEqual(two.reopened, [], "one of the two");
    await two.allow("https://*.pictures.test/*");
    assert.deepStrictEqual(two.reopened, [7]);

    // another tab's popup, or too late: nothing by itself. Calibrate's is not the popup's to go on with
    for (const change of [(w) => w, (w) => { w.clock += KEEP_MS + 1; return w; }]) {
      const late = change(world({ granted: [PATTERN] }));
      await late.say({ type: "start:ask", pattern: PATTERN, start: IMPORT });
      if (change(late).clock > 1e12) assert.deepStrictEqual(await late.say({ type: "start:resume", tabId: 7 }), {}, "too late");
      else assert.deepStrictEqual(await late.say({ type: "start:resume", tabId: 8 }), {}, "another tab");
    }
    const cal = world();
    await cal.say({ type: "start:ask", pattern: PATTERN, start: CAL });
    assert.deepStrictEqual(await cal.say({ type: "start:resume", tabId: 7 }), {});
    await cal.allow();
    assert.deepStrictEqual(cal.started, [], "the popup opened again: a Calibrate refused before is over");
  }

  // ---- only these are started, and other messages are not its own ----
  const w = world();
  assert.ok((await w.say({ type: "start:ask", pattern: PATTERN, start: { type: "translateTab", tabId: 7 } })).error);
  assert.strictEqual(w.say({ type: "calibrate:start", tabId: 7 }), null);
  console.log("OK — start-when-allowed checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
