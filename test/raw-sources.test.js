// The per-site rules for reading a chapter's original text. Run: node test/raw-sources.test.js
const assert = require("assert");
const path = require("path");
// the engine, then every site's rules in the order the extension loads them
const RS = require(path.join(__dirname, "..", "src", "shared", "raw-sources.js"));
globalThis.RawSources = RS;
for (const f of require("../tools/sources").dataFiles()) require(f);

// ---- lines that are not story, by their words (rule.junkLines), and what a page keeps out of sight ----
{
  const text = "The sword fell.\nADVERTISING\nRead the latest chapters at site.example today!\nHe read the latest chapters at home.\n12 readers liked chapter 3.5\nAdvertising\nThe end.";
  assert.strictEqual(RS.dropLines(text, ["advertising", "Read the latest chapters at *", "# readers liked chapter #"]), "The sword fell.\nHe read the latest chapters at home.\nThe end.");
  assert.strictEqual(RS.dropLines(text, []), text);
  assert.strictEqual(RS.dropLines(text, ["*", " # "]), text, "a pattern with no words of its own drops nothing");
  assert.ok(RS.lineTest(["(a+b)? [x]"])("(a+b)? [x]"), "its words as they are");
  // (elements as a page has them: class, style, hidden)
  const el = (words, attrs = {}) => { const e = { textContent: words, gone: false, contains: (o) => o === e, hasAttribute: (k) => k in attrs, getAttribute: (k) => (k in attrs ? attrs[k] : null), remove: () => { e.gone = true; } }; return e; };
  const read = (css, els) => {
    const box = { querySelectorAll: (s) => (s === "[hidden], [style], [class]" ? els : []), get textContent() { return els.filter((e) => !e.gone).map((e) => e.textContent).join("\n"); } };
    return RS.readText({ querySelector: () => box, querySelectorAll: (s) => (s === "style" ? [{ textContent: css }] : []) }, { selector: "x" }).text.split("\n");
  };
  const story = "A long line of the story, and another one after it, and one more to end it all with.";
  assert.deepStrictEqual(read(".cnA1{ speak: never; display:none } .b{color:red}", [el(story), el(story, { class: "b" }), el("Stolen text.", { class: "x cnA1" })]), [story, story], "by a class the page's own <style> hides");
  assert.deepStrictEqual(read("", [el(story), el("a", { style: "color:red;font-size:0px" }), el("b", { hidden: "" }), el("Seen", { style: "display:block" })]), [story, "Seen"], "by its own style, or hidden");
  assert.deepStrictEqual(read("@media print{.p{display:none}} .a .q{display:none}", [el(story, { class: "p" }), el("One", { class: "q" })]), [story, "One"], "(on paper only, or only inside another: left)");
  assert.deepStrictEqual(read(".s{display:none}", [el("Loading"), el(story, { class: "s" })]), ["Loading", story], "a story hidden whole until a script shows it stays");
}

// ---- a text chapter's pictures (rule.illustrations): lines of the text, numbered, their addresses on the side ----
{
  globalThis.ImageChapter = require(path.join(__dirname, "..", "src", "shared", "image-chapter.js"));
  const IC = globalThis.ImageChapter;
  // the box holds, in order: a paragraph, a picture, a paragraph, an icon, the same picture again, a picture that is not https, a last picture, a last paragraph
  const node = (t) => ({ t });
  const nodes = [node("First paragraph."), node(null), node("Second paragraph."), node(null), node(null), node(null), node(null), node("The end.")];
  const img = (n, attrs) => ({ getAttribute: (k) => (k in attrs ? attrs[k] : null), replaceWith: (line) => { n.t = line.textContent; } });
  const imgs = [img(nodes[1], { src: "/a/1.webp" }), img(nodes[3], { src: "/a/icon.png", width: "20", height: "20" }), img(nodes[4], { src: "/a/1.webp" }), img(nodes[5], { src: "http://x.example/plain.jpg" }), img(nodes[6], { "data-src": "/a/2.webp" })];
  const box = {
    querySelectorAll: (sel) => (sel === "img" ? imgs : []),
    get textContent() { return nodes.filter((n) => n.t != null).map((n) => n.t).join("\n"); }
  };
  const doc = { querySelector: () => box, querySelectorAll: () => [], createElement: () => ({ textContent: "" }) };
  const rule = { selector: ".story", illustrations: true };
  const read = RS.readText(doc, rule, "https://x.example/book/chapter/1", 0);
  assert.deepStrictEqual(read.urls, ["https://x.example/a/1.webp", "https://x.example/a/2.webp"], "two pictures, each once; an icon and a plain-http picture are not kept");
  assert.strictEqual(read.text, ["First paragraph.", IC.mark(1), "Second paragraph.", IC.mark(1), IC.mark(2), "The end."].join("\n"), "the pictures are lines of the text, the same picture the same number");
}
{
  // (the same page again: the second picture's number is 2, and a chapter in parts carries on from the number before)
  const IC = globalThis.ImageChapter;
  const mk = () => {
    const nodes = [{ t: "Words." }, { t: null }];
    const img = { getAttribute: (k) => (k === "src" ? "/a/9.webp" : null), replaceWith: (line) => { nodes[1].t = line.textContent; } };
    return { box: { querySelectorAll: (sel) => (sel === "img" ? [img] : []), get textContent() { return nodes.filter((n) => n.t != null).map((n) => n.t).join("\n"); } } };
  };
  const doc = (m) => ({ querySelector: () => m.box, querySelectorAll: () => [], createElement: () => ({ textContent: "" }) });
  const m1 = mk();
  assert.strictEqual(RS.readText(doc(m1), { selector: "x", illustrations: true }, "https://x.example/c/2", 4).text, "Words.\n" + IC.mark(5), "numbered from the number before");
  const m2 = mk();
  assert.deepStrictEqual(RS.readText(doc(m2), { selector: "x" }, "https://x.example/c/2", 0), { text: "Words.", urls: [] }, "a rule without illustrations: the pictures are not there, as before");
  assert.strictEqual(RS.textOf(doc(mk()), { selector: "x", illustrations: true }), "Words.", "textOf has no address to find pictures with");
}

