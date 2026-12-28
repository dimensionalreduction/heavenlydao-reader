// How to read the original text of a chapter, and where a novel's chapters are listed, for each source site. Used by p2p-host.js (in an
// extension page that can fetch from these sites with the person's own cookies, so their Cloudflare checks are already passed), by the
// in-page translator (content.js) and by the "New chapters" watcher.
//
// THIS FILE IS THE ENGINE. The sites are data, one small description per site like WebToEpub's one parser per site, in sources/:
//   sources/_generated.js   every site WebToEpub has a parser for, extracted from its parsers by tools/gen-sources.js (do not edit by hand)
//   sources/<site>.js       a site that needed more than a selector (or that was checked by hand); these win over the generated ones
// The build (extension/build.js) joins this file and all of sources/ into the single raw-sources.js the extension loads, and gives the
// extension permission to read every site listed there. To add a site, add a file: see sources/README.md.
//
// A rule is facts about one site (WebToEpub: https://github.com/dteviot/WebToEpub, GPL-3.0; only the CSS selectors, encodings and page
// layouts are reused, not its code):
//   selector  the element that holds the chapter text (a CSS selector; a list means "the first of these found")
//   junk      elements inside it that are not story (ads, titles, notices); a CSS selector list
//   charset   only when the site does not say what its pages are encoded in (69shuba, for one, serves GBK without saying so)
//   clean     extra clean-up that a selector cannot express: clean(box)
//   next      the address of the next page of the SAME chapter, for sites that split a chapter into parts (null at the last part)
//   toc       where the site lists a novel's chapters:
//               list     the chapters on the list page: a CSS selector for the links, or list(doc, base) -> [{ title, url }]
//               pages    the list runs over several pages: where the others are named, { options: "<selector>", attr: "data-url" } (elements whose
//                        attribute holds each page's address, a page selector) or { links: "<selector>" } (the links to them), or pages(doc, base) -> [url]
//               boxes    instead of list: a CSS selector for the elements that hold the links; `pick` says which one ("first", "last" or an
//                        index) and the links are the ones under it (a page with several lists, or a list inside the content box)
//                        or { button: "<selector>" } with `shown`: the buttons of a bar with no addresses, the next one pressed in the list's tab
//               shown    true: the list is read from its page as a tab of the site shows it (BookVisit.shown), for a list the page's script gets in a way only the page can
//               once     true: a chapter is in the list once for each group that uploads it: one of each is kept (oneOfEach), of the group with the most chapters when
//                        `by` says whose each is: a CSS selector for the group's name in the chapter's row
//               reverse  the list is newest first (true), so it is turned round
//               url      url(address) -> the list page, from any address of the novel (a chapter's, or its book page). Without it the
//                        page is found from a chapter's own link to it ("目录", "Table of Contents"...), see tocLinkOf
//   book      where a book's page says what the book is: { title, author, description, cover, genre }, each a CSS selector (WebToEpub's extractTitle,
//             extractAuthor, ...); titleDrop: elements inside the title to leave out of it. Used by the script that records a book when its page is open (book-capture.js).
//   fromHtml  fromHtml(html, url) -> Promise<{ text, next? } | null>, for a site whose chapter text is not in the page's elements (it is encrypted
//             or built by a script): it gets the page's HTML before scripts are removed, and gives the text itself. `selector` is then unused.
//   textUrl   textUrl(address) -> where a chapter's text is fetched from instead of its page (the site's data, for a site whose pages a script fills in);
//             fromHtml then reads that response (a rule the person made from the site's data: user-rules.js)
//   toc.parse parse(text, listUrl) -> [{ title, url }]: for a list that is JSON, not a page (with toc.url giving where it is)
//   parser    the WebToEpub parser class the rule was made from (the generator adds it), so a file of rules for one family of sites can find them
//             all: hostsOf("NovelfullParser")
//   toc.gap   milliseconds between requests for the list pages (default 1000); a site that answers 429 gets longer, and is waited for
//   toc.list, toc.pages as functions also get the page's raw text as a last argument: list(doc, base, html), pages(doc, base, html). The page's
//             scripts are removed before it is parsed, so a list that a script holds as data (ranobes.top's window.__DATA__) is read from `html`.
//   shown     the chapters are read from their pages as a tab of the site shows them (BookVisit.shown), what is looked for on them: { images, scroll: true, each }. scroll: the
//             pictures come on the page as it is scrolled. each: a CSS selector for the boxes that are there from the start, one for each picture: a chapter is read whole, or
//             not at all, and one opened in the person's own tab is known to have more pictures than it shows yet (comic-host.js)
//   openPictures  true: the pictures' servers let anyone read them and refuse a request that says it comes from the site: they are asked for without a Referer, without
//             cookies, and without the browser being asked to allow each server (comix.li: over 50 for one chapter)
//   nav       { next, prev }: CSS selectors of the links to the next and the previous chapter on a chapter's page (rules the person added; the usual places are
//             tried when it finds nothing, or when a site has no nav)
//   user      (set by user-rules.js) the rule was added by the person, not built in
//   from      where the rule came from (a WebToEpub parser's file name), for whoever has to fix it
//
// Not here, on purpose: fanqienovel.com draws its text with a scrambled font (the HTML is gibberish), and tadu.com, qimao.com and
// book.qq.com build their pages with JavaScript and need a login, so a plain fetch cannot read a chapter from them.
(function (root) {
  const JUNK = "script, style, ins, iframe";
  const chapterId = (url) => (/\/(\d+)(?:_\d+)?\.html/.exec(url) || [])[1] || null;
  const absolute = (href, base) => {
    try {
      return new URL(href, base).href;
    } catch (e) {
      return null;
    }
  };
  // A rule can name one address for a chapter whatever the page says (rule.canonical(url): a book's address with a changing end left out), so the chapter keeps
  // the same key when the site changes it; the site sends the short form on to the right page.
  const canon = (rule, url) => (rule && typeof rule.canonical === "function" ? rule.canonical(url) : url);
  // An Astro page keeps what its components show in the props of its <astro-island> elements, every value wrapped as [0, value] (a plain value) or [1, list]
  // (asurascans.com). astroProps(doc, name): the props of the island whose component's file name has `name` in it, unwrapped; null when there is none.
  function unwrapAstro(v) {
    if (Array.isArray(v)) {
      if (!v.length) return null;
      if (v.length === 2 && Number.isInteger(v[0])) return unwrapAstro(v[1]);
      if (v.length === 1 && Number.isInteger(v[0])) return null;
      return v.map(unwrapAstro);
    }
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unwrapAstro(x)]));
    return v;
  }
  function astroProps(doc, name) {
    let islands = [];
    try {
      islands = [...doc.querySelectorAll("astro-island")];
    } catch (e) {
      return null;
    }
    for (const island of islands) {
      if (!String(island.getAttribute("component-url") || "").includes(name)) continue;
      try {
        return unwrapAstro(JSON.parse(island.getAttribute("props")));
      } catch (e) {
        return null;
      }
    }
    return null;
  }
  // The link to a further part of this chapter, never to the next chapter.
  const samePart = (href, url) => {
    const next = absolute(href, url);
    return next && next !== url && chapterId(next) && chapterId(next) === chapterId(url) ? next : null;
  };

  // [{ title, url }] for the links under `selector`, absolute, in page order, each address once.
  // A page (or an element of one) with its <template> elements opened where they are, a copy: what a page's script copies out of a template (novelping.com's
  // /ajax/chapter-archive holds every chapter's row in one, and the page's script lays them out) is where a selector does not look. null when it has none.
  function templatesOpened(root) {
    if (!root || !root.querySelector || !root.querySelector("template")) return null;
    const copy = root.cloneNode(true);
    for (let round = 0; round < 3; round++) {
      const all = [...copy.querySelectorAll("template")];
      if (!all.length) break;
      for (const t of all) t.replaceWith(t.content);
    }
    return copy;
  }
  // The elements a selector finds; in a page's templates when it finds none outside them (templatesOpened).
  function selectAll(root, selector) {
    const found = [...root.querySelectorAll(selector)];
    if (found.length) return found;
    const opened = templatesOpened(root);
    return opened ? [...opened.querySelectorAll(selector)] : found;
  }

  // A link's text, with a space where one block in it ends and the next begins (user-rules.js has the same for its own lists): novelnice.com's <a><p>Chapter 1</p><p>Crimson</p></a> is "Chapter 1 Crimson", where
  // its textContent is "Chapter 1Crimson". So too between two boxes side by side (toonkotsu.com's <span>Ch. 328</span><span>God</span>). What the page hides in it
  // (weebcentral.com's "Last Read") and its <time> are not of the name.
  function linkText(el) {
    const plain = (n) => String((n && n.textContent) || "").replace(/\s+/g, " ").trim();
    if (!el || !el.childNodes || !el.querySelector || !el.querySelector("*")) return plain(el) || saidOfLink(el);
    // (nor words only a screen reader says, sr-only: "Read <the book's name>" before every chapter's, manganato.gg)
    const notName = (c) => /^(?:TIME|SVG|STYLE|SCRIPT|TEMPLATE)$/i.test(c.tagName) || !!(c.getAttribute && (c.getAttribute("hidden") !== null || /(?:^|\s)(?:sr-only|visually-hidden|screen-reader-text)(?:\s|$)/i.test(c.getAttribute("class") || "") || /(?:^|;)\s*display\s*:\s*none/i.test(c.getAttribute("style") || "")));
    let out = "";
    let from = null; // the element the last words were in
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) {
          const words = String(c.textContent || "");
          if (!words) continue;
          if (from && from !== n && !from.contains(n) && !n.contains(from) && /[\p{L}\p{N}]$/u.test(out) && /^[\p{L}\p{N}]/u.test(words)) out += " ";
          out += words;
          from = n;
        } else if (c.nodeType === 1 && !notName(c)) {
          const block = /^(P|DIV|LI|BR|H[1-6])$/.test(c.tagName);
          if (block) out += " ";
          walk(c);
          if (block) out += " ";
        }
      }
    };
    walk(el);
    return out.replace(/\s+/g, " ").trim() || plain(el) || saidOfLink(el);
  }
  // What a link with no words says of itself: its label, or its picture's (a volume shown as its cover, lnori.com)
  function saidOfLink(el) {
    const at = (n, k) => (n && n.getAttribute ? String(n.getAttribute(k) || "").replace(/\s+/g, " ").trim() : "");
    const img = el && el.querySelector ? el.querySelector("img") : null;
    return at(el, "aria-label") || at(el, "title") || at(img, "alt") || at(img, "title");
  }

  // Whose a chapter of the list is (toc.by): the group's name in the chapter's own row, the nearest box around its link that has one and no other chapter
  function groupOf(a, by, selector) {
    for (let row = a.parentElement; row; row = row.parentElement) {
      if (row.querySelectorAll(selector).length > 1) return "";
      const g = row.querySelector(by);
      if (g) return String(g.textContent || "").replace(/\s+/g, " ").trim();
    }
    return "";
  }

  function linksUnder(doc, selector, base, keep, by) {
    const out = [];
    const seen = new Set();
    const wordless = new Map();
    for (const a of selectAll(doc, selector)) {
      const url = absolute(a.getAttribute("href") || "", base);
      if (!url || (keep && !keep(url))) continue;
      const words = !!String(a.textContent || "").trim();
      // (a chapter linked twice, by its picture and by its name: the link with words in it says the name)
      if (seen.has(url)) { if (words && wordless.has(url)) { wordless.get(url).title = linkText(a); wordless.delete(url); } continue; }
      seen.add(url);
      const c = { title: linkText(a), url };
      const group = by ? groupOf(a, by, selector) : "";
      if (group) c.by = group;
      if (!words) wordless.set(url, c);
      out.push(c);
    }
    return out;
  }

  // ---------- the registry ----------
  const SOURCES = {};
  const RAW = {}; // each site's rule as it was written (SOURCES holds it prepared for use), for extend()
  // The rules the person added themselves (user-rules.js builds them from what they saved in the extension): prepared like the others, and they win over a
  // built-in rule for the same site. Replaced as a whole whenever the saved rules change.
  let USER = {};
  function setUserRules(table) {
    const next = {};
    for (const [h, rule] of Object.entries(table || {})) next[String(h).replace(/^www\./, "").toLowerCase()] = rule && rule.sections ? { ...normalize(rule), sections: rule.sections.map((s) => ({ under: s.under, rule: normalize(s.rule) })) } : normalize(rule);
    USER = next;
  }

  // A rule as written -> a rule as used: a list given as a selector becomes a function, and `reverse` is applied.
  function normalize(rule) {
    const r = { ...rule };
    if (r.toc) {
      const t = { ...r.toc };
      const selector = t.list; // (kept before t.list is replaced below)
      let read = typeof selector === "string" ? (doc, base) => linksUnder(doc, selector, base, null, t.by) : selector;
      if (typeof t.boxes === "string") {
        const { boxes, pick } = t;
        read = (doc, base) => {
          let all = [];
          try {
            all = [...doc.querySelectorAll(boxes)];
          } catch (e) {
            return []; // a selector the browser cannot use finds nothing rather than failing
          }
          const box = pick === "last" ? all[all.length - 1] : pick === "first" ? all[0] : all[Number(pick)];
          return box ? linksUnder(box, "a", base) : [];
        };
      }
      if (typeof read === "function") {
        t.read = read; // one page's links as the page has them (several pages are joined first and reversed once)
        t.list = t.reverse ? (doc, base, html) => read(doc, base, html).reverse() : read;
      }
      if (t.listUrl && !t.url) { // where the list page is, said as data, as a rule a person adds says it: { match, to }
        const { match, to } = t.listUrl;
        const at = new RegExp(match);
        t.url = (url) => { const m = at.exec(url); return m ? to.replace(/\$(\d)/g, (_, i) => m[i] || "") : null; };
      }
      const button = t.pages && typeof t.pages === "object" ? t.pages.button : "";
      if (t.shown === true) t.look = t.shown = { list: typeof selector === "string" ? selector : "", ...(button ? { next: button } : {}) }; // (what is looked for on the page in its tab)
      if (button) {
        // (the next page has no address: named by its number, and the button pressed in the list's tab, until there is none or nothing new comes: p2p-host.js shownPage)
        t.windowed = t.chain = t.counted = true;
        t.pages = (doc, base) => [String(base).split("#")[0] + "#p2pread-next=" + ((Number((/#p2pread-next=(\d+)$/.exec(base) || [])[1]) || 1) + 1)];
      } else if (t.pages && typeof t.pages === "object") {
        const { options, links, attr } = t.pages;
        const sel = options || links;
        t.pages = (doc, base) => {
          let els = [];
          try {
            els = sel ? [...doc.querySelectorAll(sel)] : [];
          } catch (e) {
            return [];
          }
          const out = [];
          for (const e of els) {
            const raw = options ? e.getAttribute(attr) : e.getAttribute("href");
            const u = raw ? absolute(raw, base) : null;
            if (u && u !== base && !out.includes(u)) out.push(u);
          }
          return out;
        };
      }
      r.toc = t;
    }
    return r;
  }

  // register("example.com", rule) or register(["example.com", "m.example.com"], rule). A later registration of the same site replaces the
  // earlier one (that is how a hand-written file overrides the generated one). "www." is not part of the name.
  function register(hosts, rule) {
    for (const h of [].concat(hosts)) {
      const name = String(h).replace(/^www\./, "").toLowerCase();
      const next = normalize(rule);
      if (!next.book && SOURCES[name] && SOURCES[name].book) next.book = SOURCES[name].book; // a hand-written rule keeps what the generated one knew of the book's page
      if (next.wait == null && SOURCES[name] && SOURCES[name].wait) next.wait = SOURCES[name].wait; // (and how long the site wants between chapters)
      SOURCES[name] = next;
      RAW[name] = !rule.book && next.book ? { ...rule, book: next.book } : rule;
    }
  }
  // extend(hosts, patch): add to the rules the sites already have (the generated ones) instead of replacing them: a family of sites that share a
  // layout gets its chapter list this way and keeps the text selector, junk and book details the generator read. A site with no rule is skipped.
  function extend(hosts, patch) {
    for (const h of [].concat(hosts)) {
      const name = String(h).replace(/^www\./, "").toLowerCase();
      if (RAW[name]) register(name, { ...RAW[name], ...patch });
    }
  }
  // The registered sites whose rule was made from one of these WebToEpub parser classes (names, or a list of them).
  function hostsOf(parsers) {
    const want = [].concat(parsers);
    return Object.keys(RAW).filter((h) => want.includes(RAW[h].parser));
  }
  // A site that cannot be read itself but has a mirror that can: mirror("fanqienovel.com", (url, html) => the mirror's address of that chapter, or
  // null). The site's Raw link for such a novel lands on the original site, whose page says which book the chapter is in.
  const MIRRORS = {};
  const registerMirror = (host, fn) => void (MIRRORS[String(host).replace(/^www\./, "").toLowerCase()] = fn);
  // The mirror's address for a response that landed on a mirrored site (reads its page), or null when the site has no mirror.
  async function mirrorUrl(res) {
    const host = hostOf(res.url);
    const fn = host && Object.prototype.hasOwnProperty.call(MIRRORS, host) ? MIRRORS[host] : null;
    if (!fn) return null;
    const target = fn(res.url, await res.text());
    if (!target) throw new Error("could not tell which book this chapter is in on " + host);
    return target;
  }
  function registerAll(table) {
    for (const [h, r] of Object.entries(table)) register(h, r);
  }
  // How long to wait between two of a site's chapters fetched one after another (ms): its rule's `wait`; the site (read through its own API, not
  // a rule) 12 seconds; else 0. The default for a novel from it; the person's own settings come first (p2p-host.js fetchFound).
  const OWN_API_WAITS = { "wtr-lab.com": 12000 };
  const waitFor = (host) => {
    const h = String(host || "").replace(/^www\./, "").toLowerCase();
    return (SOURCES[h] && SOURCES[h].wait) || OWN_API_WAITS[h] || 0;
  };

  const hostOf = (url) => {
    try {
      const u = new URL(url);
      return u.protocol === "https:" ? u.hostname.replace(/^www\./, "") : null;
    } catch (e) {
      return null;
    }
  };

  // The site names a novel's raw source in its page data (serie.raws[].slug): a domain ("biquge.tw") or a short name ("69shu", "fanqienovel").
  // The registered site it stands for, or "" if it is not one of ours (fanqienovel is not readable, so it is not here).
  const SLUG_ALIASES = { "69shu": "69shuba.com", fanqienovel: "tomatomtl.com" }; // (fanqienovel itself cannot be read; its mirror can)
  function hostForSlug(slug) {
    const s = String(slug || "").toLowerCase().trim().replace(/^www\./, "");
    if (!s) return "";
    const has = (h) => Object.prototype.hasOwnProperty.call(SOURCES, h) || Object.prototype.hasOwnProperty.call(USER, h);
    if (has(s)) return s;
    if (SLUG_ALIASES[s] && has(SLUG_ALIASES[s])) return SLUG_ALIASES[s];
    const named = Object.keys(SOURCES).filter((h) => h.split(".")[0] === s);
    return named.length ? named.sort((a, b) => (/\.com$/.test(b) ? 1 : 0) - (/\.com$/.test(a) ? 1 : 0) || a.length - b.length)[0] : "";
  }

  // The rule for a chapter address, or null for a site that is not supported.
  function ruleFor(url) {
    const host = hostOf(url);
    if (host && Object.prototype.hasOwnProperty.call(USER, host)) {
      // (a site with more than one kind of book: the part whose folder the address is in)
      const { sections } = USER[host];
      const path = sections ? new URL(url).pathname : "";
      const part = sections && sections.find((s) => s.under.some((f) => path.startsWith(f)));
      return part ? part.rule : USER[host];
    }
    return (host && Object.prototype.hasOwnProperty.call(SOURCES, host) && SOURCES[host]) || null;
  }

  // Page bytes -> text, in the encoding charsetOf says.
  function decode(bytes, contentType, rule) {
    try {
      return new TextDecoder(charsetOf(bytes, contentType, rule)).decode(bytes);
    } catch (e) {
      return new TextDecoder("utf-8").decode(bytes); // an unknown charset label
    }
  }

  // The encoding a page is read in. A rule's encoding (the one WebToEpub's parser hard-codes for a site that says none, or says it wrong) comes first, unless the
  // page says UTF-8 and is: a site that has moved to UTF-8 since (69shuba.tw, 230book.net), or a page of the site the rule's encoding was not for
  // (marxists.org's English pages: it is for the Chinese ones). Then what the page says (its header, its <meta>). A page that says none is read as what its bytes
  // read best in, as a browser does: UTF-8 when they read as UTF-8; else the encoding they read cleanly in with more of the most common characters of its
  // language (GB18030, which covers GBK and GB2312, or Big5: GBK read as Big5 gives real but rare characters, so it is the common ones that tell; Shift_JIS and
  // EUC-JP by their hiragana, EUC-KR by its commonest syllables, windows-1251 by its Russian words); else windows-1252 (an old western page). So a Chinese site that does not say is read right without a rule (a site added with Detect with AI has none); tools/check-encodings.js
  // tries this on the sites WebToEpub hard-codes an encoding for. A page that says UTF-8 and plainly is not (a template some Chinese sites share) is read in the
  // Chinese encoding when one reads it cleanly.
  const COMMON_HAN = new Set("的一是不了人我在有他这个们中来上大为和国地到以说时要就出会可也你对生能而子那得于着下自之年过发后作里用道行所然家种事成方多经么去法学如都同现当没动面起看定天分还进好小部其些主样理心她本前开但因只从想实日這個們來為國說時會對發後過裡經學現當沒動開從實");
  const COMMON_HANGUL = new Set("이다는을가에의고하지은를도서한로기나사자리어그아라니인시해있만게들스대보정수었했것");
  // [encoding, the letters of its script, those of them that are among the commonest]
  const OTHER_SCRIPTS = [
    ["shift_jis", /[\u3040-\u30ff\u4e00-\u9fff\uff61-\uff9f]/g, (c) => c >= "\u3041" && c <= "\u3093"],
    ["euc-jp", /[\u3040-\u30ff\u4e00-\u9fff\uff61-\uff9f]/g, (c) => c >= "\u3041" && c <= "\u3093"],
    ["euc-kr", /[\uac00-\ud7a3\u4e00-\u9fff]/g, (c) => COMMON_HANGUL.has(c)],
    ["windows-1251", /[\u0400-\u04ff]/g, (c) => "оеаинтсрвлкмдпу".includes(c)]
  ];
  const brokenIn = (t) => (t.match(/\uFFFD/g) || []).length;
  // (at most a broken character here and there: GBK read as UTF-8 breaks nearly every one)
  const readsAsUtf8 = (utf8) => brokenIn(utf8) <= (utf8.match(/[^\x00-\x7f]/g) || []).length * 0.1;
  function charsetOf(bytes, contentType, rule) {
    let said = (/charset=["']?([\w-]+)/i.exec(contentType || "") || [])[1];
    if (!said) said = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder("latin1").decode(bytes.subarray(0, 4096))) || [])[1];
    const saysUtf8 = !!said && /^utf-?8$/i.test(said);
    if (rule && rule.charset) return saysUtf8 && !/^utf-?8$/i.test(rule.charset) && readsAsUtf8(new TextDecoder("utf-8").decode(bytes)) ? "utf-8" : rule.charset;
    if (said && !saysUtf8) return said;
    const utf8 = new TextDecoder("utf-8").decode(bytes);
    if (readsAsUtf8(utf8)) return "utf-8";
    let best = null;
    for (const cs of ["gb18030", "big5"]) {
      let t = "";
      try {
        t = new TextDecoder(cs).decode(bytes);
      } catch (e) {
        continue; // (a browser without it)
      }
      const han = t.match(/[\u4e00-\u9fff]/g) || [];
      if (han.length < 20 || brokenIn(t) > han.length * 0.02) continue;
      let common = 0;
      for (const c of han) if (COMMON_HAN.has(c)) common++;
      if (!best || common / han.length > best.score) best = { cs, score: common / han.length };
    }
    for (const [cs, letters, isCommon] of OTHER_SCRIPTS) {
      let t = "";
      try {
        t = new TextDecoder(cs).decode(bytes);
      } catch (e) {
        continue;
      }
      const all = (t.match(/[^\x00-\x7f]/g) || []).length;
      const of = t.match(letters) || [];
      if (of.length < 20 || of.length < all * 0.6 || brokenIn(t) > of.length * 0.02) continue;
      if (cs === "windows-1251" && (t.match(/[\u0400-\u04ff]{3,}/g) || []).join("").length < of.length * 0.7) continue; // (words of it, not an accent here and there)
      const score = of.filter(isCommon).length / of.length;
      if (score >= 0.2 && (!best || score > best.score)) best = { cs, score };
    }
    if (best) return best.cs;
    return saysUtf8 ? "utf-8" : "windows-1252"; // (one that said UTF-8 stays UTF-8 when none of them reads it)
  }

  // The chapter text on one page: one paragraph per line, "" when the page has no chapter text (a Cloudflare page, a changed layout).
  function textOf(doc, rule) {
    return readText(doc, rule).text;
  }

  // The same, and for a rule that keeps a chapter's pictures (rule.illustrations; needs the page's address, baseUrl, for them to be found): each picture between the
  // paragraphs becomes a line of the text, "⟦image:N⟧" (ImageChapter.mark), numbered from `first` + 1, and its address is in `urls` (a picture shown twice is one).
  // { text, urls }
  // Lines of the text that are not story, said by their words (rule.junkLines): "ADVERTISING", "Read the latest chapters at *" ("*" any words, "#" a number)
  const lineTest = (patterns) => {
    const tests = (patterns || []).map((p) => String(p).replace(/\s+/g, " ").trim()).filter((p) => /[^*#\s]/.test(p))
      .map((p) => new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/#/g, "\\d+(?:[.,]\\d+)*") + "$", "i"));
    return tests.length ? (line) => tests.some((t) => t.test(line)) : null;
  };
  const dropLines = (text, patterns) => {
    const junk = lineTest(patterns);
    return junk ? String(text || "").split("\n").filter((l) => !junk(l.replace(/\s+/g, " ").trim())).join("\n") : text;
  };
  // What the page keeps out of sight inside its story goes: a line a reader does not see (a "stolen from" notice, letters put between the words), hidden by the element
  // itself or by a class a <style> of the page hides. Only when it is a small part of the text: a story shown by a script is hidden whole until then.
  function dropHidden(doc, box) {
    const out = hiddenIn(doc, box);
    const long = (e) => String(e.textContent || "").replace(/\s+/g, "").length;
    if (out.reduce((n, e) => n + long(e), 0) <= long(box) * 0.2) for (const e of out) e.remove();
  }
  function hiddenIn(doc, box) {
    const names = new Set();
    for (const style of doc.querySelectorAll("style")) {
      const css = String(style.textContent || "");
      if (!/display\s*:\s*none/i.test(css) || css.length > 500000) continue;
      for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@[\w-]+[^{};]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/(?:^|;)\s*display\s*:\s*none/i.test(m[2])) continue;
        for (const s of m[1].split(",")) {
          const c = /^\s*[a-z]*\.([\w-]+)\s*$/i.exec(s);
          if (c) names.add(c[1]);
        }
      }
    }
    const out = [];
    for (const e of box.querySelectorAll("[hidden], [style], [class]")) {
      if (!e.hasAttribute("hidden") && !/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px)?\s*(?:;|!|$))/i.test(e.getAttribute("style") || "")
        && !String(e.getAttribute("class") || "").split(/\s+/).some((c) => names.has(c))) continue;
      if (!out.some((o) => o.contains(e))) out.push(e);
    }
    return out;
  }
  function readText(doc, rule, baseUrl, first) {
    const none = { text: "", urls: [] };
    let box = null;
    if (!rule.selector) return none; // (a site with only its chapter list saved: no text selector yet)
    try {
      box = doc.querySelector(rule.selector);
    } catch (e) {
      return none; // a selector the browser cannot use (a rule written wrong) finds nothing rather than failing the chapter
    }
    if (!box) return none;
    try {
      box.querySelectorAll(rule.junk || JUNK).forEach((n) => n.remove());
    } catch (e) {
      // an unusable junk selector: the junk stays, the story is still there
    }
    dropHidden(doc, box);
    if (rule.clean) rule.clean(box);
    const urls = [];
    if (rule.illustrations && baseUrl && typeof ImageChapter !== "undefined") {
      const number = new Map(); // address -> its number
      for (const img of [...box.querySelectorAll("img")]) {
        const w = Number(img.getAttribute("width"));
        const h = Number(img.getAttribute("height"));
        const url = (w && w < 60) || (h && h < 60) ? "" : ImageChapter.imgUrl(img, baseUrl); // (an icon, or a picture this cannot fetch, is not one)
        if (!url) continue;
        if (!number.has(url)) { urls.push(url); number.set(url, (first || 0) + urls.length); }
        const line = doc.createElement("p");
        line.textContent = ImageChapter.mark(number.get(url));
        img.replaceWith(line);
      }
    }
    box.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    // textContent runs block elements together: a line break after each paragraph (or heading, list item...) keeps them apart
    box.querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6, blockquote, tr, section").forEach((el) => el.append("\n"));
    return { text: dropLines(String(box.textContent || "").split(/\n+/).map((l) => l.replace(/　/g, " ").trim()).filter(Boolean).join("\n"), rule.junkLines), urls };
  }

  // `first`: the chapter's first page (a rule that follows parts by their address: user-rules.js `parts`)
  const nextPart = (doc, url, rule, first) => (rule.next ? rule.next(doc, url, first || url) : null);

  // Whether `url` is a further page of the chapter whose first page is `first`, by the addresses alone: the same address with a page number put in
  // (a1699588a.html -> a1699588_2a.html, 8096_1.html -> 8096_1_2.html, /123 -> /123/2, x.html -> x.html?page=2). Never the next chapter: chapter-12.html ->
  // chapter-13.html changes a number that was there, it puts none in.
  function partOf(first, url) {
    const a = String(first || "").split("#")[0].replace(/\/$/, "");
    const b = String(url || "").split("#")[0].replace(/\/$/, "");
    if (!a || !b || a === b || b.length <= a.length) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    let j = 0;
    while (j < a.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    if (i + j < a.length) return false; // (something of the first address was changed, not only added to)
    const added = b.slice(i, b.length - j);
    if (/\d/.test(a[i - 1] || "") && /^\d/.test(added)) return false; // (chapter-1.html -> chapter-12.html: a longer number, not a part)
    return /^[_-]\d{1,3}$/.test(added) || /^\/\d{1,3}$/.test(added) || /^[?&](?:page|p|pg|part)=\d{1,3}$/i.test(added);
  }

  // The chapter's number a title says: 第12章, 第一百二十三章, Chapter 12, 12. Title -> number or null.
  const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const CN_UNIT = { 十: 10, 百: 100, 千: 1000 };
  function chineseNumber(s) {
    let total = 0, section = 0, digit = 0;
    for (const ch of s) {
      if (ch in CN_DIGIT) digit = CN_DIGIT[ch];
      else if (ch in CN_UNIT) { section += (digit || 1) * CN_UNIT[ch]; digit = 0; }
      else if (ch === "万" || ch === "萬") { total += (section + digit) * 10000; section = 0; digit = 0; }
    }
    return total + section + digit;
  }
  function numberOf(title) {
    const t = String(title || "");
    const zh = /第\s*([0-9０-９零〇一二两兩三四五六七八九十百千万萬]+)\s*[章节節回话話集]/.exec(t);
    if (zh) {
      const v = zh[1].replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
      return /^\d+$/.test(v) ? Number(v) : chineseNumber(v);
    }
    const m = /\d+(?:\.\d{1,2}(?![\d.]))?/.exec(t); // (12.5 is between 12 and 13)
    return m ? Number(m[0]) : null;
  }
  // How a title says its number: "第章" (第12章; 第十二回 is "第回"), the word before it ("chapter" in Chapter 12, "ch" in Ch. 12), or "" (a bare 12. Title);
  // null when it says none, or only a page count (2/3). A page's heading says a chapter's number only when it says it the way the list's titles do.
  function numberForm(title) {
    const t = String(title || "");
    const zh = /第\s*[0-9０-９零〇一二两兩三四五六七八九十百千万萬]+\s*([章节節回话話集])/.exec(t);
    if (zh) return "第" + ({ 節: "节", 話: "话" }[zh[1]] || zh[1]);
    const m = /\d+/.exec(t);
    if (!m || /^\s*\/\s*\d/.test(t.slice(m.index + m[0].length))) return null;
    const w = /(\p{L}{1,12})\.?\s*[#№]?\s*$/u.exec(t.slice(0, m.index));
    return w ? w[1].toLowerCase() : "";
  }
  // A page's chapter number as its heading says it: the first of its h1, h2, h3 and title that says one (the way one of `forms` does, when given)
  // -> { n, title } or null
  function headingNumber(doc, forms) {
    for (const e of [...doc.querySelectorAll("h1, h2, h3")].map((x) => x.textContent).concat([doc.title])) {
      const t = String(e || "").replace(/\s+/g, " ").trim();
      const n = numberOf(t);
      if (n === null || (forms && !forms.has(numberForm(t)))) continue;
      return { n, title: t.slice(0, 200) };
    }
    return null;
  }
  // A list in the order its chapters' numbers say (toc.sort: "number": a site whose page has its list out of order, and puts it right on screen with a
  // script: oop.tw). Only when most titles say a number; one with none stays after the one before it; the same number keeps the site's order (parts).
  function inOrder(list, rule) {
    if (rule && rule.toc && rule.toc.once) return oneOfEach(list);
    if (!rule || !rule.toc || rule.toc.sort !== "number" || list.length < 2) return list;
    const nums = list.map((c) => numberOf(c.title));
    if (nums.filter((n) => n !== null).length < list.length * 0.8) return list;
    let last = -Infinity;
    const keyed = list.map((c, i) => {
      if (nums[i] !== null) last = nums[i];
      return { c, i, n: nums[i] !== null ? nums[i] : last };
    });
    return keyed.sort((x, y) => x.n - y.n || x.i - y.i).map((k) => k.c);
  }

  // Which chapter a title says it is, whoever uploaded it: { key, vol, n } or null when it says no number. "Vol. 2 Chapter 12.5 Part 1" and "Ch 12" are
  // chapters of their own; "Chapter 184" and "Chapter 184: Return [Asura]" are one.
  function chapterSaid(title) {
    const t = String(title || "");
    const said = /(?:chapter|chap|ch|episode|ep|глава|chapitre|cap[ií]tulo|kapitel|chương|bab)\.?\s*#?\s*(\d+(?:\.\d+)?)/i.exec(t);
    const zh = !said && /第.+?[章节節回话話集]/.test(t);
    const vol = /\b(?:volume|vol|season|book|arc|s)\.?\s*(\d+)|(?:том|книга)\s*(\d+)/i.exec(t);
    if (vol && !vol[1]) vol[1] = vol[2];
    const plain = said || zh ? null : /\d+(?:\.\d+)?/.exec(vol ? t.replace(vol[0], " ") : t);
    const n = said ? Number(said[1]) : zh ? numberOf(t) : plain ? Number(plain[0]) : null;
    if (n === null || !Number.isFinite(n)) return null;
    const part = /\bpart\.?\s*(\d+)|[(（](\d+)\s*[/／]\s*\d+[)）]/i.exec(t);
    return { key: (vol ? Number(vol[1]) : "") + "|" + n + "|" + (part ? part[1] || part[2] : ""), vol: vol ? Number(vol[1]) : null, n };
  }
  // Does a list have its chapters more than once, one for each group that uploads them (atsu.moe: 1,080 for 184 chapters)? { of: how many there are, n: with one of
  // each kept }, or null for a list that is not such a one. Volumes whose chapters each start at 1 again are not (their chapter 1s are far apart, and nothing says
  // whose they are).
  function repeated(list) {
    const at = new Map();
    let near = 0, twice = 0;
    list.forEach((c, i) => {
      const said = chapterSaid(c.title);
      if (!said) return;
      if (at.has(said.key)) {
        twice++;
        if (c.by || i - at.get(said.key) <= 10) near++;
      }
      at.set(said.key, i);
    });
    if (at.size < 3 || twice < at.size * 0.3 || near < twice * 0.8) return null;
    return { of: list.length, n: oneOfEach(list).length };
  }
  // A list that has its chapters more than once, one upload for each group that translates it (toc.once): one of each, from the group with the most chapters
  // where the list says whose each is (`by`), else the first; in the order of their numbers. One whose title says no number stays after the one before it.
  function oneOfEach(list) {
    const byCount = new Map();
    for (const c of list) if (c.by) byCount.set(c.by, (byCount.get(c.by) || 0) + 1);
    const kept = new Map();
    const out = [];
    for (const c of list) {
      const said = chapterSaid(c.title);
      const had = said && kept.get(said.key);
      if (!had) {
        const row = { c, said };
        if (said) kept.set(said.key, row);
        out.push(row);
      } else if ((byCount.get(c.by) || 0) > (byCount.get(had.c.by) || 0)) had.c = c;
    }
    const vols = out.every((r) => !r.said || r.said.vol !== null);
    let last = [-Infinity, -Infinity];
    const keyed = out.map((r, i) => {
      if (r.said) last = [vols ? r.said.vol : 0, r.said.n];
      return { c: r.c, i, at: last };
    });
    return keyed.sort((x, y) => x.at[0] - y.at[0] || x.at[1] - y.at[1] || x.i - y.i).map((k) => k.c);
  }

  // ---------- chapter lists ----------
  // The chapter-list page for a novel, from any address of it: { rule, url } or null for a site with no list reader. `url` is null when the
  // rule can read the list but cannot tell where it is from an address: the page itself then has to be asked (tocLinkOf).
  function tocFor(url) {
    const rule = ruleFor(url);
    if (!rule || !rule.toc) return null;
    return { rule, url: rule.toc.url ? rule.toc.url(url) || null : null };
  }

  // A chapter's own link to the novel's list ("目录", "Table of Contents", ...): the address of the list page, or null.
  const TOC_SELECTORS = ['a[rel="index"]', "a#toc", "a.toc", ".toc a", "a.catalog", "a.mulu", "a.index", ".bottom a.index", ".chapter-nav a.index"];
  const TOC_TEXT = /^[\s<‹«←\[\(]*(目录|目錄|目录页|章节目录|章節目錄|返回目录|返回目錄|返回书页|返回書頁|章节列表|章節列表|全部章节|全部章節|chapter list|chapters|table of contents|contents|toc|index|novel page|back to novel|book page)[\s>›»→\]\)]*$/i;
  function tocLinkOf(doc, url) {
    const host = hostOf(url);
    const usable = (href) => {
      if (!href || /^\s*(javascript|#)/i.test(href)) return null;
      const u = absolute(href, url);
      return u && u !== url && hostOf(u) === host ? u : null;
    };
    for (const sel of TOC_SELECTORS) {
      const el = doc.querySelector(sel);
      const u = el && usable(el.getAttribute("href"));
      if (u) return u;
    }
    for (const a of doc.querySelectorAll("a")) {
      const text = String(a.textContent || "").trim();
      const u = text && text.length <= 24 && TOC_TEXT.test(text) ? usable(a.getAttribute("href")) : null;
      if (u) return u;
    }
    return null;
  }

  // The lists of the books a chapter's page links to, for a rule that says how a book's address leads to its list (toc.url): a page whose link to its book is only the
  // book's name (weebcentral.com). In the page's order, each once.
  function booksLinked(doc, rule, url) {
    if (!rule || !rule.toc || typeof rule.toc.url !== "function" || rule.toc.url(url)) return [];
    const out = [];
    for (const a of doc.querySelectorAll("a[href]")) {
      const u = absolute(a.getAttribute("href") || "", url);
      const at = u && u !== url && hostOf(u) === hostOf(url) ? rule.toc.url(u) : null;
      if (at && !out.includes(at)) out.push(at);
    }
    return out;
  }

  // The chapters on a fetched list page: [{ num, title, url }] in the site's order. The number is the chapter's place in the list (1, 2, 3...),
  // whatever the title says: titles repeat numbers (a chapter in parts, "第12章 (2/3)") and some have none, while the place in the list is one
  // number per entry, in order. It is the chapter's index in the library, and what long lists are grouped by.
  function tocChapters(doc, toc, html) {
    return inOrder(toc.rule.toc.list(doc, toc.url, html), toc.rule).map((c, i) => ({ num: i + 1, title: c.title, url: canon(toc.rule, c.url) }));
  }

  // The other pages a list runs over, named by the first page: [address] (none for a one-page list).
  function tocPageUrls(doc, toc, html) {
    return typeof toc.rule.toc.pages === "function" ? toc.rule.toc.pages(doc, toc.url, html) : [];
  }
  // A list's pagination bar often shows only a window of its pages (page 1 shows 2 ... 10, page 10 shows 5 ... 14, page 22 shows 13 ... 21): the last page named is read, its
  // bar names more, and so on until a page names none that is not known. `more` (the addresses after the first page) is extended in place, in the order they are named; a
  // page 1 under another name (pg=1, page=1) is the first page, not a new one. read(address) -> the addresses that page's bar names, or null (it could not be read: stop).
  // 40 reads at most; a bar that shows every page is read once more (its last page) and found to name nothing new.
  // `chain`: each page names only the page after it (toc.pages { kind: "next" }): followed from the second page on, as far as `max`.
  async function tocMorePages({ first, more, read, max = 150, chain = false }) {
    const isFirst = (u) => {
      try {
        const a = new URL(u), b = new URL(first);
        for (const k of [...a.searchParams.keys()]) if (/^(pg|page|paged|p)$/i.test(k) && a.searchParams.get(k) === "1") a.searchParams.delete(k);
        return a.href === b.href;
      } catch (e) {
        return u === first;
      }
    };
    for (let round = 0; more.length >= (chain ? 1 : 5) && more.length < max && round < (chain ? max : 40); round++) {
      let named;
      try {
        named = await read(more[more.length - 1]);
      } catch (e) {
        return more; // (the pages named so far are read)
      }
      if (!named) return more;
      const known = new Set([first, ...more]);
      const fresh = named.filter((u) => !known.has(u) && !isFirst(u));
      if (!fresh.length) return more;
      more.push(...fresh.slice(0, max - more.length));
    }
    return more;
  }
  // Pages of links joined in order (each address once), reversed once if the site lists newest first, then numbered by place: like tocChapters.
  function tocJoin(pagesOfLinks, toc) {
    const seen = new Set();
    let all = [];
    for (const links of pagesOfLinks) for (const c of links) { const url = canon(toc.rule, c.url); if (!seen.has(url)) { seen.add(url); all.push({ ...c, url }); } }
    if (toc.rule.toc.reverse) all = all.reverse();
    return inOrder(all, toc.rule).map((c, i) => ({ num: i + 1, title: c.title, url: c.url }));
  }

  // The same for a list that is JSON (toc.parse): [{ num, title, url }].
  function tocChaptersFromText(text, toc) {
    return toc.rule.toc.parse(text, toc.url).map((c, i) => ({ num: i + 1, title: c.title, url: canon(toc.rule, c.url) }));
  }

  // ---------- the next chapter ----------
  // The address of the next CHAPTER, the way a reader follows it: the page's own "next chapter" link (WebToEpub and the in-page
  // translator do the same where a site has no chapter list to walk). Call it on the last part of a chapter. It never returns a
  // further part of the same chapter, another site, or the page itself.
  const NEXT_SELECTORS = ['link[rel="next"]', 'a[rel="next"]', "a.next-chapter", "a.next_chapter", "a.nextchap", "#next_chapter a", ".next-chap a", ".nav-next a", "a#next", "a#next_url", "a.next"];
  const NEXT_TEXT = /下一[章节節回]|next chapter|^next\s*[›»→>]*$|^[›»→>]+\s*next$/i; // "下一頁" (next page) is a part of this chapter, not the next one
  const PREV_SELECTORS = ['link[rel="prev"]', 'a[rel="prev"]', "a.prev-chapter", "a.prev_chapter", "a.prevchap", "#prev_chapter a", ".prev-chap a", ".nav-previous a", "a#prev", "a#prev_url", "a.prev"];
  const PREV_TEXT = /上一[章节節回]|prev(?:ious)? chapter|^prev(?:ious)?\s*[‹«←<]*$|^[‹«←<]+\s*prev(?:ious)?$/i;

  // The next chapter a page names for MAL-Sync (a reading tracker: <script id="syncData" type="application/json">{ "page": "chapter", "next_chapter_url": ... }), for a site whose
  // Next is a button with no address (comix.li). Its script puts it on the page: it is there in a tab, and in a page read as its tab shows it, not in what the site sends
  function syncedNext(doc) {
    try {
      const d = JSON.parse(doc.querySelector("script#syncData").textContent);
      return d.page === "chapter" && typeof d.next_chapter_url === "string" ? d.next_chapter_url : "";
    } catch (e) {
      return "";
    }
  }

  // The link to the next or the previous chapter, the way a reader follows it. A rule that says where its pages keep them (nav: { next, prev }, CSS selectors:
  // set by the person, or found with the AI button) is believed first; then the usual places and wordings. It never returns another site, the page itself, or
  // a further part of the same chapter. (Call it on the last part of a chapter.)
  function chapterLink(doc, url, which, selectors, wording) {
    const here = chapterId(url);
    const host = hostOf(url);
    const rule = ruleFor(url);
    const usable = (href) => {
      if (!href || /^\s*(javascript|#)/i.test(href)) return null;
      const found = absolute(href, url);
      if (!found || found === url || hostOf(found) !== host) return null;
      if (canon(rule, found) === canon(rule, url)) return null;
      if (/^https?:\/\/[^/?#]+\/?(#.*)?$/i.test(found)) return null; // (the site's home page: what the last chapter's "next" leads to on some sites, mh160mh.com's "/")
      return here && chapterId(found) === here ? null : canon(rule, found);
    };
    const named = (ruleFor(url) || {}).nav;
    if (named && typeof named[which] === "function") { // a rule that reads the link from the page's data (asurascans.com)
      try {
        const found = named[which](doc, url);
        const abs = found && absolute(found, url);
        if (abs && hostOf(abs) === host && canon(rule, abs) !== canon(rule, url)) return canon(rule, abs);
      } catch (e) {
        // the usual places are tried
      }
    } else if (named && named[which]) {
      try {
        // (one that says the other way is not it: a selector made on chapter 1, where no link leads back, can find the link back first on the chapters after it,
        // royalroad.com's two a.btn.btn-primary)
        const away = which === "next" ? PREV_TEXT : NEXT_TEXT;
        const saysAway = (e) => away.test(String(e.textContent || "").trim());
        let el = doc.querySelector(named[which]);
        if (el && saysAway(el)) el = [...doc.querySelectorAll(named[which])].find((e) => !saysAway(e)) || null;
        const found = el && usable(el.getAttribute("href"));
        if (found) return found;
      } catch (e) {
        // a selector the browser cannot use: the usual places are tried
      }
    }
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      const found = el && usable(el.getAttribute("href"));
      if (found) return found;
    }
    const synced = which === "next" ? usable(syncedNext(doc)) : null;
    if (synced) return synced;
    for (const a of doc.querySelectorAll("a")) {
      const text = String(a.textContent || "").trim();
      const found = text && text.length <= 20 && wording.test(text) ? usable(a.getAttribute("href")) : null;
      if (found) return found;
    }
    return null;
  }
  const nextChapter = (doc, url) => chapterLink(doc, url, "next", NEXT_SELECTORS, NEXT_TEXT);
  const prevChapter = (doc, url) => chapterLink(doc, url, "prev", PREV_SELECTORS, PREV_TEXT);

  // The site's bot check sent in place of a page. By its title whatever its status (requiemtls.com sends it with a 200); with a status that refuses or says "too busy"
  // (403, 429, 503) by what it is, in any language: next to no links, few words, and a captcha or a challenge in it (ranobes.com: a 503 and "Одну минуту…").
  const CHECK_PAGE = /<title[^>]*>[^<]*(?:just a moment|attention required|checking your browser|verify(?:ing)? (?:that )?you are (?:a )?human|making sure you.{1,8}re not a bot|ddos protection)/i;
  function isCheckPage(html, status) {
    const s = String(html || "");
    if ((s.match(/<a\s[^>]*href/gi) || []).length >= 12) return false;
    if (CHECK_PAGE.test(s.slice(0, 20000))) return true;
    if (status !== 403 && status !== 429 && status !== 503) return false;
    const told = s.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    return told.length < 1500 && /captcha|challenge|_cf_chl|turnstile|ddos-guard/i.test(s.replace(/\/cdn-cgi\/challenge-platform\/[^"'\s<]*/g, "")); // (Cloudflare puts that script on any page)
  }

  // The page's own scripts and inline handlers are not wanted (and would only be logged as CSP violations); the text needs neither. (Kept: the data that names the next
  // chapter, syncedNext.)
  const stripScripts = (html) => html.replace(/<script(?![^>]*\sid\s*=\s*["']?syncData["'\s>])[\s\S]*?<\/script>/gi, "").replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, "");

  const api = {
    canonicalUrl: (url) => canon(ruleFor(url), url), isCheckPage, tocMorePages, booksLinked, selectAll, linkText, readText, lineTest, dropLines, hiddenIn, SOURCES, MIRRORS, register, registerAll, extend, hostsOf, waitFor, setUserRules, userHosts: () => Object.keys(USER), rawRule: (host) => RAW[String(host).replace(/^www\./, "").toLowerCase()] || null, registerMirror, mirrorUrl, ruleFor, hostOf, hostForSlug, decode, charsetOf, textOf, nextPart, partOf, numberOf, numberForm, headingNumber, chapterSaid, oneOfEach, repeated, inOrder, nextChapter, prevChapter, tocFor, tocLinkOf, tocChapters, tocPageUrls, tocJoin, tocChaptersFromText, stripScripts,
    // for the rules in sources/ that need more than a selector
    helpers: { JUNK, chapterId, absolute, samePart, linksUnder, astroProps }
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RawSources = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
