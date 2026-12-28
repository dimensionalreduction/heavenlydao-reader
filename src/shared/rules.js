// The page where the person adds, edits and tries their own site rules (see user-rules.js for what a rule is). It runs inside the extension, so it
// is the one place a rule can be saved: a website cannot reach it.
(function () {
  const ext = typeof browser !== "undefined" ? browser : chrome;
  const $ = (id) => document.getElementById(id);
  const el = (tag, props, ...kids) => {
    const n = document.createElement(tag);
    Object.assign(n, props || {});
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };
  const UR = UserRules;

  // The form: each field, where its value goes in a rule, and what to tell the person about it.
  const SECTIONS = [
    ["The site", [
      { id: "host", label: "Site", hint: "Just the name, like example.com", mono: true },
      { id: "name", label: "Label", hint: "Anything that helps you tell rules apart (optional)" },
      { id: "slugSuffix", label: "A book's address ends in a part the site changes", hint: "Like …/some-book-11fe7da3/: chapters are kept without it", check: true }
    ]],
    ["Chapter text", [
      { id: "selector", label: "The chapter's text", hint: "The element that holds it, like div.content or #chapter-body. For a built-in site, leave it empty to keep the built-in one", mono: true, wide: true },
      { id: "shown", label: "Read chapters as shown", hint: "From the page as a tab shows it", check: true },
      { id: "illustrations", label: "Keep the pictures in the text", hint: "Pictures between the paragraphs are fetched with the chapter and shown where they are", check: true },
      { id: "junkLines", label: "Lines to leave out", hint: "Like ADVERTISING | Read the latest chapters at *", wide: true },
      { id: "junk", label: "Remove from the text", hint: "Elements inside it that are not story (ads, notices), like .ad, #share", mono: true, wide: true },
      { id: "charset", label: "Text encoding", hint: "Leave on automatic unless the text comes out as garbage", select: [["", "Automatic"], ...UR.CHARSETS.map((c) => [c, c])] }
    ]],
    ["Chapter pictures (a comic)", [
      { id: "images", label: "The chapter's pictures", hint: "The <img> elements or the box that holds them, like #pages img or div.reader", mono: true, wide: true },
      { id: "scroll", label: "Scroll through the page for them", hint: "With Read chapters as shown", check: true },
      { id: "turn", label: "Key that turns the page", hint: "ArrowRight, with Read chapters as shown" },
      { id: "scriptPictures.name", label: "…or the list of them in the page's script", hint: "The variable that holds it, like chapterImages", mono: true },
      { id: "scriptPictures.prefix", label: "Their server", hint: "Put before an address in the list that starts with /, like https://img.example.com", mono: true },
      { id: "scriptPictures.base64", label: "The list is base64", check: true }
    ]],
    ["Moving between chapters (optional)", [
      { id: "nav.next", label: "The link to the next chapter", hint: "On a chapter's page, like a#next or .nav-next a. Leave empty to let the extension look for it", mono: true },
      { id: "nav.prev", label: "The link to the previous chapter", hint: "Like a#prev or .nav-prev a", mono: true }
    ]],
    ["Chapter list (optional)", [
      { id: "toc.list", label: "The links to the chapters", hint: "On the list page, like ul.chapters a", mono: true },
      { id: "toc.boxes", label: "…or the box that holds them", hint: "Use this when a page has several lists; then say which one", mono: true },
      { id: "toc.pick", label: "Which box", hint: "first, last, or a number (0 is the first)", select: [["first", "the first"], ["last", "the last"], ["1", "the second"], ["2", "the third"]] },
      { id: "toc.gallery", label: "…or one chapter: the links to its pages, a picture each", hint: "On the book's page, like #thumbnail-container a", mono: true },
      { id: "toc.reverse", label: "The list shows the newest chapter first", check: true },
      { id: "toc.shown", label: "Read the list as shown", hint: "From the page as a tab shows it", check: true },
      { id: "toc.titleIn", label: "Where a chapter's title is in its link", hint: "When much else is in it", mono: true },
      { id: "toc.titleDrop", label: "Leave out of each chapter's title", hint: "Parts of a link that are not the title, like the date: .small, time", mono: true },
      { id: "toc.pagesKind", label: "The list runs over several pages", select: [["", "No"], ["numbered", "Yes: a bar of page numbers (…?page=2 … ?page=76): every page up to the highest"], ["counted", "Yes: numbered, asked for one after another (no bar in the page as downloaded)"], ["options", "Yes: a page selector names them (<option>)"], ["links", "Yes: links lead to the other pages"], ["next", "Yes: each page links to the next one"], ["button", "Yes: a button brings the next page (the list read as shown)"]] },
      { id: "toc.pagesSelector", label: "The page selector or links", hint: "Like #pages option, ul.pager a or ul.pagination a", mono: true },
      { id: "toc.pagesAttr", label: "Attribute holding each page's address", hint: "For a page selector: value or data-url", mono: true },
      { id: "toc.gap", label: "Pause between list pages (ms)", hint: "500 to 30000; leave blank for 1000", number: true },
      { id: "toc.listMatch", label: "The list's address: when an address looks like", hint: "A pattern with a group, like ^https://example\\.com/book/(\\d+)", mono: true, wide: true },
      { id: "toc.listTo", label: "…the list is at", hint: "Like https://example.com/list/$1/ ($1 is the group above)", mono: true, wide: true }
    ]],
    ["Chapter list from the site's data (optional)", [
      { id: "toc.json.script", label: "The data's name, when it is in the list's page", hint: "Like __NEXT_DATA__", mono: true },
      { id: "toc.json.items", label: "Where the chapters are in the data", hint: "Like items or data.chapters; empty when the data is the list", mono: true },
      { id: "toc.json.title", label: "Each chapter's title", hint: "Like title", mono: true },
      { id: "toc.json.link", label: "Each chapter's address", hint: "Like https://example.com/novel/$1/{number}", mono: true, wide: true },
      { id: "toc.json.page", label: "The part of the list's address that moves through it", hint: "Like offset or page", mono: true },
      { id: "toc.json.count", label: "How many chapters there are", hint: "Like total", mono: true },
      { id: "toc.json.pages", label: "…or how many parts", hint: "Like last_page", mono: true }
    ]],
    ["Chapter text from the site's data (optional)", [
      { id: "json.match", label: "When a chapter's address looks like", hint: "Like ^https://example\\.com/novel/([^/?#]+)/(\\d+)", mono: true, wide: true },
      { id: "json.to", label: "…its data is at", hint: "Like https://example.com/api/novel/$1/chapters/$2", mono: true, wide: true },
      { id: "json.text", label: "The text", hint: "Like body or data.content", mono: true },
      { id: "json.next", label: "The next chapter's address", hint: "Like https://example.com/novel/$1/{next_number}", mono: true, wide: true }
    ]],
    ["Book page (optional)", [
      { id: "book.title", label: "Title", hint: "On the book's own page", mono: true },
      { id: "book.titleDrop", label: "Leave out of the title", hint: "Parts inside it that are not the title, like a badge: span.badge", mono: true },
      { id: "book.author", label: "Author", mono: true },
      { id: "book.description", label: "Synopsis", mono: true },
      { id: "book.cover", label: "Cover", hint: "The element that holds the image", mono: true },
      { id: "book.genre", label: "Genres", hint: "Links or tags, one element each", mono: true }
    ]]
  ];
  const ERROR_FIELD = { "toc.pages": "toc.pagesSelector", "toc.listUrl": "toc.listMatch" };
  const inputs = {};
  const errs = {};

  function buildForm() {
    const root = $("formHost");
    for (const [title, fields] of SECTIONS) {
      root.append(el("h3", { textContent: title }));
      const grid = el("div", { className: "grid" });
      for (const f of fields) {
        let input;
        if (f.select) {
          input = el("select", { id: "f-" + f.id }, ...f.select.map(([v, t]) => el("option", { value: v, textContent: t })));
        } else if (f.check) input = el("input", { type: "checkbox", id: "f-" + f.id });
        else input = el("input", { type: f.number ? "number" : "text", id: "f-" + f.id, className: f.mono ? "mono" : "", autocomplete: "off", spellcheck: false });
        inputs[f.id] = input;
        const err = el("div", { className: "err" });
        errs[f.id] = err;
        const label = el("label", { htmlFor: "f-" + f.id, textContent: f.label });
        const box = el("div", { className: "field" + (f.check ? " check" : "") + (f.wide ? " wide" : "") });
        if (f.check) box.append(input, label);
        else box.append(label, input);
        if (f.hint) box.append(el("div", { className: "hint", textContent: f.hint }));
        box.append(err);
        grid.append(box);
        input.addEventListener("input", syncJson);
        input.addEventListener("change", syncJson);
      }
      root.append(grid);
    }
  }

  const val = (id) => {
    const i = inputs[id];
    return i.type === "checkbox" ? i.checked : String(i.value || "").trim();
  };
  const setVal = (id, v) => {
    const i = inputs[id];
    if (i.type === "checkbox") i.checked = !!v;
    else i.value = v == null ? "" : String(v);
  };

  // A spec checked against the built-in rule of its site, if it has one (then the chapter text selector may be left out: the built-in one is kept).
  const baseOf = (spec) => UR.baseFor(UR.cleanHost(spec && spec.host));
  const check = (spec) => UR.validate(spec, baseOf(spec));

  let loaded = {}; // the rule put in the form: what Calibrate saves and the form has no field for (a chapter's pages joined, the list's order, one upload of each chapter, its menu's addresses, pictures in the site's data) stays in it

  // the form -> a spec (not yet checked)
  function specFromForm() {
    const spec = { host: val("host"), name: val("name"), selector: val("selector"), images: val("images"), slugSuffix: val("slugSuffix"), illustrations: val("illustrations"), junk: val("junk"), junkLines: val("junkLines"), charset: val("charset") };
    const toc = {
      list: val("toc.list"), boxes: val("toc.boxes"), pick: val("toc.pick"), gallery: val("toc.gallery"), reverse: val("toc.reverse"), gap: val("toc.gap"), titleDrop: val("toc.titleDrop"), titleIn: val("toc.titleIn"),
      pages: { kind: val("toc.pagesKind"), selector: val("toc.pagesSelector"), attr: val("toc.pagesAttr") },
      listUrl: { match: val("toc.listMatch"), to: val("toc.listTo") },
      json: { script: val("toc.json.script"), items: val("toc.json.items"), title: val("toc.json.title"), link: val("toc.json.link"), page: val("toc.json.page"), count: val("toc.json.count"), pages: val("toc.json.pages") }
    };
    const had = loaded.toc || {};
    if (had.sort) toc.sort = had.sort;
    if (had.open) toc.open = had.open;
    for (const k of ["option", "rows"]) if (had[k] && had.list === toc.list) toc[k] = had[k];
    if (had.once) toc.once = true;
    if (had.post) toc.post = true;
    if (had.json && had.json.by) toc.json.by = had.json.by;
    if (had.pages && had.pages.url && had.pages.kind === toc.pages.kind) toc.pages.url = had.pages.url;
    if (loaded.parts === true) spec.parts = true;
    for (const f of ["under", "sections", "words"]) if (loaded[f]) spec[f] = loaded[f];
    if (val("shown")) spec.shown = true;
    if (val("scroll")) spec.scroll = true;
    if (val("turn")) spec.turn = val("turn");
    if (val("toc.shown")) toc.shown = true;
    if (toc.list || toc.boxes || toc.gallery || toc.pages.selector || toc.pages.kind === "counted" || toc.gap || toc.listUrl.match || toc.listUrl.to || toc.reverse || toc.json.title || toc.json.link || toc.json.items) spec.toc = toc;
    const json = { match: val("json.match"), to: val("json.to"), text: val("json.text"), next: val("json.next") };
    if (json.match || json.to || json.text) {
      if (!json.text && loaded.json) for (const f of ["pictures", "picture", "prefix", "images", "selector"]) if (loaded.json[f]) json[f] = loaded.json[f]; // (a chapter's pictures in the data, or a piece of a page)
      spec.json = json;
    }
    const scriptPictures = { name: val("scriptPictures.name"), prefix: val("scriptPictures.prefix"), base64: val("scriptPictures.base64") };
    if (scriptPictures.name || scriptPictures.prefix) spec.scriptPictures = scriptPictures;
    const nav = { next: val("nav.next"), prev: val("nav.prev") };
    if (nav.next || nav.prev) spec.nav = nav;
    const book = { title: val("book.title"), titleDrop: val("book.titleDrop"), author: val("book.author"), description: val("book.description"), cover: val("book.cover"), genre: val("book.genre") };
    if (Object.values(book).some(Boolean)) spec.book = book;
    return spec;
  }

  // a spec -> the form
  function fillForm(spec) {
    const s = spec || {};
    const t = s.toc || {};
    loaded = s;
    setVal("host", s.host);
    setVal("name", s.name);
    setVal("selector", s.selector);
    setVal("images", s.images);
    setVal("scriptPictures.name", s.scriptPictures ? s.scriptPictures.name : "");
    setVal("scriptPictures.prefix", s.scriptPictures ? s.scriptPictures.prefix : "");
    setVal("scriptPictures.base64", !!(s.scriptPictures && s.scriptPictures.base64));
    setVal("slugSuffix", s.slugSuffix);
    setVal("illustrations", s.illustrations);
    setVal("shown", s.shown);
    setVal("scroll", s.scroll);
    setVal("turn", s.turn);
    setVal("toc.shown", t.shown);
    setVal("junk", s.junk);
    setVal("junkLines", (s.junkLines || []).join(" | "));
    setVal("charset", s.charset);
    setVal("toc.list", t.list);
    setVal("toc.boxes", t.boxes);
    setVal("toc.pick", t.pick || "first");
    setVal("toc.gallery", t.gallery);
    setVal("toc.reverse", t.reverse);
    setVal("toc.titleDrop", t.titleDrop);
    setVal("toc.titleIn", t.titleIn);
    setVal("toc.gap", t.gap);
    setVal("toc.pagesKind", t.pages ? t.pages.kind : "");
    setVal("toc.pagesSelector", t.pages ? t.pages.selector : "");
    setVal("toc.pagesAttr", t.pages ? t.pages.attr : "");
    setVal("toc.listMatch", t.listUrl ? t.listUrl.match : "");
    setVal("toc.listTo", t.listUrl ? t.listUrl.to : "");
    for (const f of ["script", "items", "title", "link", "page", "count", "pages"]) setVal("toc.json." + f, t.json ? t.json[f] : "");
    for (const f of ["match", "to", "text", "next"]) setVal("json." + f, s.json ? s.json[f] : "");
    for (const f of UR.BOOK_FIELDS) setVal("book." + f, s.book ? s.book[f] : "");
    setVal("book.titleDrop", s.book ? s.book.titleDrop : "");
    setVal("nav.next", s.nav ? s.nav.next : "");
    setVal("nav.prev", s.nav ? s.nav.prev : "");
    showErrors([]);
    syncJson();
  }

  function showErrors(list) {
    for (const k of Object.keys(errs)) errs[k].textContent = "";
    for (const e of list) {
      const target = errs[ERROR_FIELD[e.field] || e.field];
      if (target) target.textContent = e.message;
    }
  }

  function syncJson() {
    const v = check(specFromForm());
    $("json").value = JSON.stringify(v.spec, null, 2);
  }

  // ---------- the saved rules ----------
  let stored = {};
  let editing = ""; // the host being edited ("" for a new rule)

  async function load() {
    stored = (await ext.storage.local.get(UR.KEY))[UR.KEY] || {};
    paintList();
  }
  const save = () => ext.storage.local.set({ [UR.KEY]: stored });

  function paintList() {
    const hosts = Object.keys(stored).sort();
    $("emptyNote").hidden = hosts.length > 0;
    $("rulesTable").hidden = hosts.length === 0;
    $("rulesBody").replaceChildren(...hosts.map((host) => {
      const e = stored[host];
      const spec = e.spec || {};
      const on = el("input", { type: "checkbox", checked: e.enabled !== false, title: "Use this rule" });
      on.onchange = async () => {
        stored[host] = { ...e, enabled: on.checked };
        await save();
      };
      const del = el("button", { className: "danger", textContent: "Delete" });
      del.onclick = () => {
        if (del.dataset.sure) return remove(host);
        del.dataset.sure = "1";
        del.textContent = "Sure?";
        setTimeout(() => { delete del.dataset.sure; del.textContent = "Delete"; }, 3000);
      };
      const edit = el("button", { textContent: "Edit" });
      edit.onclick = () => open(host);
      const also = [spec.toc ? "chapter list" : "", spec.book ? "book details" : "", spec.json || (spec.toc && spec.toc.json) ? "site's data" : ""].filter(Boolean);
      return el("tr", {},
        el("td", {}, el("strong", { textContent: host }), spec.name ? el("div", { className: "hint", textContent: spec.name, style: "color:var(--muted)" }) : null),
        el("td", { className: "sel", textContent: spec.selector || (spec.json ? "(the site's data)" : "(the built-in one)") }),
        el("td", {}, ...(also.length ? also.map((a) => el("span", { className: "chip", textContent: a, style: "margin-right:4px" })) : [el("span", { style: "color:var(--muted)", textContent: "–" })])),
        el("td", {}, on), el("td", {}, el("div", { className: "bar" }, edit, del)));
    }));
  }

  async function remove(host) {
    delete stored[host];
    await save();
    try {
      await ext.permissions.remove({ origins: ["https://*." + host + "/*"] }); // (a built-in site keeps its own permission; this only takes back the one that was asked for)
    } catch (e) {
      // nothing to take back
    }
    if (editing === host) closeEditor();
    paintList();
  }

  function open(host, prefill) {
    editing = host || "";
    $("editor").hidden = false;
    $("editorTitle").textContent = host ? "Edit " + host : "Add a site";
    fillForm(host ? stored[host].spec : prefill || {});
    $("tryOut").hidden = true;
    $("saveNote").textContent = "";
    $("saveNote").className = "";
    $("editor").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function closeEditor() {
    editing = "";
    $("editor").hidden = true;
  }

  const originsOf = (host) => ["https://*." + host + "/*"];

  // Saving: the rule is checked, the browser is asked for permission to read that site (this has to happen in answer to the click), then it is kept.
  $("saveBtn").onclick = async () => {
    const note = $("saveNote");
    const v = check(specFromForm());
    showErrors(v.errors);
    if (!v.ok) {
      note.className = "note bad";
      note.textContent = "Not saved: " + v.errors.length + (v.errors.length === 1 ? " thing needs" : " things need") + " fixing.";
      return;
    }
    let granted = false;
    try {
      granted = await ext.permissions.request({ origins: originsOf(v.spec.host) });
    } catch (e) {
      granted = false;
    }
    if (!granted) {
      note.className = "note bad";
      note.textContent = "Not saved: the browser did not give permission to read " + v.spec.host + ".";
      return;
    }
    if (editing && editing !== v.spec.host) delete stored[editing];
    stored[v.spec.host] = { spec: v.spec, enabled: true, updatedAt: Date.now() };
    await save();
    editing = v.spec.host;
    $("editorTitle").textContent = "Edit " + editing;
    note.className = "note ok";
    note.textContent = "Saved. The extension uses this rule now.";
    paintList();
  };

  $("addBtn").onclick = () => open("");
  $("cancelBtn").onclick = closeEditor;
  $("loadJson").onclick = () => {
    const { raw } = UR.readShared($("json").value); // (as the popup's Paste calibration reads it: the text round a copied one is passed over)
    if (raw) {
      fillForm(raw);
      showErrors(check(raw).errors);
    } else {
      $("saveNote").className = "note bad";
      $("saveNote").textContent = "That is not JSON.";
    }
  };
  $("copyJson").onclick = async () => {
    try {
      await navigator.clipboard.writeText($("json").value);
      $("copyJson").textContent = "Copied";
    } catch (e) {
      $("json").select();
    }
  };

  // ---------- trying a rule on a real page ----------
  const out = $("tryOut");
  const say = (text) => {
    out.hidden = false;
    out.textContent = text;
  };
  const clip = (t, n) => (t.length > n ? t.slice(0, n) + "…" : t);

  // The address typed in, fetched the way the extension fetches (with the person's cookies), read with the rule being edited.
  async function fetchForTrial(rule, host, address) {
    if (!UR.sameSite(address, host)) throw new Error("That address is not on " + host + " (a rule only reads its own site, over https).");
    const res = await fetch(address, { credentials: "include" });
    if (!res.ok) throw new Error("The site answered HTTP " + res.status + ".");
    const html = RawSources.decode(new Uint8Array(await res.arrayBuffer()), res.headers.get("content-type"), rule);
    return { html, url: res.url || address, doc: new DOMParser().parseFromString(RawSources.stripScripts(html), "text/html") };
  }

  async function trial(kind) {
    const v = check(specFromForm());
    showErrors(v.errors);
    if (!v.ok) return say("Fix the rule first: " + v.errors.map((e) => e.message).join(" "));
    const address = $("tryUrl").value.trim();
    if (!address) return say("Paste the address of a page of " + v.spec.host + " above.");
    say("Reading…");
    try {
      const granted = await ext.permissions.request({ origins: originsOf(v.spec.host) }); // (in answer to the click)
      if (!granted) return say("The browser did not give permission to read " + v.spec.host + ".");
      // the rule as the engine runs it (this page's own copy of the registry: nothing else here reads it)
      RawSources.setUserRules({ [v.spec.host]: UR.toRule(v.spec, baseOf(v.spec)) });
      const rule = RawSources.ruleFor("https://" + v.spec.host + "/");
      if (kind === "chapter" && rule.textUrl && rule.textUrl(address)) {
        // the chapter's text from the site's data
        const page = await fetchForTrial(rule, v.spec.host, rule.textUrl(address));
        const read = await rule.fromHtml(page.html, page.url);
        const j = v.spec.json;
        if (!read) return say("Nothing found: the data at " + page.url + " has " + (j.text ? "no text at " + j.text : j.pictures ? "no pictures at " + j.pictures : "nothing matching " + (j.images || j.selector)) + ".");
        if (read.urls) return say(read.urls.length + " pictures.\nThe chapter's data: " + page.url + "\nThe next chapter's address: " + (read.next || "not found") + "\n\n" + [...read.urls.slice(0, 3), read.urls.length > 6 ? "…" : "", ...read.urls.slice(3).slice(-3)].filter(Boolean).join("\n"));
        say(read.text.split("\n").length + " paragraphs, " + read.text.length + " characters.\nThe chapter's data: " + page.url + "\nThe next chapter's address: " + (read.next || "not found") + "\n\n" + clip(read.text, 900));
      } else if (kind === "chapter") {
        const page = await fetchForTrial(rule, v.spec.host, address);
        const pages = rule.toc && rule.toc.galleryPages ? rule.toc.galleryPages(page.doc, page.url) : [];
        if (pages.length) {
          // a book of one chapter, a picture on each of its pages: the first page's picture
          const first = await fetchForTrial(rule, v.spec.host, pages[0]);
          const pic = rule.images ? ImageChapter.urlsOf(first.doc, rule.images, first.url) : [];
          return say("One chapter of " + pages.length + " pages.\n\n" + [pages[0], pages.length > 1 ? "…" : "", pages.length > 1 ? pages[pages.length - 1] : ""].filter(Boolean).join("\n") + "\n\nPage 1's picture: " + (pic[0] || (rule.images ? "not found with " + v.spec.images : "no selector for it (The chapter's pictures)")));
        }
        if (rule.images || rule.picturesFromHtml) {
          let urls = rule.images ? ImageChapter.urlsOf(page.doc, rule.images, page.url) : [];
          if (!urls.length && rule.picturesFromHtml) urls = rule.picturesFromHtml(page.html, page.url);
          if (!urls.length && !rule.images) return say("Nothing found: the page's script has no list of pictures in " + v.spec.scriptPictures.name + (v.spec.scriptPictures.base64 ? " (read as base64)" : "") + ".\nCheck the name, or whether the site needs you to be logged in.");
          if (!urls.length) return say("Nothing found: the page has no pictures matching " + v.spec.images + ".\nCheck the selector, or whether the site needs you to be logged in.");
          let laid = "";
          if (rule.words) { // (the words laid over them: picture-words.js)
            const words = PictureWords.over(rule.words, rule.junkLines);
            words.add(page.html, urls);
            try { words.check(urls); } catch (e) { return say(urls.length + " pictures, but " + e.message + "."); }
            laid = ", and " + urls.reduce((n, u) => n + words.of(u).length, 0) + " texts to lay over them";
          }
          return say(urls.length + " pictures" + laid + ".\n\n" + [...urls.slice(0, 3), urls.length > 6 ? "…" : "", ...urls.slice(3).slice(-3)].filter((u) => u !== "").join("\n"));
        }
        const text = RawSources.textOf(page.doc, rule);
        if (!text) return say("Nothing found: the page has no element matching " + v.spec.selector + ".\nCheck the selector, or whether the site needs you to be logged in.");
        const lines = text.split("\n");
        const next = RawSources.nextChapter(page.doc, page.url);
        const prev = RawSources.prevChapter(page.doc, page.url);
        const toc = RawSources.tocLinkOf(page.doc, page.url);
        say(lines.length + " paragraphs, " + text.length + " characters.\nThe next chapter's link: " + (next || "not found") + "\nThe previous chapter's link: " + (prev || "not found") + "\nThe list's link: " + (toc || "not found") + "\n\n" + clip(text, 900));
      } else if (kind === "list") {
        if (!rule.toc) return say("This rule has no chapter list part yet.");
        const first = (rule.toc.url && rule.toc.url(address)) || address;
        const page = await fetchForTrial(rule, v.spec.host, first);
        const chapters = typeof rule.toc.list === "function" ? RawSources.tocChapters(page.doc, { rule, url: page.url }, page.html) : [];
        const more = RawSources.tocPageUrls(page.doc, { rule, url: page.url }, page.html);
        if (!chapters.length) return say("No chapters found on " + page.url + ".\nCheck the links' selector (or, if the list is on another page, the list's address).");
        const show = (c) => c.num + ". " + clip(c.title, 60) + "  " + c.url;
        const lines = [chapters.length + " chapters on the first page" + (more.length ? ", and " + more.length + " more page(s) to read" : "") + ".\nThe list page: " + page.url + "\n"];
        const head = chapters.slice(0, 3);
        const tail = chapters.slice(3).slice(-3); // (what is left after the first three: never the same chapter twice)
        lines.push(...head.map(show), chapters.length > 6 ? "…" : "", ...tail.map(show));
        say(lines.join("\n"));
      } else {
        const page = await fetchForTrial(rule, v.spec.host, address);
        const book = window.BookCapture && window.BookCapture.readBookByRule(page.doc, page.url, { book: rule.book, selector: rule.selector });
        if (!rule.book) return say("This rule has no book page part yet.");
        if (!book) return say("Not a book page, or too little found: a title and one of author, cover or synopsis are needed.\n(A page that also has the chapter text is taken for a chapter.)");
        say(["Title: " + book.rawTitle, "Author: " + (book.authorRaw || "–"), "Cover: " + (book.cover || "–"), "Genres: " + (book.category || "–"), "Synopsis: " + (clip(book.synopsis.join(" "), 300) || "–")].join("\n"));
      }
    } catch (e) {
      say("That did not work: " + ((e && e.message) || e));
    }
  }
  $("tryChapter").onclick = () => trial("chapter");
  $("tryList").onclick = () => trial("list");
  $("tryBook").onclick = () => trial("book");

  // ---------- start ----------
  buildForm();
  load().then(() => {
    // opened from the popup on a page: ?url=<the page's address> starts a rule for that site (or edits the one it has)
    const url = new URLSearchParams(location.search).get("url");
    if (!url) return;
    const host = UR.cleanHost(url);
    if (!host) return;
    if (stored[host]) open(host);
    else open("", { host });
    $("tryUrl").value = url;
  });
})();