// ---- which sites are supported ----
const supported = {
  "https://www.69shuba.com/txt/77582/38804612": "69shuba.com",
  "https://69shuba.com/txt/1/2": "69shuba.com",
  "https://twkan.com/txt/1/2.html": "twkan.com",
  "https://www.novel543.com/0123456789/8096_1.html": "novel543.com",
  "https://www.twbook.cc/0123456789/8096_1.html": "twbook.cc",
  "https://www.uuread.tw/chapter/1878627/2213453.html": "uuread.tw",
  "https://www.piaotia.com/html/1/2/3.html": "piaotia.com",
  "https://www.trxs.cc/tongren/1/2.html": "trxs.cc",
  "https://tongrenshe.cc/tongren/1/2.html": "tongrenshe.cc",
  "https://uukanshu.cc/book/1/2.html": "uukanshu.cc",
  "https://bixiange.xyz/xhqh/23552/index/1.html": "bixiange.xyz",
  "https://www.ffxs8.com/book/1/2.html": "ffxs8.com",
  "https://www.biquge.tw/book/1/2.html": "biquge.tw",
  "https://101kks.com/book/1/2.html": "101kks.com",
  "https://101kanshu.com/book/1/2.html": "101kanshu.com",
  "https://novelcult.com/novels/warriors-touch-deadly-touch-book-2-329243/chapters/c003eea9-0a9f-4b72-a0a7-41eb4da8a970": "novelcult.com"
};
for (const [url, host] of Object.entries(supported)) assert.strictEqual(RS.ruleFor(url), RS.SOURCES[host], url + " uses the " + host + " rule");
for (const url of [
  "https://fanqienovel.com/reader/1", // scrambled font
  "https://www.tadu.com/book/1", "https://www.qimao.com/shuku/1", "https://book.qq.com/book-detail/1", // JavaScript + login
  "http://www.69shuba.com/txt/1/2", // plain http is never read
  "https://evil.example/https://www.69shuba.com/", "https://www.69shuba.com.evil.example/x", "https://constructor/x", "not a url"
]) assert.strictEqual(RS.ruleFor(url), null, url + " is not supported");

// ---- the on-page translator reads the same rules (content.js asks RawSources for a site's selector before its older list) ----
assert.strictEqual(RS.ruleFor("https://www.uuread.tw/chapter/1/2.html").selector, "div.txt_tcontent");

