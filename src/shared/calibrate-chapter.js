// Calibrate, a chapter: its pictures as they load, scroll or turn, the pages it goes on over, and the link to the next one.
function calibrateChapter(cal) {
  const { state, host } = cal;
  const { q, linkIn, bare, pageOf, STATUS, download, boxIn } = cal; // calibrate-read.js
  const { stableId, selectorFor, part, pathTo } = cal; // calibrate-selectors.js

  // A few of the pictures, loaded as the page loads its own (its Referer): how many load, and the size of the tallest for its width (a chapter's first
  // picture is often the site's own banner, wide and short, before the long strips of a manhwa)
  function loadCheck(urls) {
    const pick = [...new Set([urls[0], urls[Math.floor(urls.length / 2)], urls[urls.length - 1]])];
    return Promise.all(pick.map((u) => new Promise((ok) => {
      const img = new Image();
      const done = (good) => {
        clearTimeout(timer);
        ok({ u, good, w: img.naturalWidth, h: img.naturalHeight });
      };
      const timer = setTimeout(() => done(false), 15000);
      img.onload = () => done(img.naturalWidth > 0);
      img.onerror = () => done(false);
      img.src = u;
    }))).then((all) => {
      const good = all.filter((x) => x.good);
      return { ok: good.length, of: all.length, urls: pick, size: good.sort((x, y) => y.h / y.w - x.h / x.w)[0] || null };
    });
  }
  // A chapter's pictures in a download, the way the rule will find them: its <img>s, else the list in its script, else the page's own data
  function picturesIn(d) {
    let urls = state.picks.images ? ImageChapter.urlsOf(d.doc, state.picks.images, d.url) : [];
    const listed = state.scriptPictures ? UserRules.picturesInScript(d.html, state.scriptPictures, d.url) : [];
    if (listed.length > urls.length) urls = listed;
    if (d.pictures && d.pictures.length > urls.length) urls = d.pictures; // (its tab scrolled through)
    if (!urls.length) urls = ImageChapter.urlsFromProps(d.doc, d.url);
    return urls;
  }
  // Does the page show more pictures as it is scrolled (comix.li, mangafire.to: a few at a time)? A few windows down, and back. -> the pictures seen on the way
  async function moreAsScrolled(sel) {
    const first = q(document, sel);
    let box = first && first.parentElement;
    while (box && box !== document.body && box !== document.documentElement && !(box.scrollHeight > box.clientHeight + 200 && /auto|scroll|overlay/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const on = !box || box === document.body || box === document.documentElement ? document.scrollingElement || document.documentElement : box;
    const was = on.scrollTop;
    const urls = new Set(ImageChapter.urlsOf(document, sel, location.href));
    const had = urls.size;
    // (from the top: a reader that remembers the place opens a chapter at its end)
    for (let i = 0; i <= 24 && urls.size < had + 3; i++) {
      on.scrollTop = i * innerHeight * 0.9;
      await new Promise((r) => setTimeout(r, 180));
      for (const u of ImageChapter.urlsOf(document, sel, location.href)) urls.add(u);
    }
    on.scrollTop = was;
    return [...urls];
  }

  // ... or that come as the page is turned: a reader that shows one or two at a time (danke.moe): a few turns with the arrow keys, and back again.
  // -> { key, urls } or null
  async function moreAsTurned(sel) {
    const first = ImageChapter.urlsOf(document, sel, location.href);
    const press = (key) => {
      const code = key === "ArrowRight" ? 39 : 37;
      for (const type of ["keydown", "keyup"]) (document.activeElement || document.body).dispatchEvent(new KeyboardEvent(type, { key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true }));
    };
    for (const [key, back] of [["ArrowRight", "ArrowLeft"], ["ArrowLeft", "ArrowRight"]]) {
      const urls = new Set(first);
      const seen = new Set([location.href]);
      let turns = 0;
      while (turns < 4 && urls.size < first.length + 2) {
        press(key);
        turns++;
        for (let i = 0, had = urls.size; i < 6 && urls.size === had; i++) {
          await new Promise((r) => setTimeout(r, 150));
          for (const u of ImageChapter.urlsOf(document, sel, location.href)) urls.add(u);
        }
        seen.add(location.href);
      }
      if (urls.size === first.length && seen.size === 1) continue;
      for (let i = 0; i < turns; i++) {
        press(back);
        await new Promise((r) => setTimeout(r, 120));
      }
      if (urls.size > first.length) return { key, urls: [...urls] };
    }
    return null;
  }
  // ---------- a chapter over more pages ----------
  // A chapter's pages as the rule reads them (parts): from its first page, while the next link's address is the first one's with a page number put in
  // (RawSources.partOf); then the pages the chapter list does not have, when they lead to the list's next chapter and the list numbers the two one after
  // the other (a site that names each page anew: /novel/3434 -> /novel/9xk2; p2p-host.js unlistedPages). -> { pages: [downloads], next, note, check }
  const nextIn = (d, sel) => (sel && linkIn(d.doc, sel, d.url)) || RawSources.nextChapter(d.doc, d.url) || "";
  function listAfter(url) {
    const list = (state.list || []).map(bare);
    const i = list.indexOf(bare(url));
    if (i < 0 || i + 1 >= list.length) return null;
    const nums = state.listNums || [];
    const a = nums[i] === undefined ? null : nums[i], b = nums[i + 1] === undefined ? null : nums[i + 1];
    const gap = a !== null && b !== null && b > a + 1; // (the list skips a number: a page it lacks is this chapter's only when its heading says so)
    if (!gap && !(a === null && b === null) && !(a !== null && b !== null && b > a)) return null;
    // (how the list says its numbers: a heading says one only that way, RawSources.numberForm; none known for a calibration started before it was kept)
    const forms = state.listForms ? new Set(state.listForms.slice(i, i + 2).filter((x) => x !== null && x !== undefined)) : null;
    return { after: state.list[i + 1], has: (u) => list.includes(bare(u)), a, gap, forms };
  }
  // a page's chapter number, as its heading says it
  const headingNumber = (doc, forms) => {
    const h = RawSources.headingNumber(doc, forms);
    return h ? h.n : null;
  };
  async function chapterPages(first, sel) {
    const pages = [];
    let url = first.split("#")[0];
    for (let n = 0; n < 12; n++) {
      const d = await pageOf(url, "text");
      if (!d.doc) return { pages, next: "", note: d.check ? STATUS.check : d.error, check: !!d.check };
      pages.push(d);
      const link = nextIn(d, sel);
      if (link && link !== url && RawSources.partOf(first, link)) {
        url = link;
        continue;
      }
      const list = link ? listAfter(first) : null;
      if (list && !list.has(link)) {
        const more = [];
        let at = link;
        for (let k = 0; k < 3 && at && !list.has(at); k++) {
          const m = await pageOf(at, "text");
          if (!m.doc) break;
          if (list.gap && headingNumber(m.doc, list.forms) !== list.a) break;
          more.push(m);
          const after = nextIn(m, sel);
          if (after && bare(after) === bare(list.after)) return { pages: [...pages, ...more], next: after };
          at = after;
        }
        if (list.gap && more.length) return { pages: [...pages, ...more], next: at }; // (each said it is this chapter)
      }
      return { pages, next: link };
    }
    return { pages, next: "" };
  }
  // The next link picked: the chapter's pages it leads to, then the chapter after them. -> { pages, next, note } (pages: how many)
  async function followParts(sel) {
    const c = await chapterPages(location.href, sel);
    return { pages: c.pages.length, next: c.next, note: c.note };
  }
  // A link that leads to more of this chapter: by its address, or as a page the chapter list does not have
  const partsAhead = (link) => RawSources.partOf(location.href, link) || (!!listAfter(location.href) && !listAfter(location.href).has(link));

  // ---------- the next link, on the chapter after this one ----------
  // Chapter 1's page has no link back, so what finds its next link by name can find the link back on every page after it (royalroad.com: both are
  // a.btn.btn-primary, the one before first). Tried on the next chapter as downloaded: "back" when it leads to this one again, "ok" when it leads on.
  async function nextOn(sel, nextHref) {
    const d = await pageOf(nextHref, "text");
    if (!d.doc) return "";
    const after = sel ? linkIn(d.doc, sel, d.url) : RawSources.nextChapter(d.doc, d.url) || "";
    return !after || bare(after) === bare(nextHref) ? "" : bare(after) === bare(location.href) ? "back" : "ok";
  }
  // Other ways to say the same link: what it says of itself, its place at the end of the row it is in, its place in the page
  function nextSelectors(a) {
    const out = [];
    if (/(^|\s)next(\s|$)/i.test(a.getAttribute("rel") || "")) out.push('a[rel~="next"]');
    for (const k of ["title", "aria-label"]) if (/\bnext\b/i.test(a.getAttribute(k) || "")) out.push("a[" + k + '*="next" i]');
    if (a.id && stableId(a.id)) out.push("#" + CSS.escape(a.id));
    for (let node = a, tail = "", up = 0; up < 4 && node.parentElement && node.parentElement !== document.body; up++, node = node.parentElement) {
      if (node.parentElement.children.length > 1 && node === node.parentElement.lastElementChild) out.push(selectorFor(node.parentElement) + " > :last-child" + tail);
      tail = tail || (node === a ? " " + part(a) : "");
    }
    out.push(pathTo(a));
    return out.filter((s) => { const e = q(document, s); return e && (e.closest("a") || e.querySelector("a") || {}).href === a.href; });
  }
  // The selector to keep for the next link: the one it was picked by, else another that leads on there; "" when the engine finds the link with no rule
  async function nextThatHolds(a, sel, nextHref) {
    if ((await nextOn(sel, nextHref)) !== "back") return { sel, ok: true };
    for (const s of nextSelectors(a)) if ((await nextOn(s, nextHref)) === "ok") return { sel: s, ok: true };
    const plain = RawSources.nextChapter(document, location.href);
    if (plain && bare(plain) === bare(nextHref) && (await nextOn("", nextHref)) === "ok") return { sel: "", ok: true };
    return { sel, ok: false };
  }

  // A chapter as the rule will read it: its text, or its pictures, over all its pages (with parts). -> { chars, pictures, pages, check }
  async function chapterRead(first) {
    if (state.dataText) {
      const rule = UserRules.toRule({ host, json: state.dataText }, null);
      const url = rule.textUrl(first);
      const d = url ? await download(url) : {};
      const got = d.html ? await rule.fromHtml(d.html, d.url) : null;
      return { chars: got ? got.text.length : 0, pictures: got && got.urls ? got.urls.length : 0, pages: 1, check: !!d.check };
    }
    const c = state.parts ? await chapterPages(first, state.picks.next) : await pageOf(first, "text").then((d) => ({ pages: d.doc ? [d] : [], check: !!d.check, note: d.error }));
    let chars = 0;
    const pictures = new Set();
    for (const d of c.pages) {
      if (state.pictures) for (const u of picturesIn(d)) pictures.add(u);
      else chars += boxIn(d.doc, state.picks.text).chars;
    }
    return { chars, pictures: pictures.size, pages: c.pages.length, check: !c.pages.length && !!c.check, note: c.pages.length ? "" : c.note || "" };
  }

  Object.assign(cal, { loadCheck, picturesIn, moreAsScrolled, moreAsTurned, followParts, partsAhead, nextThatHolds, chapterRead });
}
