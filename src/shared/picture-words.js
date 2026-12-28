// A comic whose pictures have empty bubbles, their words laid over them by the page (manhuarm.com): the words are read from the data the page has them in and kept beside
// the pictures (image-chapter.js packBundle), so the library's page lays them over the pictures as the site does (site/words.js: they can be moved, and the novel's terms are
// in them). Where a picture is wanted by itself (an EPUB, a translation in the pictures, a library page from before the words were kept) they are lettered onto it. Where they
// are is said by the site's rule, as data (rule.words; user-rules.js has the format):
//   words: { script: "mrm-ocr-json", picture: "image", texts: "texts", text: "text", box: "box", style: "style", kind: "kind", fill: "color.fill", back: "color.background" }
// Design: docs/COMICS.md ("Words laid over the pictures").
//
//   over(spec, junkLines)   the words of one chapter: { add(html, urls), check(urls), of(url) }
//        add      a page of the chapter as sent, and the pictures on it
//        check    throws when the words of one of these pictures were not found (its bubbles would be kept empty with nothing said), or none has any
//        of       a picture's texts: [{ text, x, y, w, h, bold, italic, scale, loud, fill, back, edge }], its box in the picture's own pixels
//   textsIn(list, spec, junkLines)   those, from one picture's list in the data
//   kept(texts, k)                   those as they are kept with a picture that was made k times its size: what is not said is left out
//   said(texts)                      the start of what they say, to tell the language by
//   place(texts, w, h, measure)      where each goes on a picture of that size: [{ lines: [{ text, x, y }], cx, cy, across, down, size, bold, italic, fill, edge, stroke }];
//        measure(text, size, look) -> width. A text with `at` was moved by the reader: { x, y } its middle, and { w, h } when it was given a box of its own
//   ready(), measure                 the lettering's fonts loaded, and the width of a text in them
//   letter(bytes, type, texts)       the picture with its texts on it: { bytes, type, w, h }
(function (root) {
  const LEAD = 1.2; // a line's height, in letter sizes
  const FIT = 0.92; // how much of its box a text may fill
  const EDGE = 0.08; // the outline round the letters, in letter sizes
  const BASE = 0.36; // how far under the middle of its line a letter stands, in letter sizes (capitals are 0.72 of their size tall)
  const FAMILY = '"Komika Text", "Comic Neue", "Comic Sans MS", sans-serif';

  // ---------- reading ----------
  const nameOf = (address) => {
    const last = String(address || "").split(/[?#]/)[0].split("/").pop();
    try {
      return decodeURIComponent(last);
    } catch (e) {
      return last;
    }
  };
  const colourOf = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : "");

  // One text as it reads: its line breaks are spaces (it is broken anew to fit), the marks of its look are taken out. Not every <...> is a mark: "<Status>" is a game's window.
  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  const readable = (v) => String(v == null ? "" : v)
    .replace(/(?:<br\s*\/?>\s*)+<?\s*$/i, "") // (breaks after the last word, the last one cut short)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:b|i|u|em|strong|span|font|small|big|p|div)(?:\s[^<>]*)?>/gi, "")
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (m, name) => ENTITIES[name])
    .replace(/&#(\d{1,6});/g, (m, n) => (Number(n) > 31 && Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : ""));

  function textsIn(list, spec, junkLines) {
    const at = (t, field) => (field ? UserRules.jsonAt(t, field) : undefined);
    const out = [];
    for (const t of Array.isArray(list) ? list : []) {
      if (!t || typeof t !== "object") continue;
      const box = at(t, spec.box || "box");
      const [x, y, w, h] = (Array.isArray(box) ? box : []).map(Number);
      if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
      const text = String(RawSources.dropLines(readable(at(t, spec.text || "text")), junkLines) || "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const style = [].concat(at(t, spec.style) || []).join(" ").toLowerCase(), kind = String(at(t, spec.kind) || "").toLowerCase();
      const has = (s) => new RegExp("\\b" + s + "\\b").test(style);
      out.push({
        text, x, y, w, h, bold: has("bold"), italic: has("italic") || /thought/.test(kind), loud: /sfx|sign/.test(kind), scale: has("large") ? 1.25 : has("small") ? 0.85 : 1,
        fill: colourOf(at(t, spec.fill)), back: colourOf(at(t, spec.back)), edge: colourOf(at(t, spec.outline))
      });
    }
    return out;
  }

  function over(spec, junkLines) {
    const byUrl = new Map(), byName = new Map(), without = new Map(); // (without: a picture -> why its words were not found)
    return {
      add(html, urls) {
        const found = UserRules.pageData(html, spec.script)[0];
        const list = found && (spec.items ? UserRules.jsonAt(found.data, spec.items) : found.data);
        if (!Array.isArray(list)) {
          for (const u of urls) without.set(u, "its page has no " + spec.script);
          return;
        }
        const here = new Map();
        for (const item of list) {
          const name = item && nameOf(UserRules.jsonAt(item, spec.picture));
          if (name) here.set(name, textsIn(UserRules.jsonAt(item, spec.texts), spec, junkLines));
        }
        // (a picture the data does not name has no words of its own; when it names none of them, they are named some other way now)
        const known = urls.some((u) => here.has(nameOf(u)));
        for (const u of urls) {
          if (!known) { without.set(u, "the page names its pictures another way there"); continue; }
          without.delete(u);
          byUrl.set(u, here.get(nameOf(u)) || []);
          byName.set(nameOf(u), byUrl.get(u));
        }
      },
      check(urls) {
        const fail = (why) => { throw Object.assign(new Error(why + ", so it is not kept: its bubbles would be empty"), { fatal: true }); };
        const lost = urls.find((u) => without.has(u));
        if (lost) fail("the words this site lays over the chapter's pictures were not found (" + without.get(lost) + ")");
        if (!urls.some((u) => (byUrl.get(u) || []).length)) fail("the site has no words for this chapter's pictures yet");
      },
      of: (url) => byUrl.get(url) || byName.get(nameOf(url)) || []
    };
  }

  const kept = (texts, k = 1) => texts.map((t) => {
    const n = (v) => Math.round(v * k * 10) / 10;
    return { text: t.text, x: n(t.x), y: n(t.y), w: n(t.w), h: n(t.h), ...(t.scale !== 1 ? { scale: t.scale } : {}), ...Object.fromEntries(["bold", "italic", "loud", "fill", "back", "edge"].filter((f) => t[f]).map((f) => [f, t[f]])) };
  });
  const said = (texts) => texts.map((t) => t.text).join("\n").slice(0, 1500);

  // ---------- where the words go ----------
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  const light = (c) => { const [r, g, b] = rgb(c); return 0.299 * r + 0.587 * g + 0.114 * b; };
  const colourful = (c) => { const v = rgb(c), most = Math.max(...v); return most ? (most - Math.min(...v)) / most : 0; };
  // The letters' colour and their outline's: black on white, unless the site says another colour than a plain dark one; outlined in what was behind it, where that shows it up
  function coloursOf(t) {
    if (!t.fill || (light(t.fill) < 0.3 && colourful(t.fill) < 0.35)) return { fill: "#000000", edge: t.edge || "#ffffff" };
    const l = light(t.fill);
    return { fill: t.fill, edge: t.edge || (t.back && Math.abs(light(t.back) - l) > 0.35 ? t.back : l > 0.6 ? "#000000" : "#ffffff") };
  }

  // The largest size that keeps a text in its box, as the site has it: at most a third of the box and a thirtieth of the page's width. One that would be too small to read there
  // (under 11 px where the page is 720 wide, as the library shows it; Japanese set down the page leaves a tall narrow box) is let out of it, sideways as far as the next text.
  function place(texts, w, h, measure) {
    const boxes = texts.map((t) => ({ cx: t.x + t.w / 2, cy: t.y + t.h / 2, w: t.w, h: t.h, m: 1 }));
    ComicTranslate.separateBoxes(boxes, { w, h }, 0, 3); // (two that overlap are cut back, neither is moved off its bubble)
    const least = Math.max(8, Math.round((w * 11) / 720)), smallest = Math.max(6, Math.round(least * 0.6));
    const looks = texts.map((t) => ({ bold: !!t.bold, italic: !!t.italic }));
    const scaleOf = (t) => t.scale || 1;
    const fitted = (i, width, height, max, min) => {
      const pad = (size) => size * EDGE * 2;
      const wide = (text, size) => measure(text, size, looks[i]) + (text === " " ? 0 : pad(size) / 2);
      return ComicTranslate.fitPieces(texts[i].text.toUpperCase(), (words) => ComicTranslate.fitBoxText(words, width, height, wide, min, Math.max(min, max), LEAD));
    };
    const widest = (i) => {
      const b = boxes[i];
      let room = w * 0.98;
      boxes.forEach((o, j) => { if (j !== i && Math.abs(o.cy - b.cy) < (o.h + b.h) / 2) room = Math.min(room, 2 * (Math.abs(o.cx - b.cx) - o.w / 2 - 3)); });
      return Math.max(room, b.w * FIT);
    };
    const fit = (i, cap) => {
      const b = boxes[i], bw = b.w * FIT, bh = b.h * FIT, most = Math.max(least, Math.min(cap, 64, b.h * 0.34, b.w * 0.3, w * (texts[i].loud ? 0.05 : 0.032)) * scaleOf(texts[i]));
      let got = fitted(i, bw, bh, most, least);
      if (got) return got;
      const room = widest(i);
      for (const [x, y] of [[1.2, 1], [1.4, 1.1], [1.7, 1.2]]) if ((got = fitted(i, Math.min(bw * x, room), bh * y, most, least))) return got;
      if ((got = fitted(i, Math.min(bw * 1.7, room), bh * 1.2, least, smallest))) return got;
      return tall(i, Math.min(bw * 1.7, room));
    };
    // (nothing holds it: as small as can be read, as wide as it may go, as tall as it comes. No text is left out)
    const tall = (i, room) => {
      const words = texts[i].text.toUpperCase().split(" ");
      const need = Math.max(...words.map((t) => measure(t, smallest, looks[i]) + smallest * EDGE * 2));
      return fitted(i, Math.max(need + 1, room), Infinity, smallest, smallest) || { size: smallest, lines: words };
    };
    // (a box the reader gave it: as big as goes in that box, whatever the others are)
    const own = (t) => !!(t.at && t.at.w && t.at.h);
    const fits = texts.map((t, i) => (own(t) ? fitted(i, t.at.w, t.at.h, t.at.h / LEAD, smallest) || tall(i, t.at.w) : fit(i, Infinity)));
    // (one text far bigger than the page's others, a word or two alone in a big bubble, is brought nearer to them)
    const sizes = texts.map((t, i) => (t.loud || own(t) ? 0 : fits[i].size)).filter(Boolean).sort((a, b) => a - b);
    const cap = sizes.length > 2 ? 1.3 * sizes[sizes.length >> 1] : Infinity;
    return texts.map((t, i) => {
      if (!t.loud && !own(t) && fits[i].size > cap * scaleOf(t) + 0.5) fits[i] = fit(i, cap);
      const { size, lines } = fits[i], b = t.at ? { cx: t.at.x, cy: t.at.y } : boxes[i], pad = size * EDGE * 2;
      const across = Math.max(...lines.map((l) => measure(l, size, looks[i]))) + pad, down = lines.length * size * LEAD;
      const cx = across >= w ? w / 2 : Math.max(across / 2, Math.min(w - across / 2, b.cx));
      const top = down >= h ? 0 : Math.max(0, Math.min(h - down, b.cy - down / 2));
      return { lines: lines.map((text, k) => ({ text, x: cx, y: top + size * (LEAD * (k + 0.5) + BASE) })), cx, cy: top + down / 2, across, down, size, ...looks[i], ...coloursOf(t), stroke: size * EDGE * 2 };
    });
  }

  // ---------- drawing ----------
  let fonts = null;
  const loadFonts = () => {
    const ext = typeof browser !== "undefined" && browser.runtime ? browser : typeof chrome !== "undefined" ? chrome : null;
    const at = (file) => (ext && ext.runtime && typeof ext.runtime.getURL === "function" ? ext.runtime.getURL("fonts/" + file) : "fonts/" + file); // (the library's page has its own)
    const add = async (family, weight, file) => {
      const face = new FontFace(family, "url(" + at(file) + ")", { weight });
      (typeof document !== "undefined" ? document : self).fonts.add(await face.load());
    };
    return Promise.all([add("Komika Text", "700", "komika-text-bold.ttf"), add("Comic Neue", "700", "comic-neue-700.woff2")].map((p) => p.catch(() => {}))); // (without them the computer's own fonts letter it)
  };
  const ready = () => (fonts = fonts || loadFonts());
  const fontOf = (size, look) => (look.italic ? "italic " : "") + "700 " + size + "px " + FAMILY;
  const widthBy = (x) => (text, size, look) => { x.font = fontOf(size, look); return x.measureText(text).width * (look.bold ? 1.02 : 1); };
  let ruler = null;
  const measure = (text, size, look) => (ruler = ruler || widthBy(new OffscreenCanvas(1, 1).getContext("2d")))(text, size, look);
  // How far down a page sets this font's letters from where they are drawn here, in letter sizes: by its own height above and under the line, which is not the same on both sides
  const drop = () => {
    const x = new OffscreenCanvas(1, 1).getContext("2d");
    x.font = fontOf(100, {});
    const f = x.measureText("H");
    return BASE - (f.fontBoundingBoxAscent - f.fontBoundingBoxDescent) / 200;
  };

  async function letter(bytes, type, texts) {
    await ready();
    const bitmap = await createImageBitmap(new Blob([bytes], { type }));
    try {
      const w = bitmap.width, h = bitmap.height;
      const canvas = new OffscreenCanvas(w, h), x = canvas.getContext("2d");
      x.drawImage(bitmap, 0, 0);
      x.textAlign = "center";
      x.lineJoin = "round";
      for (const p of place(texts, w, h, widthBy(x))) {
        x.font = fontOf(p.size, p);
        x.fillStyle = p.fill;
        for (const [colour, width] of [[p.edge, p.stroke + (p.bold ? p.size * 0.02 : 0)], ...(p.bold ? [[p.fill, p.size * 0.02]] : [])]) {
          x.strokeStyle = colour;
          x.lineWidth = width;
          for (const l of p.lines) x.strokeText(l.text, l.x, l.y);
        }
        for (const l of p.lines) x.fillText(l.text, l.x, l.y);
      }
      // (a WebP is at most 16383 a side: a taller strip is a JPEG)
      const blob = await canvas.convertToBlob({ type: Math.max(w, h) > 16383 ? "image/jpeg" : "image/webp", quality: 0.9 });
      return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type, w, h };
    } finally {
      bitmap.close();
    }
  }

  const api = { over, textsIn, kept, said, place, ready, measure, drop, letter, LEAD, FAMILY };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PictureWords = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