// ---- text encodings ----
const gbkDi = Uint8Array.from([0xb5, 0xda]); // 第
assert.strictEqual(RS.decode(gbkDi, "text/html", RS.SOURCES["69shuba.com"]), "第", "a rule's charset wins (69shuba does not say GBK)");
assert.strictEqual(RS.decode(gbkDi, "text/html; charset=gbk", { selector: "x" }), "第", "else the header's");
assert.strictEqual(RS.decode(Uint8Array.from([...Buffer.from('<meta charset="gbk">'), 0xb5, 0xda]), "text/html", { selector: "x" }).slice(-1), "第", "else the page's own meta tag");
assert.strictEqual(RS.decode(Buffer.from("第"), "text/html", { selector: "x" }), "第", "else UTF-8");
assert.strictEqual(RS.decode(Buffer.from("第"), "text/html; charset=nonsense-9", { selector: "x" }), "第", "an unknown charset falls back to UTF-8");
// a page that says no encoding (a site added with Detect with AI has no rule to say it): what its bytes read as. Node can decode GBK and Big5 but not encode
// them, so an encoder is made from the decoder (every two-byte pair, decoded once).
const encoderOf = (cs) => {
  const map = new Map();
  const dec = new TextDecoder(cs, { fatal: true });
  for (let a = 0x81; a <= 0xfe; a++) {
    for (let b = 0x40; b <= 0xfe; b++) {
      try {
        const ch = dec.decode(Uint8Array.from([a, b]));
        if (ch.length === 1 && !map.has(ch)) map.set(ch, [a, b]);
      } catch (e) {
        // not a pair of this encoding
      }
    }
  }
  return (text) => Uint8Array.from([...text].flatMap((ch) => (ch.charCodeAt(0) < 128 ? [ch.charCodeAt(0)] : map.get(ch) || [0x3f])));
};
const story = "第一章 风起\n他说：“我们来到这个地方的时候，天上没有一个人。”她看着他，不知道要说什么。这是一个大国的年代，人们都在想自己的事情。".repeat(4);
const storyTw = "第一章 風起\n他說：「我們來到這個地方的時候，天上沒有一個人。」她看著他，不知道要說什麼。這是一個大國的年代，人們都在想自己的事情。".repeat(4);
const htmlOf = (body) => Uint8Array.from([...Buffer.from("<html><head><title>x</title></head><body><div id=\"c\">"), ...body, ...Buffer.from("</div></body></html>")]);
const gbkPage = htmlOf(encoderOf("gbk")(story));
const big5Page = htmlOf(encoderOf("big5")(storyTw));
assert.strictEqual(RS.charsetOf(gbkPage, "text/html", null), "gb18030", "GBK that says nothing is read as GBK (GB18030 covers it)");
assert.ok(RS.decode(gbkPage, "text/html", null).includes("我们来到这个地方"), "and comes out as the story");
assert.strictEqual(RS.charsetOf(big5Page, "text/html", null), "big5", "Big5 that says nothing is read as Big5, not as GBK (it reads as GBK too, as rarer characters)");
assert.ok(RS.decode(big5Page, "text/html", null).includes("我們來到這個地方"), "and comes out as the story");
assert.strictEqual(RS.charsetOf(gbkPage, "text/html; charset=utf-8", null), "gb18030", "a page that says UTF-8 and is GBK is read as GBK");
assert.strictEqual(RS.charsetOf(htmlOf(Buffer.from(story)), "text/html", null), "utf-8", "UTF-8 that says nothing stays UTF-8");
assert.strictEqual(RS.charsetOf(htmlOf(Buffer.from(story + "é")).map((b, i, a) => (i === a.length - 30 ? 0xff : b)), "text/html", null), "utf-8", "(a broken byte here and there does not make it something else)");
const latin = htmlOf(Uint8Array.from([...Buffer.from("Caf"), 0xe9, ...Buffer.from(" cr"), 0xe8, ...Buffer.from("me br"), 0xfb, ...Buffer.from("l"), 0xe9, ...Buffer.from(" and na"), 0xef, ...Buffer.from("ve")]));
assert.strictEqual(RS.charsetOf(latin, "text/html", null), "windows-1252", "an old western page that says nothing is windows-1252, as a browser reads it");
assert.strictEqual(RS.decode(latin, "text/html", null).includes("Café crème brûlé and naïve"), true);
assert.strictEqual(RS.charsetOf(latin, "text/html; charset=utf-8", null), "utf-8", "one that says UTF-8 is read so when no Chinese encoding reads it");
assert.strictEqual(RS.charsetOf(gbkPage, "text/html; charset=utf-8", { selector: "x", charset: "utf-8" }), "utf-8", "a rule that says UTF-8 is believed");
assert.strictEqual(RS.charsetOf(big5Page, "text/html; charset=big5", null), "big5", "a page that says its encoding is believed");
// the same for the other scripts of old pages
const oneByte = (cs) => (text) => { const map = new Map(); for (let b = 128; b < 256; b++) { const c = new TextDecoder(cs).decode(Uint8Array.of(b)); if (c !== "\ufffd" && !map.has(c)) map.set(c, b); } return Uint8Array.from([...text].map((c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : map.get(c) || 63))); };
const storyJa = "彼女は古い本を手に取り、ゆっくりと頁をめくった。そこには見たこともない文字で魔法の言葉が書かれていた。遠くで鐘の音が三度鳴り、町の人々が目を覚まし始めた。";
const storyKo = "그녀는 오래된 책을 집어 들고 천천히 책장을 넘겼다. 그곳에는 본 적도 없는 글자로 마법의 말이 적혀 있었다. 멀리서 종소리가 세 번 울리고 마을 사람들이 눈을 뜨기 시작했다.";
const storyRu = "Она взяла старую книгу и медленно перевернула страницу. Там незнакомыми буквами были написаны слова заклинания. Вдалеке трижды прозвонил колокол, и люди стали просыпаться.";
for (const [cs, text, enc, has] of [["shift_jis", storyJa, encoderOf("shift_jis"), "魔法の言葉"], ["euc-jp", storyJa, encoderOf("euc-jp"), "魔法の言葉"], ["euc-kr", storyKo, encoderOf("euc-kr"), "마법의 말이"], ["windows-1251", storyRu, oneByte("windows-1251"), "слова заклинания"]]) {
  const bytes = htmlOf(enc(text));
  assert.strictEqual(RS.charsetOf(bytes, "text/html", null), cs, cs + " that says nothing is read as " + cs);
  assert.ok(RS.decode(bytes, "text/html", null).includes(has));
  assert.strictEqual(RS.charsetOf(bytes, "text/html; charset=utf-8", null), cs, "and one that says UTF-8 and plainly is not");
}
// a rule's encoding (copied from a WebToEpub parser) and a page that says UTF-8: the page is believed when it is UTF-8 (69shuba.tw has moved to UTF-8;
// marxists.org's English pages are not the Chinese ones its parser decodes as GBK), and the rule when it is not
const gbkRule = { selector: "x", charset: "gbk" };
assert.strictEqual(RS.charsetOf(htmlOf(Buffer.from(story)), "text/html; charset=utf-8", gbkRule), "utf-8", "a page that says UTF-8 and is UTF-8 is read so, whatever the rule says");
assert.ok(RS.decode(htmlOf(Buffer.from(story)), "text/html; charset=utf-8", gbkRule).includes("我们来到这个地方"));
assert.strictEqual(RS.charsetOf(gbkPage, "text/html; charset=utf-8", gbkRule), "gbk", "one that says UTF-8 and is GBK is read as the rule says");
assert.strictEqual(RS.charsetOf(gbkPage, "text/html", gbkRule), "gbk", "and one that says nothing too");
assert.strictEqual(RS.charsetOf(gbkPage, "text/html; charset=gb2312", gbkRule), "gbk", "(the rule wins over another encoding the page names)");
assert.strictEqual(RS.SOURCES["nulltranslation.com"].charset, undefined, "(nulltranslation.com decodes UTF-8: the iso-8859-1 in its WebToEpub parser is in a comment)");

