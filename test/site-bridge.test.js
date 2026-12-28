// The relay injected into the library site's tab: page <-> window.postMessage <-> this script <-> runtime port. Run: node test/site-bridge.test.js
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ORIGIN = "http://localhost:3000";
const listeners = [];
const seenByPage = []; // what the page's own listener receives from the relay
const window = {
  location: { origin: ORIGIN },
  addEventListener: (type, fn) => type === "message" && listeners.push(fn),
  // like a browser: every listener on the window hears it (the sender's own too), asynchronously
  postMessage(data, targetOrigin, from = window, origin = ORIGIN) {
    if (targetOrigin !== ORIGIN) return; // a message meant for another origin is not delivered here
    setImmediate(() => listeners.forEach((fn) => fn({ data, source: from, origin })));
  }
};
window.window = window;

let ports = [];
let connectThrows = false;
const asked = []; // what the relay asked the extension with sendMessage
const onMessage = []; // the relay's listeners for the extension's messages (the Allow card's "site:allow")
const runtime = {
  id: "the-extension",
  onMessage: { addListener: (fn) => onMessage.push(fn) },
  sendMessage: async (m) => {
    asked.push(m);
    if (m.type === "lib:wake") return { ok: true };
    if (m.target === "lib" && m.op === "ping") return { result: true };
    if (m.target === "lib") return { error: "unknown library call " + m.op };
    return undefined;
  },
  connect: (info) => {
    if (connectThrows) throw new Error("Extension context invalidated");
    const port = {
      name: info.name, sent: [], disconnected: false, msgFns: [], discFns: [],
      onMessage: { addListener: (fn) => port.msgFns.push(fn) },
      onDisconnect: { addListener: (fn) => port.discFns.push(fn) },
      postMessage: (m) => void port.sent.push(m),
      disconnect: () => { port.disconnected = true; },
      // the extension side
      deliver: (m) => port.msgFns.forEach((fn) => fn(m)),
      drop: () => port.discFns.forEach((fn) => fn())
    };
    ports.push(port);
    return port;
  }
};
const storageFns = []; // the relay's listeners for storage changes (a site rule saved: "rules" to the page)
const kept = {}; // storage.local
const storage = { onChanged: { addListener: (fn) => storageFns.push(fn) }, local: { get: async (k) => (k in kept ? { [k]: kept[k] } : {}), set: async (o) => void Object.assign(kept, JSON.parse(JSON.stringify(o))) } };
const ctx = { window, location: window.location, chrome: { runtime, storage }, setImmediate, setTimeout, console };
ctx.globalThis = ctx;
vm.createContext(ctx);

