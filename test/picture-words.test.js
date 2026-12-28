// A comic whose words are laid over its pictures by the page (rule.words, manhuarm.com): reading them from the page's data, where each goes on its picture
// (picture-words.js), the rule as data (user-rules.js), and the built-in manhuarm.com rule. The page is made as manhuarm.com's were on 2026-12-28, with words of our own.
// The drawing itself is tried in a browser: e2e/picture-words.test.js. Run: node test/picture-words.test.js
const assert = require("assert");
const path = require("path");
const shared = path.join(__dirname, "..", "src", "shared");
const RS = require(path.join(shared, "raw-sources.js"));
globalThis.RawSources = RS;
for (const f of require("../tools/sources").dataFiles()) require(f);
const UR = require(path.join(shared, "user-rules.js"));
globalThis.UserRules = UR;
require(path.join(shared, "comic-translate.js"));
const PW = require(path.join(shared, "picture-words.js"));

const colour = (fill, background, outline = null) => ({ background, confidence: 1, fill, fill_name: "black", outline, outline_name: null });
const DATA = [
  { image: "split_000.webp", texts: [] },
  { image: "split_001.webp", texts: [
    { box: [98, 406, 321, 257], clean_box: [99, 446, 324, 189], color: colour("#0d0d0d", "#fdfdfd"), kind: "dialogue", text: "The lantern went out... Why is nobody lighting it again?" },
    { box: [546, 864, 247, 130], color: colour("#0b0a0c", "#fcfcfc"), kind: "dialogue", style: ["bold"], text: "What do you say, Lin?" },
    { box: [63, 986, 348, 343], color: colour("#edf2ec", "#507b4c"), text: "I'll wait here<br>until morning. <br> <br>" },
    { box: [700, 1400, 300, 80], text: "" },
    { box: [700, 1500, 300, 80], text: "Sumanku" },
    { box: [100, 1500, 500, 80], kind: "watermark", text: "This chapter was taken from NewToki 469" },
    { box: [500, 1300, 200, 60], kind: "watermark", text: "Hahaha!" }
  ] },
  { image: "split_002.webp", texts: [{ box: [11, 60, 284, 226], text: "<Status> Tom &amp; Jerry <b>3</b> &#39;up&#39;" }, { box: [5, 5, 0, 10], text: "no box" }, { box: "x", text: "no box either" }] }
];
const html = (data) => '<!doctype html><html><body><script>var a = 1;</script><div class="reading-content"><img class="wp-manga-chapter-img" src="https://cdn.manhuarmtl.com/b/Chapter_703/split_001.webp"></div>' +
  (data ? '<script type="application/json" id="mrm-ocr-json">' + JSON.stringify(data) + "</script>" : "") + "</body></html>";
const CDN = "https://cdn.manhuarmtl.com/b/Chapter_703/";
const urls = ["split_000.webp", "split_001.webp", "split_002.webp?v=2"].map((f) => CDN + f);
const rule = RS.ruleFor("https://manhuarm.com/manga/some-book/chapter-703/");