// ---- reading a page ----
// A tiny stand-in for a DOM: the element tree is described by plain objects.
function el(opts = {}) {
  const node = {
    text: opts.text || "",
    removed: false,
    kids: opts.kids || [],
    attrs: opts.attrs || {},
    get textContent() { return node.removed ? "" : node.text + node.kids.map((k) => k.textContent).join(""); },
    getAttribute: (n) => (n in node.attrs ? node.attrs[n] : null),
    remove() { node.removed = true; },
    append(t) { node.text += t; },
    replaceWith(t) { node.removed = false; node.text = t; node.kids = []; node.isBr = false; },
    querySelectorAll(sel) { return all(node).filter((k) => matches(k, sel)); },
    closest() { return null; }
  };
  Object.assign(node, { tag: opts.tag || "div", cls: opts.cls || "", id: opts.id || "" });
  return node;
}
const all = (n) => n.kids.flatMap((k) => [k, ...all(k)]);
const matches = (n, sel) => sel.split(",").some((s) => {
  s = s.trim();
  return (s[0] === "." && n.cls.split(" ").includes(s.slice(1))) || (s[0] === "#" && n.id === s.slice(1)) || s === n.tag;
});
const page = (selMatch, box) => ({
  querySelector: (sel) => (sel === selMatch ? box : null),
  querySelectorAll: () => []
});

{
  const rule = RS.SOURCES["69shuba.com"];
  const box = el({ kids: [el({ tag: "h1", text: "Title" }), el({ cls: "txtinfo", text: "2026-01-01" }), el({ tag: "br" }), el({ text: "第一行" }), el({ tag: "br" }), el({ tag: "br" }), el({ text: "　第二行" })] });
  box.kids[2].isBr = true;
  const brs = [box.kids[2], box.kids[4], box.kids[5]];
  const realQuery = box.querySelectorAll;
  box.querySelectorAll = (sel) => (sel === "br" ? brs : realQuery(sel));
  assert.strictEqual(RS.textOf(page("div.txtnav", box), rule), "第一行\n第二行", "junk is dropped, breaks become lines, blank lines vanish");
  assert.strictEqual(RS.textOf(page("div.nothing", box), rule), "", "no chapter box means no text (a Cloudflare page)");
}

// a selector the browser cannot use finds nothing; an unusable junk selector leaves the junk but still gives the story
const throwing = { querySelector: () => { throw new SyntaxError("bad selector"); } };
assert.strictEqual(RS.textOf(throwing, { selector: "div[" }), "", "a bad content selector gives no text, not an error");
{
  const box = { textContent: "story", querySelectorAll: (sel) => { if (sel === "br" || /^p,|^\[hidden\]/.test(sel)) return []; throw new SyntaxError("bad junk"); } };
  assert.strictEqual(RS.textOf({ querySelector: () => box, querySelectorAll: () => [] }, { selector: "div", junk: "p[[" }), "story", "a bad junk selector leaves the junk but still gives the story");
}

// ---- chapters split into parts ----
const links = (...items) => ({ querySelectorAll: (sel) => items.filter((a) => (sel === "a" || sel === "a#next_url" || sel === ".foot-nav a" ? true : false)) });
const a = (href, text, id) => ({ textContent: text, getAttribute: () => href, id });

const uu = RS.SOURCES["uuread.tw"];
assert.strictEqual(RS.nextPart(links(a("/chapter/1878627/2213453_2.html", "下一頁"), a("/chapter/1878627/2213453_2.html", "看下一章")), "https://www.uuread.tw/chapter/1878627/2213453.html", uu), "https://www.uuread.tw/chapter/1878627/2213453_2.html", "uuread: part 2 of the same chapter");
assert.strictEqual(RS.nextPart(links(a("/chapter/1878627/2213454.html", "下一頁")), "https://www.uuread.tw/chapter/1878627/2213453_2.html", uu), null, "uuread: a link to the next chapter is not a part");
assert.strictEqual(RS.nextPart(links(a("/chapter/1878627/2213454.html", "目錄")), "https://www.uuread.tw/chapter/1878627/2213453_2.html", uu), null, "uuread: the last part has no further part");

const bq = RS.SOURCES["biquge.tw"];
assert.strictEqual(RS.nextPart(links(a("/book/5/100_2.html", "next")), "https://www.biquge.tw/book/5/100.html", bq), "https://www.biquge.tw/book/5/100_2.html", "biquge.tw: a _2 link continues the chapter");
assert.strictEqual(RS.nextPart(links(a("/book/5/101.html", "next")), "https://www.biquge.tw/book/5/100_2.html", bq), null, "biquge.tw: the next chapter is not a part");

