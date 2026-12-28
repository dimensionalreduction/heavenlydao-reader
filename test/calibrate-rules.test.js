// What Calibrate (src/shared/calibrate.js) saves for a site like oop.tw, read by the engine: a page menu whose options say only the page's number
// (toc.pages url), a list the page's HTML has out of order (toc.sort), a chapter over two pages (parts). Run: node test/calibrate-rules.test.js
const assert = require("assert");
const path = require("path");
const RS = require(path.join(__dirname, "..", "src", "shared", "raw-sources.js"));
globalThis.RawSources = RS;
const UR = require("../src/shared/user-rules.js");

// ---- a further page of the same chapter, by its address ----
const h = "https://www.oop.tw/areada/a32391032a/";
assert.ok(RS.partOf(h + "a1699588a.html", h + "a1699588_2a.html"), "a page number put in the middle");
assert.ok(RS.partOf(h + "a1699588a.html", h + "a1699588_3a.html"), "the third page, from the first");
assert.ok(!RS.partOf(h + "a1699588a.html", h + "a1699592a.html"), "the next chapter");
assert.ok(RS.partOf("https://x.com/8096_1.html", "https://x.com/8096_1_2.html"));
assert.ok(RS.partOf("https://x.com/b/123/", "https://x.com/b/123/2/"));
assert.ok(RS.partOf("https://x.com/c.html", "https://x.com/c.html?page=2"));
for (const [a, b] of [["chapter-12.html", "chapter-13.html"], ["chapter-1.html", "chapter-12.html"], ["chapter-9.html", "chapter-10.html"], ["b/1", "b/12"], ["c.html", "c.html"]]) {
  assert.ok(!RS.partOf("https://x.com/" + a, "https://x.com/" + b), a + " -> " + b + " is another chapter");
}

// ---- the number a title says, and a list put in that order ----
assert.deepStrictEqual(["第1章 死局", "第一百二十三章", "第十章", "第二十章", "第一萬零五章", "Chapter 45: x", "第０３章", "序章"].map(RS.numberOf), [1, 123, 10, 20, 10005, 45, 3, null]);
// how a title says its number: a page's heading says a chapter's number only the way the list's titles do (a page count says none)
assert.deepStrictEqual(["第1章 死局", "第十二回", "第3節", "Chapter 45: x", "CHAPTER 4", "Ch. 7 The fall", "Ch.7", "Episode #12", "12. Title", "4/5", "2 / 2", "Chapter 3 (2/3)", "序章", "Глава 4"].map(RS.numberForm),
  ["第章", "第回", "第节", "chapter", "chapter", "ch", "ch", "episode", "", null, null, "chapter", null, "глава"]);
