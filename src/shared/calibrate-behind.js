// Calibrate, behind the page: a list, a text or pictures that are not in the page as downloaded, found in what the page's script asked its site for (book-detect.js's finders).
function calibrateBehind(cal) {
  const { ext, host, state } = cal;
  const { download, listIn, norm, inPage, qa, hrefOf, bare } = cal; // calibrate-read.js
  const { orderNow } = cal; // calibrate-list.js

  // ---------- a list or a text the page's script fetches ----------
  // Not in the page as downloaded: looked for in what the page's own script asked the site for (book-detect.js's finders, put in this page when first needed): the
  // list as data (toc.json) or as a page of its own (toc.listUrl, asked with a POST or not), a chapter's text as data (json). Each comes back only when the rule
  // made of it reads it again from this page's address.
  async function finders() {
    if (!window.__p2preadDetect) await ext.runtime.sendMessage({ type: "calibrate:parts" }).catch(() => {});
    if (window.__p2preadDetect) window.__p2preadDetect.again(); // (a tab opened since asked for more)
    return window.__p2preadDetect || null;
  }
  // The same links in the page as downloaded, in other markup than the page's script made of them (wuxia.click's list, <ol class="relative"> on screen only)
  async function listAsSent(live) {
    const d = await download(location.href);
    const f = d.doc && live.length >= 3 ? await finders() : null;
    const sel = f ? f.selectorOfLinks(d.doc, d.url, new Set(live.map((c) => c.href))) : "";
    return sel ? { sel, down: listIn(d.doc, sel, d.url) } : null;
  }
  const dataIn = (d, source) => UserRules.dataChapters(d.html, d.url, source.json, source.listUrl ? source.listUrl.to : "", host).map((c) => ({ title: norm(c.title), href: c.url, ...(c.by ? { by: c.by } : {}) }));
  const chaptersOn = (d) => (inPage() ? dataIn(d, state.source) : listIn(d.doc, state.picks.list, d.url));
  async function listInPage(sel, f) {
    const d = await download(location.href);
    if (!d.html) return null;
    const entries = qa(document, sel).map((a) => ({ url: hrefOf(a, location.href), text: UserRules.nameIn(a) })).filter((e) => /^https?:/.test(e.url));
    let best = null;
    for (const { name, data } of UserRules.pageData(d.html)) {
      const got = f.listFromData(data, d.url, entries, location.href, name);
      if (got && (!best || got.pairs > best.pairs)) best = got;
    }
    if (!best) return null;
    const source = { json: best.json, listUrl: best.listUrl || null, reverse: !!best.reverse };
    const down = dataIn(d, source), have = new Set(down.map((c) => c.href));
    return entries.filter((e) => have.has(e.url)).length >= entries.length * 0.9 ? { down, total: best.count > down.length ? best.count : 0, note: "Found in the page's data", source } : null;
  }
  async function listBehind(sel) {
    const f = await finders();
    if (!f) return null;
    const here = await listInPage(sel, f).catch(() => null);
    if (here) return here;
    const got = await f.listFromLoaded(sel).catch(() => null);
    if (got && got.dataList) {
      const d = got.dataList;
      return { down: got.chapters.map((c) => ({ title: norm(c.title), href: c.url, ...(c.by ? { by: c.by } : {}) })), total: got.parts > 1 ? d.count || 0 : 0, note: "Found in the site's data", source: { json: d.json, listUrl: d.listUrl, reverse: !!d.reverse } };
    }
    const asked = await f.listFromAsked(sel).catch(() => null);
    if (asked) return { down: asked.entries, note: "Found in what the page asks the site for", source: { list: asked.found.chapterList, listUrl: asked.tried.listUrl, post: !!asked.tried.post, titleDrop: asked.tried.titleDrop || "", reverse: asked.order === "desc" } };
    return got && got.partial ? { note: "The site's data has " + got.partial.shown + (got.partial.count ? " of " + got.partial.count : "") + " chapters" } : null;
  }
  // The chapters beside this one in the list: [the next one, the one before it] ("" for none)
  function besides() {
    const list = state.list || [];
    const i = list.findIndex((u) => bare(u) === bare(location.href));
    const sides = i < 0 ? [] : orderNow() === "desc" ? [list[i - 1], list[i + 1]] : [list[i + 1], list[i - 1]];
    return [sides[0] || "", sides[1] || ""];
  }
  async function textBehind(sent, said) {
    const f = await finders();
    if (!f) return null;
    const [next, prev] = besides();
    const got = (await f.textFromLoaded(sent, next, prev).catch(() => null)) || (await f.textFromPages(said, next, prev).catch(() => null));
    return got && { chars: got.length, data: got.dataText, next };
  }
  async function picturesBehind(shown) {
    const f = await finders();
    if (!f) return null;
    const [next, prev] = besides();
    const got = await f.picturesFromLoaded(shown, next, prev).catch(() => null);
    return got && { down: got.urls, data: got.data, next };
  }
  // The whole list from the site's data or what the page asks for, when that has more than the page shows; or null
  async function wholeList(sel) {
    const got = await listBehind(sel).catch(() => null);
    return got && got.source && (inPage(got.source) ? got.down.length : got.total || got.down.length) > (state.list || []).length ? got : null;
  }

  Object.assign(cal, { finders, listAsSent, chaptersOn, listBehind, textBehind, picturesBehind, wholeList });
}