const n543 = RS.SOURCES["novel543.com"];
assert.strictEqual(RS.nextPart(links(a("/0123/8096_1.html", "prev"), a("/0123/8096_1_2.html", "next")), "https://www.novel543.com/0123/8096_1.html", n543), "https://www.novel543.com/0123/8096_1_2.html", "novel543: the footer's last link when it continues this chapter");
assert.strictEqual(RS.nextPart(links(a("/0123/8096_2.html", "next")), "https://www.novel543.com/0123/8096_1_2.html", n543), null, "novel543: the next chapter ends it");
assert.strictEqual(RS.nextPart({ querySelectorAll: () => [] }, "https://www.69shuba.com/txt/1/2", RS.SOURCES["69shuba.com"]), null, "single-page sites have no parts");

// ---- the next CHAPTER: the page's own link, never a part, another site, or the page itself ----
const doc = (...anchors) => ({
  querySelector: () => null,
  querySelectorAll: (sel) => (sel === "a" ? anchors : [])
});
const uuLast = "https://www.uuread.tw/chapter/1878627/2213453_2.html";
assert.strictEqual(RS.nextChapter(doc(a("/chapter/1878627/2213453.html", "上一頁"), a("/chapter/1878627/2213454.html", "下一章")), uuLast), "https://www.uuread.tw/chapter/1878627/2213454.html", "uuread: the last part's next-chapter link");
assert.strictEqual(RS.nextChapter(doc(a("/chapter/1878627/2213453_2.html", "看下一章")), "https://www.uuread.tw/chapter/1878627/2213453.html"), null, "uuread: on part 1, the 'next chapter' link only leads to part 2, so it is not the next chapter");
assert.strictEqual(RS.nextChapter(doc(a("/txt/77582/38804613", "下一章")), "https://www.69shuba.com/txt/77582/38804612"), "https://www.69shuba.com/txt/77582/38804613", "69shuba: a site without .html addresses");
assert.strictEqual(RS.nextChapter(doc(a("https://ads.example/x", "下一章")), "https://www.69shuba.com/txt/1/2"), null, "a link to another site is never followed");
assert.strictEqual(RS.nextChapter(doc(a("javascript:void(0)", "下一章"), a("#", "下一章")), "https://www.69shuba.com/txt/1/2"), null, "script and anchor links are skipped");
assert.strictEqual(RS.nextChapter(doc(a("/txt/1/3", "下一頁")), "https://www.69shuba.com/txt/1/2"), null, "'next page' is not 'next chapter'");
assert.strictEqual(RS.nextChapter({ querySelector: (sel) => (sel === 'a[rel="next"]' ? a("/txt/1/3", "") : null), querySelectorAll: () => [] }, "https://www.69shuba.com/txt/1/2"), "https://www.69shuba.com/txt/1/3", "a rel=next link is used");
assert.strictEqual(RS.nextChapter(doc(), "https://www.69shuba.com/txt/1/2"), null, "the last chapter has none");
assert.strictEqual(RS.nextChapter(doc(a("/", "下一章")), "https://www.69shuba.com/txt/1/2"), null, "a 'next chapter' that leads to the site's home page (the last chapter's, on mh160mh.com) is none");
assert.strictEqual(RS.nextChapter(doc(a("/?chapter=3", "下一章")), "https://www.69shuba.com/?chapter=2"), "https://www.69shuba.com/?chapter=3", "(a chapter named in the home page's query is still one)");

// ---- the previous chapter, the same way ----
assert.strictEqual(RS.prevChapter(doc(a("/txt/77582/38804611", "上一章"), a("/txt/77582/38804613", "下一章")), "https://www.69shuba.com/txt/77582/38804612"), "https://www.69shuba.com/txt/77582/38804611", "69shuba: the 'previous chapter' link");
assert.strictEqual(RS.prevChapter({ querySelector: (sel) => (sel === 'a[rel="prev"]' ? a("/txt/1/1", "") : null), querySelectorAll: () => [] }, "https://www.69shuba.com/txt/1/2"), "https://www.69shuba.com/txt/1/1", "a rel=prev link is used");
assert.strictEqual(RS.prevChapter(doc(a("javascript:void(0)", "上一章"), a("https://ads.example/x", "上一章")), "https://www.69shuba.com/txt/1/2"), null, "script links and other sites are never followed");
assert.strictEqual(RS.prevChapter(doc(a("/txt/1/1", "上一頁")), "https://www.69shuba.com/txt/1/2"), null, "'previous page' is not 'previous chapter'");
assert.strictEqual(RS.prevChapter(doc(), "https://www.69shuba.com/txt/1/2"), null, "the first chapter has none");

// ---- a rule that says where the links are (an icon-only link has no wording to find it by) ----
const byRule = (map) => ({ querySelector: (sel) => map[sel] || null, querySelectorAll: () => [] });
RS.setUserRules({ "iconic.example": { selector: "div.c", nav: { next: "a.me-3", prev: "a.ms-3" } }, "broken.example": { selector: "div.c", nav: { next: "a[[", prev: "a.p" } } });
const chap = "https://www.iconic.example/novel/x/5";
assert.strictEqual(RS.nextChapter(byRule({ "a.me-3": a("/novel/x/6", ""), "a.ms-3": a("/novel/x/4", "") }), chap), "https://www.iconic.example/novel/x/6", "the rule's next link, though it has no words");
assert.strictEqual(RS.prevChapter(byRule({ "a.me-3": a("/novel/x/6", ""), "a.ms-3": a("/novel/x/4", "") }), chap), "https://www.iconic.example/novel/x/4", "and its previous link");
assert.strictEqual(RS.nextChapter(byRule({ "a.me-3": a("https://ads.example/x", "") }), chap), null, "even the rule's link is never another site's");
assert.strictEqual(RS.nextChapter(byRule({ "a.me-3": a("/novel/x/5", "") }), chap), null, "or the page itself");
assert.strictEqual(RS.nextChapter({ querySelector: (sel) => (sel === "a.me-3" ? null : sel === 'a[rel="next"]' ? a("/novel/x/6", "") : null), querySelectorAll: () => [] }, chap), "https://www.iconic.example/novel/x/6", "a page where the rule's link is not found falls back to the usual places");
assert.strictEqual(RS.nextChapter({ querySelector: (sel) => { if (sel === "a[[") throw new SyntaxError("bad selector"); return sel === 'a[rel="next"]' ? a("/novel/y/2", "") : null; }, querySelectorAll: () => [] }, "https://broken.example/novel/y/1"), "https://broken.example/novel/y/2", "a selector the browser cannot use does not stop the usual places being tried");
RS.setUserRules({});
assert.strictEqual(RS.nextChapter(byRule({ "a.me-3": a("/novel/x/6", "") }), chap), null, "with the rule gone, the icon-only link is not found again");

