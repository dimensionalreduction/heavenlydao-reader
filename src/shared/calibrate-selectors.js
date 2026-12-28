// Calibrate, selectors: from what was clicked to the box that is meant (the whole list, the story, the chapter's pictures) and the selector it is saved as, one that holds
// on the site's other pages.
function calibrateSelectors(cal) {
  const { q, qa, norm } = cal; // calibrate-read.js

  // ---------- selectors that hold on the site's other pages ----------
  // Class names and ids a page keeps the same from book to book (no numbers, no generated hashes, no state like "active")
  // (generated: css-1x2y3z, jsx-…, sc-bdfBwQ, a CSS module's name_3xYz1; a run of digits; a page's state)
  const stableClass = (c) =>
    c.length <= 40 &&
    !/\d{3,}|^(css|sc|jsx|svelte|emotion)-|[_-](?=[a-zA-Z0-9]*\d)[a-zA-Z0-9]{5,}$/.test(c) &&
    !/^(active|hover|show|open|selected|current|on|visible|hidden|lazy|lazyloaded|loaded|p2pcal-\w+)$/i.test(c);
  // (an id a script makes up on each load is none: React's :r0:, _r_0_, «r0», radix-, headlessui-)
  const stableId = (id) => id.length <= 40 && !/\d{2,}|[:«»]|^_r_[\da-z]*_|^(?:radix|headlessui|mantine)-/i.test(id);
  function part(el) {
    if (el.id && stableId(el.id)) return "#" + CSS.escape(el.id);
    return el.tagName.toLowerCase() + [...el.classList].filter(stableClass).slice(0, 2).map((c) => "." + CSS.escape(c)).join("");
  }
  // The shortest chain of parts, from the element up, that finds it first (the engine reads the first element a selector finds), with a name in it: a bare
  // "ul" or "img" finds something else on the next book's page
  const selectorFor = (el) => selectorsFor(el, 1)[0];
  // (`most`: how many of them, the longer chains after the shortest; last the path by position, all there is when no chain of names finds it)
  function selectorsFor(el, most) {
    const chain = [];
    const out = [];
    for (let node = el, depth = 0; node && node.nodeType === 1 && node !== document.documentElement && depth < 7 && out.length < most; depth++, node = node.parentElement) {
      chain.unshift(part(node));
      const sel = chain.join(" ");
      if (/[.#]/.test(sel) && q(document, sel) === el) out.push(sel);
      if (chain[0].startsWith("#")) break;
    }
    return out.length < most ? [...out, ...new Set([pathFromName(el), pathTo(el)].filter(Boolean))].slice(0, most) : out;
  }
  const placeOf = (node) => {
    const same = node.parentElement ? [...node.parentElement.children].filter((c) => c.tagName === node.tagName) : [];
    return node.tagName.toLowerCase() + (same.length > 1 ? ":nth-of-type(" + (same.indexOf(node) + 1) + ")" : "");
  };
  // The path by position from the nearest thing around it that has a name the page uses little (ul.manga-info-text > li:nth-of-type(2)): what changes elsewhere on
  // the page does not move it, as it does a path from the page's top
  function pathFromName(el) {
    const path = [placeOf(el)];
    for (let node = el.parentElement, depth = 0; node && node !== document.body && node !== document.documentElement && depth < 6; depth++, node = node.parentElement) {
      const name = part(node);
      const sel = name + " > " + path.join(" > ");
      if (/[.#]/.test(name) && qa(document, name).length <= 3 && q(document, sel) === el) return sel;
      path.unshift(placeOf(node));
    }
    return "";
  }
  // The path to an element by position, as the picker makes it
  function pathTo(el) {
    const path = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.body; node = node.parentElement) {
      if (node.id && stableId(node.id)) { path.unshift("#" + CSS.escape(node.id)); break; }
      path.unshift(placeOf(node));
    }
    return path.join(" > ");
  }
  // A chapter link and the links like it: the same site and the same shape of address, a part with a number in it being any number and the last part
  // anything (royalroad's /fiction/21220/<book>/chapter/301778/1-good-morning-brother: every chapter has an id of its own in its path)
  const shape = (href) => {
    try {
      const u = new URL(href);
      const parts = u.pathname.split("/").filter(Boolean);
      const names = [];
      u.searchParams.forEach((v, k) => names.push(k)); // (forEach: a Firefox content script cannot iterate them)
      return u.host + "/" + parts.map((s, i) => (i === parts.length - 1 ? "*" : /\d/.test(s) ? "#" : s)).join("/") + (names.length ? "?" + [...new Set(names)].sort().join("&") : ""); // (/go/?to=12 is not /login.php?r=1)
    } catch (e) {
      return "";
    }
  };
  // The smallest box around the link that holds at least 3 different chapters like it
  function listBoxOf(a) {
    const s = shape(a.href);
    for (let box = a.parentElement; box && box !== document.body; box = box.parentElement) {
      if (new Set([...box.querySelectorAll("a[href]")].filter((x) => shape(x.href) === s).map((x) => x.href.split("#")[0])).size >= 3) return box;
    }
    return a.parentElement || a;
  }
  // The links in a list's box. The engine takes every link the selector finds, so one that finds other links on the page too (the same classes on a box of reviews:
  // chikari.moe; of the author and the genres: asurascans.com) gets more of the names around the box, or the part of the address all its chapters have
  // (/chapter/), and only then the box's place on the page
  function listSel(box) {
    if (box.tagName === "SELECT") return selectorFor(box) + " option";
    return withoutBeside(box, listBoxSel(box));
  }
  // The links beside a chapter's in its row (danke.moe's download and MangaDex links, a group's name) are not chapters: the link that was clicked says which are, and
  // the selector is narrowed to that place in the row, or to those addresses, when it still finds every one of them
  function withoutBeside(box, sel) {
    if (!cal.clicked || !box.contains(cal.clicked)) return sel;
    const kind = shape(cal.clicked.href);
    const links = [...box.querySelectorAll("a[href]")];
    const mine = links.filter((a) => shape(a.href) === kind);
    if (mine.length < 3) return sel;
    // (a row: the biggest box around a link of the kind with no other such address in it)
    const beside = new Set();
    for (const a of mine) {
      let row = a;
      while (row.parentElement && row !== box && row.parentElement !== box && ![...row.parentElement.querySelectorAll("a[href]")].some((l) => l.href !== a.href && shape(l.href) === kind)) row = row.parentElement;
      for (const l of row.querySelectorAll("a[href]")) if (shape(l.href) !== kind) beside.add(l);
    }
    // (and elsewhere in the box, by their place only: the book's title over the list, the page numbers under it, ranobes.com)
    const others = new Set(links.filter((l) => shape(l.href) !== kind));
    if (!others.size) return sel;
    const base = sel.replace(/ a(?:\[[^\]]*\])?$/, "");
    const fits = (s, out) => { const got = new Set(qa(document, s)); return mine.every((a) => got.has(a)) && ![...out].some((a) => got.has(a)); };
    const tries = [base + " " + part(cal.clicked)];
    for (let p = cal.clicked.parentElement, up = 0; p && p !== box && up < 4; p = p.parentElement, up++) tries.push(base + " " + part(p) + " a", base + " " + part(p) + " > a");
    const placed = tries.find((s) => s !== sel && fits(s, others));
    if (placed || !beside.size) return placed || sel;
    for (const word of new URL(cal.clicked.href).pathname.split("/").slice(1, -1)) if (/^[a-z][a-z-]{1,20}$/i.test(word)) tries.push(base + " a[href*=\"/" + word + "/\"]");
    return tries.find((s) => s !== sel && fits(s, beside)) || sel;
  }
  function listBoxSel(box) {
    const links = [...box.querySelectorAll("a[href]")];
    const count = new Map();
    for (const a of links) count.set(shape(a.href), (count.get(shape(a.href)) || 0) + 1);
    const kind = [...count].sort((x, y) => y[1] - x[1]).map((x) => x[0])[0]; // (the address the box's chapters have)
    const inside = new Set(links);
    const strays = (sel) => qa(document, sel).filter((a) => a.getAttribute("href") && !inside.has(a) && shape(a.href) !== kind).length;
    const plain = selectorFor(box) + " a";
    if (!links.length || !strays(plain)) return plain;
    const chain = [];
    for (let node = box, depth = 0; node && node !== document.body && depth < 9; depth++, node = node.parentElement) {
      chain.unshift(part(node));
      const sel = chain.join(" ");
      if (/[.#]/.test(sel) && q(document, sel) === box && !strays(sel + " a")) return sel + " a";
    }
    const chapters = links.filter((a) => shape(a.href) === kind).map((a) => new URL(a.href).pathname.split("/").slice(1, -1));
    for (const word of chapters[0] || []) {
      if (!/^[a-z][a-z-]{1,20}$/i.test(word) || !chapters.every((c) => c.includes(word))) continue;
      const sel = plain + "[href*=\"/" + word + "/\"]";
      if (!strays(sel) && qa(document, sel).length >= chapters.length) return sel;
    }
    const at = pathTo(box) + " a";
    return strays(at) < strays(plain) ? at : plain;
  }
  // ---------- a book that is one chapter ----------
  // The links to this page's own pages: its address with a number after it (nhentai.net/g/<id>/ -> /g/<id>/1/ ...), 1, 2, 3... (2 at least), a picture in each
  function ownPageLinks() {
    const root = location.pathname.replace(/\/+$/, "") + "/";
    const numbered = [];
    for (const a of document.querySelectorAll("a[href]")) {
      if (a.origin !== location.origin || !a.pathname.startsWith(root) || !a.querySelector("img, picture")) continue;
      const m = /^(\d{1,4})\/?$/.exec(a.pathname.slice(root.length));
      if (m) numbered.push({ a, n: Number(m[1]) });
    }
    const have = new Set(numbered.map((x) => x.n));
    let count = 0;
    while (have.has(count + 1)) count++;
    return count >= 2 ? numbered.filter((x) => x.n >= 1 && x.n <= count) : [];
  }
  // The deepest box with a link to each of them (a cover may link to page 1 again, outside it)
  function ownPagesBox() {
    const links = ownPageLinks();
    if (!links.length) return null;
    const all = new Set(links.map((x) => x.n)).size;
    let box = links[links.length - 1].a.parentElement;
    while (box && box !== document.body && new Set(links.filter((x) => box.contains(x.a)).map((x) => x.n)).size < all) box = box.parentElement;
    return box && box !== document.body ? box : null;
  }
  // From one link clicked: the box of all the pages' links (this page's own, or 3 or more with a picture like it), else that link alone (one that opens the chapter)
  function onePagesFrom(a) {
    if (ownPageLinks().some((x) => x.a === a)) {
      const box = ownPagesBox();
      if (box) return box;
    }
    if (!a.querySelector("img, picture")) return a;
    const box = listBoxOf(a);
    const s = shape(a.href);
    return new Set([...box.querySelectorAll("a[href]")].filter((x) => shape(x.href) === s && x.querySelector("img, picture")).map((x) => x.href.split("#")[0])).size >= 3 ? box : a;
  }
  // The links in the box; when it holds others too (a "More" under the pages), those with the class the pages' links share. One link: found by itself.
  function onePagesSel(box) {
    if (box.tagName === "A") {
      const sel = selectorFor(box);
      return new Set(qa(document, sel).map((a) => a.href)).size === 1 ? sel : pathTo(box);
    }
    const base = selectorFor(box);
    const links = [...box.querySelectorAll("a[href]")];
    const pages = links.filter((a) => a.querySelector("img, picture"));
    if (!pages.length || pages.length === links.length) return base + " a[href]";
    const others = links.filter((a) => !pages.includes(a));
    const shared = [...pages[0].classList].filter((c) => stableClass(c) && pages.every((a) => a.classList.contains(c)) && !others.some((a) => a.classList.contains(c)));
    return base + " a[href]" + (shared.length ? "." + CSS.escape(shared[0]) : "");
  }
  // A story with no <p> and no <br> in it (novelnice.com): lines of plain text in one box, with an empty line between them or kept apart by its style, or a box for
  // each line. The nearest such box around what was clicked, or the one around it that has a name
  function plainStoryOf(el) {
    const own = (b) => [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join("");
    const isStory = (b) => {
      const words = own(b), all = norm(b.textContent).length;
      if (norm(words).length >= 1500) return true;
      if (norm(words).length >= 200 && words.split(/^(?:pre|break)/.test(getComputedStyle(b).whiteSpace) ? /\n/ : /\n\s*\n/).filter((l) => norm(l).length > 1).length >= 3) return true;
      const lines = [...b.children].filter((c) => c.tagName === "DIV" && norm(c.textContent) && !c.querySelector("div, p, ul, ol, table, button, input, h1, h2, h3"));
      const of = (es) => es.reduce((n, e) => n + norm(e.textContent).length, 0);
      return lines.length >= 3 && of(lines) >= Math.max(200, all * 0.7) && of([...b.querySelectorAll("a")]) < all * 0.2;
    };
    let box = el;
    while (box && box !== document.body && !isStory(box)) box = box.parentElement;
    if (!box || box === document.body) return null;
    while (!/[.#]/.test(part(box)) && box.parentElement && box.parentElement !== document.body && norm(box.parentElement.textContent).length <= norm(box.textContent).length * 1.05) box = box.parentElement;
    return box;
  }
  // The story's box from one paragraph clicked: the nearest box around it with several paragraphs (or lines broken with <br>)
  function textBoxOf(el) {
    const many = (b) => b.querySelectorAll("p").length >= 3 || b.querySelectorAll("br").length >= 3;
    let box = el;
    while (box.parentElement && box.parentElement !== document.body && !many(box)) box = box.parentElement;
    // (none of either in the story: the box found so is the page's, with its menus and its footer in it)
    const plain = plainStoryOf(el);
    if (plain && plain !== box && box.contains(plain) && norm(plain.textContent).length >= Math.min(1500, norm(box.textContent).length * 0.5)) box = plain;
    // (a story in one <p>, its lines broken with <br>: the box around it, when that holds little else; the next chapter may be in several)
    while (/^(P|SPAN|FONT)$/.test(box.tagName) && box.parentElement && box.parentElement !== document.body && norm(box.parentElement.textContent).length <= norm(box.textContent).length * 1.2) box = box.parentElement;
    // (a story cut into several boxes, with an ad between them: novelbuddy.me. The box of them all, when others beside this one are made like it and hold paragraphs)
    const madeAs = (e) => e.tagName + " " + [...e.classList].filter((c) => !/^p2pcal-/.test(c)).sort().join(" ");
    const NOT_STORY = /comment|review|related|recommend|synopsis|footer|sidebar|disqus/i;
    const story = (e) => !NOT_STORY.test((e.getAttribute("class") || "") + " " + e.id) && (e.querySelector("p") || many(e)) && norm(e.textContent).length >= 200
      && [...e.querySelectorAll("a")].reduce((n, l) => n + norm(l.textContent).length, 0) < norm(e.textContent).length * 0.2;
    for (let child = box, up = 0; up < 3 && child.parentElement && child.parentElement !== document.body; up++, child = child.parentElement) {
      if ([...child.parentElement.children].some((e) => e !== child && madeAs(e) === madeAs(child) && story(e))) box = child.parentElement;
    }
    return box;
  }
  // ---------- a comic's pictures ----------
  // A picture clicked (or under what was clicked: a reader's transparent layer over it)
  function pictureUnder(t, x, y) {
    if (t && /^(IMG|CANVAS)$/.test(t.tagName)) return t;
    if (!t) return null;
    const under = document.elementsFromPoint(x, y).find((e) => /^(IMG|CANVAS)$/.test(e.tagName)) || null;
    // (a box with words in it, as a paragraph with a picture somewhere: a picture only when it is what the pointer is on, and no words are)
    if (norm(t.textContent).length > 40) return under && under.getBoundingClientRect().width >= 200 && !wordsAt(t, x, y) ? under : null;
    return under || t.querySelector("img") || null;
  }
  // Whether a line of an element's words is under the pointer (not only the space between them)
  function wordsAt(t, x, y) {
    const walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walk.nextNode(), i = 0; n && i < 3000; n = walk.nextNode(), i++) {
      if (!n.nodeValue.trim()) continue;
      range.selectNodeContents(n);
      if ([...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) return true;
    }
    return false;
  }
  // An <img>'s address as the engine reads it (lazy-load attributes first), and the folder it is in on its server
  const addressOf = (img) => ImageChapter.imgUrl(img, location.href) || (/^https:/.test(img.currentSrc || "") ? img.currentSrc : "");
  const folderOf = (img) => {
    const a = addressOf(img);
    if (!a) return "";
    const u = new URL(a);
    return u.host + u.pathname.replace(/[^/]*$/, "");
  };
  // The chapter's pictures: those from the clicked one's folder (its pages; not the site's logo, a banner, the covers in a sidebar), and the smallest box
  // that holds them all; a picture alone in its folder, the nearest box with big pictures in it
  function pictureBoxOf(img) {
    const key = folderOf(img);
    // (not one kept out of sight, loaded ahead: danke.moe's next page, in a layer nearly see-through)
    const inSight = (i) => {
      for (let e = i.parentElement; e && e !== document.body; e = e.parentElement) if (Number(getComputedStyle(e).opacity) < 0.02) return false;
      return true;
    };
    const group = key ? [...document.images].filter((i) => folderOf(i) === key && (i === img || inSight(i))) : [];
    const big = (i) => i.getBoundingClientRect().width >= 200 || i.naturalWidth >= 400;
    let box = img.parentElement;
    if (group.length >= 2) while (box && box !== document.body && !group.every((i) => box.contains(i))) box = box.parentElement;
    else while (box && box !== document.body && [...box.querySelectorAll("img")].filter(big).length < 2) box = box.parentElement;
    return !box || box === document.body ? img.parentElement || img : box;
  }
  // The box's pictures; when it holds others too (an ad between the pages), only those with the class the chapter's pictures share
  function picturesSel(box) {
    if (box.tagName === "IMG") return selectorFor(box);
    const base = selectorFor(box);
    const imgs = [...box.querySelectorAll("img")];
    const count = new Map();
    for (const i of imgs) count.set(folderOf(i), (count.get(folderOf(i)) || 0) + 1);
    const main = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!main || main[1] === imgs.length) return base + " img";
    const pages = imgs.filter((i) => folderOf(i) === main[0]);
    const others = imgs.filter((i) => folderOf(i) !== main[0]);
    const shared = [...pages[0].classList].filter((c) => stableClass(c) && pages.every((i) => i.classList.contains(c)) && !others.some((i) => i.classList.contains(c)));
    return base + " img" + (shared.length ? "." + CSS.escape(shared[0]) : "");
  }

  // the selector a pick is saved as (a link: its own name, when the first link it finds goes where this one does: a page with the same next link at its top
  // and at its foot)
  const linkSel = (a) => {
    const own = a.tagName === "A" ? part(a) : "";
    const first = own && /[.#]/.test(own) ? q(document, own) : null;
    return first && first.href === a.href ? own : selectorFor(a);
  };

  Object.assign(cal, {
    stableClass, stableId, part, selectorFor, selectorsFor, pathTo, shape, listBoxOf, listSel, ownPagesBox, onePagesFrom, onePagesSel, textBoxOf,
    pictureUnder, addressOf, folderOf, pictureBoxOf, picturesSel, linkSel
  });
}
