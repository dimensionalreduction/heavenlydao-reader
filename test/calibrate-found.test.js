// What Calibrate finds behind a page (book-detect.js's finders) and the rules made of it (user-rules.js, raw-sources.js): shapes of real sites, with no page needed.
// Run: node test/calibrate-found.test.js   (the steps themselves, in a real page: e2e/calibrate.test.js)
const assert = require("assert");
const path = require("path");
const RS = require(path.join(__dirname, "..", "src", "shared", "raw-sources.js"));
globalThis.RawSources = RS;
const UR = require("../src/shared/user-rules.js");
globalThis.UserRules = UR;
const D = require("../src/shared/book-detect.js");
const plain = (x) => JSON.parse(JSON.stringify(x));

// a small page: h("a", { href }, "text", h("span", ...))
class Text { constructor(t) { this.nodeType = 3; this.textContent = this.nodeValue = t; } contains(n) { return n === this; } cloneNode() { return new Text(this.textContent); } }
class El {
  constructor(tag, attrs, kids) { this.nodeType = 1; this.tagName = tag.toUpperCase(); this.attrs = attrs; this.childNodes = kids; for (const k of kids) k.parentElement = this; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  get classList() { return (this.attrs.class || "").split(/\s+/).filter(Boolean); }
  get parentNode() { return this.parentElement; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  contains(n) { return n === this || this.childNodes.some((c) => c.contains(n)); }
  all() { return this.childNodes.filter((c) => c.nodeType === 1).flatMap((c) => [c, ...c.all()]); }
  fits(sel) { return sel.split(",").some((s) => { const m = /^([a-z0-9*]*)((?:\.[\w-]+)*)(\[href\])?$/i.exec(s.trim()); return !!m && (!m[1] || m[1] === "*" || m[1].toUpperCase() === this.tagName) && m[2].split(".").filter(Boolean).every((c) => this.classList.includes(c)) && (!m[3] || this.getAttribute("href") !== null); }); }
  querySelectorAll(sel) { return this.all().filter((e) => e.fits(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let e = this; e; e = e.parentElement) if (e.fits(sel)) return e; return null; }
  remove() { this.parentElement.childNodes = this.parentElement.childNodes.filter((c) => c !== this); }
  cloneNode() { return new El(this.tagName, this.attrs, this.childNodes.map((c) => c.cloneNode(true))); }
}
const h = (tag, attrs, ...kids) => new El(tag, attrs || {}, kids.map((k) => (typeof k === "string" ? new Text(k) : k)));

// ---- a chapter's name out of its link ----
for (const [who, nameOf] of [["user-rules", (a) => UR.nameIn(a)], ["raw-sources", RS.linkText]]) {
  assert.strictEqual(nameOf(h("a", {}, h("span", {}, "Ch. 328"), h("span", {}, "God"))), "Ch. 328 God", who + ": two boxes side by side are two words (toonkotsu.com)");
  assert.strictEqual(nameOf(h("a", {}, h("b", {}, "C"), "hapter 5")), "Chapter 5", who + ": a big first letter is not a word");
  assert.strictEqual(nameOf(h("a", {}, "Chapter 5", h("br", {}), "The End")), "Chapter 5 The End", who + ": a line break is a space");
  assert.strictEqual(nameOf(h("a", {}, h("span", {}, "Chapter 5"), h("span", {}, ": The End"))), "Chapter 5: The End", who + ": no space before a colon");
  assert.strictEqual(nameOf(h("a", {}, h("span", {}, "Episode 137"), h("span", { style: "display: none;" }, "Last Read"), h("time", { datetime: "2026" }, "Dec 18"))), "Episode 137", who + ": what is hidden, and a <time>, are no name (weebcentral.com)");
  assert.strictEqual(nameOf(h("a", {}, h("time", {}, "Dec 18"))), "Dec 18", who + ": a link with nothing else keeps what it says");
  assert.strictEqual(nameOf(h("a", { "aria-label": "Volume 2" }, h("img", { alt: "cover" }))), "Volume 2", who + ": a link that is a picture is named by its label");
  assert.strictEqual(nameOf(h("a", {}, h("img", { alt: "Volume 3" }))), "Volume 3", who + ": ... or by its picture's");
  assert.strictEqual(nameOf(h("a", {}, h("span", { class: "sr-only" }, "Read Another World "), "Chapter 15")), "Chapter 15", who + ": words for a screen reader are no part of it (manganato.gg)");
  assert.strictEqual(nameOf(h("a", {}, h("span", { class: "visually-hidden" }, "Chapter 9"))), "Chapter 9", who + ": ... when there are others");
}
assert.strictEqual(UR.nameIn(h("a", {}, h("span", { class: "n" }, "Chapter 5"), h("span", { class: "d" }, "3 days ago")), "span.d"), "Chapter 5", "titleDrop left out");

// (a chapter linked by its picture, then by its name)
const grid = h("div", {}, h("a", { href: "/b/1" }, h("img", { alt: "thumbnail" })), h("a", { href: "/b/1" }, "Volume 1"), h("a", { href: "/b/2" }, h("img", { alt: "Volume 2" })));
for (const [who, drop] of [["raw-sources", ""], ["user-rules", "i.none"]]) {
  const r = UR.toRule(UR.validate({ host: "a.example", selector: "p", toc: { list: "a", ...(drop ? { titleDrop: drop } : {}) } }, null).spec, null);
  RS.setUserRules({ "a.example": r });
  const l = RS.tocChapters(grid, { rule: RS.ruleFor("https://a.example/s/1"), url: "https://a.example/s/1" }, "");
  assert.deepStrictEqual(plain(l).map((c) => c.title), ["Volume 1", "Volume 2"], who + ": the link with words in it says the name; one with none, its picture");
}
RS.setUserRules({});

// ---- the parts of a chapter's link that are not its name ----
const rowsWith = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));
const weeb = rowsWith(12, (i) => h("a", { class: "flex-1" }, h("span", { class: "grow" }, h("span", {}, "Episode " + i), h("span", { class: "link-info" }, h("span", { class: "said" }, "Last Read"))), h("time", { class: "when" }, "2026-12-1" + (i % 9) + "T04:52:44Z")));
assert.strictEqual(D.titleDropFor(weeb), "span.link-info, time.when", "the same words in every row, and the date; the part inside another goes with it");
const thousand = rowsWith(8, (i) => h("a", {}, h("span", { class: "num" }, "Chapter " + (1230 + i)), h("span", { class: "name" }, i === 3 ? "2012" : "The Gate " + i), h("span", { class: "date" }, i + " days ago")));
assert.strictEqual(D.titleDropFor(thousand), "span.date", '"Chapter 1234" is no year, and one chapter named "2012" no date');
const labelled = rowsWith(8, (i) => h("a", {}, h("span", { class: "label" }, "Chapter"), h("span", { class: "no" }, String(i)), h("em", { class: "free" }, "Read free")));
// ... or the parts that are, where much else is in the link, the row there twice for a phone (mangataro.org)
const taro = (own) => rowsWith(30, (i) => {
  const menu = () => h("div", { class: "menu" }, h("button", {}, "Mark as read")), name = () => h("span", { class: "font-medium" }, "Ch. " + i);
  return h("a", { href: "/read/x/" + i }, h("div", { class: "small" }, menu(), name(), h("span", { class: "said" }, String(i % 4)), h("span", { class: "said" }, i + " days ago")),
    h("div", { class: "wide" }, menu(), name(), own ? h("span", { class: "own" }, i % 5 ? "N/A" : "The Gate of " + "abcdefghij"[i % 10] + i * 7) : "", h("div", { class: "who" }, i % 3 ? "Taro" : "MangaPlus"), h("div", { class: "votes" }, String(i % 4)), h("div", { class: "when" }, i + " days ago")));
});
assert.strictEqual(D.titleInFor(taro(false), D.titleDropFor(taro(false))), "span.font-medium", "the part with the chapter in it, all beside it being no name: the same words, dates, votes, two groups");
assert.strictEqual(UR.nameIn(taro(false)[4], "", "span.font-medium"), "Ch. 5");
assert.strictEqual(D.titleInFor(taro(true), ""), "span.font-medium, span.own", "a name of its own, in the rows that have one, is kept");
assert.strictEqual(UR.nameIn(taro(true)[4], "", "span.font-medium, span.own"), "Ch. 5 The Gate of f35", "each once");
assert.strictEqual(UR.nameIn(taro(true)[5], "", "span.font-medium, span.own"), "Ch. 6", "N/A is no name");
const loose = rowsWith(12, (i) => h("a", {}, h("span", { class: "n" }, "Ch. " + i), " The Gate " + i, h("span", { class: "g" }, "Taro")));
assert.strictEqual(D.titleInFor(loose, ""), "", "words of the row with no part of their own: nothing is left out");
assert.strictEqual(D.titleInFor(thousand, "span.date"), "", "nothing left beside the name");
assert.strictEqual(D.titleDropFor(labelled), "em.free", '"Chapter" in every row is part of the names');

// ---- the address of a book's data, from the book's page ----
assert.deepStrictEqual(D.dataUrlRule("https://weebcentral.com/series/01JNKH97S0/the-extras-academy", "https://weebcentral.com/series/01JNKH97S0/full-chapter-list"),
  { match: "^https://(?:www\\.)?weebcentral\\.com/series/([^/?#]+)(?:[/?#]|$)", to: "https://weebcentral.com/series/$1/full-chapter-list" }, "the book's name after its id is not in the pattern: the next book has another");
assert.deepStrictEqual(D.dataUrlRule("https://x.example/book/12-a-name/ch/456", "https://x.example/api/ch/456"),
  { match: "^https://(?:www\\.)?x\\.example/book/[^/?#]+/ch/([^/?#]+)(?:[/?#]|$)", to: "https://x.example/api/ch/$1" }, "nor one before it that the data does without");

assert.deepStrictEqual(D.dataUrlRule("https://x.example/book/4711-the-glass-orchard/chapter-12", "https://x.example/api/read?book=4711&chapter=12"),
  { match: "^https://(?:www\\.)?x\\.example/book/([^/?#_.-]+)[_.-][^/?#]*/[^/?#]*[_.-]([^/?#_.-]+)(?:[/?#]|$)", to: "https://x.example/api/read?book=$1&chapter=$2" }, "an id at the front of a part, a number at the end of one");
assert.strictEqual(D.dataUrlRule("https://x.example/book/a-name/part-two", "https://x.example/api/read?x=two"), null, "a word at the end of a part is no id");

// ---- a list as the site's data ----
const list = (n, make) => rowsWith(n, make);
const linkOf = (o) => plain(o).json.link;
let site = "https://a.example";
let got = D.listFromData({ data: list(6, (i) => ({ id: 900 + i, slug: "ch-" + i, title: "Chapter " + i })) }, site + "/api/book/77-x/chapters", list(6, (i) => ({ url: site + "/book/77-x/" + (900 + i) + "-ch-" + i, text: "Chapter " + i })));
assert.strictEqual(linkOf(got), site + "/book/$1/{id}-{slug}", "an address made of two fields joined");
got = D.listFromData({ data: list(6, (i) => ({ name: "Chapter " + i, url: "/read/77-x/" + i + "f-chapter-" + i, slug: "chapter-" + i })) }, "https://api.a.example/v1/book/77-x", list(6, (i) => ({ url: site + "/read/77-x/" + i + "f-chapter-" + i, text: i + "Chapter " + i + "New11 hours ago" })));
assert.ok(got && /\{url\}/.test(linkOf(got)) && linkOf(got).startsWith(site + "/"), "a path of the site in the data of another host: " + (got && linkOf(got)));
const rule = (spec) => { const v = UR.validate(spec, null); assert.ok(v.ok, JSON.stringify(v.errors)); return UR.toRule(v.spec, null); };
const readBack = rule({ host: "a.example", toc: { json: got.json, listUrl: { match: "^https://a\\.example/book/([^/]+)", to: "https://api.a.example/v1/book/$1" } } });
assert.strictEqual(plain(readBack.toc.list(null, "https://api.a.example/v1/book/77-x", JSON.stringify({ data: [{ name: "Chapter 1", url: "/read/77-x/c1" }] })))[0].url, site + "/read/77-x/c1", "and the rule makes the chapter's address of it");

const orchard = (more) => D.listFromData({ data: list(6, (i) => ({ number: i, title: "Chapter " + i, ...more(i) })) }, site + "/api/books/4711/chapters", list(6, (i) => ({ url: site + "/book/4711-the-glass-orchard/chapter-" + i, text: "Chapter " + i })), site + "/book/4711-the-glass-orchard");
assert.strictEqual(orchard(() => ({})), null, "links that hold this book's name, which the data does not say: another book's could not be made, so no rule");
assert.strictEqual(linkOf(orchard((i) => ({ path: "/book/4711-the-glass-orchard/chapter-" + i }))), site + "/{path}", "with each chapter's own path in the data they can");

// ---- how the list's address is made from a book's and from a chapter's ----
const both = (listAt, chapterAt, bookAt) => { const r = UR.listUrlRule(listAt, chapterAt, true, bookAt); assert.ok(r, "no rule for " + listAt); const t = rule({ host: new URL(bookAt).hostname.replace(/^www\./, ""), toc: { list: "a", listUrl: r } }).toc.url; assert.deepStrictEqual([t(bookAt), t(chapterAt)], [listAt, listAt], JSON.stringify(r)); return r; };
both("https://atsu.example/api/manga/page?mangaId=8kL3x", "https://atsu.example/read/8kL3x/yN11", "https://atsu.example/manga/8kL3x");
both("https://api.buddy.example/titles/eDkG7r6D/chapters", "https://buddy.example/titles/eDkG7r6D-global-deities/chapter-1", "https://buddy.example/titles/eDkG7r6D-global-deities");
both("https://arch.example/api/list?novel=66f0a1", "https://arch.example/reader?novel=66f0a1&chapter=1", "https://arch.example/novel?novel=66f0a1");

both("https://a.example/deck/api/series?id=8kT3x", "https://a.example/deck/read/8kT3x/d9", "https://a.example/deck/series/8kT3x");
const twice = [["d5", 3, "n"], ["d4", 2, "s"], ["d3", 2, "n"], ["d2", 1, "s"], ["d1", 1, "n"], ["d0", 0, "n"]];
got = D.listFromData({ chapters: twice.map(([id, n, group]) => ({ id, title: "Chapter " + n, group })) }, site + "/deck/api/series?id=8kT3x", twice.map(([id, n]) => ({ url: site + "/deck/read/8kT3x/" + id, text: "Chapter " + n })), site + "/deck/series/8kT3x");
assert.deepStrictEqual([linkOf(got), got.json.by, got.listUrl.to], [site + "/$1/read/$2/{id}", "group", site + "/$1/api/series?id=$2"], "two uploads of one name: each its own address; the book is its id, and the folder both addresses are in goes from one to the other");

// ... and another book's from it: nothing of the book it was made on may be left in the rule
const forOther = (r, from) => rule({ host: "a.example", toc: { list: "a", listUrl: r } }).toc.url(from);
let made = both(site + "/api/novels/hidden-marriage/bestlight-com/chapters/?page=1", site + "/novels/hidden-marriage/bestlight-com/chapter/1", site + "/novels/hidden-marriage/bestlight-com");
assert.strictEqual(forOther(made, site + "/novels/overlord/bestlight-com/chapter/7"), site + "/api/novels/overlord/bestlight-com/chapters/?page=1", "a book of two parts, its novel and where it is from (lncrawler.monster)");
made = both(site + "/api/novels/overlord/novelbin/chapters?page=1", site + "/novels/overlord/novelbin/chapter/1", site + "/novels/overlord/novelbin");
assert.strictEqual(forOther(made, site + "/novels/hidden-marriage/bestlight-com"), site + "/api/novels/hidden-marriage/bestlight-com/chapters?page=1", "both of one word");
made = UR.listUrlRule(site + "/12/12345/list.html", site + "/12/12345/678.html", false, site + "/12/12345/");
assert.strictEqual(forOther(made, site + "/98/98765/4.html"), site + "/98/98765/list.html", "a folder of books by their number");
made = UR.listUrlRule(site + "/list/5512", site + "/read/5512/3", false, site + "/book/5512");
assert.deepStrictEqual([forOther(made, site + "/book/77"), forOther(made, site + "/read/77/1"), forOther(made, site + "/writer/77")], [site + "/list/77", site + "/list/77", null], "a list under a word of its own: from the book and from a chapter, and from nothing else");
got = D.listFromData({ total: 2, chapters: list(6, (i) => ({ number: i, title: "Chapter " + i })) }, site + "/api/novels/overlord/novelbin/chapters", list(6, (i) => ({ url: site + "/novels/overlord/novelbin/chapter/" + i, text: "Chapter " + i })), site + "/novels/overlord/novelbin");
assert.strictEqual(linkOf(got), site + "/novels/$1/$2/chapter/{number}", "the chapters' addresses too");
const read = D.dataUrlRule(site + "/novel/overlord/chapter-3", site + "/api/novel/overlord/chapter-3");
assert.strictEqual(UR.expand(read.to, new RegExp(read.match).exec(site + "/novel/hidden-marriage/chapter-9"), site), site + "/api/novel/hidden-marriage/chapter-9", "a chapter's data, from a novel with a name of one word");

// ---- a comic's pictures as the site's data ----
const cdn = "https://img.a.example";
const pages = rowsWith(5, (i) => ({ image: "/p/77/" + i + ".webp", n: i }));
const shown = pages.map((p) => cdn + p.image);
const pic = D.picturesInDataOf({ read: { pages } }, site + "/api/read?c=77", shown);
assert.deepStrictEqual([pic.pictures, pic.picture, pic.prefix, pic.count], ["read.pages", "image", cdn, 5], "the list, each one's address, and the server they are on");
assert.strictEqual(D.picturesInDataOf({ read: { pages } }, site + "/api/read?c=77", ["https://other.example/x.webp", "https://other.example/y.webp", "https://other.example/z.webp"]), null, "a list of other pictures is not it");
const inFolder = D.picturesInDataOf({ read: { pages } }, site + "/api/read?c=77", pages.map((p) => cdn + "/media" + p.image));
assert.deepStrictEqual([inFolder.prefix, inFolder.count], [cdn + "/media", 5], "a folder of the server before each path");
const comic = rule({ host: "a.example", toc: { list: "a" }, json: { match: "^https://a\\.example/read/([^/]+)", to: site + "/api/read?c=$1", pictures: "read.pages", picture: "image", prefix: cdn } });
assert.ok(comic.pictures, "a site of pictures");
assert.deepStrictEqual(plain(UR.picturesInData({ read: { pages } }, { pictures: "read.pages", picture: "image", prefix: cdn }, site + "/api/read?c=77")), shown);
assert.ok(!UR.validate({ host: "a.example", toc: { list: "a" }, json: { match: "^https://a\\.example/read/([^/]+)", to: site + "/api/read?c=$1" } }, null).ok, "data that says neither the text nor the pictures is no rule");

// ---- one upload of each chapter ----
const uploads = [["Chapter 3", "B"], ["Chapter 2", "A"], ["Chapter 2", "B"], ["Chapter 1", "B"], ["Chapter 1", "A"], ["Afterword", "B"]].map(([title, by], i) => ({ title, by, url: "u" + i }));
assert.deepStrictEqual(RS.oneOfEach(uploads).map((c) => c.title + c.by), ["Chapter 1B", "AfterwordB", "Chapter 2B", "Chapter 3B"], "of the group with the most, by number; one with no number after the one before it");
assert.deepStrictEqual(["Vol. 2 Chapter 10.5", "第12章 (2/3)", "Prologue"].map((t) => (RS.chapterSaid(t) || {}).key), ["2|10.5|", "|12|2", undefined]);
assert.strictEqual(RS.oneOfEach([{ title: "第12章 (1/2)", url: "a" }, { title: "第12章 (2/2)", url: "b" }]).length, 2, "the two parts of a chapter are not two uploads of it");
assert.ok(UR.validate({ host: "a.example", selector: "p", toc: { list: "a", once: true } }, null).spec.toc.once, "kept in the rule");

// ---- from a chapter to its book, by a link that is only its name ----
const wc = rule({ host: "weebcentral.com", selector: "p", toc: { list: "a", listUrl: { match: "^https://(?:www\\.)?weebcentral\\.com/series/([^/?#]+)(?:[/?#]|$)", to: "https://weebcentral.com/series/$1/full-chapter-list" } } });
const chapterPage = h("body", {}, h("a", { href: "/" }, "Home"), h("a", { href: "/series/01ABC/the-extras" }, "The Extra's"), h("a", { href: "/series/01ABC/the-extras#top" }, "again"), h("a", { href: "https://other.example/series/9" }, "elsewhere"));
assert.deepStrictEqual(RS.booksLinked(chapterPage, wc, "https://weebcentral.com/chapters/01XYZ"), ["https://weebcentral.com/series/01ABC/full-chapter-list"]);
assert.deepStrictEqual(RS.booksLinked(chapterPage, { toc: { list: "a" } }, "https://weebcentral.com/chapters/01XYZ"), [], "a rule that says nothing of a book's address");

// ---- a list's pages counted (a bar the page's script draws is not in the page as sent) ----
assert.deepStrictEqual([UR.countedFrom(["./?toc=1#content1", "?toc=2#content1", "?toc=3#content1", "?toc=11#content1"], "https://a.example/series/1/a/"), UR.countedFrom(["page/2/", "page/9/"], "https://a.example/b/a/"), UR.countedFrom(["/other/2", "/other/3"], "https://a.example/b/a/")],
  ["?toc={n}", "page/{n}/", ""], "what the bar's links say of the pages' addresses; links to other pages say nothing");
const counted = (url) => plain(rule({ host: "a.example", selector: "p", toc: { list: "a", pages: { kind: "counted", url } } }).toc.pages(null, "https://a.example/s/1/?by=x&toc=2#top"));
assert.deepStrictEqual([counted("?toc={n}"), counted("page/{n}/")], [["https://a.example/s/1/?by=x&toc=3"], ["https://a.example/s/1/page/2/?by=x&toc=2"]], "the page after this one");
assert.deepStrictEqual(plain(rule({ host: "a.example", selector: "p", toc: { list: "a", pages: { kind: "counted", url: "page/{n}/" } } }).toc.pages(null, "https://a.example/b/page/7/")), ["https://a.example/b/page/8/"]);
assert.ok(!UR.validate({ host: "a.example", selector: "p", toc: { list: "a", pages: { kind: "counted", url: "https://evil.example/{n}" } } }, null).ok, "never another site's");

console.log("OK — calibrate finds checks passed");