// ---- chapter-list pages (what WebToEpub's getChapterUrls reads) ----
assert.strictEqual(RS.tocFor("https://www.uuread.tw/chapter/1878627/2213453.html").url, "https://www.uuread.tw/1878627", "uuread: the book page, from one of its chapters");
assert.strictEqual(RS.tocFor("https://www.uuread.tw/1878627").url, "https://www.uuread.tw/1878627", "and from the book page itself");
assert.strictEqual(RS.tocFor("https://twkan.com/txt/76222/46362641").url, "https://twkan.com/ajax_novels/chapterlist/76222.html", "twkan: its AJAX list");
assert.strictEqual(RS.tocFor("https://twkan.com/book/76222.html").url, "https://twkan.com/ajax_novels/chapterlist/76222.html", "also from its book page");
assert.strictEqual(RS.tocFor("https://www.novel543.com/0123456789/8096_1.html").url, "https://www.novel543.com/0123456789/dir", "novel543: /<book>/dir");
assert.strictEqual(RS.tocFor("https://www.twbook.cc/0123456789/8096_1.html").url, "https://www.twbook.cc/0123456789/dir", "twbook: the same layout");
const ncList = "https://novelcult.com/novels/warriors-touch-deadly-touch-book-2-329243/chapters";
for (const from of ["https://novelcult.com/novels/warriors-touch-deadly-touch-book-2-329243", ncList, ncList + "/c003eea9-0a9f-4b72-a0a7-41eb4da8a970"]) assert.strictEqual(RS.tocFor(from).url, ncList, "novelcult: the /chapters page, from the novel page, the list or a chapter");
assert.strictEqual(RS.tocFor("https://www.alicesw.com/book/1/2.html"), null, "a site with no list reader here has none (it is followed page by page)");
assert.strictEqual(RS.tocFor("https://evil.example/1878627"), null);

const listDoc = (selector, ...anchors) => ({ querySelectorAll: (sel) => (sel === selector ? anchors : []) });
const uuToc = RS.tocFor("https://www.uuread.tw/chapter/1878627/2213453.html");
const chapters = RS.tocChapters(listDoc("ul#newlist li a", a("/chapter/1878627/2213453.html", "第1章 金手指五選三，十五年後"), a("/chapter/1878627/2213459.html", "第2章 重生"), a("/chapter/1878627/2213459.html", "第2章 重生 (again)"), a("/chapter/1878627/2213465.html", "序章")), uuToc);
assert.deepStrictEqual(chapters.map((c) => [c.num, c.title, c.url]), [[1, "第1章 金手指五選三，十五年後", "https://www.uuread.tw/chapter/1878627/2213453.html"], [2, "第2章 重生", "https://www.uuread.tw/chapter/1878627/2213459.html"], [3, "序章", "https://www.uuread.tw/chapter/1878627/2213465.html"]], "absolute addresses, the number is the place in the list (not the title's), a repeated address once");
const tw = RS.tocChapters(listDoc("ul li a", a("/txt/1/10", "第10章 a"), a("/about", "About"), a("/txt/1/11", "第11章 b")), RS.tocFor("https://twkan.com/txt/76222/1"));
assert.deepStrictEqual(tw.map((c) => c.num), [1, 2], "twkan: only chapter links count, numbered by their place");
const nc = RS.tocChapters(listDoc("a[href*='/chapters/']", a("/novels/x-1/chapters/aaa", "1: One"), a("/novels/x-1/chapters", "Chapters"), a("/novels/x-1/chapters/bbb", "2: Two"), a("/novels/other-2/chapters/ccc", "elsewhere")), RS.tocFor(ncList));
assert.deepStrictEqual(nc.map((c) => c.url), ["https://novelcult.com/novels/x-1/chapters/aaa", "https://novelcult.com/novels/x-1/chapters/bbb", "https://novelcult.com/novels/other-2/chapters/ccc"], "novelcult: the chapter links, not the link to the list");
const n5 = RS.tocChapters(listDoc("div.chaplist ul:nth-of-type(2) a", a("/0123456789/8096_1.html", "第1章 x")), RS.tocFor("https://www.novel543.com/0123456789/8096_1.html"));
assert.strictEqual(n5[0].url, "https://www.novel543.com/0123456789/8096_1.html", "novel543: the second list on the page");

