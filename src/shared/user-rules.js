// Site rules the person adds themselves, like a userscript manager's own scripts: the built-in rules (sources/) are the approved set, and anything the
// person saves here is added to it, for any site they choose.
//
// A rule is DATA, never code: selectors, an encoding, how a list is laid out. Nothing the person (or a file they import) writes is ever run, and a rule can
// only make the extension fetch pages of its own site. Saved rules live in the extension's storage under "userRules" and can be changed only from the
// extension's own pages (rules.html), never by a website.
//
//   userRules = { "example.com": { spec, enabled, updatedAt } }
//   A rule for a site the extension already knows (a built-in one) sits on top of it: whatever the rule leaves out is the built-in rule's, and the book's
//   selectors are merged field by field. So fixing one thing, like the cover, is a rule with only that: { host, book: { cover: "..." } }.
//   spec = {
//     host      "example.com"                    one site, no "www.", no path
//     name      a label (optional)
//     selector  the element that holds a chapter's text (needed unless the site is a built-in one)
//     slugSuffix  true when a book's address ends in a part the site changes (…/comics/some-book-11fe7da3/…): chapter addresses are kept without it
//               (the site sends the short form on to the right page), so a chapter keeps its key when the site changes it
//     illustrations  true to keep the pictures between a text chapter's paragraphs (they are fetched with the chapter and shown where they are)
//     images    for a site whose chapters are pictures (a comic): the pictures' <img> elements, or the box that holds them. A chapter is then kept as
//               its pictures (image-chapter.js) and `selector` is not needed
//     scriptPictures  { name: "chapterImages", base64: true, prefix: "https://img.example.com" }   for a comic whose chapter page has no <img> for its pictures
//               until a script draws them from a list in the page itself (a Chinese comic CMS's qTcms_S_m_murl_e): the script variable that holds the list
//               (a string, or a [...] / {...}), whether that string is base64, and what goes before an address in it that starts with "/" (the picture server
//               the site's script puts there; left out: the page's own site). Read as `images` is, and with it `selector` is not needed
//     words     { script: "ocr-json", items: "pages", picture: "image", texts: "texts", text: "text", box: "box" }   with a comic's `images` (or scriptPictures) whose bubbles are
//               empty, their words laid over the pictures by the page: the page's data they are in (<script type="application/json" id="ocr-json">, or a script's variable), the
//               list of pictures in it (left out: the data is the list), the field of each that names its picture (its address, or its file's name), the list of its texts,
//               and of each text its words and its box [x, y, width, height] in the picture's own pixels. Optional, when the data says them: style (bold, italic, small,
//               large), kind (thought, sign, sfx), and the colours fill, back and outline (#rrggbb). They are kept beside the pictures, and the library lays
//               them over them (picture-words.js); a chapter whose page does not have them is not kept, and says so
//     junk      elements inside it to drop (optional; script, style, ins and iframe always go)
//     junkLines ["ADVERTISING", "Read the latest chapters at *"]   lines of the text to drop, by their words: for an ad in a plain paragraph, with nothing to
//               tell it from the story by; "*" is any words, "#" a number
//     charset   only when the site does not say its encoding ("gbk", "big5"...)
//     toc       { list: "ul.chapters a" | boxes: "div.lists", pick: "first"|"last"|"2", reverse: true,
//                 pages: { kind: "options"|"links"|"numbered"|"next"|"counted", selector: "#pages option", attr: "value" },   the list runs over several pages
//                        (numbered: the selector finds the page links of a pagination bar, ?page=2 ... ?page=76, and every page up to the highest number is read;
//                        next: the selector finds the links of the box with the link that says next, page 1 -> 2 -> 3 ..., followed until a page has none;
//                        counted: no selector, url "?toc={n}" or "page/{n}/": a bar the page's script draws is not in the page as sent, so page 2, 3 ... are asked for
//                        until one has no new chapter;
//                        button: the selector finds the buttons of a bar with no addresses, the next one is pressed in the list's tab; only with `shown`)
//                 titleDrop: ".small, time",                                  parts of a chapter link that are not its title (the date)
//                 option: { match: "^https://example\\.com/s/([^/?#]+)/[^/?#]+/([^/?#]+)", to: "https://example.com/s/$1/{value}/$2" }   with a `list` that finds a menu's
//                         <option>s, whose values say only which chapter it is (FanFiction.net); an option whose value is an address needs none
//                 rows: { match: "^https://example\\.com/novel/([^/?#]+)", to: "https://example.com/novel/$1/{id}" }   with `shown`, and a `list` that finds rows that are
//                         no links (fictionzone.net): the address of each, from what the row has: its own attributes ({@data-id}), or what the page's React or Vue has of it
//                 titleIn: ".no, .name",                                      ... or the parts that are, where much else is in the link (a menu, votes, the group)
//                 gap: 2000,                                                                       ms between those pages
//                 listUrl: { match: "^https://example\\.com/book/(\\d+)", to: "https://example.com/list/$1" },  the list page from any address of the novel
//                 post: true,                                                                     that address is asked with a POST (a list a page's script asks for so:
//                        the Madara theme's <book>/ajax/chapters/); only with listUrl
//                 json: { items: "items", title: "title", link: "https://example.com/novel/$1/{number}", page: "offset", count: "total" | pages: "last_page" } }
//                        the list is the site's data (JSON) at listUrl, not a page: where the chapters are in it ("" or left out: the data is the list), each one's
//                        title and address ($1 as in listUrl.to, {field} a field of the chapter), the address part that moves through the list (offset, skip,
//                        start, from: by the chapters one part holds; any other, like page: by one) and the field that says how many chapters (count) or parts
//                        (pages) there are. A list of names alone (["Chapter 1 - Crimson", ...]): each is { text }, and {#} is its place in the list, 1 the first
//                        by: "groupId"   (optional) the field that says whose upload a chapter is, for `once`
//                 shown: true     the list is read from its page as a tab of the site shows it (BookVisit.shown), not as the site sends it: a list the page's script gets in a way
//                        only the page can (a signed request), or a site that refuses the extension's requests
//                 open: [{ selector: ".tabs button", says: "Chapters" }]    with `shown`: what is pressed on that page first, the tab the list is under (the first
//                        element of the selector with those words, numbers aside), up to 3 one after the other
//                 once: true      the list has its chapters more than once, one for each group that translates them: one of each is kept (raw-sources.js oneOfEach)
//                 gallery: "#thumbnail-container a"     a book that is one chapter of pictures, each on a page of its own (a doujin gallery, nhentai.net/g/<id>/ and
//                        its pages /g/<id>/1/ ... /26/): the links on the book's page to its pages, in order. The list is then that one chapter, the book's page
//                        itself, and its pictures are the picture on each page (`images` says where it is on them); list, boxes and json are not used
//     json      { match: "^https://example\\.com/novel/([^/?#]+)/(\\d+)", to: "https://example.com/api/novel/$1/chapters/$2", text: "body", next: "https://example.com/novel/$1/{next_number}" }
//               a chapter's text from the site's data (JSON) instead of its page, for a site whose pages a script fills in: the data's address from the chapter's,
//               where the text is in it (a text, or a list of paragraphs), and (optional) the next chapter's address ($1 as in match, {field} a field of the data).
//               In place of text, one of: pictures: "data.pages", picture: "image", prefix: "https://img.example.com"   a comic's pictures: the list of them, the
//               field of each that is its address (left out: the list is of addresses) and the server an address from the root is on; or, for an answer that is a
//               piece of a page (HTML), selector: the element that holds its text ("body": all of it), or images: the pictures' <img> elements
//     book      { title, author, description, cover, genre }      where a book's page says what the book is (selectors); titleDrop: parts inside the
//               title to leave out of it (a badge: "span.manga-title-badges")
//     shown     true when the chapters are read so: from the page as a tab of the site shows it, not as the site sends it
//     scroll    true, with `shown` and `images`: the page shows its pictures as it is scrolled; it is scrolled through in its tab
//     turn      "ArrowRight", in place of scroll: a reader that shows a page or two at a time: that key is pressed in its tab, page by page, until the chapter ends
//               (or "ArrowLeft", for one read from right to left; "ArrowDown", "PageDown")
//     nav       { next, prev }                                    the links to the next and previous chapter on a chapter's page (selectors)
//     under     ["/comics/"]                                     the folders of the site the rule was made in (Calibrate says it; it changes nothing by itself)
//     sections  [{ under: ["/novels/"], selector, toc, ... }]     a site with more than one kind of book (its comics and its novels): what is read otherwise in those
//               folders. Each is a rule of its own with every field above, the site left out, and is the only one used for an address in them (partAt)
//   }
(function (root) {
  const KEY = "userRules";
  const JUNK = "script, style, ins, iframe";
  const BOOK_FIELDS = ["title", "author", "description", "cover", "genre"];
  const TURNS = ["ArrowRight", "ArrowLeft", "ArrowDown", "PageDown"];
  const CHARSETS = ["utf-8", "gbk", "gb18030", "big5", "shift_jis", "euc-jp", "euc-kr", "windows-1251", "koi8-r", "windows-1252", "iso-8859-1"];
  const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
  const MAX_SELECTOR = 500;
  // "some-book-11fe7da3" -> "some-book": a last part of 8 letters and digits with a digit in it, in any part of the path
  const SLUG_TAIL = /-(?=[a-z]*\d)[a-z0-9]{8}$/;
  function dropSlugSuffix(url) {
    try {
      const u = new URL(String(url));
      u.pathname = u.pathname.split("/").map((part) => part.replace(SLUG_TAIL, "")).join("/");
      return u.href;
    } catch (e) {
      return url;
    }
  }

  const str = (v) => (typeof v === "string" ? v.trim() : "");

  // Parts of a rule that another file of the extension adds (addPart): { name, covers(raw) -> it reads a chapter or the list, so no text selector is needed,
  // validate(raw, spec, bad, host) -> puts its part of the input on spec, toRule(spec, own, base) -> puts what the engine runs on own }. None in this file.
  const parts = [];
  function addPart(part) {
    parts.push(part);
    if (Object.keys(lastStored).length) apply(lastStored); // (rules applied before the part was there are made again with it)
  }

  // "https://www.Example.com/book/1" or "www.example.com" -> "example.com"; "" when it is not one site.
  function cleanHost(input) {
    let t = str(input).toLowerCase();
    if (!t) return "";
    try {
      t = new URL(t.includes("://") ? t : "https://" + t).hostname;
    } catch (e) {
      return "";
    }
    t = t.replace(/^www\./, "");
    return HOST.test(t) ? t : "";
  }

  // ---------- a site with more than one kind of book (sections) ----------
  const FOLDER = /^\/(?:[^/?#\s]+\/){1,4}$/;
  const foldersIn = (v) => [...new Set((Array.isArray(v) ? v : []).map(str).filter((f) => FOLDER.test(f) && f.length <= 200))].slice(0, 10);
  // Of a rule's sections (or an engine's rule's), the one an address is in: its place, -1 for none
  function sectionAt(spec, url) {
    let path = "";
    try {
      path = new URL(String(url)).pathname;
    } catch (e) {
      return -1;
    }
    return (Array.isArray(spec && spec.sections) ? spec.sections : []).findIndex((s) => s && Array.isArray(s.under) && s.under.some((f) => path.startsWith(f)));
  }
  // The part of a rule that is for an address, as a rule of its own: the section it is in, else the rule without its sections
  function partAt(spec, url) {
    const i = sectionAt(spec, url);
    const { sections, ...rest } = spec || {};
    return i < 0 ? rest : { ...sections[i], host: spec.host };
  }
  // The rule with that part put in, for the folders the part says (part.under), in place of a section that has one of them. whole: as the rule for the rest of the
  // site instead; its other sections stay
  function withPart(spec, part, whole) {
    const under = foldersIn(part.under);
    const others = (Array.isArray(spec && spec.sections) ? spec.sections : []).filter((s) => !(s && Array.isArray(s.under) && s.under.some((f) => under.includes(f))));
    const { sections, host, name, ...own } = part;
    const all = whole ? others : others.concat({ ...own, under });
    const rest = whole ? { host, ...(name ? { name } : {}), ...own } : { ...(spec || {}), host };
    delete rest.sections;
    return { ...rest, ...(all.length ? { sections: all } : {}) };
  }
  // The saved rules changed (change: stored -> stored) for the part of the site's rule an address is in
  function inPart(stored, host, url, change) {
    const entry = stored && stored[host];
    if (!entry || sectionAt(entry.spec, url) < 0) return change(stored);
    const next = change({ ...stored, [host]: { ...entry, spec: partAt(entry.spec, url) } });
    return { ...next, [host]: { ...next[host], spec: withPart(entry.spec, next[host].spec) } };
  }

  // Is this a selector the browser can use? (Without a document, as in the service worker, it cannot be told: the engine copes with a bad one.)
  function selectorOk(sel) {
    if (typeof document === "undefined") return true;
    try {
      document.createDocumentFragment().querySelector(sel);
      return true;
    } catch (e) {
      return false;
    }
  }

  // Of a box's links, the one to the next page (it says next in its text, rel, class, title or aria-label, and not previous): its address, or "".
  // (toc.pages { kind: "next" }: a list whose pages are reached one at a time, with no bar of page numbers: novelnice.com's /chapters?page=2&sort=asc)
  const NEXT_PAGE = /(?:^|[^a-z])next(?![a-z])|下一|后一|後一|下頁|下页|次へ|次の|다음|следующ|далее|вперед|вперёд|suivante?(?![a-z])|siguiente|próxim[ao]|proxim[ao](?![a-z])|weiter(?![a-z])|nächste|tiếp|berikutnya|selanjutnya|sonraki|ถัดไป|التالي|›|»|→|>>/i;
  const PREV_PAGE = /(?:^|[^a-z])prev|(?:^|[^a-z])back(?![a-z])|上一|前一|上頁|上页|前へ|前の|이전|предыдущ|назад|précédent|anterior(?![a-z])|zurück|vorherige|trước|sebelumnya|önceki|ก่อนหน้า|السابق|‹|«|←|<</i;
  function nextPageIn(els, base) {
    for (const e of els || []) {
      const href = e && e.getAttribute && e.getAttribute("href");
      if (!href || /^\s*(javascript:|#)/i.test(href)) continue;
      const says = (x) => [typeof x.className === "string" ? x.className : "", x.getAttribute("title"), x.getAttribute("aria-label")].join(" ");
      // (an arrow drawn in a link with no words: what is around it can say it, <span class="page_next" title="Next page"><a>)
      const around = !String(e.textContent || "").trim() && e.parentElement && e.parentElement.getAttribute && e.parentElement.querySelectorAll("a").length === 1 ? e.parentElement : null;
      const hint = [e.textContent, e.getAttribute("rel"), says(e), around ? says(around) : ""].join(" ");
      if (!NEXT_PAGE.test(hint) || PREV_PAGE.test(hint)) continue;
      try {
        return new URL(href, base).href.split("#")[0];
      } catch (e2) {
        continue;
      }
    }
    return "";
  }

  // A link's text, with a space where one block in it ends and the next begins (<p>Chapter 1</p><p>Crimson</p>: "Chapter 1 Crimson"). The same as raw-sources.js
  // linkText, which the engine's own lists use; this one is for the lists made here, which also run where the engine is not (Detect's look at a page).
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

  // Where a chapter of the list leads: its link's href, or, in a list that is a menu (<option>s, FanFiction.net), its value: an address, or the part of one that
  // says which chapter (toc.option: { match, to }, the book's page and an address with $1 and {value} in it)
  function leadsTo(e, base, option) {
    if (e.tagName !== "OPTION") return e.getAttribute("href") || e.getAttribute("data-p2pread-href") || ""; // (the second: a row that is no link, toc.rows, put on it by BookVisit's pageRows)
    const v = String(e.getAttribute("value") || "").trim();
    if (!v || !option) return v;
    const m = new RegExp(option.match).exec(String(base));
    return m ? expand(option.to.split("{value}").join(encodeURIComponent(v)), m, base) : "";
  }
  // The rule for such a menu's addresses, from the one its script makes ("/s/1305/{value}/The-Story") on the book's page: the parts of it that are in the page's own
  // address too are this book's. (Or for rows that are no links: "/novel/the-story/{id}")
  function optionRule(url, page) {
    let u = null, p = null;
    const names = [];
    try {
      p = new URL(page);
      u = new URL(url.replace(/\{([^{}]+)\}/g, (_, name) => "p2pvalue" + (names.push(name) - 1) + "q"), page);
    } catch (e) {
      return null;
    }
    const bare = (h) => h.replace(/^www\./, "");
    if (p.protocol !== "https:" || !/p2pvalue/.test(u.href) || bare(u.hostname) !== bare(p.hostname)) return null;
    const esc = (t) => t.replace(/[.*+?^$(){}|[\]\\/]/g, "\\$&");
    const mine = p.pathname.split("/").filter(Boolean), its = u.pathname.split("/").filter(Boolean);
    const used = mine.filter((x, i) => !SECTION.test(x) && its.includes(x) && mine.indexOf(x) === i).slice(0, 8);
    const match = "^https://(?:www\\.)?" + esc(p.host.replace(/^www\./, "")) + mine.map((x, i) => "/" + (used.includes(x) && mine.indexOf(x) === i ? "([^/?#]+)" : SECTION.test(x) ? esc(x) : "[^/?#]+")).join("");
    const to = "https://" + p.host + its.map((x) => "/" + (used.includes(x) ? "$" + (used.indexOf(x) + 1) : x)).join("") + (/\/$/.test(u.pathname) ? "/" : "") + u.search;
    return { match, to: to.replace(/p2pvalue(\d+)q/g, (_, i) => "{" + names[i] + "}") };
  }

  // The rule for rows that are no links (toc.rows), from where two of them led: went [{ url, fields }, ...], page the book's page, rows every row's fields. What is not
  // the same in the two addresses is something each row has, under one name (its number, an id, a slug); what is the same and not in the book's address (the book's id)
  // is something they have too, when it is. null when the addresses cannot be made of what the rows have.
  function rowRule(went, page, rows) {
    const [a, b] = went || [];
    let ua = null, ub = null, p = null;
    try {
      ua = new URL(a.url);
      ub = new URL(b.url);
      p = new URL(page);
    } catch (e) {
      return null;
    }
    const cut = (u) => u.href.split("#")[0];
    if (cut(ua) === cut(ub) || ua.origin !== ub.origin || !sameSite(ua.href, p.hostname) || [cut(ua), cut(ub)].includes(cut(p))) return null;
    const all = (rows && rows.length ? rows : [a.fields, b.fields]).filter((f) => f && Object.keys(f).length);
    const fit = (k) => !/[{}]/.test(k) && k.length <= 80 && a.fields[k] !== undefined && b.fields[k] !== undefined && a.fields[k] !== "" && b.fields[k] !== "" && all.filter((f) => f[k] !== undefined).length >= all.length * 0.9;
    const rank = (k) => (/(?:^|[._-]|[a-z])(?:slug|path|href|url|link)$/i.test(k) ? 0 : /(?:^|[._-]|[a-z])(?:id|uuid|hash)$/i.test(k) ? 1 : /number|num$|no$|chapter|index|order/i.test(k) ? 2 : 3) - (k[0] === "@" && k !== "@key" ? 0.5 : 0);
    const names = Object.keys(a.fields).filter(fit).sort((x, y) => rank(x) - rank(y) || x.length - y.length);
    // (one that tells the rows apart: as many values as there are rows)
    const apart = names.filter((k) => a.fields[k] !== b.fields[k] && new Set(all.map((f) => f[k])).size >= all.length * 0.9);
    const abs = (v) => {
      try {
        return cut(new URL(v, page));
      } catch (e) {
        return "";
      }
    };
    const whole = apart.find((k) => /[/?]/.test(a.fields[k]) && abs(a.fields[k]) === cut(ua) && abs(b.fields[k]) === cut(ub));
    if (whole) return { match: "^https://(?:www\\.)?" + p.host.replace(/^www\./, "").replace(/\./g, "\\.") + "/", to: "{" + whole + "}" };
    const plain = (t) => {
      try {
        return decodeURIComponent(t);
      } catch (e) {
        return t;
      }
    };
    // a part of the address, of one of the row's fields, or two ("12-the-lamp")
    const made = (s, t) => {
      const one = (x, y, keys) => {
        for (const k of keys) {
          const v = plain(a.fields[k]).replace(/^\//, ""), w = plain(b.fields[k]).replace(/^\//, "");
          for (let i = v ? x.indexOf(v) : -1; i >= 0; i = x.indexOf(v, i + 1)) {
            const pre = x.slice(0, i), post = x.slice(i + v.length);
            // (not the end of a longer number: 1 in "chapter-21")
            if (/\d$/.test(pre) && /^\d/.test(v) || /^\d/.test(post) && /\d$/.test(v)) continue;
            if (y === pre + w + post) return [pre, k, post];
            if (keys === apart && y.startsWith(pre + w)) {
              const rest = one(post, y.slice(pre.length + w.length), apart.filter((o) => o !== k).concat([]));
              if (rest) return [pre, k, ...rest];
            }
          }
        }
        return null;
      };
      const parts = one(s, t, apart);
      return parts && parts.map((x, i) => (i % 2 ? "{" + x + "}" : encodeURI(x))).join("");
    };
    const known = new Set(p.pathname.split("/").filter(Boolean));
    const same = (s) => {
      if (known.has(s) || s.length < 2 || !/\d|-/.test(s)) return s; // (a word of the site's own: /read/)
      const k = names.find((n) => a.fields[n] === plain(s) && b.fields[n] === plain(s));
      return k ? "{" + k + "}" : s;
    };
    const join = (s, t) => (s === t ? same(s) : made(plain(s), plain(t)));
    const sa = ua.pathname.split("/"), sb = ub.pathname.split("/");
    if (sa.length !== sb.length) return null;
    const path = sa.map((s, i) => join(s, sb[i]));
    const qa = [], qb = [];
    ua.searchParams.forEach((v, k) => qa.push([k, v]));
    ub.searchParams.forEach((v, k) => qb.push([k, v]));
    if (qa.length !== qb.length || qa.some(([k], i) => k !== qb[i][0])) return null;
    const query = qa.map(([k, v], i) => [k, v === qb[i][1] ? same(v) : made(v, qb[i][1])]);
    if (path.includes(null) || query.some((x) => !x[1])) return null;
    return optionRule(ua.origin + path.join("/") + (query.length ? "?" + query.map(([k, v]) => encodeURIComponent(k) + "=" + v).join("&") : ""), page);
  }

  // A chapter's name as its link says it, without the parts that are not it (toc.titleDrop: the date in a small element); titleIn: the parts that are (toc.titleIn)
  const NO_NAME = /^(?:n\/a|none|null|undefined|untitled|no (?:title|name)|[-–—.\s]*)$/i; // (what stands there when a chapter has no name of its own)
  function nameIn(a, titleDrop, titleIn) {
    if (titleIn) {
      const said = []; // (each once: a row can be there twice, for a phone and for a wide window)
      try {
        for (const e of a.querySelectorAll(titleIn)) {
          const t = linkText(e);
          if (t && !NO_NAME.test(t) && !said.some((s) => s.includes(t))) said.push(t);
        }
      } catch (x) {
        said.length = 0;
      }
      if (said.length) return said.join(" ");
    }
    if (!titleDrop) return linkText(a);
    const copy = a.cloneNode(true);
    try {
      copy.querySelectorAll(titleDrop).forEach((n) => n.remove());
    } catch (e) {
      // a selector the browser cannot use: the whole text is the title
    }
    return linkText(copy);
  }

  // The address is https and on the rule's own site (or one of its subdomains).
  function sameSite(url, host) {
    try {
      const u = new URL(url);
      const h = u.hostname.replace(/^www\./, "");
      return u.protocol === "https:" && (h === host || h.endsWith("." + host));
    } catch (e) {
      return false;
    }
  }

  // The built-in rule of a site (as it was written), or null: the rule a person's own sits on top of.
  function baseFor(host) {
    return host && typeof RawSources !== "undefined" && RawSources.rawRule ? RawSources.rawRule(host) : null;
  }

  // The page numbers of a pagination bar: the links (their addresses) that are one address with one number changed (...?page=2, ...?page=3, ...?page=76).
  // Answers { max, min, template, param, urls }: the highest and lowest number, the address with {n} where the number goes (the query parameter's name when it is
  // one), and the address of every page from 2 to the highest number. null when the links are not page numbers (no group of two or more that differ in one number).
  function pagerOf(hrefs, base) {
    const items = [];
    for (const h of hrefs || []) {
      let u = null;
      try {
        u = new URL(h, base);
      } catch (e) {
        continue;
      }
      if (u.protocol !== "https:") continue;
      const tail = u.pathname + u.search;
      items.push({ u, tail, nums: (tail.match(/\d+/g) || []).map(Number) });
    }
    const groups = new Map();
    for (const it of items) {
      const key = it.u.origin + it.tail.replace(/\d+/g, "#");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    }
    let best = null;
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const varying = [];
      for (let i = 0; i < members[0].nums.length; i++) if (new Set(members.map((m) => m.nums[i])).size > 1) varying.push(i);
      if (varying.length !== 1) continue; // (not one number that changes)
      if (!best || members.length > best.members.length) best = { members, at: varying[0] };
    }
    if (!best) return null;
    const numbers = best.members.map((m) => m.nums[best.at]);
    const max = Math.max(...numbers);
    const min = Math.min(...numbers);
    if (!(max >= 2) || max > 1000) return null;
    const top = best.members[numbers.indexOf(max)];
    let seen = -1;
    const tail = top.tail.replace(/\d+/g, (d) => (++seen === best.at ? "{n}" : d));
    const template = top.u.origin + tail;
    const param = (/[?&]([^=&#]+)=\{n\}/.exec(tail) || [])[1] || "";
    const urls = [];
    for (let n = 2; n <= max; n++) urls.push(template.replace("{n}", String(n)));
    return { max, min, template, param, urls };
  }

  // The address of the list's page after this one, for pages counted (toc.pages { kind: "counted", url }): "?toc={n}" is that part of the query, anything else what comes
  // after the list's own address ("page/{n}/")
  function pageAfter(address, template) {
    try {
      const u = new URL(address);
      u.hash = "";
      const asked = /^\?(.+)=\{n\}$/.exec(template);
      if (asked) {
        u.searchParams.set(asked[1], String((Number(u.searchParams.get(asked[1])) || 1) + 1));
        return u.href;
      }
      const tail = template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace("{n}", "(\\d+)");
      const at = new RegExp("^(.*/)" + tail + "$").exec(u.pathname);
      u.pathname = (at ? at[1] : u.pathname.replace(/\/*$/, "/")) + template.replace("{n}", String((at ? Number(at[2]) : 1) + 1));
      return u.href;
    } catch (e) {
      return "";
    }
  }
  // ... and that part, from the links of a bar of page numbers and the list's address: "" when they are not that address with a number
  function countedFrom(hrefs, address) {
    const found = pagerOf(hrefs.map((h) => String(h || "").split("#")[0]), address);
    if (!found) return "";
    if (found.param) return "?" + found.param + "={n}";
    const own = String(address).split(/[?#]/)[0].replace(/\/*$/, "/");
    return found.template.startsWith(own) ? found.template.slice(own.length) : "";
  }

  // How to get a novel's list page from any address of it (toc.listUrl: { match, to }), from one list page and the address of one chapter on it: the list page's
  // last path part is the book (its slug or id), and the chapter's address holds it too. The pair is tried on the chapter and must give back the list page,
  // else null. `withQuery`: the list is the site's data (/api/...?offset=0&limit=100), whose query is part of the address kept (a page's is its page number);
  // it may be on a part of the site of its own (api.example.com).
  // `bookHref`: the book's page, when it is not the list's (a site that names the book in the query: /novel?id=<book>, its chapters /reader?novel=<book>&chapter=1).
  // A book can take more than one part of the address (lncrawler.monster's /novels/<novel>/<source>/, a folder of books /12/12345/): the parts before its last
  // that the list's address says too are $1, $2..., and the last is the number after them.
  const SECTION = /^(?:[a-z]|(?:light|web)?-?novels?|books?|series|serie|stor(?:y|ies)|fictions?|works?|titles?|manga|manhwa|manhua|comics?|webtoons?|toons?|galler(?:y|ies)|read|reader|reading|view|viewer|ch|chap|chaps|chapters?|chapter-?lists?|episodes?|ep|toc|contents?|catalog|info|details?|list|txt|html|api|index)$/i; // a part of an address that is the site's own word, the same for every book
  function listUrlRule(listPage, chapterHref, withQuery, bookHref) {
    let page = null;
    let chapter = null;
    try {
      page = new URL(listPage);
      chapter = new URL(chapterHref, listPage);
    } catch (e) {
      return null;
    }
    const bare = (h) => h.replace(/^www\./, "");
    if (page.protocol !== "https:" || (bare(chapter.hostname) !== bare(page.hostname) && !(withQuery && sameSite(page.href, bare(chapter.hostname))))) return null;
    // a site that names the book in the query (/list?toon=4132, /view?toon=4132&num=7) has no address rule: it cannot say the query, and the first path part is not the book
    // (forEach, not for...of: a Firefox content script cannot iterate the page's URLSearchParams)
    const paramsOf = (u) => {
      const out = [];
      u.searchParams.forEach((v, k) => out.push([k, v]));
      return out;
    };
    const sameQuery = (a, b) => paramsOf(a).length === paramsOf(b).length && paramsOf(a).every(([k, v]) => b.searchParams.get(k) === v);
    if (!withQuery && paramsOf(page).some(([k, v]) => v.length >= 2 && chapter.searchParams.get(k) === v)) return null;
    const pageParts = page.pathname.split("/").filter(Boolean);
    const chapterParts = chapter.pathname.split("/").filter(Boolean);
    const esc = (t) => t.replace(/[.*+?^$(){}|[\]\\/]/g, "\\$&");
    // The part of the list page's address that is the book: one the chapter's address holds too. The last part usually is (/book/390935), but a list can sit
    // under the book (/novels/<slug>/chapters), then the book is the part that looks like a slug or an id (it has a digit or a hyphen), tried first; before
    // it, a part the book's own page has in its address, when that is known (a book can have a name of one word).
    const sluglike = (t) => /\d|-/.test(t);
    // What is before the book's part in the address: the chapter's path, or the book's own page's where that is another (/read/<book>/<chapter>, /manga/<book>):
    // the list is asked for from either
    let bookParts = [];
    try {
      bookParts = bookHref ? new URL(bookHref).pathname.split("/").filter(Boolean) : [];
    } catch (e) {
      bookParts = [];
    }
    const rank = (t) => (bookParts.includes(t) && !SECTION.test(t) ? 0 : sluglike(t) ? 1 : 2);
    const spots = pageParts.map((t, i) => i).filter((i) => chapterParts.includes(pageParts[i])).reverse();
    spots.sort((x, y) => rank(pageParts[x]) - rank(pageParts[y]));
    // (its parts that are this book's too, and not the site's own words, are not kept as they are: `vars`, the ones the list's address says, and any other)
    let vars = [];
    const plain = (t) => {
      try {
        return decodeURIComponent(t);
      } catch (e) {
        return t;
      }
    };
    const saidThere = new Set([...pageParts.map(plain), ...paramsOf(page).map(([, v]) => v)]);
    const lead = (at) => {
      vars = [];
      const path = (list) => list.map((x) => esc(x) + "/").join("");
      const mine = chapterParts.slice(0, at);
      const i = bookParts.indexOf(chapterParts[at]);
      const its = i < 0 ? mine : bookParts.slice(0, i);
      const part = (x) => {
        if (SECTION.test(x)) return esc(x);
        if (saidThere.has(plain(x)) && vars.length < 8) {
          vars.push(plain(x));
          return "([^/?#]+)";
        }
        return sluglike(x) || withQuery ? "[^/?#]+" : esc(x);
      };
      if (path(its) === path(mine)) return mine.map((x) => part(x) + "/").join("");
      if (its.length !== mine.length || !mine.some((x, k) => x === its[k] && !SECTION.test(x))) return "(?:" + path(mine) + "|" + path(its) + ")";
      return mine.map((x, k) => (x === its[k] ? part(x) : "(?:" + esc(x) + "|" + esc(its[k]) + ")") + "/").join("");
    };
    // The list's address with those parts in it: $1, $2..., the book's own part ($1 in `to`) after them
    const numbered = (to) => {
      const m = vars.length ? /^(https?:\/\/[^/?#]+)([^?]*)(?:\?(.*))?$/.exec(to) : null;
      if (!m) return to;
      const as = (x) => {
        const i = vars.indexOf(plain(x));
        return x.includes("$1") ? x.split("$1").join("$" + (vars.length + 1)) : i >= 0 ? "$" + (i + 1) : x;
      };
      return m[1] + m[2].split("/").map(as).join("/") + (m[3] === undefined ? "" : "?" + m[3].split("&").map((q) => (q.includes("=") ? q.slice(0, q.indexOf("=") + 1) + as(q.slice(q.indexOf("=") + 1)) : q)).join("&"));
    };
    // The book's id is the front or the end of its part of the chapter's address: /titles/eDkG7r6D-global-deities/... has its data at
    // api.novelbuddy.me/titles/eDkG7r6D/chapters
    const idInPart = () => {
      const idLike = (t) => t.length >= 2 && /\d|[A-Z]/.test(t);
      for (let i = 0; i < chapterParts.length; i++) {
        const part = chapterParts[i];
        if (i === chapterParts.length - 1 && !bookParts.includes(part)) continue; // (the chapter's own part)
        const front = /^([^\-_.]+)[-_.]/.exec(part);
        const end = /[-_.]([^\-_.]+)$/.exec(part);
        for (const [found, pattern] of [[front, "([^/?#_.-]+)[_.-][^/?#]*"], [end, "[^/?#]*[_.-]([^/?#_.-]+)"]]) {
          const id = found ? found[1] : "";
          if (!idLike(id)) continue;
          const at = pageParts.indexOf(id);
          let key = "";
          if (at < 0) page.searchParams.forEach((v, k) => { if (!key && v === id) key = k; });
          if (at < 0 && !key) continue;
          const match = "^https://(?:www\\.)?" + esc(bare(chapter.host)) + "/" + lead(i) + pattern + "(?:[/?#]|$)";
          let to = "";
          if (at >= 0) to = page.origin + "/" + pageParts.slice(0, at).concat("$1", pageParts.slice(at + 1)).join("/") + (page.pathname.endsWith("/") ? "/" : "") + page.search;
          else {
            const u = new URL(page.href);
            u.searchParams.set(key, "\u0000");
            to = u.href.split("#")[0].split("%00").join("$1");
          }
          to = numbered(to);
          const m = new RegExp(match).exec(chapter.href);
          if (m && expand(to, m, chapter.href).split("#")[0] === page.href.split("#")[0]) return { match, to };
        }
      }
      return null;
    };
    // For the site's data (withQuery), the book can be inside a query value that is a path of the site: /api/reader?resource=chapters&path=%2Fmanhua%2F<book>%2F
    // (manhuatop.org); the same book's part of the chapter's address, a slug or an id, becomes $1 there
    const idInValue = () => {
      for (const [k, v] of paramsOf(page)) {
        const inside = v.split(/[/?#&=]/);
        // (... or the value is the book's id itself, ?mangaId=8kL3 for /novel/8kL3/<chapter>)
        for (const part of chapterParts.filter((p) => sluglike(p) || (p === v && p.length >= 2 && /[A-Z]/.test(p)))) {
          if (!inside.includes(part)) continue;
          const at = chapterParts.indexOf(part);
          if (at === chapterParts.length - 1 && !bookParts.includes(part) && (bookParts.length || /^\d{1,3}$/.test(part))) continue; // (the chapter's own: 1 of /chapter/1 is not the 1 of ?page=1)
          const match = "^https://(?:www\\.)?" + esc(bare(chapter.host)) + "/" + lead(at) + "([^/?#]+)(?:[/?#]|$)";
          const u = new URL(page.href);
          u.searchParams.set(k, v === part ? "\u0000" : v.split("/" + part + "/").join("/\u0000/").split("/" + part + "?").join("/\u0000?").replace(new RegExp("/" + esc(part) + "$"), "/\u0000"));
          let to = u.href.split("%00").join("$1");
          if (!to.includes("$1")) continue;
          to = numbered(to);
          try {
            const m = new RegExp(match).exec(chapter.href);
            const back = m ? new URL(expand(to, m, chapter.href)) : null;
            if (back && back.origin + back.pathname === page.origin + page.pathname && sameQuery(back, page)) return { match, to };
          } catch (e) {
            // not this part
          }
        }
      }
      return null;
    };
    for (const ti of spots) {
      if (withQuery && !sluglike(pageParts[ti])) {
        const byId = idInPart() || idInValue(); // (before a part that is only the same word: "titles")
        if (byId) return byId;
      }
      const at = chapterParts.indexOf(pageParts[ti]);
      const match = "^https://(?:www\\.)?" + esc(bare(chapter.host)) + "/" + lead(at) + "([^/?#]+)(?:[/?#]|$)";
      const to = numbered(page.origin + "/" + pageParts.slice(0, ti).concat("$1", pageParts.slice(ti + 1)).join("/") + (page.pathname.endsWith("/") ? "/" : "") + (withQuery ? page.search : ""));
      let back = "";
      try {
        const m = new RegExp(match).exec(chapter.href);
        back = m ? expand(to, m, chapter.href) : "";
      } catch (e) {
        back = "";
      }
      if (back && back.split(/[?#]/)[0] === page.origin + page.pathname) return { match, to };
    }
    if (withQuery) {
      const inValue = idInValue();
      if (inValue) return inValue;
      // ... or the book is in the query of the chapter's address, and of the book's: any address of the site with it there (novelarchive.st)
      const inQuery = (u) => {
        const out = [];
        if (u) u.searchParams.forEach((v, k) => { if (v.length >= 2 && sluglike(v)) out.push([k, v]); });
        return out;
      };
      let book = null;
      try {
        book = bookHref ? new URL(bookHref) : null;
      } catch (e) {
        book = null;
      }
      for (const [name, value] of inQuery(chapter)) {
        const at = pageParts.indexOf(value);
        const key = at < 0 ? (inQuery(page).find(([, v]) => v === value) || [])[0] : "";
        if (at < 0 && !key) continue;
        const names = [...new Set([name, ...inQuery(book).filter(([, v]) => v === value).map(([k]) => k)])];
        const match = "^https://(?:www\\.)?" + esc(bare(chapter.host)) + "/[^?#]*\\?(?:[^#]*&)?(?:" + names.map(esc).join("|") + ")=([^&#]+)";
        let to = "";
        if (at >= 0) to = page.origin + "/" + pageParts.slice(0, at).concat("$1", pageParts.slice(at + 1)).join("/") + (page.pathname.endsWith("/") ? "/" : "") + page.search;
        else {
          const u = new URL(page.href);
          u.searchParams.set(key, "\u0000");
          to = u.href.split("#")[0].split("%00").join("$1");
        }
        const back = (u) => {
          const m = u && new RegExp(match).exec(u.href);
          return m ? expand(to, m, u.href).split("#")[0] : "";
        };
        if (back(chapter) === page.href.split("#")[0] && (!book || back(book) === back(chapter))) return { match, to };
      }
      const byId = idInPart();
      if (byId) return byId;
    }
    return null;
  }

  // spec (anything) -> { ok, errors: [{ field, message }], spec: the cleaned copy }. Unknown fields are dropped. `base`: the built-in rule of the site, if
  // it has one (then the chapter selector may be left out, the built-in one is kept).
  function validate(input, base) {
    const errors = [];
    const bad = (field, message) => errors.push({ field, message });
    const raw = input && typeof input === "object" ? input : {};
    const spec = {};

    const host = cleanHost(raw.host);
    if (!host) bad("host", "Give one site, like example.com (no path, no wildcard).");
    else spec.host = host;
    if (str(raw.name)) spec.name = str(raw.name).slice(0, 80);

    const selectorField = (field, value, required) => {
      const v = str(value);
      if (!v) {
        if (required) bad(field, "This is needed: a CSS selector, like div.content.");
        return "";
      }
      if (v.length > MAX_SELECTOR) bad(field, "Too long for a selector.");
      else if (!selectorOk(v)) bad(field, "The browser cannot use this selector.");
      else return v;
      return "";
    };

    // A field of the site's data: a name, or names joined by dots (data.chapters, items.0.title).
    const pathField = (field, value, required, example) => {
      const v = str(value);
      if (!v) {
        if (required) bad(field, "This is needed: a field of the data, like " + example + ".");
        return "";
      }
      if (v.length > 100 || !/^(?:[\w$@-]+|\*)(\.(?:[\w$@-]+|\*))*$/.test(v)) bad(field, "A field's name, or names joined by dots, like " + example + ".");
      else return v;
      return "";
    };
    // An address made from parts ($1, {field}): on the rule's own site whatever the parts are.
    const templateField = (field, value, required) => {
      const v = str(value);
      if (!v) {
        if (required) bad(field, "This is needed: an address, like https://" + (host || "example.com") + "/novel/$1/{number}.");
        return "";
      }
      if (v.length > 300) bad(field, "Too long for an address.");
      else if (host && !sameSite(expand(v.replace(/\{[^{}]*\}/g, "x"), ["", "x", "x", "x", "x", "x", "x", "x", "x", "x"], "https://" + host + "/"), host)) bad(field, "The address must be on " + host + ".");
      else return v;
      return "";
    };
    const regexField = (field, value) => {
      const v = str(value);
      try {
        if (v) new RegExp(v);
        else throw new Error("empty");
      } catch (e) {
        bad(field, "The pattern is not a valid regular expression.");
        return "";
      }
      return v;
    };

    // The server a comic's pictures are on, put before their addresses
    const serverField = (field, value) => {
      const prefix = str(value).replace(/\/+$/, "");
      if (!prefix) return "";
      try {
        const u = new URL(prefix);
        if (u.protocol === "https:" && !u.search && !u.hash && !u.username && !u.password && prefix.length <= 200) return prefix;
      } catch (e) {
        // not an address
      }
      bad(field, "An https address with no ? or #, like https://img.example.com.");
      return "";
    };

    // (the chapter text selector is needed for a site with nothing built in, unless the spec is for the chapter list: "Detect with AI" on a book's page saves the
    // list before any chapter's page has been looked at, and the list must work without waiting for the text selector; or the text is read from the site's data)
    const hasJson = raw.json && typeof raw.json === "object" && ["match", "to", "text", "pictures", "selector", "images"].some((k) => str(raw.json[k]));
    const sp = raw.scriptPictures && typeof raw.scriptPictures === "object" && (str(raw.scriptPictures.name) || str(raw.scriptPictures.prefix)) ? raw.scriptPictures : null;
    const covered = parts.some((p) => typeof p.covers === "function" && p.covers(raw)); // (a part added by another file reads the chapter or the list)
    const selector = selectorField("selector", raw.selector, !base && !(raw.toc && typeof raw.toc === "object") && !hasJson && !str(raw.images) && !sp && !covered);
    if (selector) spec.selector = selector;
    const images = selectorField("images", raw.images, false);
    if (images) spec.images = images;
    if (sp) {
      // the chapter's pictures from a list in the page's script: a variable's name (never run: the page's text is only looked through for it), and the server
      // its addresses are on
      const name = str(sp.name);
      const scriptPictures = {};
      if (/^[A-Za-z_$][\w$]{0,79}$/.test(name)) scriptPictures.name = name;
      else bad("scriptPictures.name", "The name of a variable in the page's script, like chapterImages.");
      if (sp.base64 === true) scriptPictures.base64 = true;
      const prefix = serverField("scriptPictures.prefix", sp.prefix);
      if (prefix) scriptPictures.prefix = prefix;
      if (scriptPictures.name) spec.scriptPictures = scriptPictures;
    }
    if (raw.words && typeof raw.words === "object") {
      // the words a page lays over its pictures: where they are in the page's own data (picture-words.js reads them)
      const words = {};
      const script = str(raw.words.script);
      if (/^[\w$-]{1,80}$/.test(script)) words.script = script;
      else bad("words.script", "The name of the data in the page that has the words, like ocr-json.");
      for (const [k, needed, example] of [["items", false, "pages"], ["picture", true, "image"], ["texts", true, "texts"], ["text", true, "text"], ["box", true, "box"], ...["style", "kind", "fill", "back", "outline"].map((f) => [f, false, "color.fill"])]) {
        const field = pathField("words." + k, raw.words[k], needed, example);
        if (field) words[k] = field;
      }
      if (!spec.images && !spec.scriptPictures && !(base && (base.images || base.pictures))) bad("words", "These go with the chapter's pictures: say where those are too.");
      spec.words = words;
    }
    if (raw.shown === true && !hasJson) spec.shown = true;
    if (raw.scroll === true && spec.shown && spec.images) spec.scroll = true;
    if (raw.turn !== undefined && raw.turn !== "" && spec.shown && spec.images) {
      if (TURNS.includes(raw.turn)) {
        spec.turn = raw.turn;
        delete spec.scroll;
      } else bad("turn", "The key that turns the page: " + TURNS.join(", ") + ".");
    }
    if (raw.slugSuffix === true) spec.slugSuffix = true;
    if (raw.illustrations === true) spec.illustrations = true;
    const junk = selectorField("junk", raw.junk, false);
    if (junk) spec.junk = junk;
    const junkLines = (Array.isArray(raw.junkLines) ? raw.junkLines : typeof raw.junkLines === "string" ? raw.junkLines.split("|") : []).map((l) => str(l).replace(/\s+/g, " ").slice(0, 300)).filter((l) => /[^*#\s]/.test(l));
    if (junkLines.length) spec.junkLines = [...new Set(junkLines)].slice(0, 60);

    const charset = str(raw.charset).toLowerCase();
    if (charset) {
      let known = true;
      try {
        new TextDecoder(charset);
      } catch (e) {
        known = false;
      }
      if (known) spec.charset = charset;
      else bad("charset", "The browser does not know this encoding.");
    }

    if (raw.toc && typeof raw.toc === "object") {
      const t = raw.toc;
      const toc = {};
      const j = t.json && typeof t.json === "object" && (str(t.json.link) || str(t.json.title) || str(t.json.items)) ? t.json : null;
      const gallery = j ? "" : selectorField("toc.gallery", t.gallery, false);
      const list = j || gallery ? "" : selectorField("toc.list", t.list, false);
      const boxes = j || gallery ? "" : selectorField("toc.boxes", t.boxes, false);
      if (gallery) toc.gallery = gallery; // (one chapter, the book's page: no list of links, no order, no pages of the list)
      else if (j) {
        // the list is the site's data
        const json = {};
        const items = pathField("toc.json.items", j.items, false, "data.chapters");
        if (items) json.items = items;
        // (one field, or a name made of several: "{title} {subtitle}")
        const parts = str(j.title).match(/\{[^{}]*\}/g);
        const title = !parts ? pathField("toc.json.title", j.title, true, "title") : str(j.title).length <= 200 && parts.length <= 4 && parts.every((p) => pathField("toc.json.title", p.slice(1, -1), true, "title")) ? str(j.title) : "";
        if (title) json.title = title;
        const link = templateField("toc.json.link", j.link, true);
        if (link) json.link = link;
        const page = str(j.page);
        if (page && /^[\w.[\]-]{1,40}$/.test(page)) json.page = page;
        else if (page) bad("toc.json.page", "The name of a part of the address, like offset or page.");
        const count = pathField("toc.json.count", j.count, false, "total");
        if (count) json.count = count;
        const pages = pathField("toc.json.pages", j.pages, false, "last_page");
        if (pages && !count) json.pages = pages;
        const by = pathField("toc.json.by", j.by, false, "groupId");
        if (by) json.by = by;
        // (the data the list's page has in itself: no address of its own)
        const script = str(j.script);
        if (script && /^[\w$-]{1,80}$/.test(script)) json.script = script;
        else if (script) bad("toc.json.script", "The name the page's data has in it, like __NEXT_DATA__.");
        if (!json.script && !(t.listUrl && str(t.listUrl.to))) bad("toc.listUrl", "Say where the list's data is: the list's address.");
        toc.json = json;
      } else if (list) toc.list = list;
      else if (boxes) {
        toc.boxes = boxes;
        const pick = str(t.pick).toLowerCase() || "first";
        if (pick === "first" || pick === "last" || /^\d{1,3}$/.test(pick)) toc.pick = pick;
        else bad("toc.pick", 'Use "first", "last" or a number.');
      } else if (str(t.list) === "" && str(t.boxes) === "" && str(t.gallery) === "") bad("toc.list", "The chapter list needs the links' selector, like ul.chapters a.");
      if (t.reverse && !gallery) toc.reverse = true;
      const titleDrop = j || gallery ? "" : selectorField("toc.titleDrop", t.titleDrop, false); // (the parts of a page's links; data has none)
      if (titleDrop) toc.titleDrop = titleDrop;
      const titleIn = j || gallery ? "" : selectorField("toc.titleIn", t.titleIn, false);
      if (titleIn) toc.titleIn = titleIn;
      if (!j && !gallery && t.shown === true) toc.shown = true;
      // (a list that is a menu whose options say only which chapter it is)
      if (toc.list && t.option && typeof t.option === "object") {
        const match = str(t.option.match), to = str(t.option.to);
        let regexOk = !!match;
        try {
          new RegExp(match);
        } catch (e) {
          regexOk = false;
        }
        if (!regexOk) bad("toc.option", "The pattern is not a valid regular expression.");
        else if (!to.includes("{value}") || !sameSite(expand(to.replace("{value}", "2"), [], "https://" + (host || "example.com") + "/"), host || "example.com")) bad("toc.option", "An address on the same site with {value} where the option's value goes.");
        else toc.option = { match, to };
      }
      // (a list whose rows are no links: the address of each, from what the row has in it)
      if (toc.list && toc.shown && t.rows && typeof t.rows === "object") {
        const match = str(t.rows.match), to = str(t.rows.to);
        let regexOk = !!match;
        try {
          new RegExp(match);
        } catch (e) {
          regexOk = false;
        }
        const whole = /^\{[^{}]{1,80}\}$/.test(to); // (a field that is the whole address)
        if (!regexOk) bad("toc.rows", "The pattern is not a valid regular expression.");
        else if (!whole && (to.length > 300 || !/\{[^{}]{1,80}\}/.test(to) || !sameSite(expand(to.replace(/\{[^{}]+\}/g, "2"), [], "https://" + (host || "example.com") + "/"), host || "example.com"))) bad("toc.rows", "An address on the same site with {field} where a part of the row goes.");
        else toc.rows = { match, to };
      }
      if (toc.shown && Array.isArray(t.open)) {
        const open = t.open.slice(0, 3).map((o) => ({ selector: selectorField("toc.open", o && o.selector, false), ...(str(o && o.says) ? { says: str(o.says).slice(0, 40) } : {}), ...(o && o.each === true ? { each: true } : {}) })).filter((o) => o.selector);
        if (open.length) toc.open = open;
      }
      const inPage = !j || !!(toc.json && toc.json.script); // (a list of links, or data in the page itself: the list's other pages are pages of the site)
      if (!j && !gallery && t.pages && t.pages.kind === "button") {
        const buttons = selectorField("toc.pages", t.pages.selector, true);
        if (!toc.shown) bad("toc.pages", "A list that pages with a button is read as its page is shown.");
        else if (buttons) toc.pages = { kind: "button", selector: buttons };
      } else if (inPage && !gallery && t.pages && t.pages.kind === "counted") {
        const url = str(t.pages.url);
        if (/^(?:\?[\w$.[\]-]{1,40}=\{n\}|(?:[\w.~-]+\/)*[\w.~-]*\{n\}[\w.~-]*\/?)$/.test(url)) toc.pages = { kind: "counted", url };
        else bad("toc.pages.url", 'Where the page\'s number goes, like "?page={n}" or "page/{n}/".');
      } else if (inPage && !gallery && t.pages && typeof t.pages === "object" && t.pages.kind !== "button" && str(t.pages.selector)) {
        const selector2 = selectorField("toc.pages", t.pages.selector, false);
        const kind = t.pages.kind === "options" ? "options" : t.pages.kind === "numbered" ? "numbered" : t.pages.kind === "next" ? "next" : "links";
        if (selector2) toc.pages = { kind, selector: selector2, ...(kind === "options" ? { attr: str(t.pages.attr) || "value" } : {}) };
        // (a menu whose options say only the page's number, its address made by the page's script: url "?p={value}", from the list page's address)
        const url = str(t.pages.url);
        if (selector2 && kind === "options" && url) {
          if (url.length <= 200 && url.includes("{value}") && !/\s|^[a-z][\w+.-]*:(?!\/\/)/i.test(url) && sameSite(new URL(url.replace("{value}", "2"), "https://" + (host || "example.com") + "/").href, host || "example.com")) toc.pages.url = url;
          else bad("toc.pages.url", 'An address on the same site with {value} where the option\'s value goes, like "?p={value}".');
        }
      }
      if (!j && !gallery && t.sort === "number") toc.sort = "number"; // (the list in the order its titles' numbers say)
      if (!gallery && t.once === true) toc.once = true; // (one of each chapter)
      if (t.gap !== undefined && t.gap !== "" && t.gap !== null) {
        const gap = Number(t.gap);
        if (Number.isFinite(gap) && gap >= 500 && gap <= 30000) toc.gap = Math.round(gap);
        else bad("toc.gap", "Between 500 and 30000 milliseconds.");
      }
      if (t.listUrl && typeof t.listUrl === "object" && (str(t.listUrl.match) || str(t.listUrl.to))) {
        const match = str(t.listUrl.match);
        const to = str(t.listUrl.to);
        let regexOk = !!match;
        try {
          if (match) new RegExp(match);
        } catch (e) {
          regexOk = false;
        }
        if (!match || !regexOk) bad("toc.listUrl", "The pattern is not a valid regular expression.");
        else if (!to) bad("toc.listUrl", "Say what the list's address is, like https://example.com/list/$1.");
        else if (host && !sameSite(expand(to, [], "https://" + host + "/"), host)) bad("toc.listUrl", "The list must be on " + host + ".");
        else toc.listUrl = { match, to };
      }
      // (the list's address is asked with a POST, as the page's own script asks it: the Madara theme's <book>/ajax/chapters/)
      if (t.post === true && toc.listUrl && !toc.json && !gallery) toc.post = true;
      if (Object.keys(toc).length) spec.toc = toc;
    }

    // a chapter split over pages: its next page is followed when the link's address is the chapter's own with a page number put in (RawSources.partOf)
    if (raw.parts === true) spec.parts = true;

    if (hasJson) {
      // the chapter's text from the site's data
      const j = raw.json;
      const json = {};
      const match = regexField("json.match", j.match);
      if (match) json.match = match;
      const to = templateField("json.to", j.to, true);
      if (to) json.to = to;
      if (str(j.pictures)) {
        const pictures = pathField("json.pictures", j.pictures, true, "data.pages");
        if (pictures) json.pictures = pictures;
        const picture = pathField("json.picture", j.picture, false, "image");
        if (picture) json.picture = picture;
        const prefix = serverField("json.prefix", j.prefix);
        if (prefix) json.prefix = prefix;
      } else if (str(j.images)) {
        const found = selectorField("json.images", j.images, true);
        if (found) json.images = found;
      } else if (str(j.selector)) {
        const found = selectorField("json.selector", j.selector, true);
        if (found) json.selector = found;
      } else {
        const text = pathField("json.text", j.text, true, "body");
        if (text) json.text = text;
      }
      const next = templateField("json.next", j.next, false);
      if (next) json.next = next;
      spec.json = json;
    }

    if (raw.nav && typeof raw.nav === "object") {
      const nav = {};
      for (const f of ["next", "prev"]) {
        const v = selectorField("nav." + f, raw.nav[f], false);
        if (v) nav[f] = v;
      }
      if (Object.keys(nav).length) spec.nav = nav;
    }

    if (raw.book && typeof raw.book === "object") {
      const book = {};
      for (const f of BOOK_FIELDS) {
        const v = selectorField("book." + f, raw.book[f], false);
        if (v) book[f] = v;
      }
      const drop = selectorField("book.titleDrop", raw.book.titleDrop, false); // (parts inside the title to leave out of it: a badge)
      if (drop && book.title) book.titleDrop = drop;
      if (Object.keys(book).length) spec.book = book;
    }
    for (const p of parts) if (typeof p.validate === "function") p.validate(raw, spec, bad, host);
    if (foldersIn(raw.under).length) spec.under = foldersIn(raw.under);
    if (Array.isArray(raw.sections)) {
      const sections = [];
      for (const s of raw.sections.slice(0, 10)) {
        const under = foldersIn(s && s.under);
        if (!under.length || !host) continue;
        const v = validate({ ...s, host, sections: null, name: "" }, base);
        if (!v.ok) bad("sections", under.join(", ") + ": " + v.errors[0].message);
        else {
          const { host: site, ...own } = v.spec;
          sections.push({ ...own, under });
        }
      }
      if (sections.length) spec.sections = sections;
    }
    return { ok: errors.length === 0, errors, spec };
  }

  // "https://x/list/$1" with the groups of a match filled in; a relative result is made absolute against `base`. "" when it is not an address.
  function expand(template, groups, base) {
    try {
      return new URL(String(template).replace(/\$(\d)/g, (_, i) => encodeURIComponent((groups && groups[Number(i)]) || "")), base).href;
    } catch (e) {
      return "";
    }
  }

  // How to reach a gallery's own page from the address of one of its pages (toc.listUrl), when that gives it back: { match, to } or null
  function galleryHome(host, selector, pageUrl, firstPage) {
    const wanted = listUrlRule(pageUrl, firstPage);
    if (!wanted) return null;
    const rule = toRule({ host, selector: "p", toc: { gallery: selector, listUrl: wanted } }, null);
    const back = rule.toc.url ? rule.toc.url(firstPage) : null;
    return back && back.split(/[?#]/)[0] === String(pageUrl).split(/[?#]/)[0] ? wanted : null;
  }

  // A gallery's pages (toc.gallery): the addresses the links lead to, in the page's order, each once, on the rule's own site; at most 400 (a chapter's pictures).
  function galleryPages(doc, base, selector, host) {
    let links = [];
    try {
      links = [...doc.querySelectorAll(selector)];
    } catch (e) {
      return [];
    }
    const out = [];
    for (const a of links) {
      const u = expand(a.getAttribute("href") || "", [], base).split("#")[0];
      if (u && u !== String(base).split("#")[0] && sameSite(u, host) && !out.includes(u)) out.push(u);
      if (out.length >= 400) break;
    }
    return out;
  }

  // ---------- a comic's pictures listed in the page's script (scriptPictures) ----------
  // What a script variable is set to in a page's text: `name = "…"`, `name: '…'`, `"name": "…"`, or a [...] / {...} after it; its first value that is not empty, with the
  // script's escapes read (\/ é \x41). "" when the page has none. Only looked through: nothing of the page is run.
  function scriptValue(html, name) {
    const text = String(html || "");
    if (!/^[A-Za-z_$][\w$]{0,79}$/.test(String(name || ""))) return "";
    const re = new RegExp("(?:^|[^\\w$.])[\"']?" + name.replace(/\$/g, "\\$") + "[\"']?\\s*[:=](?!=)\\s*", "g");
    const unescape = (s) => s.replace(/\\(?:u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([\s\S]))/g, (_, u, x, c) => (u || x ? String.fromCharCode(parseInt(u || x, 16)) : c === "n" ? "\n" : c === "t" ? "\t" : c === "r" ? "\r" : c));
    let m;
    while ((m = re.exec(text))) {
      const at = m.index + m[0].length;
      const c = text[at];
      let end = -1;
      if (c === '"' || c === "'" || c === "`") {
        for (let i = at + 1; i < text.length && i < at + 2000000; i++) {
          if (text[i] === "\\") i++;
          else if (text[i] === c) { end = i; break; }
        }
        if (end > at + 1) return unescape(text.slice(at + 1, end));
      } else if (c === "[" || c === "{") {
        let depth = 0;
        let quote = "";
        for (let i = at; i < text.length && i < at + 2000000; i++) {
          const d = text[i];
          if (quote) {
            if (d === "\\") i++;
            else if (d === quote) quote = "";
          } else if (d === '"' || d === "'" || d === "`") quote = d;
          else if (d === "[" || d === "{") depth++;
          else if ((d === "]" || d === "}") && --depth === 0) { end = i; break; }
        }
        if (end > at + 1) return unescape(text.slice(at, end + 1));
      }
    }
    return "";
  }
  // A base64 text as UTF-8 ("" when it is not base64).
  function fromBase64(s) {
    const t = String(s || "").replace(/\s+/g, "");
    if (!t || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(t)) return "";
    try {
      const bin = atob(t.replace(/-/g, "+").replace(/_/g, "/"));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (e) {
      return "";
    }
  }
  // The pictures' addresses in a text, as written, in order: whole ones (https://…, //…) and ones from the site's root (/…), each ending in a picture's extension (a query
  // after it is kept). Not one that starts inside a word ("img/1.jpg" is no address from the root). Whatever separates them ($qingtiandy$, commas, quotes) is not part of them.
  const PICTURE_ADDRESS = /(?<![\w.%~-])(?:https?:)?\/[^\s"'<>\\|,;()[\]{}]*?\.(?:jpe?g|png|webp|gif|avif|bmp)(?![\w])(?:\?[^\s"'<>\\|,;()[\]{}$]*)?/gi;
  function pictureAddressesIn(text) {
    return String(text || "").match(PICTURE_ADDRESS) || [];
  }
  // A chapter's pictures from the list in its page's script (rule.scriptPictures: { name, base64, prefix }): absolute https addresses, in order, each once; at most 400.
  // An address from the site's root goes on the prefix's server (the one the site's script puts it on), else on the page's own.
  function picturesInScript(html, sp, base) {
    if (!sp || !sp.name) return [];
    let value = scriptValue(html, sp.name);
    if (sp.base64) value = fromBase64(value).replace(/\\\//g, "/");
    const out = [];
    for (const raw of pictureAddressesIn(value)) {
      let a = raw;
      if (a.startsWith("//")) a = "https:" + a;
      else if (a.startsWith("/") && sp.prefix) a = sp.prefix + a;
      let u;
      try {
        u = new URL(a, base);
      } catch (e) {
        continue;
      }
      if (u.protocol !== "https:" || out.includes(u.href)) continue;
      out.push(u.href);
      if (out.length >= 400) break;
    }
    return out;
  }

  // Finding such a list (Detect, and the popup over a chapter's page)
  // A chapter's page with no <img> for its pictures until its script draws them, from a list in the page itself (a Chinese comic CMS keeps it, base64, in
  // qTcms_S_m_murl_e: addresses from the site's root, put by its script on a picture server it picks). The variables a page's own scripts set to a string or a
  // [...] / {...} whose text (as it is, or read as base64) lists 3 pictures or more: [{ name, base64, addresses }].
  function scriptLists(html) {
    const scripts = [...String(html || "").matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc\s*=/i.test(m[1])).map((m) => m[2]);
    const names = [];
    for (const s of scripts) for (const m of s.matchAll(/(?:^|[^\w$.])["']?([A-Za-z_$][\w$]{0,79})["']?\s*[:=](?!=)\s*["'`[{]/g)) if (!names.includes(m[1]) && names.length < 300) names.push(m[1]);
    const out = [];
    for (const name of names) {
      const value = scriptValue(html, name);
      if (!value) continue;
      for (const base64 of [false, true]) {
        const addresses = pictureAddressesIn(base64 ? fromBase64(value).replace(/\\\//g, "/") : value);
        if (addresses.length >= 3) out.push({ name, base64, addresses });
      }
    }
    return out;
  }
  // From the page as sent (`html`, its scripts in it) and the pictures it shows once its script has run (`shown`: their addresses, as the browser has them): the list
  // that names them, and the server they are shown from when its addresses are from the site's root. Nothing is guessed: a rule is kept only when it gives back
  // pictures the page shows; of several lists, the longest (a chapter's pages, not a few banners). -> { scriptPictures: { name, base64?, prefix? }, count } or null.
  function scriptPicturesFor(html, shown, pageUrl) {
    const seen = new Set();
    for (const s of shown || []) {
      try {
        const u = new URL(s, pageUrl);
        if (u.protocol === "https:") seen.add(u.href);
      } catch (e) {
        // not an address
      }
    }
    if (!seen.size) return null;
    const origins = [...new Set([...seen].map((h) => new URL(h).origin))];
    let page;
    try {
      page = new URL(pageUrl);
    } catch (e) {
      return null;
    }
    let best = null;
    for (const list of scriptLists(html)) {
      const servers = new Map(); // where the list's addresses from the root are shown from: how many
      for (const a of list.addresses) {
        if (/^(https?:)?\/\//i.test(a)) continue;
        for (const o of origins) {
          let href = "";
          try {
            href = new URL(a, o).href;
          } catch (e) {
            continue;
          }
          if (seen.has(href)) servers.set(o, (servers.get(o) || 0) + 1);
        }
      }
      const server = [...servers.entries()].sort((x, y) => y[1] - x[1])[0];
      const prefix = server && server[0] !== page.origin ? server[0] : "";
      const spec = { name: list.name, ...(list.base64 ? { base64: true } : {}), ...(prefix ? { prefix } : {}) };
      const urls = picturesInScript(html, spec, pageUrl);
      const back = urls.filter((u) => seen.has(u)).length;
      if (urls.length >= 3 && back >= 1 && (!best || urls.length > best.count || (urls.length === best.count && back > best.back))) best = { scriptPictures: spec, count: urls.length, back };
    }
    return best ? { scriptPictures: best.scriptPictures, count: best.count } : null;
  }

  // ---------- the site's data (JSON) ----------
  // A field of the data by its path ("data.chapters", "items.0.title"; "" is the data itself), or undefined. "*" is any field (one named for this book, in the
  // data a page holds): the first that has the rest of the path.
  // (a chapter's name in the data: a field, or made of several, "{title} {subtitle}")
  const nameAt = (item, name) => (/\{/.test(name) ? name.replace(/\{([^{}]+)\}/g, (_, f) => { const v = jsonAt(item, f); return v == null || typeof v === "object" ? "" : String(v); }).replace(/\s+/g, " ").trim() : jsonAt(item, name));
  function jsonAt(data, path) {
    const parts = String(path || "").split(".").filter(Boolean);
    let v = data;
    for (let i = 0; i < parts.length; i++) {
      if (v == null || typeof v !== "object") return undefined;
      if (parts[i] === "*") {
        const rest = parts.slice(i + 1).join(".");
        for (const x of Object.values(v)) {
          const got = x && typeof x === "object" ? jsonAt(x, rest) : undefined;
          if (got && typeof got === "object") return got;
        }
        return undefined;
      }
      v = v[parts[i]];
    }
    return v;
  }
  // The data a page has in itself, as sent, for its own script: <script type="application/json" id="__NEXT_DATA__">, window.__DATA__ = {...}, and Nuxt's packed
  // __NUXT_DATA__. -> [{ name, data }]; only the one named, when a name is given.
  const MAX_PAGE_DATA = 8 * 1024 * 1024;
  function pageData(html, only) {
    const out = [];
    let steps = 60 * 1024 * 1024; // (looked through at most, whatever the scripts are)
    const add = (name, text) => {
      if (text.length < (only ? 2 : 60) || text.length > MAX_PAGE_DATA || out.some((x) => x.name === name)) return;
      try {
        const data = JSON.parse(text);
        if (data && typeof data === "object") out.push({ name, data: Array.isArray(data) && /nuxt/i.test(name) ? unpacked(data) : data });
      } catch (e) {
        // (a script's own writing, not data)
      }
    };
    for (const [, attrs, text] of String(html || "").matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\bsrc\s*=/i.test(attrs)) continue;
      if (/\btype\s*=\s*["']?application\/json/i.test(attrs)) {
        const id = (/\bid\s*=\s*["']?([\w$-]+)/i.exec(attrs) || [])[1];
        if (id && (!only || id === only)) add(id, text.trim());
        continue;
      }
      if (/\btype\s*=/i.test(attrs) && !/\btype\s*=\s*["']?(?:text\/javascript|module|application\/javascript)/i.test(attrs)) continue;
      for (const m of text.matchAll(/(?:^|[^\w$.])(?:(?:window|self|globalThis)\s*(?:\.\s*|\[\s*["']))?([A-Za-z_$][\w$]{0,79})(?:["']\s*\])?\s*=(?!=)\s*(?=[[{])/g)) {
        if (only ? m[1] !== only : m[1].length < 3) continue; // (a or n: a packed script's own)
        const at = m.index + m[0].length;
        const end = steps > 0 ? closing(text, at) : -1;
        steps -= (end > at ? end : text.length) - at;
        if (end > at) add(m[1], text.slice(at, end + 1));
        if (out.length > 40 || steps <= 0) return out;
      }
    }
    return out;
  }
  // Where the [ or { at a place in a script closes (its strings passed over), or -1
  function closing(text, at) {
    let depth = 0, quote = "";
    for (let i = at; i < text.length; i++) {
      const c = text[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "[" || c === "{") depth++;
      else if ((c === "]" || c === "}") && --depth === 0) return i;
    }
    return -1;
  }
  // Nuxt packs its data into one flat list, each value naming the others by their place in it (the "devalue" format)
  function unpacked(flat) {
    const done = new Map();
    const at = (i) => {
      if (!Number.isInteger(i) || i < 0 || i >= flat.length) return undefined;
      if (done.has(i)) return done.get(i);
      const v = flat[i];
      if (!v || typeof v !== "object") return v;
      if (Array.isArray(v)) {
        if (typeof v[0] === "string") {
          // (a value with a kind: a date as written, a set, a map; anything else is a wrapper around one value)
          if (/^(?:Date|BigInt|RegExp|URL)$/.test(v[0])) return v[1];
          const box = v[0] === "Set" ? [] : v[0] === "Map" || v[0] === "null" ? {} : null;
          if (!box) return at(v[1]);
          done.set(i, box);
          if (Array.isArray(box)) for (const k of v.slice(1)) box.push(at(k));
          else for (let k = 1; k + 1 < v.length; k += 2) box[v[0] === "null" ? String(v[k]) : String(at(v[k]))] = at(v[k + 1]);
          return box;
        }
        const list = [];
        done.set(i, list);
        for (const k of v) list.push(at(k));
        return list;
      }
      const o = {};
      done.set(i, o);
      for (const [k, j] of Object.entries(v)) o[k] = at(j);
      return o;
    };
    return at(0);
  }

  // A chapter's pictures listed in the site's data (json: { pictures, picture, prefix }): absolute https addresses, in order, each once; at most 400.
  function picturesInData(data, json, base) {
    const items = jsonAt(data, json.pictures);
    const out = [];
    for (const item of Array.isArray(items) ? items : []) {
      let a = json.picture ? jsonAt(item, json.picture) : item;
      if (typeof a !== "string" || !a.trim()) continue;
      a = a.trim();
      if (json.prefix && !/^(https?:)?\/\//i.test(a)) a = json.prefix + "/" + a.replace(/^\/+/, "");
      const u = expand(a.replace(/\$/g, "%24"), [], base);
      if (/^https:/.test(u) && !out.includes(u)) out.push(u);
      if (out.length >= 400) break;
    }
    return out;
  }

  // The parts of `url` that the $1, $2... of `template` stand for, when the address was made from it: [, "the-slug", "5"] (empty where it was not).
  function groupsOf(template, url) {
    const out = [];
    let u = null;
    try {
      u = new URL(url);
    } catch (e) {
      return out;
    }
    const [path, query] = String(template).split("#")[0].split("?");
    const esc = (t) => t.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const fit = (pattern, text) => {
      const nums = [];
      const m = new RegExp("^" + esc(pattern).replace(/\\\$(\d)/g, (_, n) => (nums.push(Number(n)), "([^/?#&]*)")) + "$").exec(text);
      if (m) nums.forEach((n, i) => {
        try {
          out[n] = decodeURIComponent(m[i + 1]);
        } catch (e) {
          out[n] = m[i + 1];
        }
      });
    };
    fit(path.replace(/^https?:\/\/[^/]+/, ""), u.pathname);
    // (forEach, not for...of: a Firefox content script, where Detect with AI runs this, cannot iterate the page's URLSearchParams)
    new URLSearchParams(query || "").forEach((v, k) => {
      if (/\$\d/.test(v)) fit(v, u.searchParams.get(k) || "");
    });
    return out;
  }

  // An address made from a template: $1, $2... from `groups`, {field} from the data `item`. A template that is one field ("{url}") takes it as it is; inside
  // an address a field is one part of it. "" when a field is missing.
  function fillLink(template, groups, item, base) {
    const whole = /^\{([^{}]+)\}$/.exec(template);
    if (whole) {
      const v = jsonAt(item, whole[1]);
      return typeof v === "string" && v ? expand(v, [], base) : "";
    }
    // (a site and a field that is a path of it, "https://example.com/{url}" with "/novel/x/1": data on a host of its own, api.example.com, says no host)
    const path = /^(https?:\/\/[^/{}]+)\/\{([^{}]+)\}$/.exec(template);
    const said = path ? jsonAt(item, path[2]) : null;
    if (typeof said === "string" && said.includes("/")) {
      const at = expand(said, [], path[1] + "/");
      return at.startsWith(path[1] + "/") ? at : "";
    }
    let missing = false;
    const t = String(template).replace(/\{([^{}]+)\}/g, (_, f) => {
      const v = jsonAt(item, f);
      if ((typeof v !== "string" && typeof v !== "number") || v === "") missing = true;
      return encodeURIComponent(String(v));
    });
    return missing ? "" : expand(t, groups, base);
  }

  // A chapter's text as the data holds it -> one paragraph per line. Text with markup (<p>, <br>, <em>) is read the way a page's text is; a "<" that does not
  // start one of those tags is the story's own ("<System>", "<Skill: Fireball>") and stays.
  const TAGS = "p|br|div|span|em|i|b|strong|u|s|a|h[1-6]|li|ul|ol|blockquote|hr|img|sup|sub|small|font|center|table|tbody|thead|tr|td|th|section|article|ruby|rt|rp";
  const MARKUP = new RegExp("<\\/?(?:" + TAGS + ")(?:\\s[^<>]*)?\\/?>", "i");
  const NOT_A_TAG = new RegExp("<(?!\\/?(?:" + TAGS + "|script|style|iframe|ins)[\\s/>])", "gi");
  function linesOf(value) {
    // (a list of paragraphs: atsu.moe's "paragraphs")
    if (Array.isArray(value)) return value.map((v) => (typeof v === "string" ? linesOf(v) : "")).filter(Boolean).join("\n");
    if (typeof value !== "string") return "";
    let text = value;
    if (MARKUP.test(value)) {
      const html = value.replace(NOT_A_TAG, "&lt;");
      if (typeof DOMParser !== "undefined") {
        const box = new DOMParser().parseFromString("<div>" + html + "</div>", "text/html").body;
        box.querySelectorAll(JUNK).forEach((n) => n.remove());
        box.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
        box.querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6, blockquote, tr, section").forEach((el) => el.append("\n"));
        text = box.textContent || "";
      } else {
        text = html.replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/(p|div|li|h\d|blockquote|tr|section|article)>/gi, "\n").replace(new RegExp(MARKUP.source, "gi"), "")
          .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
      }
    }
    return text.split(/\n+/).map((l) => l.replace(/　/g, " ").trim()).filter(Boolean).join("\n");
  }

  // A list's items as a rule reads them: an item that is only a name is { text }, and each has its place in the list ("#": 1, 2, 3...)
  const rowsOf = (items) => items.map((x, i) => (x === null || x === undefined ? null : typeof x === "object" ? { ...x, "#": i + 1 } : { text: String(x), "#": i + 1 }));

  // One part of a list that is the site's data -> [{ title, url }] (`json`: the rule's toc.json; `to`: the list's address template, for $1).
  function dataChapters(text, base, json, to, host) {
    let data = null;
    try {
      data = json.script ? (pageData(text, json.script)[0] || {}).data : JSON.parse(text);
    } catch (e) {
      return [];
    }
    const items = jsonAt(data, json.items);
    if (!Array.isArray(items)) return [];
    const groups = groupsOf(to, base);
    const out = [];
    const seen = new Set();
    for (const item of rowsOf(items)) {
      const url = item ? fillLink(json.link, groups, item, base) : "";
      if (!url || seen.has(url) || !sameSite(url, host)) continue;
      seen.add(url);
      const title = nameAt(item, json.title);
      const by = json.by ? jsonAt(item, json.by) : "";
      out.push({ title: typeof title === "string" || typeof title === "number" ? String(title).replace(/\s+/g, " ").trim() : "", url, ...(by ? { by: String(by) } : {}) });
    }
    return out;
  }

  // The other parts of such a list, named by the first: its address with the moving part (json.page) set for each of them, up to the count the data gives.
  // An offset (offset, skip, start, from) moves by the chapters the first part holds, anything else (page) by one.
  function dataPages(text, base, json, host) {
    if (!json.page || !(json.count || json.pages)) return [];
    let data = null;
    let u = null;
    try {
      data = JSON.parse(text);
      u = new URL(base);
    } catch (e) {
      return [];
    }
    const items = jsonAt(data, json.items);
    const size = Array.isArray(items) ? items.length : 0;
    if (!size) return [];
    const byItems = /offset|skip|start|from/i.test(json.page);
    const given = u.searchParams.has(json.page) ? Number(u.searchParams.get(json.page)) : NaN;
    const first = Number.isFinite(given) ? given : byItems ? 0 : 1;
    const count = Number(jsonAt(data, json.count));
    const parts = Number(jsonAt(data, json.pages));
    const out = [];
    const at = (n) => {
      u.searchParams.set(json.page, String(n));
      if (sameSite(u.href, host)) out.push(u.href);
    };
    if (byItems) {
      const total = json.count ? count : parts * size;
      for (let n = first + size; Number.isFinite(total) && n < total && out.length < 1000; n += size) at(n);
    } else {
      const last = (json.pages ? parts : Math.ceil(count / size)) + first - 1;
      for (let n = first + 1; Number.isFinite(last) && n <= last && out.length < 1000; n++) at(n);
    }
    return out;
  }

  // A validated spec -> the rule the engine runs (raw-sources.js). Everything it can make the extension fetch stays on the rule's site. `base`: the
  // site's built-in rule: what the spec leaves out is kept, its junk is added to, and its book selectors are merged with the spec's.
  function toRule(spec, base) {
    const rule = ruleOf(spec, base);
    if (spec.sections) rule.sections = spec.sections.map((s) => ({ under: s.under, rule: ruleOf({ ...s, host: spec.host }, base) })); // (RawSources.ruleFor picks one by the address)
    return rule;
  }
  function ruleOf(spec, base) {
    const host = spec.host;
    const own = {};
    if (spec.selector) own.selector = spec.selector;
    // (a comics site that has novels too, asurascans.com's /comics/ and /novels/: the built-in rule's chapters are pictures, and the person says where a text is. A
    // chapter with no pictures is then read as text: p2p-host.js readChapter)
    if (spec.selector && !spec.images && !spec.scriptPictures && base && base.pictures) own.textToo = true;
    if (spec.images) own.images = spec.images;
    if (spec.scriptPictures) {
      // (the chapter's pictures from the list in its page's script: p2p-host.js readChapter hands it the page's text, scripts and all)
      const sp = spec.scriptPictures;
      own.scriptPictures = sp;
      own.picturesFromHtml = (html, url) => picturesInScript(html, sp, url);
    }
    if (spec.words) own.words = spec.words;
    if (spec.slugSuffix) own.canonical = dropSlugSuffix;
    if (spec.illustrations) own.illustrations = true;
    if (spec.junkLines) own.junkLines = spec.junkLines;
    if (spec.junk || !base) own.junk = (base && base.junk ? base.junk : JUNK) + (spec.junk ? ", " + spec.junk : "");
    if (spec.charset) own.charset = spec.charset;
    // (what is looked for on the page in its tab: BookVisit.shown)
    if (spec.shown) own.shown = { text: (!spec.images && spec.selector) || "", images: spec.images || "", ...(spec.scroll ? { scroll: true } : {}), ...(spec.turn ? { turn: spec.turn } : {}) };
    if (spec.toc) {
      const t = spec.toc;
      const toc = {};
      if (t.list && (t.titleDrop || t.titleIn || t.option || t.rows || /\boption\b/i.test(t.list))) {
        // the links of the list, each title without the parts that are not it (the date in a small element)
        const { list: selector, titleDrop, titleIn, option } = t;
        toc.list = (doc, base2) => {
          const out = [];
          const seen = new Set();
          let links = [];
          try {
            // (in a page's templates too when none are outside them: RawSources.selectAll, the engine this list is used in)
            links = typeof RawSources !== "undefined" && RawSources.selectAll ? RawSources.selectAll(doc, selector) : [...doc.querySelectorAll(selector)];
          } catch (e) {
            return [];
          }
          const wordless = new Map();
          for (const a of links) {
            const at = leadsTo(a, base2, option);
            const menu = a.tagName === "OPTION" || !a.getAttribute("href");
            let url = menu && !at ? "" : expand(at, [], base2);
            if (menu) url = url && sameSite(url, host) ? url.split("#")[0] : "";
            if (!url) continue;
            const words = !!String(a.textContent || "").trim();
            // (a chapter linked twice, by its picture and by its name: the link with words in it says the name)
            if (seen.has(url)) { if (words && wordless.has(url)) { wordless.get(url).title = nameIn(a, titleDrop, titleIn); wordless.delete(url); } continue; }
            seen.add(url);
            const c = { title: nameIn(a, titleDrop, titleIn), url };
            if (!words) wordless.set(url, c);
            out.push(c);
          }
          return out;
        };
      } else if (t.list) toc.list = t.list;
      if (t.gallery) {
        // one chapter, the book's page itself (named for the book), when the page has its links to its pages; the chapter's pictures are read from those pages
        // (p2p-host.js readChapter, through galleryPages)
        const selector = t.gallery;
        const titleSel = spec.book && spec.book.title;
        toc.gallery = selector;
        toc.galleryPages = (doc, base2) => galleryPages(doc, base2, selector, host);
        toc.list = (doc, base2) => {
          if (!galleryPages(doc, base2, selector, host).length) return [];
          const text = (sel) => {
            try {
              const e = sel && doc.querySelector(sel);
              return e ? String(e.textContent || "").replace(/\s+/g, " ").trim() : "";
            } catch (e) {
              return "";
            }
          };
          const title = text(titleSel) || text("h1") || String(doc.title || "").trim() || "Chapter 1";
          return [{ title: title.slice(0, 200), url: String(base2).split("#")[0] }];
        };
      }
      if (t.json) {
        // the list is the site's data: read from the response's text (the engine hands it over as the last argument), its other parts named by the first
        const json = t.json;
        const to = t.listUrl ? t.listUrl.to : "";
        toc.list = (doc, base2, text) => dataChapters(text, base2, json, to, host);
        if (!json.script) {
          toc.pages = (doc, base2, text) => dataPages(text, base2, json, host);
          toc.data = true;
        }
      }
      if (t.boxes) {
        toc.boxes = t.boxes;
        toc.pick = t.pick || "first";
      }
      if (typeof t.reverse === "boolean") toc.reverse = t.reverse;
      if (t.sort) toc.sort = t.sort;
      if (t.once) toc.once = true;
      if (t.gap) toc.gap = t.gap;
      if (t.list) toc.look = { list: t.list, ...(t.open ? { open: t.open } : {}), ...(t.rows ? { rows: t.rows } : {}), ...(t.pages && t.pages.kind === "button" ? { next: t.pages.selector } : {}) }; // (what is looked for on the list's page)
      if (t.shown) toc.shown = toc.look || {};
      const inPage = !t.json || t.json.script; // (its pages are the page's own, as for a list of links)
      if (t.pages && t.pages.kind === "button" && inPage) {
        // the next page has no address: named by its number, and the button pressed in the list's tab (p2p-host.js shownPage), until there is none or nothing new comes
        toc.windowed = toc.chain = toc.counted = true;
        toc.pages = (doc, base2) => [String(base2).split("#")[0] + "#p2pread-next=" + ((Number((/#p2pread-next=(\d+)$/.exec(base2) || [])[1]) || 1) + 1)];
      } else if (t.pages && inPage) {
        const { kind, selector, attr, url: template } = t.pages;
        toc.windowed = kind === "numbered" || kind === "next" || kind === "counted"; // (a bar of page links may show a window of the pages: the list's reader follows it to the end, p2p-host.js)
        toc.chain = kind === "next" || kind === "counted"; // (each page names only the one after it)
        toc.counted = kind === "counted"; // (whether there is one after it shows only when it is asked for)
        toc.pages = kind === "counted" ? (doc, base2) => [pageAfter(base2, template)].filter((u) => u && sameSite(u, host)) : (doc, base2) => {
          let els = [];
          try {
            els = [...doc.querySelectorAll(selector)];
          } catch (e) {
            return [];
          }
          if (kind === "numbered") {
            const found = pagerOf(els.map((e) => e.getAttribute("href")), base2);
            return found ? found.urls.filter((u) => u !== base2 && sameSite(u, host)) : [];
          }
          if (kind === "next") {
            const u = nextPageIn(els, base2);
            return u && u !== String(base2).split("#")[0] && sameSite(u, host) ? [u] : [];
          }
          const out = [];
          for (const e of els) {
            const value = kind === "options" ? e.getAttribute(attr || "value") : e.getAttribute("href");
            let u = "";
            try {
              u = !value ? "" : template ? new URL(template.replace("{value}", encodeURIComponent(value.trim())), base2).href.split("#")[0] : expand(value, [], base2);
            } catch (e2) {
              u = "";
            }
            if (u && u !== base2 && sameSite(u, host) && !out.includes(u)) out.push(u);
          }
          return out;
        };
      }
      if (t.listUrl) {
        let re = null;
        try {
          re = new RegExp(t.listUrl.match);
        } catch (e) {
          re = null;
        }
        toc.url = (address) => {
          const m = re && re.exec(String(address));
          if (!m) return null;
          const url = expand(t.listUrl.to, m, address);
          return sameSite(url, host) ? url : null;
        };
        // a list asked with a POST: post(list address, the address it was found from) says whether this one is (one this rule's own address makes; a
        // built-in rule's address under it, where this one does not fit, is asked as usual)
        if (t.post) {
          const mine = toc.url;
          toc.post = (listAddress, from) => !!listAddress && mine(from) === listAddress;
        }
      }
      own.toc = toc;
    }
    if (spec.json) {
      // the chapter's text from the site's data: the engine fetches textUrl(the chapter's address) instead of the page, and fromHtml reads the text out of it
      const { match, to, text: field, next, pictures, images, selector } = spec.json;
      let re = null;
      try {
        re = new RegExp(match);
      } catch (e) {
        re = null;
      }
      own.textUrl = (address) => {
        const m = re && re.exec(String(address));
        if (!m) return null;
        const url = expand(to, m, address);
        return sameSite(url, host) ? url : null;
      };
      if (pictures || images) own.pictures = true; // (its chapters are pictures)
      own.fromHtml = async (body, url) => {
        if (selector || images) {
          // (the answer is a piece of a page)
          const doc = new DOMParser().parseFromString(String(body).replace(/<script[\s\S]*?<\/script>/gi, ""), "text/html");
          if (images) {
            const urls = ImageChapter.urlsOf(doc, images, url);
            return urls.length ? { text: "", urls, next: null } : null;
          }
          const read = RawSources.readText(doc, { selector, junk: own.junk || JUNK, junkLines: own.junkLines }, url).text;
          return read ? { text: read, next: null } : null;
        }
        let data = null;
        try {
          data = JSON.parse(body);
        } catch (e) {
          return null;
        }
        const urls = pictures ? picturesInData(data, spec.json, url) : [];
        const text = pictures ? "" : own.junkLines ? RawSources.dropLines(linesOf(jsonAt(data, field)), own.junkLines) : linesOf(jsonAt(data, field));
        if (!text && !urls.length) return null;
        const after = next && data && typeof data === "object" ? fillLink(next, groupsOf(to, url), data, url) : "";
        return { text, ...(pictures ? { urls } : {}), next: after && sameSite(after, host) ? after : null };
      };
    }
    if (spec.book) own.book = spec.book;
    if (spec.nav) own.nav = spec.nav;
    if (spec.parts) {
      // the chapter's next page: the link the rule names for the next chapter, else one that says next, whose address is the chapter's first page's with a
      // page number put in (on its last page the same link leads to the next chapter, and is not followed here). (own.parts: a next page whose address says
      // nothing is more of the chapter when the chapter list does not have it: p2p-host.js readChapter, unlistedPages)
      own.parts = true;
      const linkSel = spec.nav && spec.nav.next;
      own.next = (doc, url, first) => {
        const links = [];
        try {
          if (linkSel) links.push(...doc.querySelectorAll(linkSel));
        } catch (e) {
          // a selector the browser cannot use: the links that say next
        }
        for (const a of doc.querySelectorAll("a[href]")) if (NEXT_PAGE.test(String(a.textContent || "").trim().slice(0, 20)) && !PREV_PAGE.test(String(a.textContent || ""))) links.push(a);
        for (const a of links) {
          const href = a && a.getAttribute && a.getAttribute("href");
          const u = href ? expand(href, [], url) : "";
          if (u && sameSite(u, host) && typeof RawSources !== "undefined" && RawSources.partOf(first || url, u)) return u;
        }
        return null;
      };
    }
    for (const p of parts) if (typeof p.toRule === "function") p.toRule(spec, own, base);
    if (!base) return { ...own, user: true, from: "added by you" };
    const merged = { ...base, ...own, user: true, from: "added by you, on top of the built-in rule" };
    if (base.toc && own.toc) {
      // the person's list settings go on top of the built-in ones: a list of their own replaces the built-in way of reading the links (and its order),
      // but the rest stays (where the list page is, its other pages, the pause), unless they set it too
      const kept = { ...base.toc };
      if (own.toc.list || own.toc.boxes) for (const k of ["list", "boxes", "pick", "parse", "read", "reverse"]) delete kept[k];
      merged.toc = { ...kept, ...own.toc };
      // a list address of their own is tried first, and the built-in one where theirs does not fit (Detect with AI makes one from a chapter's address,
      // which says nothing of the book's own page: the address a recorded book asks for its list with)
      if (own.toc.url && kept.url) {
        const mine = own.toc.url;
        const builtin = kept.url;
        merged.toc.url = (address) => mine(address) || builtin(address);
      }
    }
    if (base.book || own.book) merged.book = { ...(base.book || {}), ...(own.book || {}) };
    if (base.nav || own.nav) merged.nav = { ...(base.nav || {}), ...(own.nav || {}) };
    return merged;
  }

  // userRules (as stored) -> { rules: { host: rule }, problems: [text] } for the rules that are switched on and valid.
  function compile(stored) {
    const rules = {};
    const problems = [];
    for (const [key, entry] of Object.entries(stored && typeof stored === "object" ? stored : {})) {
      if (!entry || entry.enabled === false) continue;
      const base = baseFor(cleanHost(entry.spec && entry.spec.host) || key);
      const v = validate(entry.spec, base);
      if (!v.ok) problems.push(key + ": " + v.errors.map((e) => e.message).join(" "));
      else rules[v.spec.host] = toRule(v.spec, base);
    }
    return { rules, problems };
  }

  // What the book-recording script needs: for each rule that has book selectors, the person's own selectors (and the chapter selector, if they gave one).
  // The script merges them with the built-in table, field by field, where a site has a built-in rule.
  function bookTable(stored) {
    const table = {};
    for (const [key, entry] of Object.entries(stored && typeof stored === "object" ? stored : {})) {
      if (!entry || entry.enabled === false) continue;
      const v = validate(entry.spec, {}); // (the chapter selector may be missing: it is the built-in rule's)
      if (v.ok && v.spec.book) table[v.spec.host] = { book: v.spec.book, ...(v.spec.selector ? { selector: v.spec.selector } : {}) };
    }
    return table;
  }

  // The same for the site of an address, as the part of its rule that address is in has it (sections): { book, selector } or null
  function bookAt(stored, url) {
    const host = cleanHost(url);
    const found = Object.entries(stored && typeof stored === "object" ? stored : {}).find(([key, e]) => e && (cleanHost(e.spec && e.spec.host) || key) === host);
    return (found && bookTable({ [host]: { ...found[1], spec: partAt(found[1].spec, url) } })[host]) || null;
  }

  // The saved rules with book selectors set for `host` (picks: { cover: "...", title: "..." }; blank ones are left as they were). A rule for the site is made
  // if it has none, on top of the built-in one. Pure: the map it is given is not changed.
  function withBookSelectors(stored, host, picks, now) {
    const next = { ...(stored && typeof stored === "object" ? stored : {}) };
    const entry = next[host] || { spec: { host }, enabled: true };
    const book = { ...((entry.spec && entry.spec.book) || {}) };
    for (const f of BOOK_FIELDS) if (picks && typeof picks[f] === "string" && picks[f].trim()) book[f] = picks[f].trim();
    // (what to leave out of the title, a badge in it, goes with the title: a title set without it drops the one the old title had)
    if (picks && typeof picks.title === "string" && picks.title.trim()) {
      if (typeof picks.titleDrop === "string" && picks.titleDrop.trim()) book.titleDrop = picks.titleDrop.trim();
      else delete book.titleDrop;
    }
    const spec = { ...entry.spec, host };
    if (Object.keys(book).length) spec.book = book; // (no empty book part is made when nothing about the book was found)
    next[host] = { ...entry, spec, enabled: true, updatedAt: now || Date.now() };
    return next;
  }

  // The saved rules with what was found on a page set for `host`: { book: { title, ... }, toc: { list, reverse }, nav: { next, prev }, selector, json } (any part may
  // be missing).
  // The book selectors and the nav links are set field by field; a found chapter list replaces the rule's list selector and keeps its other list settings
  // (pages, pause, the list's address). A rule is made if the site has none, on top of the built-in one. Pure: the map it is given is not changed.
  // url: the page it was found on (a site with sections: the part for that page is set)
  const withDetected = (stored, host, found, now, url) => inPart(stored, host, url, (s) => detectedIn(s, host, found, now));
  function detectedIn(stored, host, found, now) {
    const f = found || {};
    const next = withBookSelectors(stored, host, f.book, now);
    const entry = next[host];
    const spec = { ...entry.spec };
    if (f.nav) {
      const nav = { ...(spec.nav || {}) };
      for (const k of ["next", "prev"]) if (typeof f.nav[k] === "string" && f.nav[k].trim()) nav[k] = f.nav[k].trim();
      if (Object.keys(nav).length) spec.nav = nav;
    }
    if (f.toc && typeof f.toc.gallery === "string" && f.toc.gallery.trim()) {
      // a book of one chapter whose pictures are each on a page of their own: its links to its pages replace any list (only the pause stays)
      const toc = { ...(spec.toc || {}) };
      for (const k of ["list", "option", "rows", "boxes", "pick", "pages", "titleDrop", "titleIn", "json", "reverse", "post"]) delete toc[k];
      toc.gallery = f.toc.gallery.trim();
      if (f.toc.listUrl && f.toc.listUrl.match && f.toc.listUrl.to) toc.listUrl = { match: f.toc.listUrl.match, to: f.toc.listUrl.to };
      else if ("listUrl" in f.toc) delete toc.listUrl;
      spec.toc = toc;
    } else if (f.toc && f.toc.json && typeof f.toc.json === "object" && f.toc.listUrl && f.toc.listUrl.match && f.toc.listUrl.to) {
      // a list that is the site's data replaces a list read from a page, whatever it was (only the pause stays)
      const toc = { ...(spec.toc || {}) };
      for (const k of ["list", "option", "rows", "boxes", "pick", "pages", "titleDrop", "titleIn", "gallery", "post"]) delete toc[k];
      toc.json = { ...f.toc.json };
      toc.listUrl = { match: f.toc.listUrl.match, to: f.toc.listUrl.to };
      if (f.toc.reverse === true) toc.reverse = true;
      else delete toc.reverse;
      spec.toc = toc;
    } else if (f.toc && typeof f.toc.list === "string" && f.toc.list.trim()) {
      const toc = { ...(spec.toc || {}) };
      delete toc.boxes; // (a list found by its links replaces a list read from a box)
      delete toc.pick;
      delete toc.json; // (and one read from the site's data)
      delete toc.gallery; // (and a book's pages)
      delete toc.option; // (and a menu)
      delete toc.rows; // (and rows that are no links)
      toc.list = f.toc.list.trim();
      if (f.toc.reverse === true) toc.reverse = true;
      else if (f.toc.reverse === false) delete toc.reverse;
      // the list's other pages: a found pagination bar replaces what was there; a list found with none is on one page here (a pause set by hand stays)
      if ("pages" in f.toc) {
        delete toc.shown; // (found in the page as the site sends it)
        delete toc.open;
        if (f.toc.pages && typeof f.toc.pages.selector === "string" && f.toc.pages.selector.trim()) toc.pages = { kind: f.toc.pages.kind || "numbered", selector: f.toc.pages.selector.trim() };
        else delete toc.pages;
      }
      if ("titleDrop" in f.toc) {
        delete toc.titleIn;
        if (typeof f.toc.titleDrop === "string" && f.toc.titleDrop.trim()) toc.titleDrop = f.toc.titleDrop.trim();
        else delete toc.titleDrop;
      }
      // how to reach the list page from a chapter's address
      if (f.toc.listUrl && f.toc.listUrl.match && f.toc.listUrl.to) toc.listUrl = { match: f.toc.listUrl.match, to: f.toc.listUrl.to };
      else if ("listUrl" in f.toc) delete toc.listUrl; // (the list was tried and no address rule holds up: one saved by an earlier run, that does not, goes)
      // asked with a POST (the list found in what the page's script asked for that way): only with the address it was found at
      if (f.toc.post === true && toc.listUrl) toc.post = true;
      else delete toc.post;
      spec.toc = toc;
    }
    // the chapter's text from the site's data
    if (f.json && f.json.match && f.json.to && f.json.text) spec.json = { match: f.json.match, to: f.json.to, text: f.json.text, ...(f.json.next ? { next: f.json.next } : {}) };
    // where a chapter's text is on its page (found on two chapters as the site sends them)
    if (typeof f.selector === "string" && f.selector.trim()) spec.selector = f.selector.trim();
    // where a comic's pictures are: a site whose chapters are pictures has them kept, not their text
    if (typeof f.images === "string" && f.images.trim()) spec.images = f.images.trim();
    // ... or the list of them in its page's script, and the server they are on
    if (f.scriptPictures && typeof f.scriptPictures.name === "string" && f.scriptPictures.name.trim()) {
      spec.scriptPictures = { name: f.scriptPictures.name.trim(), ...(f.scriptPictures.base64 === true ? { base64: true } : {}), ...(typeof f.scriptPictures.prefix === "string" && f.scriptPictures.prefix.trim() ? { prefix: f.scriptPictures.prefix.trim() } : {}) };
    }
    next[host] = { ...entry, spec };
    return next;
  }

  // ---------- a rule handed from one person to another as text (the popup's Copy and Paste calibration, Calibrate's Copy, the rule page's Rule file, a novel's share link) ----------
  // Only these fields go in and out of the text: the data a rule is. Never what another file's part adds (addPart: the unrestricted edition's scripts are
  // code, and nobody's pasted text may bring any). The label is the person's own note: read, not handed over. What is pasted is then checked as any rule is
  // (validate).
  const SHARED = ["host", "selector", "images", "scriptPictures", "words", "shown", "scroll", "turn", "slugSuffix", "illustrations", "junk", "junkLines", "charset", "toc", "parts", "json", "nav", "book", "under", "sections"];
  const MAX_SHARED = 50000;
  const IN_SECTION = SHARED.filter((k) => k !== "sections");
  const sharedOf = (raw, keys = SHARED) => Object.fromEntries(keys.filter((k) => raw && raw[k] !== undefined)
    .map((k) => [k, k === "sections" ? (Array.isArray(raw[k]) ? raw[k] : []).filter((s) => s && typeof s === "object").map((s) => sharedOf(s, IN_SECTION)) : raw[k]]));

  // spec -> its JSON, "" when there is nothing in it to hand over
  function shareJson(spec, indent) {
    const own = sharedOf(spec);
    return Object.keys(own).length < 2 ? "" : JSON.stringify(own, null, indent); // (the site alone)
  }
  // The same as text to paste: in a code block, as a chat (Discord, Reddit) shows it as it is, where it would take a selector's backslashes and stars for its
  // own marks.
  function shareText(spec) {
    const json = shareJson(spec, 1);
    return json && "```\n" + json + "\n```";
  }
  // What a rule reads, in words: "title, author, chapter list, chapter text"
  const HOLDS = { title: "title", cover: "cover", author: "author", description: "synopsis", genre: "genres" };
  const holds = (s) => [...Object.keys(HOLDS).filter((k) => s.book && s.book[k]).map((k) => HOLDS[k]), s.toc && "chapter list",
    s.images || s.scriptPictures || (s.json && (s.json.pictures || s.json.images)) ? "chapter pictures" : (s.selector || s.json) && "chapter text", s.nav && "next chapter",
    ...(s.sections || []).map((x) => x.under.join(" ") + " (" + holds(x) + ")")].filter(Boolean).join(", ");

  // The text pasted (with a code block's marks or a message's words around it) -> { ok, raw, spec, errors }; raw is null when there is no rule in it.
  function readShared(text) {
    const t = String(text || "");
    const from = t.indexOf("{"), to = t.lastIndexOf("}");
    let raw = null;
    try {
      if (from >= 0 && to > from && t.length <= MAX_SHARED) raw = sharedOf(JSON.parse(t.slice(from, to + 1)), [...SHARED, "name"]);
    } catch (e) {
      raw = null;
    }
    if (!raw || !str(raw.host)) return { ok: false, raw, spec: null, errors: [] };
    const v = validate(raw, baseFor(cleanHost(raw.host)));
    return { ok: v.ok && Object.keys(v.spec).length > 1, raw, spec: v.spec, errors: v.errors };
  }

  // A checked rule kept as the person's own for its site, in place of the one they had; the site's books are recorded again with its selectors.
  // entry: what is stored, when it is one there was before (putBack: switched off if it was)
  async function keep(ext, spec, entry = { spec, enabled: true, updatedAt: Date.now() }) {
    const { [KEY]: all, bookCapturedAt } = await ext.storage.local.get([KEY, "bookCapturedAt"]);
    const stamps = { ...(bookCapturedAt || {}) };
    for (const k of Object.keys(stamps)) if (k.startsWith(spec.host + "/")) delete stamps[k];
    await ext.storage.local.set({ [KEY]: { ...(all || {}), [spec.host]: entry }, bookCapturedAt: stamps });
  }

  // Someone else's calibration in place of the person's own (Paste calibration, a novel's share link): theirs is set aside as it was stored and can come back, for
  // as long as the one that took its place is the one saved: a rule made or changed since is not lost for it.
  const BEFORE = "rulesBefore"; // storage: { host: { was: the person's rule (as userRules has it), by: the spec that took its place } }
  const entryOf = (stored, host) => Object.values(stored || {}).find((e) => e && e.spec && cleanHost(e.spec.host) === host) || null;
  // (the browser's storage keeps a rule's fields in an order of its own: both are read again first)
  const sameRule = (a, b) => {
    const [x, y] = [a, b].map((s) => shareJson(readShared(shareJson(s)).spec));
    return !!x && x === y;
  };
  const inUse = (entry, spec) => !!entry && entry.enabled !== false && sameRule(entry.spec, spec);
  async function replace(ext, spec) {
    const { [KEY]: all, [BEFORE]: had } = await ext.storage.local.get([KEY, BEFORE]);
    const mine = entryOf(all, spec.host);
    if (inUse(mine, spec)) return;
    const was = await aside(ext, spec.host); // (one from someone else replaced by another: theirs is still the one from before both)
    if (inUse(was, spec)) return putBack(ext, spec.host);
    const before = { ...(had || {}) };
    if (mine) before[spec.host] = { was: was || mine, by: spec };
    else delete before[spec.host];
    await ext.storage.local.set({ [BEFORE]: before }); // (first, so theirs is never nowhere)
    await keep(ext, spec);
  }
  // -> the person's rule that can come back, as it was stored, or null
  async function aside(ext, host) {
    const { [KEY]: all, [BEFORE]: had } = await ext.storage.local.get([KEY, BEFORE]);
    const it = (had || {})[host], now = entryOf(all, host);
    return it && it.was && now && sameRule(now.spec, it.by) ? it.was : null;
  }
  async function putBack(ext, host) {
    const was = await aside(ext, host);
    const { [BEFORE]: had } = await ext.storage.local.get([BEFORE]);
    if (!was) throw new Error((had || {})[host] ? "your calibration has changed since" : "there is no calibration to put back");
    await keep(ext, { host }, was);
    const { [host]: gone, ...rest } = had;
    await ext.storage.local.set({ [BEFORE]: rest });
  }

  // Puts the rules into the engine (replacing the ones it had). Returns the problems found.
  let lastStored = {}; // the saved rules as they were last applied (current())
  const tried = new Map(); // host -> a rule in use in place of the saved one, while it is tried (trying)
  function apply(stored) {
    lastStored = stored && typeof stored === "object" ? stored : {};
    const { rules, problems } = compile(tried.size ? { ...lastStored, ...Object.fromEntries([...tried].map(([host, spec]) => [host, { spec, enabled: true }])) } : stored);
    if (typeof RawSources !== "undefined" && RawSources.setUserRules) RawSources.setUserRules(rules);
    for (const p of problems) console.debug("[user rules] not used:", p);
    return { count: Object.keys(rules).length, problems };
  }

  // A checked rule used by the engine here while `run` goes on, in place of its site's saved one: Calibrate's look at what the extension will read, before Save
  async function trying(spec, run) {
    tried.set(spec.host, spec);
    apply(lastStored);
    try {
      return await run();
    } finally {
      if (tried.get(spec.host) === spec) tried.delete(spec.host);
      apply(lastStored);
    }
  }

  // Keeps the engine's user rules in step with what is saved. Where the extension's storage can be read (the service worker, Firefox's background page,
  // the extension's own pages) it reads it and follows changes; the offscreen document of Chrome has no storage, so the service worker answers
  // { target: "p2p-bg", op: "getUserRules" } and sends { target: "user-rules", stored } whenever the rules change.
  // A page that was handed the rules (window.__USER_RULES__, for a script injected into a tab) just uses them.
  function start(ext) {
    if (root.__USER_RULES__) apply(root.__USER_RULES__);
    const hasStorage = !!(ext && ext.storage && ext.storage.local);
    let ready;
    if (hasStorage) {
      ready = ext.storage.local.get(KEY).then((r) => apply(r[KEY] || {}));
      ext.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[KEY]) apply(changes[KEY].newValue || {});
      });
    } else if (ext && ext.runtime && ext.runtime.sendMessage) {
      ready = Promise.resolve(ext.runtime.sendMessage({ target: "p2p-bg", op: "getUserRules" }))
        .then((reply) => apply((reply && reply.result) || {}))
        .catch(() => {});
      ext.runtime.onMessage.addListener((msg) => {
        if (msg && msg.target === "user-rules" && msg.stored) apply(msg.stored);
      });
    } else ready = Promise.resolve();
    api.ready = ready;
    return ready;
  }

  const api = { KEY, TURNS, pageData, dataChapters, leadsTo, optionRule, rowRule, JUNK, NEXT_PAGE, PREV_PAGE, SECTION, nameIn, addPart, countedFrom, dropSlugSuffix, rowsOf, BOOK_FIELDS, CHARSETS, cleanHost, baseFor, partAt, withPart, sectionAt, bookAt, pagerOf, nextPageIn, listUrlRule, galleryHome, validate, toRule, compile, bookTable, withBookSelectors, withDetected, shareJson, shareText, holds, readShared, sameRule, keep, replace, aside, putBack, apply, trying, current: () => lastStored, start, sameSite, expand, jsonAt, nameAt, groupsOf, fillLink, linesOf, scriptValue, fromBase64, pictureAddressesIn, picturesInScript, picturesInData, scriptLists, scriptPicturesFor, ready: Promise.resolve() };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.UserRules = api;
  if (root.__USER_RULES__) apply(root.__USER_RULES__); // a script injected into a tab is handed the rules before it runs
})(typeof globalThis !== "undefined" ? globalThis : this);