// ---- reading them ----
{
  const words = PW.over(rule.words, rule.junkLines);
  words.add(html(DATA), urls);
  words.check(urls); // (no error)
  assert.deepStrictEqual(words.of(urls[0]), [], "a picture with no words has none");
  assert.deepStrictEqual(words.of(urls[1]).map((t) => t.text), ["The lantern went out... Why is nobody lighting it again?", "What do you say, Lin?", "I'll wait here until morning.", "Hahaha!"],
    "the empty ones, a studio's name and a pirate site's notice go; a laugh the site calls a watermark stays; line breaks are spaces");
  assert.deepStrictEqual(words.of(urls[2]).map((t) => t.text), ["<Status> Tom & Jerry 3 'up'"], "a game's window is not a mark; the marks of the page are; no text without a box");
  const [plain, bold, light] = words.of(urls[1]);
  assert.deepStrictEqual([plain.x, plain.y, plain.w, plain.h, plain.fill, plain.back, plain.edge, plain.bold], [98, 406, 321, 257, "#0d0d0d", "#fdfdfd", "", false]);
  assert.ok(bold.bold && !light.bold && light.fill === "#edf2ec");
  assert.strictEqual(words.of("https://other.example/x/split_001.webp").length, 4, "the same picture from another address, by its file's name");
}
// a page that does not have them, one that names its pictures another way, one with no words at all: said, not kept with empty bubbles
for (const [page, why] of [[html(null), /were not found \(its page has no mrm-ocr-json\).*bubbles would be empty/], [html(DATA.map((d) => ({ ...d, image: "p-" + d.image }))), /names its pictures another way/],
  [html(DATA.map((d) => ({ ...d, texts: [] }))), /no words for this chapter's pictures yet/], [html([]), /names its pictures another way/], [html({ off: true, reason: "the pictures are sent another way today, for a while" }), /were not found/]]) {
  const words = PW.over(rule.words, rule.junkLines);
  words.add(page, urls);
  assert.throws(() => words.check(urls), (e) => why.test(e.message) && e.fatal === true, String(why));
}
// a chapter over two pages with the same file names: each picture has its own page's words; a page that was looked at and is not the chapter's changes nothing
{
  const words = PW.over({ script: "d", items: "pages", picture: "src", texts: "t", text: "s", box: "b" });
  const page = (s) => '<script>window.d = ' + JSON.stringify({ pages: [{ src: "/img/1.png", t: [{ s, b: [0, 0, 100, 50] }] }] }) + ";</script>";
  words.add(page("one"), ["https://a.example/1/1.png"]);
  words.add(page("two"), ["https://a.example/2/1.png"]);
  words.add("<p>the next chapter</p>", ["https://a.example/3/1.png"]);
  words.check(["https://a.example/1/1.png", "https://a.example/2/1.png"]);
  assert.deepStrictEqual(["1", "2"].map((n) => words.of("https://a.example/" + n + "/1.png")[0].text), ["one", "two"]);
  assert.throws(() => words.check(["https://a.example/1/1.png", "https://a.example/3/1.png"]), /were not found/);
}

// ---- where they go (a letter is half its size wide) ----
const measure = (text, size) => text.length * size * 0.5;
const T = (text, x, y, w, h, more) => ({ text, x, y, w, h, bold: false, italic: false, scale: 1, loud: false, fill: "", back: "", edge: "", ...more });
const extent = (p) => { const wide = Math.max(...p.lines.map((l) => measure(l.text, p.size))) + p.stroke; return { x0: p.lines[0].x - wide / 2, x1: p.lines[0].x + wide / 2, y0: p.lines[0].y - p.size, y1: p.lines[p.lines.length - 1].y + p.size * 0.3 }; };
{
  const [p] = PW.place([T("The lantern went out... Why is nobody lighting it again?", 98, 406, 321, 257)], 1200, 1700, measure);
  const e = extent(p);
  assert.strictEqual(p.lines.map((l) => l.text).join(" "), "THE LANTERN WENT OUT... WHY IS NOBODY LIGHTING IT AGAIN?", "in capitals, no word lost");
  assert.ok(e.x0 >= 98 && e.x1 <= 98 + 321 && e.y0 >= 406 && e.y1 <= 406 + 257, "inside its box: " + JSON.stringify(e));
  assert.ok(p.size >= 28 && p.size <= 38, "as large as fits, at most 0.032 of the page's width: " + p.size);
  assert.ok(p.lines.every((l) => l.x === 98 + 321 / 2), "in its middle");
  assert.deepStrictEqual([p.fill, p.edge], ["#000000", "#ffffff"]);
}
{
  // Japanese set down the page: a box a word does not fit in. Let out sideways, still readable, not over the text beside it
  const texts = [T("That is why everybody stayed.", 400, 300, 76, 427), T("Nobody knows.", 560, 300, 90, 400)];
  const [a, b] = PW.place(texts, 1200, 1700, measure).map((p) => ({ ...p, e: extent(p) }));
  assert.ok(a.size >= 14, "readable: " + a.size);
  assert.strictEqual(a.lines.map((l) => l.text).join(" "), "THAT IS WHY EVERYBODY STAYED.");
  assert.ok(a.e.x1 <= b.e.x0, "the two apart: " + a.e.x1 + " " + b.e.x0);
}
{
  // a word longer than its box and the page's edge: whole, on the picture
  const [p] = PW.place([T("Incomprehensibilities!", 1150, 10, 45, 30)], 1200, 1700, measure);
  const e = extent(p);
  assert.ok(p.lines.length === 1 && e.x1 <= 1200.01 && e.y0 >= -8, JSON.stringify(e));
}
{
  const long = "word ".repeat(200).trim();
  const [p] = PW.place([T(long, 100, 100, 120, 60)], 1200, 1700, measure);
  assert.strictEqual(p.lines.map((l) => l.text).join(" ").split(" ").length, 200, "far too much for its box: every word is there");
}
{
  // a short word alone in a big bubble is brought near the others' size; a sign may be bigger; colours
  const small = (i) => T("There is a lot to say here and only a little room for all of it.", 50, 50 + i * 200, 200, 130);
  const placed = PW.place([small(0), small(1), small(2), T("No.", 600, 100, 400, 300), T("Inn", 600, 600, 400, 300, { loud: true })], 1200, 1700, measure);
  assert.ok(placed[3].size <= 1.35 * placed[0].size, "near the others: " + placed[3].size + " " + placed[0].size);
  assert.ok(placed[4].size > placed[3].size, "a sign is as big as its place");
  const [light, red] = PW.place([T("Hm", 600, 1000, 400, 300, { fill: "#edf2ec", back: "#507b4c" }), T("Oh", 600, 1300, 400, 300, { fill: "#d02020", back: "#c04040" })], 1200, 1700, measure);
  assert.deepStrictEqual([light.fill, light.edge], ["#edf2ec", "#507b4c"], "light letters on what was behind them");
  assert.deepStrictEqual([red.fill, red.edge], ["#d02020", "#ffffff"], "red on red: outlined white");
}

{
  // moved by the reader: its middle is where it was put (never off the picture), at the size it had, and nothing else changes; a box of its own is filled
  const texts = [T("The lantern went out.", 100, 100, 300, 200), T("Nobody is lighting it again.", 100, 500, 300, 200)];
  const was = PW.place(texts, 1200, 1700, measure);
  const [a, b] = PW.place([{ ...texts[0], at: { x: 800, y: 900 } }, texts[1]], 1200, 1700, measure);
  assert.deepStrictEqual([a.cx, a.cy, a.size, a.lines.map((l) => l.text)], [800, 900, was[0].size, was[0].lines.map((l) => l.text)]);
  assert.deepStrictEqual(b, was[1]);
  const [off] = PW.place([{ ...texts[0], at: { x: 1300, y: -50 } }], 1200, 1700, measure);
  assert.ok(off.cx + off.across / 2 <= 1200.01 && off.cy - off.down / 2 >= -0.01, JSON.stringify([off.cx, off.cy]));
  const [big, tiny] = PW.place([{ ...texts[0], at: { x: 600, y: 900, w: 900, h: 500 } }, { ...texts[1], at: { x: 600, y: 1500, w: 30, h: 20 } }], 1200, 1700, measure);
  assert.ok(big.size > 100 && big.across <= 900 + big.stroke && big.down <= 500, "as big as goes in it: " + big.size + " " + big.across + " " + big.down);
  assert.strictEqual(tiny.lines.map((l) => l.text).join(" "), "NOBODY IS LIGHTING IT AGAIN.", "a box too small for it: every word is there");
}

// ---- kept beside its picture ----
{
  const all = PW.textsIn(DATA[1].texts, rule.words, rule.junkLines), half = PW.kept(all, 0.5);
  assert.deepStrictEqual(half[0], { text: "The lantern went out... Why is nobody lighting it again?", x: 49, y: 203, w: 160.5, h: 128.5, fill: "#0d0d0d", back: "#fdfdfd" }, "the boxes of a picture made half its size, and nothing that says nothing");
  assert.strictEqual(half[1].bold, true);
  assert.strictEqual(PW.said(half).split("\n")[0], half[0].text);
  const IC = require(path.join(shared, "image-chapter.js")), png = new Uint8Array([137, 80, 78, 71]);
  const back = IC.indexBundle(IC.packBundle({ key: "k" }, [{ bytes: png, type: "image/png", w: 600, h: 850, words: half }, { bytes: png, type: "image/png", words: [] }]));
  assert.deepStrictEqual(back.manifest.pages.map((p) => p.words), [half, undefined], "a bundle has them with the picture they go over");
}

// ---- the rule, as data ----
const spec = { host: "example.com", images: "#pages img", words: { script: "ocr-json", items: "data.pages", picture: "image", texts: "texts", text: "text", box: "box", fill: "color.fill" } };
{
  const v = UR.validate(spec);
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepStrictEqual(v.spec.words, spec.words);
  assert.deepStrictEqual(UR.toRule(v.spec, null).words, spec.words, "the engine's rule has it");
  assert.deepStrictEqual(UR.readShared(UR.shareText(v.spec)).spec.words, spec.words, "and it goes along with a rule handed over");
  const fields = (words, more) => UR.validate({ ...spec, ...more, words }).errors.map((e) => e.field);
  assert.deepStrictEqual(fields({ ...spec.words, script: "a b" }), ["words.script"]);
  assert.deepStrictEqual(fields({ script: "d" }), ["words.picture", "words.texts", "words.text", "words.box"]);
  assert.deepStrictEqual(fields({ ...spec.words, box: "a[0]" }), ["words.box"]);
  assert.deepStrictEqual(fields(spec.words, { images: "", selector: "#text" }), ["words"], "it goes with pictures");
  // a person's own rule on top of the built-in one keeps the words
  const own = UR.validate({ host: "manhuarm.com", book: { title: "h1" } }, rule);
  assert.ok(own.ok, JSON.stringify(own.errors));
  assert.deepStrictEqual(UR.toRule(own.spec, rule).words, rule.words);
}

// ---- manhuarm.com ----
assert.ok(rule.pictures && rule.images && rule.selector, "its chapters are pictures");
for (const from of ["https://manhuarm.com/manga/some-book/", "https://manhuarm.com/manga/some-book/chapter-703/", "https://www.manhuarm.com/manga/some-book/chapter-0-1/?style=list"]) assert.strictEqual(RS.tocFor(from).url, "https://manhuarm.com/manga/some-book/", from);
assert.strictEqual(RS.tocFor("https://manhuarm.com/about/").url, null);
// (as strict a rule as a person's: nothing in it but data)
const raw = RS.rawRule("manhuarm.com");
assert.deepStrictEqual(JSON.parse(JSON.stringify(raw)), raw, "plain data");
{
  const v = UR.validate({ host: "manhuarm.com", ...raw });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepStrictEqual(v.spec.words, raw.words);
}
console.log("picture-words: all passed");