// a list taken from one of several boxes
(() => {
  const link = (href, text) => ({ textContent: text, getAttribute: () => href });
  const box = (...links) => ({ querySelectorAll: (sel) => (sel === "a" ? links : []) });
  const doc = (sel, boxes) => ({ querySelectorAll: (s) => (s === sel ? boxes : []) });
  const boxes = [box(link("/a1", "A1")), box(link("/b1", "B1"), link("/b2", "B2"))];
  RS.register("boxes.example", { selector: "div.t", toc: { boxes: "ul.chapters", pick: "last" } });
  const last = RS.tocFor("https://boxes.example/x");
  assert.deepStrictEqual(Array.from(RS.tocChapters(doc("ul.chapters", boxes), { rule: last.rule, url: "https://boxes.example/book" }), (c) => c.url), ["https://boxes.example/b1", "https://boxes.example/b2"], "the links under the last box");
  RS.register("boxes2.example", { selector: "div.t", toc: { boxes: "ul.chapters", pick: "first", reverse: true } });
  const first = RS.tocFor("https://boxes2.example/x");
  assert.deepStrictEqual(Array.from(RS.tocChapters(doc("ul.chapters", boxes), { rule: first.rule, url: "https://boxes2.example/book" }), (c) => c.url), ["https://boxes2.example/a1"], "or the first, and reversed when it is newest first");
  assert.deepStrictEqual(RS.tocChapters(doc("ul.chapters", []), { rule: last.rule, url: "https://boxes.example/book" }), [], "no box: no chapters, not a failure");
  // a list over several pages: the others named by the first, joined in order, reversed once
(() => {
  const el = (attrs, href) => ({ getAttribute: (n) => (n === "href" ? href : attrs[n] || null) });
  const doc = (map) => ({ querySelectorAll: (s) => map[s] || [] });
  RS.register("pages.example", { selector: "div.t", toc: { list: "ul a", pages: { options: "#pg option", attr: "data-url" } } });
  const t = RS.tocFor("https://pages.example/x");
  const first = doc({ "#pg option": [el({ "data-url": "/book" }), el({ "data-url": "/book?page=2" }), el({ "data-url": "/book?page=3" }), el({ "data-url": "/book?page=2" }), el({})] });
  assert.deepStrictEqual(RS.tocPageUrls(first, { rule: t.rule, url: "https://pages.example/book" }), ["https://pages.example/book?page=2", "https://pages.example/book?page=3"], "the other pages, absolute, each once, not the page itself");
  RS.register("links.example2", { selector: "div.t", toc: { list: "ul a", pages: { links: "ul.pager a" } } });
  const lt = RS.tocFor("https://links.example2/x");
  assert.deepStrictEqual(RS.tocPageUrls(doc({ "ul.pager a": [el({}, "?page=2"), el({}, "?page=3"), el({}, "javascript:void(0)")] }), { rule: lt.rule, url: "https://links.example2/b" }).slice(0, 2), ["https://links.example2/b?page=2", "https://links.example2/b?page=3"], "or the links to them");
  assert.deepStrictEqual(RS.tocPageUrls(first, { rule: RS.tocFor("https://uuread.tw/x/1.html").rule, url: "https://uuread.tw/b" }), [], "a one-page list has no others");
  const link = (u, t) => ({ title: t, url: u });
  const joined = RS.tocJoin([[link("https://p/1", "a"), link("https://p/2", "b")], [link("https://p/2", "b again"), link("https://p/3", "c")]], { rule: { toc: {} } });
  assert.deepStrictEqual(joined.map((c) => [c.num, c.url]), [[1, "https://p/1"], [2, "https://p/2"], [3, "https://p/3"]], "pages joined in order, a repeated address once, numbered by place");
  const newestFirst = RS.tocJoin([[link("https://p/3", "c"), link("https://p/2", "b")], [link("https://p/1", "a")]], { rule: { toc: { reverse: true } } });
  assert.deepStrictEqual(newestFirst.map((c) => c.url), ["https://p/1", "https://p/2", "https://p/3"], "a newest-first list is reversed as a whole, not page by page");
})();
// a hand-written rule registered after the generated one keeps what the generated one knew of the book's page
  RS.register("keeps.example", { selector: "div.t", book: { title: "h1" }, from: "generated" });
  RS.register("keeps.example", { selector: "div.u", toc: { list: "ul a" }, from: "by hand" });
  assert.deepStrictEqual(RS.ruleFor("https://keeps.example/x").book, { title: "h1" }, "the book selectors survive");
  assert.strictEqual(RS.ruleFor("https://keeps.example/x").selector, "div.u", "while the rest is the hand-written rule");
})();

// paragraphs stay apart: textContent alone would join <p> blocks into one line
(() => {
  const para = (t) => ({ t, append(s) { this.t += s; }, remove() {} });
  const ps = [para("First paragraph."), para("Second paragraph."), para("Third.")];
  const box = {
    querySelectorAll: (sel) => (sel === "br" ? [] : /^p,/.test(sel) ? ps : []),
    get textContent() { return ps.map((p) => p.t).join(""); }
  };
  const doc = { querySelector: () => box, querySelectorAll: () => [] };
  assert.strictEqual(RS.textOf(doc, { selector: "div.c" }), "First paragraph.\nSecond paragraph.\nThird.", "one line per paragraph");
})();

