// comix.li (its other addresses: comix.st, comix.ws, comix.to), the built-in rule (sources/comix.li.js), and what it is the first to use: a next chapter only the page's data
// names, a list with every group's upload of a chapter, pictures anyone may read. Its pages in a browser: e2e/comix.test.js.
// Run: node test/comix.test.js
const assert = require("assert");
const path = require("path");
const shared = path.join(__dirname, "..", "src", "shared");
const RS = require(path.join(shared, "raw-sources.js"));
globalThis.RawSources = RS;
for (const f of require("../tools/sources").dataFiles()) require(f);

const BOOK = (host) => "https://" + host + "/title/6dmw8-crimson-reset";
const CH = (host, id, n) => BOOK(host) + "/" + id + "-chapter-" + n;

// every address of the site, each its own: a book's chapters stay with the one it was added from
for (const host of ["comix.li", "comix.st", "comix.ws", "comix.to"]) {
  const rule = RS.ruleFor(CH(host, 11944379, 71));
  assert.ok(rule && rule.pictures && rule.openPictures, host + " is a comics site whose pictures anyone may read");
  assert.deepStrictEqual([rule.shown.scroll, rule.shown.each, rule.shown.images], [true, ".rpage-page", "img.rpage-page__img"], "its chapters are read as shown, whole or not at all");
  for (const from of [CH(host, 11944379, 71), BOOK(host), BOOK(host) + "?page=3"]) assert.strictEqual((RS.tocFor(from) || {}).url, BOOK(host), "the list, from " + from);
}
assert.strictEqual(RS.ruleFor("https://comix.name/"), null, "comix.name only lists the addresses");

// the list: a page at a time with a button that has no address
const rule = RS.ruleFor(BOOK("comix.li"));
assert.deepStrictEqual(rule.toc.shown, { list: "a.mchap-row__primary", next: ".mchap-foot .npager button" }, "what is looked for, and pressed, in its tab");
assert.deepStrictEqual([rule.toc.pages(null, BOOK("comix.li")), rule.toc.pages(null, BOOK("comix.li") + "#p2pread-next=2")], [[BOOK("comix.li") + "#p2pread-next=2"], [BOOK("comix.li") + "#p2pread-next=3"]]);
assert.ok(rule.toc.chain && rule.toc.counted && rule.toc.windowed && rule.toc.gap >= 2000, "followed one by one to its end, not in a hurry (the site puts up its check)");

// the next chapter: named in the page's data for MAL-Sync
const page = (data) => {
  const script = data === undefined ? null : { textContent: typeof data === "string" ? data : JSON.stringify(data) };
  return { querySelector: (sel) => (sel === "script#syncData" ? script : null), querySelectorAll: () => [] };
};
const here = CH("comix.li", 11944379, 71), next = CH("comix.li", 11973119, 72);
const nextOf = (data) => RS.nextChapter(page(data), here);
assert.strictEqual(nextOf({ page: "chapter", number: 71, next_chapter_url: next }), next);
assert.strictEqual(nextOf({ page: "overview", next_chapter_url: next }), null, "a book's page has none");
assert.strictEqual(nextOf({ page: "chapter" }), null, "the last chapter");
assert.strictEqual(nextOf({ page: "chapter", next_chapter_url: here }), null, "not this one");
assert.strictEqual(nextOf({ page: "chapter", next_chapter_url: "https://elsewhere.example/title/a/1-chapter-72" }), null, "not another site's");
assert.strictEqual(nextOf({ page: "chapter", next_chapter_url: 72 }), null);
assert.strictEqual(nextOf("not data"), null);
assert.strictEqual(nextOf(undefined), null);

// that data is kept when the page's scripts are taken out, and no other script is
const kept = RS.stripScripts('<p>a</p><script>one()</script><script id="syncData" type="application/json">{"page":"chapter"}</script><script type="module" src="/x.js"></script><p onclick="go()">b</p>');
assert.strictEqual(kept, '<p>a</p><script id="syncData" type="application/json">{"page":"chapter"}</script><p>b</p>');
assert.strictEqual(RS.stripScripts('<script data-x="syncData">a()</script><script id="syncDataMore">b()</script>x'), "x");

console.log("OK — comix.li checks passed");