const heads = (list, title) => ({ querySelectorAll: () => list.map((t) => ({ textContent: t })), title });
assert.deepStrictEqual(RS.headingNumber(heads(["2/2", "Chapter 3: The fall"], "Chapter 3: The fall - Site"), new Set(["chapter"])), { n: 3, title: "Chapter 3: The fall" }, "a page count before the heading is passed over");
assert.deepStrictEqual(RS.headingNumber(heads(["Part 4"], "Novel"), new Set(["chapter"])), null, "a heading that says a number another way");
assert.deepStrictEqual(RS.headingNumber(heads(["2/2"], "Chapter 3"), null), { n: 2, title: "2/2" }, "(with no forms given: the first number)");
const shuffled = [1, 2, 3, 5, 4, 6, 7, 8, 10, 9].map((n) => ({ title: "第" + n + "章", url: "https://x.com/" + n }));
const sorted = { toc: { sort: "number" } };
assert.deepStrictEqual(RS.inOrder(shuffled, sorted).map((c) => RS.numberOf(c.title)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
assert.strictEqual(RS.inOrder(shuffled, { toc: {} }), shuffled, "only when the rule says so");
const withPrologue = [{ title: "序章" }, { title: "第2章" }, { title: "第1章" }, { title: "第3章" }, { title: "第4章" }, { title: "第5章" }];
assert.deepStrictEqual(RS.inOrder(withPrologue, sorted).map((c) => c.title), ["序章", "第1章", "第2章", "第3章", "第4章", "第5章"], "a title with no number stays where it was, after the one before it");
const fewNumbers = [{ title: "Prologue" }, { title: "Interlude" }, { title: "第2章" }, { title: "第1章" }, { title: "Side story" }];
assert.strictEqual(RS.inOrder(fewNumbers, sorted), fewNumbers, "a list where few titles say a number is left alone");
const parts = [{ title: "第2章 (1/2)" }, { title: "第1章" }, { title: "第2章 (2/2)" }, { title: "第3章" }];
assert.deepStrictEqual(RS.inOrder(parts, sorted).map((c) => c.title), ["第1章", "第2章 (1/2)", "第2章 (2/2)", "第3章"], "the same number keeps the site's order");
const pages = [[1, 2, 3, 5, 4].map((n) => ({ title: "第" + n + "章", url: "https://x.com/" + n })), [6, 7, 8, 10, 9].map((n) => ({ title: "第" + n + "章", url: "https://x.com/" + n }))];
assert.deepStrictEqual(RS.tocJoin(pages, { rule: sorted }).map((c) => [c.num, c.url.slice(-2)]).slice(2, 6), [[3, "/3"], [4, "/4"], [5, "/5"], [6, "/6"]], "pages joined, then sorted, then numbered by place");

// ---- the rule as Calibrate saves it ----
const spec = {
  host: "oop.tw", selector: "#article", parts: true, nav: { next: "#next_url" },
  toc: { list: "#ul_all_chapters a", sort: "number", reverse: false, pages: { kind: "options", selector: "div.chap-pager select.cp-select option", attr: "value", url: "?p={value}" } }
};
let v = UR.validate(spec, {});
assert.ok(v.ok, JSON.stringify(v.errors));
assert.strictEqual(v.spec.toc.pages.url, "?p={value}");
assert.strictEqual(v.spec.toc.sort, "number");
assert.strictEqual(v.spec.parts, true);
for (const bad of ["https://evil.com/?p={value}", "?p=2", "javascript:alert({value})", "?p= {value}"]) {
  v = UR.validate({ ...spec, toc: { ...spec.toc, pages: { ...spec.toc.pages, url: bad } } }, {});
  assert.deepStrictEqual(v.errors.map((e) => e.field), ["toc.pages.url"], bad);
}
v = UR.validate({ ...spec, toc: { ...spec.toc, sort: "random" }, parts: "yes" }, {});
assert.ok(v.ok && !v.spec.toc.sort && !v.spec.parts, "only sort: number and parts: true");

const rule = UR.toRule(UR.validate(spec, {}).spec, null);
// the page menu: every option's page, from the list page's address (both menus, top and bottom, named once)
const option = (value) => ({ getAttribute: (a) => (a === "value" ? value : null) });
const menuDoc = { querySelectorAll: (sel) => (sel === spec.toc.pages.selector ? [1, 2, 3, 1, 2, 3].map(String).map(option) : []) };
assert.deepStrictEqual(rule.toc.pages(menuDoc, "https://www.oop.tw/abooka/a32391032a/"), [1, 2, 3].map((n) => "https://www.oop.tw/abooka/a32391032a/?p=" + n));
assert.deepStrictEqual(rule.toc.pages(menuDoc, "https://www.oop.tw/abooka/a32391032a/?p=1"), [2, 3].map((n) => "https://www.oop.tw/abooka/a32391032a/?p=" + n), "(not the page itself)");
assert.strictEqual(rule.toc.sort, "number");

// the chapter's next page: followed while its address is the first page's with a number put in; on the last page the same link is the next chapter
const anchor = (href, text) => ({ getAttribute: (a) => (a === "href" ? href : null), textContent: text });
const page = (next, text) => ({ querySelectorAll: (sel) => (sel === "#next_url" || sel === "a[href]" ? [anchor(next, text)] : []) });
assert.strictEqual(RS.nextPart(page("/areada/a32391032a/a1699588_2a.html", "下一頁"), h + "a1699588a.html", rule, h + "a1699588a.html"), h + "a1699588_2a.html");
assert.strictEqual(RS.nextPart(page("/areada/a32391032a/a1699592a.html", "下一章"), h + "a1699588_2a.html", rule, h + "a1699588a.html"), null, "the next chapter is not a part");
assert.strictEqual(RS.nextPart(page("https://evil.com/a1699588_2a.html", "下一頁"), h + "a1699588a.html", rule, h + "a1699588a.html"), null, "nor another site");
assert.strictEqual(RS.nextPart(page("/areada/a32391032a/a1699588_2a.html", "下一頁"), h + "a1699588a.html", UR.toRule({ ...UR.validate(spec, {}).spec, parts: undefined }, null), h + "a1699588a.html"), null, "a rule without parts follows none");

// ---- a calibration handed over as text (the popup's Copy and Paste calibration) ----
{
  const saved = UR.validate({ ...spec, name: "my own note", junk: "div.md\\:flex, p.ad_box" }, {}).spec;
  const text = UR.shareText(saved);
  assert.ok(/^```\n\{[\s\S]*\}\n```$/.test(text), "in a code block, which a chat shows as it is");
  assert.ok(!text.includes("my own note"), "without the person's label");
  const { name, ...rest } = saved;
  for (const pasted of [text, "try this one:\r\n" + text.replace(/\n/g, "\r\n") + "\r\nworks for me", JSON.stringify(saved)]) {
    const r = UR.readShared(pasted);
    assert.ok(r.ok, JSON.stringify(r.errors));
    const { name: label, ...got } = r.spec;
    assert.deepStrictEqual(got, rest, "every part as it was saved: the pages joined, the order, the menu's addresses");
  }
  for (const none of ["", "hello", "{", "{}", "[1]", '{"host":"oop.tw"', '{"a":1}', "x".repeat(60000), '{"host":"oop.tw"}']) assert.ok(!UR.readShared(none).ok, none.slice(0, 20));
  assert.strictEqual(UR.shareText({ host: "oop.tw" }), "", "nothing to hand over");
  // checked as any rule is: only its own site's addresses
  assert.deepStrictEqual(UR.readShared(JSON.stringify({ ...spec, toc: { ...spec.toc, listUrl: { match: "^x", to: "https://evil.com/$1" } } })).errors.map((e) => e.field), ["toc.listUrl"]);
  // code (what the unrestricted edition's part of a rule holds) neither goes out in the text nor comes in with it
  UR.addPart({ name: "scripts", covers: (raw) => !!raw.scripts, validate: (raw, out) => { if (raw.scripts) out.scripts = raw.scripts; } });
  const withCode = { ...spec, scripts: { list: { code: "steal()" } } };
  assert.ok(UR.validate(withCode, {}).spec.scripts, "(the part is there)");
  assert.ok(!UR.shareText(withCode).includes("steal"), "not copied");
  const got = UR.readShared(JSON.stringify(withCode));
  assert.ok(got.ok && !got.spec.scripts && !JSON.stringify(got).includes("steal"), "not taken in");
  assert.ok(!UR.readShared(JSON.stringify({ host: "oop.tw", scripts: withCode.scripts })).ok, "a rule of nothing but code is none");
}

// ---- kept in place of the site's old rule; the other sites' stay, the site's books are recorded again ----
(async () => {
  let store = { userRules: { "a.com": { spec: { host: "a.com" } }, "oop.tw": { spec: { host: "oop.tw", selector: "#old" }, enabled: false } }, bookCapturedAt: { "oop.tw/1": 5, "a.com/2": 6 } };
  const ext = { storage: { local: { get: async (keys) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])), set: async (o) => { store = { ...store, ...o }; } } } };
  const own = UR.validate(spec, {}).spec;
  await UR.keep(ext, own);
  assert.deepStrictEqual(Object.keys(store.userRules), ["a.com", "oop.tw"]);
  assert.strictEqual(store.userRules["oop.tw"].spec, own);
  assert.strictEqual(store.userRules["oop.tw"].enabled, true);
  assert.deepStrictEqual(store.bookCapturedAt, { "a.com/2": 6 });
  store = {};
  await UR.keep(ext, own);
  assert.deepStrictEqual(Object.keys(store.userRules), ["oop.tw"], "the first rule there is");
  console.log("OK — calibrate rule checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