// ---- page scripts never reach the parser ----
assert.strictEqual(RS.stripScripts('<a onclick="x()" href=1>t</a><script>var a=1;</script><div class="txtnav" onload=\'y\'>hi</div>'), '<a href=1>t</a><div class="txtnav">hi</div>');

// ---- a pagination bar that shows a window of the pages (wfwf528.com: 22 pages; page 1 shows 2..10, page 10 shows 1, 5..9, 11..14, page 22 shows 1, 13..21) ----
(async () => {
  const TOTAL = 22, base = "https://site.test/list?toon=4132&s=n";
  const at = (n) => (n === 1 ? base : base + "&pg=" + n);
  // what the bar of page n names: the nine pages before and four after, but never fewer than the ten nearest (the real site's windows, as measured), and page 1 as pg=1
  const barOf = (n) => { const out = []; for (let k = Math.max(1, n - 5); k <= Math.min(TOTAL, Math.max(n + 4, 10)); k++) if (k !== n) out.push(k === 1 ? base + "&pg=1" : at(k)); return n === 1 ? out.filter((u) => !/pg=1$/.test(u)) : out; };
  const reads = [];
  const read = async (u) => { reads.push(u); const n = Number((/pg=(\d+)/.exec(u) || [])[1] || 1); return barOf(n); };
  const more = barOf(1);
  assert.strictEqual(more.length, 9, "the first page names 2..10");
  await RS.tocMorePages({ first: base, more, read, max: 150 });
  assert.deepStrictEqual(more.map((u) => Number((/pg=(\d+)/.exec(u) || [])[1])), Array.from({ length: 21 }, (_, i) => i + 2), "every page 2..22 once, in order, page 1 not named again");
  assert.ok(reads.length <= 6, "a few reads of the last page named: " + reads.length);
  // a bar that shows every page: one read of the last page, nothing new
  const all = Array.from({ length: 20 }, (_, i) => at(i + 2));
  const mine = all.slice();
  let n2 = 0;
  await RS.tocMorePages({ first: base, more: mine, read: async () => { n2++; return all; }, max: 150 });
  assert.strictEqual(mine.length, 20);
  assert.strictEqual(n2, 1, "read once, to find that it names nothing new");
  // a page that cannot be read: the pages named so far stay
  const few = Array.from({ length: 9 }, (_, i) => at(i + 2));
  await RS.tocMorePages({ first: base, more: few, read: async () => null, max: 150 });
  assert.strictEqual(few.length, 9);
  // a short list is not looked at again
  const three = [at(2), at(3)];
  await RS.tocMorePages({ first: base, more: three, read: async () => { throw new Error("not read"); }, max: 150 });
  assert.strictEqual(three.length, 2);
  // a list whose pages each name only the next one (toc.pages { kind: "next" }: novelnice.com's /chapters, ?page=2 ... ?page=15): followed from one page, past 40
  const chainBase = "https://site.test/read/x/chapters";
  const page = (n) => chainBase + "?page=" + n + "&sort=asc";
  const chain = [page(2)];
  let chainReads = 0;
  await RS.tocMorePages({ first: chainBase, more: chain, chain: true, max: 150, read: async (u) => { chainReads++; const n = Number(/page=(\d+)/.exec(u)[1]); return n < 60 ? [page(n + 1)] : []; } });
  assert.deepStrictEqual([chain.length, chain[0], chain[58]], [59, page(2), page(60)], "pages 2..60, each read once for the one after it");
  assert.strictEqual(chainReads, 59);
  const notChain = [page(2)];
  await RS.tocMorePages({ first: chainBase, more: notChain, read: async () => { throw new Error("not read"); }, max: 150 });
  assert.strictEqual(notChain.length, 1, "(without chain, one page is not followed)");
  console.log("OK — a window of pages is followed to the end");
})().catch((e) => { console.error(e); process.exit(1); });

// ---- an address rule that cannot carry the query (the book is named in it: ?toon=4132) is not made ----
{
  const UR = require(path.join(__dirname, "..", "src", "shared", "user-rules.js"));
  assert.strictEqual(UR.listUrlRule("https://wfwf528.com/list?toon=4132&s=n", "/view?toon=4132&num=2128"), null, "a book named in the query has no path rule");
  assert.strictEqual(UR.listUrlRule("https://wfwf528.com/list?toon=4132&s=n", "/list?toon=4132&s=n"), null, "even where the chapter's path is the list's");
  assert.ok(UR.listUrlRule("https://example.com/book/390935", "/book/390935/12.html"), "a book in the path still has one");
}

// ---- the site's bot check in place of a page ----
{
  const own = "<html><head><title>Одну минуту…</title></head><body><div class='captcha-box'>Если вы человек, нажмите на похожую картинку</div></body></html>";
  assert.deepStrictEqual([503, 429, 403, 200].map((s) => RS.isCheckPage(own, s)), [true, true, true, false], "a check of the site's own, by its status and what it is");
  assert.strictEqual(RS.isCheckPage("<title>Just a moment...</title>"), true, "(by its title, whatever the status)");
  assert.strictEqual(RS.isCheckPage("<title>503 Service Temporarily Unavailable</title><center>nginx</center><script src='/cdn-cgi/challenge-platform/scripts/jsd/main.js'></script>", 503), false, "a site that is down");
  assert.strictEqual(RS.isCheckPage("<title>The Captcha</title>" + "<a href='/c/1'>Chapter</a>".repeat(12), 503), false, "a page with links in it");
}

console.log("OK — raw-sources checks passed");