// the page's own listener, as the site registers it
window.addEventListener("message", (ev) => {
  if (ev.source === window && ev.origin === ORIGIN && ev.data && ev.data.source === "p2pread-ext") seenByPage.push(ev.data);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toRelay = (type, data) => window.postMessage({ source: "p2pread-page", type, data }, ORIGIN);
const types = () => seenByPage.map((m) => m.type);

(async () => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "shared", "site-bridge.js"), "utf8"), ctx, { filename: "site-bridge.js" });
  await sleep(20);
  assert.deepStrictEqual(types(), ["hello"], "it announces itself so a page that started first knows it is there");

  // ---- connect, then messages both ways ----
  toRelay("connect");
  await sleep(20);
  assert.strictEqual(ports.length, 1);
  assert.strictEqual(ports[0].name, "p2p-local", "it opens the port the extension's sync page listens for");
  assert.deepStrictEqual(types(), ["hello", "connected"]);
  toRelay("msg", { t: "get", k: "translation:https://x/1" });
  await sleep(20);
  assert.deepStrictEqual(ports[0].sent, [{ t: "get", k: "translation:https://x/1" }], "page -> extension");
  ports[0].deliver({ t: "hi", r: "extension" });
  await sleep(20);
  assert.deepStrictEqual(seenByPage.filter((m) => m.type === "msg").map((m) => m.data), [{ t: "hi", r: "extension" }], "extension -> page");

  // ---- the page asks again (it restarted its side): the link is the same one ----
  toRelay("connect");
  await sleep(20);
  assert.strictEqual(ports.length, 1, "no second port");
  assert.strictEqual(types().filter((t) => t === "connected").length, 2, "but the page is told it is connected");

  // ---- only this page, only our envelope ----
  const before = ports[0].sent.length;
  window.postMessage({ source: "p2pread-page", type: "msg", data: { t: "evil" } }, ORIGIN, { notTheWindow: true }); // another frame
  window.postMessage({ source: "p2pread-page", type: "msg", data: { t: "evil" } }, ORIGIN, window, "https://evil.example"); // another origin
  window.postMessage({ source: "something-else", type: "msg", data: { t: "evil" } }, ORIGIN); // not our envelope
  window.postMessage("a plain string", ORIGIN);
  await sleep(30);
  assert.strictEqual(ports[0].sent.length, before, "messages from another frame or origin, or without our envelope, are ignored");

  // ---- Listen with a Fish Audio key: the page's ask goes to the extension, the answer comes back with the same id ----
  const before2 = asked.length;
  runtime.sendMessage = ((was) => async (m) => (String(m.type).startsWith("fish:") && asked.push(m), m.type === "fish:speak" ? { audio: "SUQz", type: "audio/mpeg" } : m.type === "fish:credit" ? { error: "Allow api.fish.audio", needsAccess: true } : was(m)))(runtime.sendMessage);
  seenByPage.length = 0;
  toRelay("fish", { id: 7, op: "speak", text: "Hi.", voice: "v", model: "s2.1-pro-free", key: "k", extra: "dropped" });
  toRelay("fish", { id: 8, op: "credit", key: "k" });
  toRelay("fish", { id: 9, op: "something-else", key: "k" });
  toRelay("fish", { op: "speak", text: "no id" });
  await sleep(30);
  assert.strictEqual(JSON.stringify(asked.slice(before2)), JSON.stringify([{ type: "fish:speak", text: "Hi.", voice: "v", model: "s2.1-pro-free", key: "k" }, { type: "fish:credit", key: "k" }]), "only the two asks go on, with only their own fields");
  assert.strictEqual(JSON.stringify(seenByPage.filter((m) => m.type === "fish").map((m) => m.data)), JSON.stringify([{ id: 7, audio: "SUQz", type: "audio/mpeg" }, { id: 8, error: "Allow api.fish.audio", needsAccess: true }]), "and the answers come back by id");

  // ---- the page closes it ----
  toRelay("close");
  await sleep(20);
  assert.ok(ports[0].disconnected, "closing from the page disconnects the port");
  toRelay("msg", { t: "late" });
  await sleep(20);
  assert.strictEqual(ports[0].sent.length, before, "nothing is sent on a closed link");

  // ---- the extension goes away (reloaded): the page is told ----
  toRelay("connect");
  await sleep(20);
  assert.strictEqual(ports.length, 2, "a new link after the old one was closed");
  seenByPage.length = 0;
  ports[1].drop();
  await sleep(20);
  assert.deepStrictEqual(types(), ["close"], "the page learns the link is gone");
  toRelay("connect");
  await sleep(20);
  assert.strictEqual(ports.length, 3, "and can connect again");

  // ---- the extension cannot be reached (context invalidated) ----
  connectThrows = true;
  seenByPage.length = 0;
  toRelay("close");
  await sleep(20);
  toRelay("connect");
  await sleep(20);
  assert.deepStrictEqual(types(), ["close"], "a connect that throws is reported as closed, not as an error in the page");

  // ---- a call to the library: asked of the extension, answered to the page with the same id ----
  seenByPage.length = 0;
  toRelay("lib", { id: 7, op: "ping", args: [] });
  toRelay("lib", { id: 8, op: "nope" });
  await sleep(30);
  const libReplies = seenByPage.filter((m) => m.type === "lib").map((m) => m.data).sort((x, y) => x.id - y.id);
  assert.deepStrictEqual(libReplies.map((r) => [r.id, r.result, r.error]), [[7, true, undefined], [8, undefined, "unknown library call nope"]]);
  assert.ok(asked.some((m) => m.type === "lib:wake"), "the extension's page that keeps the library is woken first");
  assert.ok(asked.some((m) => m.type === "site:seen" && m.url.startsWith(ORIGIN)), "the site's address is told (where a notification opens it)");
  assert.ok(asked.some((m) => m.target === "lib" && m.op === "ping" && Array.isArray(m.args)));

  // ---- Import › From a link: read, list and add go to the engine (woken first; add with what was typed, only its four fields, cut to length), calibrate and
  // detect to the background, allow to the Allow card; answers by id ----
  runtime.sendMessage = ((was) => async (m) => {
    if (m.target === "import" || m.type === "import:open" || m.type === "access:ask") asked.push(m);
    if (m.target === "import") return m.op === "read" ? { result: { host: "x.com", rule: null } } : m.op === "list" ? { result: { finished: true, count: 3 } } : { error: "x.com has no rule yet" };
    if (m.type === "import:open") return m.url === "https://x.com/no" ? { error: "not allowed to read x.com", declined: true } : { ok: true };
    if (m.type === "access:ask") return { told: 1 };
    return was(m);
  })(runtime.sendMessage);
  seenByPage.length = 0;
  const before3 = asked.length;
  toRelay("imp", { id: 21, op: "read", url: "https://x.com/book/1" });
  toRelay("imp", { id: 22, op: "add", url: "https://x.com/book/1", title: "T", edits: { author: "A", synopsis: "s".repeat(6000), cover: 5, evil: "x" } });
  toRelay("imp", { id: 28, op: "list", url: "https://x.com/book/1", since: "12" });
  toRelay("imp", { id: 23, op: "calibrate", url: "https://x.com/book/1" });
  toRelay("imp", { id: 24, op: "detect", url: "https://x.com/no" });
  toRelay("imp", { id: 25, op: "allow", host: "x.com" });
  toRelay("imp", { id: 26, op: "delete-everything", url: "https://x.com" });
  toRelay("imp", { id: 27, op: "ping" });
  toRelay("imp", { op: "read", url: "no id" });
  await sleep(40);
  const imp = asked.slice(before3).filter((m) => m.target === "import" || m.type === "import:open" || m.type === "access:ask");
  assert.strictEqual(JSON.stringify(imp), JSON.stringify([
    { target: "import", op: "read", url: "https://x.com/book/1", title: "", since: 0, edits: null },
    { target: "import", op: "add", url: "https://x.com/book/1", title: "T", since: 0, edits: { author: "A", synopsis: "s".repeat(5000) } },
    { target: "import", op: "list", url: "https://x.com/book/1", title: "", since: 12, edits: null },
    { type: "import:open", what: "calibrate", url: "https://x.com/book/1" }, { type: "import:open", what: "detect", url: "https://x.com/no" }, { type: "access:ask", host: "x.com" }]), "only the six asks go on");
  // the popup's Import to library: the site says it has the window for it, and what the popup read stands in for a book the engine could not read
  toRelay("imports");
  await sleep(20);
  assert.strictEqual(kept.importSite, ORIGIN + "/", "noted, for the popup to open");
  const engine = runtime.sendMessage;
  const read = async (id, result, seen) => {
    runtime.sendMessage = async (m) => (m.target === "import" ? { result } : engine(m));
    kept.importSeen = seen;
    toRelay("imp", { id, op: "read", url: result.url });
    await sleep(20);
    return seenByPage.find((m) => m.type === "imp" && m.data.id === id).data.result;
  };
  const refused = { url: "https://x.com/book/1", host: "x.com", rule: "yours", book: null, bookError: "the site answered HTTP 403", listing: true };
  const seenNow = { url: "https://x.com/book/1", title: "The Tower", author: "A", cover: "https://x.com/c.jpg", synopsis: "S", at: Date.now() };
  const filled = await read(51, refused, seenNow);
  assert.deepStrictEqual([filled.book.title, filled.book.author, filled.book.seen, filled.bookError, filled.listing], ["The Tower", "A", true, "", true], "the popup's own reading of the page is used");
  assert.strictEqual((await read(52, refused, { ...seenNow, url: "https://x.com/book/2" })).book, null, "another page's is not");
  assert.strictEqual((await read(53, refused, { ...seenNow, at: Date.now() - 31 * 60 * 1000 })).book, null, "nor an old one");
  assert.strictEqual((await read(54, { ...refused, book: { title: "Read" }, bookError: "" }, seenNow)).book.title, "Read", "a book the engine read is left as it is");
  const half = await read(55, { ...refused, bookError: "", book: { title: "Loading", author: "", cover: "", synopsis: "Its own.", id: "x.com/book/1", listUrl: "https://x.com/list", guessed: true } }, seenNow);
  assert.deepStrictEqual([half.book.title, half.book.author, half.book.synopsis, half.book.listUrl, half.book.seen], ["The Tower", "A", "Its own.", "https://x.com/list", true], "one read by its heading alone is filled in");
  runtime.sendMessage = engine;
  // a share link's calibration: asked of the background, the text no longer than a rule can be
  const before4 = asked.length;
  toRelay("imp", { id: 41, op: "rule", url: "https://x.com/book/1" });
  toRelay("imp", { id: 42, op: "offer", url: "https://x.com/book/1", rule: "{}" + "x".repeat(70000) });
  toRelay("imp", { id: 43, op: "take", url: "https://x.com/book/1", rule: "{}" });
  await sleep(20);
  assert.deepStrictEqual(asked.slice(before4).map((m) => [m.type, m.what, m.url, m.rule.length]),
    [["import:rule", "rule", "https://x.com/book/1", 0], ["import:rule", "offer", "https://x.com/book/1", 60000], ["import:rule", "take", "https://x.com/book/1", 2]]);
  assert.strictEqual(seenByPage.find((m) => m.type === "imp" && m.data.id === 27).data.result.rules, true, "a ping says they are here");
  // a chapter for an EPUB alone, its pictures by number, the book's cover: the engine's
  assert.strictEqual(seenByPage.find((m) => m.type === "imp" && m.data.id === 27).data.result.epub, true, "a ping says so too");
  const before5 = asked.length;
  toRelay("imp", { id: 44, op: "chapter", url: "https://x.com/book/1/c1" });
  toRelay("imp", { id: 45, op: "picture", url: "https://x.com/book/1/c1", since: 3 });
  toRelay("imp", { id: 46, op: "cover", url: "https://x.com/cover.jpg" });
  await sleep(40);
  assert.deepStrictEqual(asked.slice(before5).filter((m) => m.target === "import").map((m) => [m.op, m.url, m.since]), [["chapter", "https://x.com/book/1/c1", 0], ["picture", "https://x.com/book/1/c1", 3], ["cover", "https://x.com/cover.jpg", 0]]);
  for (let i = seenByPage.length - 1; i >= 0; i--) if (seenByPage[i].type === "imp" && seenByPage[i].data.id > 40) seenByPage.splice(i, 1);
  const impReplies = seenByPage.filter((m) => m.type === "imp").map((m) => m.data).sort((x, y) => x.id - y.id);
  assert.deepStrictEqual(impReplies.map((r) => [r.id, r.error || "", r.result && (r.result.host || r.result.ok || r.result.declined || r.result.told)]),
    [[21, "", "x.com"], [22, "x.com has no rule yet", undefined], [23, "", true], [24, "not allowed to read x.com", true], [25, "", 1], [27, "", true], [28, "", undefined]], "answered by id: a result, or what went wrong (a ping by the relay itself)");
  assert.strictEqual(impReplies.find((r) => r.id === 28).result.count, 3, "the list's answer comes back as it is");
  // the engine's page just made, not listening yet: the message reaches nobody, and is sent again until it answers
  const heard = runtime.sendMessage;
  let deaf = 2;
  runtime.sendMessage = async (m) => (m.target === "import" && deaf-- > 0 ? undefined : heard(m));
  seenByPage.length = 0;
  toRelay("imp", { id: 31, op: "read", url: "https://x.com/book/1" });
  await sleep(300);
  assert.deepStrictEqual(seenByPage.filter((m) => m.type === "imp"), [], "nobody there yet: not said to have failed");
  await sleep(1000);
  assert.deepStrictEqual(seenByPage.filter((m) => m.type === "imp").map((m) => [m.data.id, m.data.error || "", m.data.result && m.data.result.host]), [[31, "", "x.com"]], "answered once it listens");
  runtime.sendMessage = heard;
  // a site rule saved: the page is told, so a link waiting for one is read again
  seenByPage.length = 0;
  storageFns.forEach((fn) => fn({ userRules: { newValue: {} } }, "local"));
  storageFns.forEach((fn) => fn({ calibration: { newValue: {} } }, "local"));
  await sleep(20);
  assert.deepStrictEqual(types(), ["rules"], "a change of the site rules is told, nothing else");

  // ---- injected twice: still one relay ----
  connectThrows = false;
  const listenersBefore = listeners.length;
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "shared", "site-bridge.js"), "utf8"), ctx, { filename: "site-bridge.js" });
  assert.strictEqual(listeners.length, listenersBefore, "a second injection adds nothing");

  console.log("OK — site-bridge checks passed");
})().catch((e) => {
  console.error("FAIL:", e);
  process.exit(1);
});
