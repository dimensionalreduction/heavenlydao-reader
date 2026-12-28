// Reads a book's page the way a person does: the page is opened in a background tab, the recording script (book-capture.js) records the book from inside it
// (with the person's cookies and the browser's own headers, so a site that refuses the extension's own request, a 403 from its bot check, still answers), and
// the tab is closed. Used when "Refresh details" is refused by the site. Runs where tabs can be opened: Chrome's service worker, Firefox's background page.
// Also here: a page asked for from inside a tab of its site (fetchIn), for a site that refuses the extension's own requests; and a page read as its tab shows it
// (shown), for a site whose lists or chapters are only on the screen.
//
// The tab's address carries "#p2pread-visit": the recording script, seeing it, says when it has finished ("bookcapture:done" with { saved, reason }).
var BookVisit = (function () {
  const ext = typeof browser !== "undefined" ? browser : chrome;
  const MARK = "#p2pread-visit";
  const WAIT_MS = 45 * 1000;
  const waiting = new Map(); // tab id -> the function that takes the recording script's answer

  ext.runtime.onMessage.addListener((msg, sender) => {
    if (msg && msg.type === "bookcapture:done" && sender && sender.tab && waiting.has(sender.tab.id)) waiting.get(sender.tab.id)(msg);
  });

  // The recording script does not record a book twice within half a day: take back the note for this one, so this visit records it again.
  async function forget(url) {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    let path = u.pathname.replace(/\/+$/, "");
    const dot = path.lastIndexOf(".");
    if (dot > path.lastIndexOf("/")) path = path.slice(0, dot); // (the page's extension is not part of the book's id)
    const stamps = (await ext.storage.local.get("bookCapturedAt")).bookCapturedAt || {};
    for (const key of Object.keys(stamps)) if (key.startsWith(host + path)) delete stamps[key];
    await ext.storage.local.set({ bookCapturedAt: stamps });
  }

  // Opens the page, waits for the recording script, closes the tab. Resolves { ok: true, cover } when the book was recorded (cover: how its cover's copy
  // went, as copyCover answers); otherwise it throws what went wrong.
  async function visit(url) {
    const address = String(url).split("#")[0];
    if (!/^https:\/\//.test(address)) throw new Error("not an https address");
    await forget(address);
    const tab = await ext.tabs.create({ url: address + MARK, active: false });
    try {
      const done = await new Promise((resolve) => {
        waiting.set(tab.id, resolve);
        setTimeout(() => resolve({ timeout: true }), WAIT_MS);
      });
      if (done.timeout) throw new Error("the page did not finish loading in " + WAIT_MS / 1000 + " seconds (if the site is checking your browser, open " + new URL(address).hostname.replace(/^www\./, "") + " yourself once and try again)");
      if (!done.saved) throw new Error(done.reason || "the page was not recorded");
      return { ok: true, cover: done.cover || null };
    } finally {
      waiting.delete(tab.id);
      Promise.resolve(ext.tabs.remove(tab.id)).catch(() => {});
    }
  }

  // ---- a site that refuses the extension's own requests ----
  // A site behind a bot check (Cloudflare) answers the extension's own requests with HTTP 403 until the browser has passed the check, and after that too while
  // the pass is kept for pages of the site only (bringPass, below, brings it over; p2p-host.js tries that first). A request made from inside a tab of the site is
  // answered. So when there is no pass to bring, the page is opened in a background tab (most checks pass by themselves in a few seconds; one that needs a tick in a box brings its tab to the front and
  // waits for the person), the page is asked for from inside that tab, and the tab is kept for the requests that follow (a chapter list of 130 pages) and
  // closed when nothing has used it for a while.
  const CHECK_TITLE = /just a moment|attention required|checking your browser|verify you are human|security check|one more step|making sure you.{1,3}re not a bot|请稍候|請稍候|ddos protection/i;
  const REFUSED_TITLE = /^\s*(403|access denied|forbidden)|403 forbidden|access denied/i;
  const CHECK_WAIT_MS = 120 * 1000;
  const QUIET_MS = 8 * 1000; // a check that is still showing after this is probably waiting for the person
  const PAUSE_MS = 3 * 60 * 1000; // a site that refuses its own tab too (or whose check was not passed) is not asked again for a while
  const IDLE_MS = 15 * 1000; // the tab is closed when nothing has asked through it for this long
  const MAX_BODY = 8 * 1024 * 1024;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const bare = (host) => String(host).replace(/^www\./, "");
  const inFirefox = !!(ext.tabs && ext.tabs.executeScript); // (its scripts go into a tab the older way; ext.scripting is only for the page's own world, framesIn)
  const refusedAt = new Map(); // origin -> when, and why
  const opening = new Map(); // origin -> the tab being opened (shared by everything that needs it at once)
  const carriers = new Map(); // origin -> { tabId, at: the origin the tab ended on, busy, timer }

  // The check's pass, brought to where the extension's own requests see it. Cloudflare keeps the cookie that says the browser passed (cf_clearance)
  // "partitioned": it is sent with requests made by the site's own pages, and not with an extension's. WebToEpub copies such cookies into the plain cookie jar
  // before it asks (setPartitionCookies in its HttpClient.js), which is why it goes on working after the site's tab is closed; this does the same, for the
  // cookies the site keeps under its own name only. { ok: true, copied: how many were new } (0: there was nothing to bring, asking again will not help).
  async function bringPass(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "https:" || !ext.cookies || !ext.cookies.getAll) return { ok: false, copied: 0 };
      const all = await ext.cookies.getAll({ url: u.href, partitionKey: {} }); // (an empty key: the partitioned cookies as well as the plain ones)
      const plain = new Map(all.filter((c) => !c.partitionKey).map((c) => [c.name + "|" + c.domain + "|" + c.path, c.value]));
      const host = bare(u.hostname);
      let copied = 0;
      for (const c of all) {
        if (!c.partitionKey || !c.partitionKey.topLevelSite) continue;
        let top = "";
        try {
          top = bare(new URL(c.partitionKey.topLevelSite).hostname);
        } catch (e) {
          top = "";
        }
        if (!top || !(host === top || host.endsWith("." + top))) continue; // kept under another site's name (the site inside someone else's page): not its pass
        if (plain.get(c.name + "|" + c.domain + "|" + c.path) === c.value) continue; // already there
        const details = { url: "https://" + String(c.domain).replace(/^\./, "") + (c.path || "/"), name: c.name, value: c.value, path: c.path || "/", secure: true, httpOnly: !!c.httpOnly };
        if (!c.hostOnly) details.domain = c.domain;
        if (c.sameSite) details.sameSite = c.sameSite;
        if (c.expirationDate) details.expirationDate = c.expirationDate;
        try {
          await ext.cookies.set(details);
          copied++;
        } catch (e) {
          // a cookie the browser will not take: the others still count
        }
      }
      return { ok: true, copied };
    } catch (e) {
      return { ok: false, copied: 0 }; // (a browser that does not know partitioned cookies)
    }
  }

  // Opens the page and waits until it is there (the check passed). { ok: true, tabId, at } with the tab left open, else { ok: false, error } with it closed.
  async function pass(address) {
    const tab = await ext.tabs.create({ url: address, active: false });
    const started = Date.now();
    let asked = false;
    let result = { ok: false, error: "the site's check was not passed within " + CHECK_WAIT_MS / 1000 + " seconds" };
    try {
      while (Date.now() - started < CHECK_WAIT_MS) {
        await sleep(1000);
        let t = null;
        try {
          t = await ext.tabs.get(tab.id);
        } catch (e) {
          return (result = { ok: false, error: "the tab was closed before the site's check was passed" });
        }
        const title = t.title || "";
        const challenged = CHECK_TITLE.test(title) || /__cf_chl/.test(t.url || "");
        if (t.status === "complete" && !challenged && title) {
          if (REFUSED_TITLE.test(title)) return (result = { ok: false, error: "the site refuses the browser too (" + title.slice(0, 40) + ")" });
          await sleep(1500); // (the cookie that says the check is passed is set as the page loads)
          await bringPass(address); // ... and is brought to where the extension's own requests see it, so the next ones need no tab
          let at = "";
          try {
            at = new URL(t.url).origin;
          } catch (e) {
            at = "";
          }
          return (result = { ok: true, tabId: tab.id, at });
        }
        if (challenged && !asked && Date.now() - started > QUIET_MS) {
          asked = true;
          await ext.tabs.update(tab.id, { active: true }); // it needs the person: the tab comes to the front
        }
      }
      return result;
    } finally {
      if (!result.ok) Promise.resolve(ext.tabs.remove(tab.id)).catch(() => {});
    }
  }

  // Runs in the site's tab: the page, asked for as the site's own pages ask (its cookies, its bot-check pass). The bytes go back as base64, so a page in
  // another encoding (GBK) is decoded by the rule that knows it. (Firefox: content.fetch is the page's own fetch.)
  async function pageFetch(u, max) {
    try {
      const o = { credentials: "include" };
      const res = await (typeof content !== "undefined" && content.fetch ? content.fetch(u, o) : fetch(u, o));
      // (copied: in Firefox the bytes of the page's own fetch are the page's, and a part of them, below, can't be taken: "Permission denied")
      const got = new Uint8Array(await res.arrayBuffer());
      const bytes = new Uint8Array(got.length);
      bytes.set(got);
      if (bytes.length > max) return { ok: false, error: "the page is too large" };
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return { ok: true, status: res.status, url: res.url, type: res.headers.get("content-type") || "", body: btoa(bin) };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }
  async function runIn(tabId, address) {
    if (!inFirefox) {
      const [{ result } = {}] = await ext.scripting.executeScript({ target: { tabId }, func: pageFetch, args: [address, MAX_BODY] });
      return result;
    }
    const [result] = await ext.tabs.executeScript(tabId, { code: "(" + pageFetch + ")(" + JSON.stringify(address) + ", " + MAX_BODY + ")" }); // (Firefox)
    return result;
  }

  const close = (origin) => {
    const c = carriers.get(origin);
    if (!c) return;
    carriers.delete(origin);
    clearTimeout(c.timer);
    Promise.resolve(ext.tabs.remove(c.tabId)).catch(() => {});
  };
  // The site's tab, opened if it is not there (or was closed by the person): { ok: true, carrier } or { ok: false, error }.
  async function carrierFor(origin, address) {
    const have = carriers.get(origin);
    if (have) {
      try {
        await ext.tabs.get(have.tabId);
        return { ok: true, carrier: have };
      } catch (e) {
        carriers.delete(origin);
        clearTimeout(have.timer);
      }
    }
    if (!opening.has(origin)) {
      opening.set(origin, pass(address).catch((e) => ({ ok: false, error: (e && e.message) || String(e) })).then((r) => {
        opening.delete(origin);
        if (r.ok) carriers.set(origin, { tabId: r.tabId, at: r.at, busy: 0, timer: null });
        return r;
      }));
    }
    const r = await opening.get(origin);
    return r.ok ? { ok: true, carrier: carriers.get(origin) } : r;
  }

  // The check a site answered its own tab with (RawSources.isCheckPage): its title, "" for a check with none, null for no check at all
  function checkTitle(r) {
    if (!r || !r.ok || (r.status !== 503 && r.status !== 429) || !r.body || typeof RawSources === "undefined" || !RawSources.isCheckPage) return null;
    const html = new TextDecoder().decode(Uint8Array.from(atob(r.body), (c) => c.charCodeAt(0)));
    if (!RawSources.isCheckPage(html, r.status)) return null;
    const doc = /<title[^>]*>([^<]*)/i.exec(html);
    return String((doc && doc[1]) || "").replace(/&hellip;/g, "…").replace(/&amp;/g, "&").trim();
  }
  // The page opened in the site's tab, whose check needs the person: in front, until it shows another page than that check. -> passed or not
  async function personPasses(c, address, title) {
    const open = await Promise.resolve(ext.tabs.get(c.tabId)).catch(() => null);
    if (!open) return false;
    if (String(open.title || "").trim() !== title) await ext.tabs.update(c.tabId, { url: address }); // (else the check is there already)
    const started = Date.now();
    let asked = false;
    while (Date.now() - started < CHECK_WAIT_MS) {
      await sleep(1000);
      let t = null;
      try {
        t = await ext.tabs.get(c.tabId);
      } catch (e) {
        return false; // (closed by the person)
      }
      const now = String(t.title || "").trim();
      if (t.status === "complete" && now && now !== title && !CHECK_TITLE.test(now) && !/__cf_chl/.test(t.url || "") && Date.now() - started > 1500) {
        await sleep(1000);
        await bringPass(address);
        return true;
      }
      if (!asked && t.status === "complete" && Date.now() - started > QUIET_MS) {
        asked = true;
        await ext.tabs.update(c.tabId, { active: true });
      }
    }
    return false;
  }
  // The page at `url`, asked for from inside a tab of its site: { ok: true, status, url, type, body (base64) }, else { ok: false, error }. Never throws.
  async function fetchIn(url) {
    let origin = "";
    let address = "";
    try {
      const u = new URL(url);
      origin = u.origin;
      address = u.protocol === "https:" ? u.href.split("#")[0] : "";
    } catch (e) {
      address = "";
    }
    if (!address) return { ok: false, error: "not an https address" };
    const refused = refusedAt.get(origin);
    if (refused && Date.now() - refused.at < PAUSE_MS) return { ok: false, error: refused.why + " (a moment ago: not asked again yet)" };
    const no = (why) => (refusedAt.set(origin, { at: Date.now(), why }), close(origin), { ok: false, error: why });
    try {
      const got = await carrierFor(origin, address);
      if (!got.ok || !got.carrier) return no(got.error || "the site's tab could not be opened");
      const c = got.carrier;
      clearTimeout(c.timer);
      c.busy++;
      let result = null;
      try {
        // (a site that moved the tab to its other name, www or not, is asked under that name: a page can only ask its own site)
        const target = c.at && c.at !== origin && bare(new URL(c.at).hostname) === bare(new URL(origin).hostname) ? c.at + address.slice(origin.length) : address;
        result = await runIn(c.tabId, target);
        const title = checkTitle(result);
        if (title !== null) {
          // (several asked at once: one check, passed once)
          if (!c.passing) c.passing = personPasses(c, target, title).finally(() => { c.passing = null; });
          if (!(await c.passing)) return no("the site's check was not passed");
          result = await runIn(c.tabId, target);
          if (checkTitle(result) !== null) return no("the site puts up its check again and again");
        }
      } finally {
        c.busy--;
        if (!c.busy && carriers.get(origin) === c) c.timer = setTimeout(() => close(origin), IDLE_MS);
      }
      if (!result || !result.ok) return no("the page could not be read through the site's tab" + (result && result.error ? " (" + result.error + ")" : ""));
      if (result.status === 403) return no("the site refuses its own tab too (HTTP 403)");
      return result;
    } catch (e) {
      return no((e && e.message) || String(e));
    }
  }

  // ---- a comic whose script draws its pictures, when the site's rule no longer finds them ----
  // A rule's scriptPictures (user-rules.js) names the list in a chapter's page that its script draws the pictures from, and the server they are on. A site that
  // lists them in another variable or encoding now, or puts them on another server, leaves the rule finding nothing (or pictures that are not there). The chapter is
  // then opened in a background tab, where its script draws them, and the list that names the pictures it shows is found again from the page's own scripts
  // (UserRules.scriptPicturesFor, as Detect finds it) and saved in the site's rule. A check that needs the person brings its tab to the front, as above.
  // `had`: the rule's scriptPictures as it was (what is found must differ from it to be any help).
  // -> { ok: true, scriptPictures, count, url: the chapter it was found on, urls: that chapter's pictures, from its tab } or { ok: false, error }. Never throws.
  const RELEARN_WAIT_MS = 25 * 1000; // for the pictures to be drawn, once the page is there
  const RELEARN_PAUSE_MS = 10 * 60 * 1000; // a site found again (or not) a moment ago is not opened again for this long
  const relearning = new Map(); // host -> the look going on
  const relearnt = new Map(); // host -> { at, ok, error, scriptPictures, count }
  const sameList = (a, b) => !!a && !!b && a.name === b.name && !!a.base64 === !!b.base64 && (a.prefix || "") === (b.prefix || "");
  // Runs in the chapter's tab: its own scripts (what the site sent; nothing of them is run here) and the pictures it shows.
  function picturesShown() {
    const shown = [];
    for (const img of document.images) for (const v of [img.currentSrc, img.src, img.getAttribute("data-src"), img.getAttribute("data-original"), img.getAttribute("data-lazy-src")]) if (v && !/^data:/i.test(v)) shown.push(v);
    const scripts = [...document.scripts].filter((s) => !s.src).map((s) => "<script>" + s.textContent + "</script>").join("\n").slice(0, 4000000);
    return { url: location.href, title: document.title, ready: document.readyState, scripts, shown };
  }
  async function lookIn(tabId) {
    if (!inFirefox) {
      const [{ result } = {}] = await ext.scripting.executeScript({ target: { tabId }, func: picturesShown });
      return result;
    }
    const [result] = await ext.tabs.executeScript(tabId, { code: "(" + picturesShown + ")()" }); // (Firefox)
    return result;
  }
  async function look(address, host, had) {
    const tab = await ext.tabs.create({ url: address, active: false });
    const started = Date.now();
    let there = 0; // when the page was there (loaded, its check passed): from then on its pictures have RELEARN_WAIT_MS to be drawn
    let asked = false;
    try {
      while (there ? Date.now() - there < RELEARN_WAIT_MS : Date.now() - started < CHECK_WAIT_MS) {
        await sleep(700);
        let t = null;
        try {
          t = await ext.tabs.get(tab.id);
        } catch (e) {
          return { ok: false, error: "the chapter's tab was closed" };
        }
        const challenged = CHECK_TITLE.test(t.title || "") || /__cf_chl/.test(t.url || "");
        if (challenged) {
          if (!asked && Date.now() - started > QUIET_MS) {
            asked = true;
            await ext.tabs.update(tab.id, { active: true }); // it needs the person: the tab comes to the front
          }
          continue;
        }
        if (t.status === "complete" && REFUSED_TITLE.test(t.title || "")) return { ok: false, error: "the site refuses the browser too (" + String(t.title).slice(0, 40) + ")" };
        const seen = await lookIn(tab.id).catch(() => null);
        if (!there && (t.status === "complete" || (seen && seen.ready !== "loading"))) there = Date.now();
        if (!seen || !/^https:/.test(seen.url || "")) continue; // (still loading, or not a page the extension may look into: an error page)
        const found = UserRules.scriptPicturesFor(seen.scripts, seen.shown, seen.url);
        if (!found) continue;
        if (sameList(found.scriptPictures, had)) {
          // the chapter's page in a tab still lists its pictures as the rule says: the rule is right, the page the extension was sent was not (another page for
          // it, a check): the pictures as the tab has them
          const urls = UserRules.picturesInScript(seen.scripts, found.scriptPictures, seen.url);
          return { ok: true, scriptPictures: found.scriptPictures, count: found.count, url: address, urls, same: true };
        }
        await keep(host, found.scriptPictures, address);
        return { ok: true, scriptPictures: found.scriptPictures, count: found.count, url: address, urls: UserRules.picturesInScript(seen.scripts, found.scriptPictures, seen.url) };
      }
      return { ok: false, error: there ? "its page showed no pictures from a list in its script within " + RELEARN_WAIT_MS / 1000 + " seconds" : "the site's check was not passed within " + CHECK_WAIT_MS / 1000 + " seconds" };
    } finally {
      Promise.resolve(ext.tabs.remove(tab.id)).catch(() => {});
    }
  }
  // The site's rule made to name the list found (only written when it names another: a rule changed by hand since the look is set again too)
  async function keep(host, found, address) {
    const stored = (await ext.storage.local.get(UserRules.KEY))[UserRules.KEY] || {};
    const now = stored[host] && stored[host].spec && UserRules.partAt(stored[host].spec, address).scriptPictures;
    if (!sameList(now, found)) await ext.storage.local.set({ [UserRules.KEY]: UserRules.withDetected(stored, host, { scriptPictures: found }, 0, address) });
  }
  // (found again a moment ago: a chapter asked for before the rule had changed takes what was found; found again and still not working, or not found, is said at
  // once, with no tab. A page that lists them as the rule says is not kept: the next chapter is looked at in its own tab.)
  function fromBefore(host, had) {
    const last = relearnt.get(host);
    if (!last || Date.now() - last.at >= RELEARN_PAUSE_MS) return null;
    if (last.ok && !sameList(last.scriptPictures, had)) return { ok: true, scriptPictures: last.scriptPictures, count: last.count };
    return { ok: false, error: last.ok ? "they were found again a moment ago, and are still not there" : last.error + " (a moment ago: not tried again yet)" };
  }
  async function relearnPictures(url, had) {
    let address = "";
    try {
      const u = new URL(url);
      address = u.protocol === "https:" ? u.href.split("#")[0] : "";
    } catch (e) {
      address = "";
    }
    if (!address) return { ok: false, error: "not an https address" };
    const host = typeof RawSources !== "undefined" && RawSources.hostOf ? RawSources.hostOf(address) : bare(new URL(address).hostname);
    // one tab at a time for a site: a chapter that fails while another is being looked at waits for it, and takes what it found
    for (let known = fromBefore(host, had); !known; known = fromBefore(host, had)) {
      const going = relearning.get(host);
      if (!going) {
        const mine = look(address, host, had).catch((e) => ({ ok: false, error: (e && e.message) || String(e) })).then((r) => {
          if (!r.same) relearnt.set(host, { at: Date.now(), ok: r.ok, error: r.error || "", scriptPictures: r.scriptPictures, count: r.count });
          relearning.delete(host);
          return r;
        });
        relearning.set(host, mine);
        return mine;
      }
      await going; // (then what it found; or, when it found the rule right for its own chapter, a look of this chapter's own)
    }
    const known = fromBefore(host, had);
    if (known.ok) await keep(host, known.scriptPictures, address).catch(() => {});
    return known;
  }

  // ---- a page read as its tab shows it (a site rule's toc.shown and shown) ----
  // For a site whose chapter list or chapters are not in what it sends (its script asks for them in a way only the page itself can), or that answers the page's own
  // requests with a refusal and shows the page all the same: the page is opened in a background tab, as the person would open it, and what is on it is read once it has
  // stopped changing. Nothing is asked of the site that opening the page does not ask. A page that stays a check is brought to the front for the person, as above; one
  // that says no is an error.
  // One tab for a site, one page at a time in it; the next page is opened in the same tab, and it is closed when nothing has used it for a while.
  // want.scroll: the chapter's pictures come as the page is scrolled: it is scrolled through, and every picture it showed on the way is in `pictures`. A tab in the
  // background draws no frames and is not told what is in view, so nothing comes there by itself: `frames` (shown-frames.js) does both for the page.
  // want.each: a box for each picture, there before the picture is: one that stayed empty as the page went by is gone back to, and a chapter with one still empty is an error
  // (which of them did not come), never a chapter with a hole in it. Many steps are made in one call: a background tab's timers go once a second after ten seconds, and each
  // call waits for one (comix.li's 109 pictures: two minutes a step at a time).
  // want: { list, text, images } the selectors of what is looked for: the page is there when they find something and it no longer changes (none given: the page's words);
  //       open: [{ selector, says }]: pressed first, one after the other: the tab of the page its list is under; with `each`, every one of them that has none of the
  //       list under it: the volumes a list is folded in;
  //       next: the buttons that lead to the list's next page, for a list that pages without an address;
  //       goes: the words of a row that is no link: it is pressed and the answer is where that led, { ok, went };
  //       rows: { match, to }, the list's rows are no links: each gets its address before the page is read (pageRows);
  //       frames: with its frames from the start; within: how long to look, in place of SHOWN_WAIT_MS (Calibrate's own looks).
  // press: { page } instead of opening the address: the button in want.next that says next (or the number of that page, or more) is pressed in the page as it is, and
  //       the page read again once its list is another. No such button, or one that is off: { ok: true, end: true }. A page of the list that the site refuses for now
  //       (429) leaves the list as it was, which is not its end: it is waited for and asked for again (pressedAgain), and an error when it still does not come.
  // -> { ok: true, url, html, pictures (with scroll), empty: nothing that was looked for is there } or { ok: false, error }. Never throws.
  const SHOWN_WAIT_MS = 25 * 1000; // for what is looked for to be there, once the page is
  const SHOWN_IDLE_MS = 20 * 1000;
  const REFUSED_WAITS_MS = [12 * 1000, 30 * 1000, 60 * 1000];
  const PAGING_MS = 4 * 1000; // a list being paged with its buttons keeps the tab this long after each page: another read would open another page in it, or the same one from its start
  const FRAMES_AFTER_MS = 8 * 1000; // nothing there after this: the page may be waiting for its frames
  const SCROLL_STEPS = 600; // of nine tenths of the window each
  const SCROLL_GAP_MS = 60;
  const BOXES_MS = 10 * 1000; // no picture more in this long (want.each): the rest will not come
  const MAX_TURNS = 400; // pages of a reader turned one by one
  const TURN_LOOK_MS = 120;
  const [NEXT_WORDS, PREV_WORDS] = typeof UserRules !== "undefined" && UserRules.NEXT_PAGE ? [UserRules.NEXT_PAGE.source, UserRules.PREV_PAGE.source] : ["\\bnext\\b|›|»|→", "\\bprev|\\bback\\b|‹|«|←"];
  const PART_WORDS = "^\\D{0,20}\\d{1,5}\\s*(?:[-–—~〜～]|to|至|到)\\s*\\D{0,6}\\d{1,5}\\D{0,8}$";
  const shownTabs = new Map(); // origin -> { tabId, address, line: the reads waiting for each other, timer }
  // Runs in the page's tab (what it needs is in its arguments: it is sent there by itself)
  function inShown(op, want) {
    const all = (sel) => {
      try {
        return sel ? [...document.querySelectorAll(sel)] : [];
      } catch (e) {
        return [];
      }
    };
    const addressOf = (i) => ["data-src", "data-original", "data-lazy-src", "data-url"].map((k) => i.getAttribute(k)).concat(i.currentSrc, i.getAttribute("src") ? i.src : "").find((u) => u && !/^(data|blob):/i.test(u)) || ""; // (an empty src is the page's own address)
    // (not a small one among them, the uploader's logo under the last page: toonkotsu.com)
    const small = (i) => (i.naturalWidth > 0 && i.naturalWidth <= 200 && i.naturalHeight <= 200) || (Number(i.getAttribute("width")) > 0 && Number(i.getAttribute("width")) <= 200 && Number(i.getAttribute("height")) > 0 && Number(i.getAttribute("height")) <= 200);
    const shownPictures = () => all(want.images).flatMap((e) => (e.tagName === "IMG" ? [e] : [...e.querySelectorAll("img")])).filter((i) => !small(i)).map(addressOf).filter(Boolean);
    // a check the site puts up in its own page, over it or in place of it ("Verify you're human")
    const checkUp = () => {
      const asks = (t) => /(?:verify|confirm|prove)\s+(?:that\s+)?you(?:['’]?re|\s+are)\s+(?:a\s+)?(?:human|not\s+a\s+(?:ro)?bot)|are\s+you\s+(?:a\s+)?(?:human|robot)\b|i['’]?m\s+not\s+a\s+robot|complete\s+the\s+(?:security\s+)?(?:check|captcha|challenge)|если вы человек|вы не робот|я не робот|人机验证|人機驗證|安全验证|ロボットではありません|로봇이 아닙니다|no soy un robot|não sou um robô|ich bin kein roboter/i.test(String(t || "").slice(0, 3000));
      const up = (e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height > 60;
      // (its words may be in a frame, which this page's text does not have: comix.li's <iframe src="/@waf/challenge" title="Security check"> in a dialog)
      const framed = (e) => [...e.querySelectorAll("iframe")].some((f) => /captcha|challenge|security.?check|verif(?:y|ication)/i.test((f.getAttribute("src") || "") + " " + f.title) && up(f));
      return [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], [class*="modal" i], [class*="captcha" i], [class*="challenge" i]')].some((e) => (asks(e.textContent) || framed(e)) && up(e))
        || (!!document.body && document.body.innerText.length < 1500 && asks(document.body.innerText));
    };
    if (op === "scroll") {
      if (checkUp()) return { check: true };
      // what scrolls: the box around the pictures that does, else the page
      const first = all(want.images)[0];
      let box = first ? first.parentElement : null;
      while (box && box !== document.body && box !== document.documentElement && !(box.scrollHeight > box.clientHeight + 200 && /auto|scroll|overlay/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      const page = !box || box === document.body || box === document.documentElement;
      const el = page ? document.scrollingElement || document.documentElement : box;
      const seen = window.__p2preadScroll || (window.__p2preadScroll = { el, at: 0 });
      const on = seen.el && seen.el.isConnected ? seen.el : el; // (the same one all the way, when its pictures come and go)
      const paged = on === document.scrollingElement || on === document.documentElement;
      const ended = () => on.scrollTop + (paged ? innerHeight : on.clientHeight) >= on.scrollHeight - 4;
      const step = (to) => { // (to: a box gone back to)
        on.scrollTop = to ? on.scrollTop + to.getBoundingClientRect().top - (paged ? 0 : on.getBoundingClientRect().top) : seen.at;
        (paged ? document : on).dispatchEvent(new Event("scroll", { bubbles: paged }));
        document.dispatchEvent(new Event("p2pread:frame"));
        if (!to) seen.at = on.scrollTop + Math.max(200, (paged ? innerHeight : on.clientHeight) * 0.9);
      };
      const inBox = (b) => {
        const u = (b.tagName === "IMG" ? [b] : [...b.querySelectorAll("img")]).filter((i) => !small(i)).map(addressOf).find(Boolean);
        return u && /^https:/.test(new URL(u, location.href).href) ? new URL(u, location.href).href : "";
      };
      if (!all(want.each).length) {
        step();
        return { urls: shownPictures().map((u) => new URL(u, location.href).href).filter((u) => /^https:/.test(u)), end: ended() };
      }
      // a turn of the page's own work, which a background tab does not slow down as it does its timers
      const tick = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });
      const got = seen.got || (seen.got = []); // (kept: a reader may take out what is far from view)
      const take = () => all(want.each).forEach((b, i) => { got[i] = inBox(b) || got[i] || ""; });
      const wait = async (b, ms) => {
        const till = performance.now() + ms;
        do await tick(); while (b && !inBox(b) && performance.now() < till);
        take();
      };
      return (async () => {
        const till = performance.now() + 700;
        take();
        while (!seen.end && performance.now() < till) {
          step();
          seen.end = ended();
          const top = paged ? 0 : on.getBoundingClientRect().top;
          await wait(all(want.each).find((b) => b.getBoundingClientRect().bottom > top + 1), 60);
        }
        while (seen.end && got.includes("") && performance.now() < till) {
          const left = got.flatMap((u, i) => (u ? [] : [i]));
          const at = left.find((i) => i > (seen.back === undefined ? -1 : seen.back));
          seen.back = at === undefined ? left[0] : at; // (one after the other, and round again)
          const b = all(want.each)[seen.back];
          step(b);
          await wait(b, 250);
        }
        return checkUp() ? { check: true } : { boxes: got.slice(), end: !!seen.end };
      })();
    }
    if (op === "turn") {
      // the key that turns the page, for whatever listens for it; go: false, only what is there now
      if (checkUp()) return { check: true };
      if (want.go) {
        const code = { ArrowLeft: 37, ArrowRight: 39, ArrowDown: 40, PageDown: 34 }[want.turn];
        for (const type of ["keydown", "keyup"]) (document.activeElement || document.body).dispatchEvent(new KeyboardEvent(type, { key: want.turn, code: want.turn, keyCode: code, which: code, bubbles: true, cancelable: true }));
      }
      return { urls: shownPictures().map((u) => new URL(u, location.href).href).filter((u) => /^https:/.test(u)), url: location.href.replace(want.marker || "", "") }; // (as the page has it, without what it was opened with)
    }
    if (op === "mark") return (window.__p2preadShown = true);
    if (op === "html") {
      // (what the site's own styles keep out of sight in the story says so in what is read of it)
      const story = want.text ? all(want.text)[0] : null;
      if (story && story.getClientRects().length) for (const e of story.querySelectorAll("*")) if (!e.getClientRects().length && (e.textContent || "").trim() && getComputedStyle(e).display === "none") e.setAttribute("hidden", "");
      const html = "<!doctype html>" + document.documentElement.outerHTML;
      return html.length <= want.max ? html : html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, "").slice(0, want.max);
    }
    if (op === "open") {
      // only what opens something here: never a button that sends a form, or a link to another page
      const { selector, says, each } = want.open[want.at] || {};
      if (each) {
        const heads = window.__p2preadShown ? [] : all(selector);
        if (!heads.length) return false;
        const rows = all(want.list);
        const opened = want.again || !window.__p2preadOpened ? (window.__p2preadOpened = new Map()) : window.__p2preadOpened; // heading -> { part: what is around it and no other, at }
        let n = 0;
        for (const h of heads) {
          if (opened.has(h) || h.disabled || (h.tagName === "BUTTON" && h.form && h.type === "submit")) continue;
          const a = h.closest("a[href]");
          if (a && !/^\s*(#|javascript:)/i.test(a.getAttribute("href"))) continue;
          let part = h;
          while (part.parentElement && part.parentElement !== document.body && !heads.some((x) => x !== h && part.parentElement.contains(x))) part = part.parentElement;
          if (rows.some((r) => part.contains(r))) continue;
          opened.set(h, { part, at: Date.now() });
          if (h.getAttribute("aria-expanded") === "true" || (h.tagName === "SUMMARY" && h.parentElement.open)) continue; // (open, its chapters on their way)
          h.click();
          if (++n === 3) break; // (a few at a time)
        }
        return n ? "more" : true;
      }
      const words = (e) => String(e.innerText || e.textContent || "").replace(/[\d\s,.()]+/g, " ").trim().slice(0, 40);
      const hit = window.__p2preadShown ? null : all(selector).find((e) => !says || words(e) === says);
      if (!hit || hit.disabled || (hit.tagName === "BUTTON" && hit.form && hit.type === "submit")) return false;
      const a = hit.closest("a[href]");
      if (a && !/^\s*(#|javascript:)/i.test(a.getAttribute("href")) && a.href.split("#")[0] !== location.href.split("#")[0]) return false;
      hit.click();
      return true;
    }
    if (op === "go") {
      // a row of the list that is no link, found by its words and pressed on its longest line: to see which address it leads to
      const words = (e) => String(e.textContent || "").replace(/\s+/g, " ").trim();
      const row = window.__p2preadShown ? null : all(want.list).find((e) => words(e) === want.goes);
      if (!row || row.closest("a[href]") || row.disabled || row.closest("form")) return false;
      let hit = row;
      while (hit.children.length) hit = [...hit.children].sort((x, y) => words(y).length - words(x).length)[0];
      (hit.click ? hit : row).click();
      return true;
    }
    if (op === "press") {
      // only a button that says it leads on in a list: never one that sends a form or goes to another page
      const says = (b) => [b.innerText || b.textContent, b.getAttribute("aria-label"), b.title].join(" ").replace(/\s+/g, " ").trim();
      const usable = (b) => {
        if (b.disabled || b.getAttribute("aria-disabled") === "true" || /(?:^|[\s_-])disabled(?:\s|$)/i.test(b.getAttribute("class") || "")) return false;
        if (b.tagName === "BUTTON" && b.form && b.type === "submit") return false;
        const a = b.closest("a[href]");
        return !a || /^\s*(#|javascript:)/i.test(a.getAttribute("href"));
      };
      const buttons = all(want.next);
      document.documentElement.removeAttribute("data-p2pread-refused"); // (shown-frames.js counts there what the site refuses from here on)
      // a menu of the list's parts: the next option chosen in it (the one before, when it opened on the last: newest first)
      const menu = buttons.find((b) => b.tagName === "SELECT");
      if (menu) {
        const last = menu.options.length - 1;
        const by = window.__p2preadMenu || (window.__p2preadMenu = menu.selectedIndex === last && last > 0 ? -1 : 1);
        let i = want.again ? menu.selectedIndex : menu.selectedIndex + by;
        while (menu.options[i] && (menu.options[i].disabled || !menu.options[i].value)) i += by;
        if (menu.disabled || !menu.options[i]) return false;
        menu.selectedIndex = i;
        for (const type of ["input", "change"]) menu.dispatchEvent(new Event(type, { bubbles: true }));
        return true;
      }
      // the list in parts, "1 - 100", "101 - 200": each once, the one that was open from the start left out
      const label = (b) => (b.innerText || b.textContent || "").replace(/\s+/g, " ").trim();
      const parts = buttons.filter((b) => new RegExp(want.partWords, "i").test(label(b)));
      if (parts.length > 1) {
        const said = parts.findIndex((b) => b.disabled || ["aria-selected", "aria-expanded", "aria-pressed", "aria-current"].some((k) => /^(?:true|page|step)$/.test(b.getAttribute(k) || "")) || /^(?:open|active|on)$/.test(b.getAttribute("data-state") || ""));
        const names = parts.map((b) => (b.getAttribute("class") || "") + "|" + ((b.parentElement && b.parentElement.getAttribute("class")) || ""));
        const on = said >= 0 ? said : new Set(names).size === 2 ? Math.max(0, names.findIndex((n) => names.filter((x) => x === n).length === 1)) : 0;
        const done = window.__p2preadParts || (window.__p2preadParts = [label(parts[on])]);
        const part = want.again ? parts.find((b) => label(b) === done[done.length - 1]) : parts.find((b) => !done.includes(label(b)) && usable(b));
        if (!part) return false;
        if (!want.again) done.push(label(part));
        part.click();
        return true;
      }
      const next = new RegExp(want.nextWords, "i"), prev = new RegExp(want.prevWords, "i"), more = new RegExp(want.moreWords, "i");
      const short = (b) => says(b).length <= 40;
      const number = buttons.find((b) => says(b).split(" ")[0] === String(want.page) && /^\d+$/.test((b.innerText || b.textContent || "").trim()));
      if (want.again && !(number && usable(number))) {
        // back a page first: the page may count the one that did not come as turned to, and the next would leave it out
        const near = buttons.flatMap((b) => [b, ...(b.parentElement ? b.parentElement.querySelectorAll("button, a, [role='button']") : [])]);
        const back = near.find((b) => short(b) && prev.test(says(b)) && !next.test(says(b).replace(prev, "")) && usable(b));
        if (back) back.click();
        return back ? "back" : false;
      }
      const hit = number || buttons.find((b) => short(b) && next.test(says(b) || b.getAttribute("class") || "") && !prev.test(says(b))) || buttons.find((b) => short(b) && more.test(says(b)));
      if (!hit || !usable(hit)) return false;
      hit.click();
      return true;
    }
    const links = all(want.list).map((a) => a.href || (want.rows ? (a.textContent || "").trim().slice(0, 80) : "")).filter(Boolean);
    const text = all(want.text).slice(0, 1).reduce((n, e) => n + (e.textContent || "").trim().length, 0);
    const pictures = shownPictures();
    const words = want.list || want.text || want.images ? 0 : document.body ? (document.body.textContent || "").length : 0;
    // (a volume just opened, its chapters not there yet)
    const coming = [...(window.__p2preadOpened || new Map()).values()].filter((o) => Date.now() - o.at < 8000 && !all(want.list).some((r) => o.part.contains(r))).length;
    const refused = Number(document.documentElement.getAttribute("data-p2pread-refused")) || 0;
    return { coming, refused, url: location.href, title: document.title, ready: document.readyState, old: !!window.__p2preadShown, check: checkUp(), n: links.length + text + pictures.length + words, key: [links.length, links[0], links[links.length - 1], text, pictures.length, words].join(" ") };
  }
  // Runs in the page's own world: the rows of a list that are no links (the page's script opens a chapter when one is clicked), with what says which chapter each is: the
  // row's own attributes ("@data-id", "@onclick": the address or the first word in it), and the object its React or Vue has of it, found by the row's words.
  // -> no rule: [{ text, words, fields }] of the first rows, for the wizard; a rule ({ match, to }): each row's address put on it, data-p2pread-href, and how many got one
  function pageRows(selector, rule) {
    const norm = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase();
    let rows = [];
    try {
      rows = [...document.querySelectorAll(selector)];
    } catch (e) {
      rows = [];
    }
    if (!rows.length) return rule ? 0 : [];
    const entries = (o) => {
      try {
        return Object.entries(o);
      } catch (e) {
        return [];
      }
    };
    const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Node) && v !== window;
    const said = (v) => (typeof v === "string" && v.length <= 300) || typeof v === "number";
    const own = (row) => {
      const o = {};
      for (const e of [row, ...row.querySelectorAll("*")].slice(0, 40)) {
        for (const a of e.attributes) {
          if (!/^(?:data-(?!p2pread|v-)|id$|value$|onclick$)/i.test(a.name)) continue;
          const name = "@" + a.name.replace(/[^\w-]/g, "-");
          const v = a.name === "onclick" ? (/['"]((?:https?:\/)?\/[^'"\s]+|[\w./%-]+\.html?[^'"\s]*|\?[^'"\s]+)['"]/.exec(a.value) || /\(\s*['"]?([\w-]+)['"]?\s*[,)]/.exec(a.value) || [])[1] : a.value;
          if (v && v.length <= 300 && !(name in o)) o[name] = v;
        }
      }
      return o;
    };
    const wants = rule ? [...rule.to.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]) : [];
    const mine = rows.map(own);
    // what the page's framework has: every object in the props and the state of the parts of the page the rows are in
    const found = [];
    const seen = new Set();
    const look = (x, depth) => {
      let v = x;
      try {
        if (v && v.__v_isRef) v = v.value;
      } catch (e) {
        return;
      }
      if (!v || typeof v !== "object" || seen.has(v) || found.length > 20000 || seen.size > 80000 || v instanceof Node || v === window) return;
      seen.add(v);
      if (Array.isArray(v) || v instanceof Map) {
        for (const i of v instanceof Map ? v.values() : v) look(i, depth + 1);
        return;
      }
      found.push(v);
      if (depth < 7) for (const [k, i] of entries(v)) if (i && typeof i === "object" && !/^(?:return|child|sibling|alternate|stateNode|parent|root|appContext|subTree|vnode|provides|el|ref|_|\$)/.test(k)) look(i, depth + 1);
    };
    if (!wants.length || wants.some((f) => f[0] !== "@" || f === "@key")) {
      const fiberOf = (e) => {
        const k = Object.keys(e).find((x) => /^__react(?:Fiber|InternalInstance)\$/.test(x));
        return k ? e[k] : null;
      };
      rows.forEach((row, n) => {
        for (let f = fiberOf(row), up = 0; f && up < 60 && !seen.has(f); f = f.return, up++) {
          seen.add(f);
          if (up < 4 && f.key && !mine[n]["@key"]) mine[n]["@key"] = String(f.key);
          look(f.memoizedProps, 1);
          if (f.tag === 1) look(f.memoizedState, 1);
          else for (let s = f.memoizedState, i = 0; s && typeof s === "object" && "next" in s && i < 80; s = s.next, i++) look(s.memoizedState, 1);
        }
      });
      let app = null;
      for (let e = rows[0]; e; e = e.parentElement) {
        if (e.__vue__) for (let c = e.__vue__; c && !seen.has(c); c = c.$parent) { seen.add(c); look(c._props, 1); look(c._data, 1); }
        if (e.__vue_app__) app = e;
      }
      if (app) {
        const at = new Map(rows.map((r, i) => [r, i]));
        const line = [[app._vnode, null]];
        for (let i = 0; line.length && i < 200000; i++) {
          const [v, part] = line.pop();
          if (!v || typeof v !== "object") continue;
          if (at.has(v.el)) {
            const m = mine[at.get(v.el)];
            if (v.key != null && typeof v.key !== "symbol" && !m["@key"]) m["@key"] = String(v.key);
            look(v.props, 1);
            for (let c = v.component || part; c && !seen.has(c); c = c.parent) { seen.add(c); for (const k of ["props", "setupState", "data"]) look(c[k], 1); }
          }
          if (v.component) line.push([v.component.subTree, v.component]);
          if (v.suspense) line.push([v.suspense.activeBranch, part]);
          if (Array.isArray(v.children)) for (const c of v.children) line.push([c, part]);
        }
        const g = app.__vue_app__;
        try {
          look(g.$nuxt && g.$nuxt.payload && g.$nuxt.payload.data, 1);
          const p = g.config.globalProperties.$pinia;
          look(p && p.state && p.state.value, 1);
        } catch (e) {
          // (an app without them)
        }
      }
    }
    const things = [];
    for (const o of found) {
      const fields = {};
      let n = 0;
      for (const [k, v] of entries(o)) {
        if (n > 60) break;
        if (said(v)) { fields[k] = String(v); n++; }
        else if (isObject(v)) for (const [k2, v2] of entries(v)) if (n <= 60 && said(v2)) { fields[k + "." + k2] = String(v2); n++; }
      }
      if (n < 2 || wants.some((f) => f[0] !== "@" && fields[f] === undefined)) continue;
      const words = [...new Set(Object.values(fields).map(norm))].filter((v) => v.length <= 200 && (/\p{L}{2}/u.test(v) ? v.length >= 3 : /^\d+(?:\.\d+)?$/.test(v)));
      if (words.length) things.push({ fields, words, kind: Object.keys(fields).sort().join() });
    }
    // (a row's: the one with the most of its words in the row; of two as good, the one no row before it has)
    const taken = new Set();
    const thingFor = (row, among) => {
      const text = norm(row.innerText || row.textContent), tokens = new Set(text.split(/[^\p{L}\p{N}.]+/u));
      let best = null, most = 0;
      for (const t of among) {
        let n = 0, named = false;
        for (const w of t.words) {
          if (/^[\d.]+$/.test(w) ? !tokens.has(w) : !text.includes(w)) continue;
          n += w.length;
          named = true;
        }
        if (named && (n > most || (n === most && best && taken.has(best) && !taken.has(t)))) { best = t; most = n; }
      }
      if (best) taken.add(best);
      return best;
    };
    // (the rows are things of one kind: what most of them are, not a part of the page that happens to say a row's number: fictionzone.net's "4851 chapters")
    const kinds = new Map();
    for (const row of things.length ? rows.slice(0, 60) : []) {
      const t = thingFor(row, things);
      if (t) kinds.set(t.kind, (kinds.get(t.kind) || 0) + 1);
    }
    taken.clear();
    const kind = [...kinds].sort((x, y) => y[1] - x[1])[0];
    const alike = kind && kind[1] >= Math.min(rows.length, 60) * 0.5 ? things.filter((t) => t.kind === kind[0]) : things;
    const thingOf = (row) => thingFor(row, alike);
    if (!rule) return rows.slice(0, 400).map((row, i) => ({ text: String(row.innerText || row.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200), words: String(row.textContent || "").replace(/\s+/g, " ").trim(), fields: { ...((thingOf(row) || {}).fields || {}), ...mine[i] } }));
    const m = new RegExp(rule.match).exec(location.href);
    let put = 0;
    if (m) rows.forEach((row, i) => {
      const t = wants.every((f) => mine[i][f] !== undefined) ? {} : (thingOf(row) || {}).fields;
      const v = (f) => (f[0] === "@" ? mine[i][f] : t && t[f]);
      row.removeAttribute("data-p2pread-href");
      if (wants.some((f) => v(f) === undefined)) return;
      try {
        const alone = rule.to === "{" + wants[0] + "}";
        const u = new URL(alone ? v(wants[0]) : rule.to.replace(/\{([^{}]+)\}|\$(\d)/g, (_, f, g) => (f ? encodeURIComponent(String(v(f)).replace(/^\//, "")).replace(/%2F/gi, "/") : m[g] || "")), location.href);
        if (!/^https?:$/.test(u.protocol)) return;
        row.setAttribute("data-p2pread-href", u.href);
        put++;
      } catch (e) {
        // (no address comes of it)
      }
    });
    return put;
  }
  const rowsIn = async (tabId, selector, rule) => {
    const [{ result } = {}] = await ext.scripting.executeScript({ target: { tabId }, world: "MAIN", func: pageRows, args: [selector, rule || null] });
    return result;
  };
  // The frames of a page in a background tab (shown-frames.js) must be there before the page's own scripts: the browser puts them in as the page starts, in a page of that
  // site opened with the marker. (An address that already has a # of its own cannot carry it: they are put in as soon as the page is seen to be there.)
  const FRAMES = "#p2pread-shown";
  const framesId = (origin) => "p2pread-frames-" + origin.replace(/[^a-z0-9.-]+/gi, "-");
  const canFrames = !!(ext.scripting && ext.scripting.registerContentScripts);
  async function framesOn(origin) {
    const id = framesId(origin);
    if ((await ext.scripting.getRegisteredContentScripts({ ids: [id] })).length) return;
    await ext.scripting.registerContentScripts([{ id, matches: [new URL(origin).protocol + "//" + new URL(origin).hostname + "/*"], js: ["shown-frames.js"], runAt: "document_start", world: "MAIN", persistAcrossSessions: false }]);
  }
  const framesOff = (origin) => (canFrames ? Promise.resolve(ext.scripting.unregisterContentScripts({ ids: [framesId(origin)] })).catch(() => {}) : null); // (none was there)
  // (says it is wanted, in the page's own world) -> { href, had }
  const wanted = async (tabId) => {
    const [{ result } = {}] = await ext.scripting.executeScript({ target: { tabId }, world: "MAIN", injectImmediately: true, func: () => {
      const had = !!window.__p2preadFrames;
      if (!had) window.__p2preadFrames = "wanted";
      return { href: location.href, had };
    } }).catch(() => [{}]);
    return result || null;
  };
  async function framesIn(tabId) {
    for (let i = 0; i < 400; i++) {
      const r = await wanted(tabId);
      if (r && /^https:/.test(r.href) && !r.had) return ext.scripting.executeScript({ target: { tabId }, world: "MAIN", injectImmediately: true, files: ["shown-frames.js"] }).catch(() => {});
      await sleep(15);
    }
  }
  // The chapter's page scrolled through: every picture it showed, in order; null when the site put up a check on the way (some of them are not all of them)
  async function scrolled(tabId, want) {
    const urls = [];
    const take = (r) => {
      let more = 0;
      for (const u of (r && r.urls) || []) if (!urls.includes(u)) more = urls.push(u);
      return more;
    };
    for (let i = 0, quiet = 0; i < SCROLL_STEPS && quiet < 5; i++) {
      const r = await askShown(tabId, "scroll", want).catch(() => null);
      if (!r) break;
      if (r.check) return null;
      if (r.boxes) return boxed(tabId, want, r);
      const more = take(r);
      quiet = r.end && !more ? quiet + 1 : 0; // (at the end: until no more come)
      await sleep(r.end ? 300 : SCROLL_GAP_MS);
    }
    return urls;
  }
  // The same where each picture has a box (want.each): all of them, or an error that says which did not come
  async function boxed(tabId, want, r) {
    const left = (x) => x.boxes.flatMap((u, i) => (u ? [] : [i + 1]));
    for (let n = -1, at = Date.now(); !r.end || left(r).length; ) {
      const now = r.boxes.length - left(r).length;
      if (now > n) at = Date.now();
      else if (Date.now() - at > BOXES_MS) break;
      n = now;
      await sleep(SCROLL_GAP_MS);
      const next = await askShown(tabId, "scroll", want).catch(() => null);
      if (!next) break;
      if (next.check) return null;
      r = next;
    }
    const no = left(r);
    if (no.length) throw new Error((no.length === 1 ? "picture " : "pictures ") + no.slice(0, 10).join(", ") + (no.length > 10 ? " ..." : "") + " of " + r.boxes.length + " did not come on the chapter's page: try again");
    return r.boxes;
  }
  // How a reader's address says its page, turned from `from` to `to` in one chapter: "after" (put after the first's), "in" (the last number of it), or "" when `to`
  // is another chapter's.
  function pageSaid(from, to) {
    const cut = (u) => u.replace(/^https?:\/\/[^/]+/, "").replace(/\/$/, "").split(/([/?#&=])/);
    const a = cut(from), b = cut(to);
    const num = (t) => (/^\D*\d{1,3}$/.test(t || "") ? Number(/\d+$/.exec(t)[0]) : null);
    if (b.length > a.length) return a.every((x, i) => x === b[i]) && num(b[b.length - 1]) !== null ? "after" : ""; // (/read/12 -> /read/12/2, ?page=2, #3)
    // (the last number in it: /read/<book>/1/1/ -> /1/2/, and /2/1/ is chapter 2)
    const at = a.map((x) => num(x) !== null).lastIndexOf(true);
    return a.length === b.length && at >= 0 && a.every((x, i) => i === at || x === b[i]) && num(b[at]) > num(a[at]) && a[at].replace(/\d+$/, "") === b[at].replace(/\d+$/, "") ? "in" : "";
  }
  // The chapter's pages turned one by one: every picture they showed, in order; null when the site put up a check on the way
  async function turned(tabId, want) {
    const look = (go) => askShown(tabId, "turn", { ...want, go, marker: FRAMES }).catch(() => null);
    const urls = [];
    const take = (r) => {
      let more = 0;
      for (const u of r.urls || []) if (!urls.includes(u)) more = urls.push(u);
      return more;
    };
    const first = await look(false);
    if (!first) return urls;
    if (first.check) return null;
    take(first);
    let paged = null; // (how the address says the page, "" for not at all: known at the first turn that does anything. Another chapter's as soon as it changes otherwise)
    let last = first.url;
    for (let i = 0, quiet = 0; i < MAX_TURNS && quiet < 4; i++) {
      if (!(await look(true))) break;
      let more = 0, moved = false, over = false;
      for (let w = 0; w < 10 && !more && !(moved && w > 3); w++) {
        await sleep(TURN_LOOK_MS);
        const r = await look(false);
        if (!r) { over = true; break; }
        if (r.check) return null;
        if (r.url !== last) {
          const said = r.url === first.url ? paged : pageSaid(first.url, r.url);
          over = !said || (paged !== null && said !== paged);
          if (over) break;
          paged = said;
          moved = true;
          last = r.url;
        }
        more = take(r);
      }
      if (over) break; // (the next chapter)
      if (more && paged === null) paged = "";
      quiet = more || moved ? 0 : quiet + 1;
    }
    return urls;
  }
  async function askShown(tabId, op, want) {
    if (!inFirefox) {
      const [{ result } = {}] = await ext.scripting.executeScript({ target: { tabId }, func: inShown, args: [op, want] });
      return result;
    }
    const [result] = await ext.tabs.executeScript(tabId, { code: "(" + inShown + ")(" + JSON.stringify(op) + ", " + JSON.stringify(want) + ")" }); // (Firefox)
    return result;
  }
  // Waits until what is looked for is in the tab and stays as it is (was: what was there before a button was pressed: until it is something else).
  // -> { seen } (empty: nothing came of it) or { error }
  // from: the origin asked for, when it matters that the site sent the tab on to another -> { moved: where it is now }
  async function settled(tabId, want, was, soon, from) {
    const started = Date.now();
    let there = 0, asked = false, last = "", same = 0, seen = null;
    const opens = was === undefined && want.open ? want.open : [];
    let opened = 0, openedAt = 0, twice = false, again = false, more = 0, stuck = 0, met = false;
    while (there ? Date.now() - there < (want.within || SHOWN_WAIT_MS) + more : Date.now() - started < CHECK_WAIT_MS) {
      await sleep(500);
      let t = null;
      try {
        t = await ext.tabs.get(tabId);
      } catch (e) {
        return { error: "the tab was closed" };
      }
      const now = await askShown(tabId, "look", want).catch(() => null);
      // (a check, unless what is looked for is there: a chapter can be named "One More Step")
      if ((now && !now.old && now.check) || (CHECK_TITLE.test(t.title || "") || /__cf_chl/.test(t.url || "")) && !(now && !now.old && now.n && (want.list || want.text || want.images))) {
        if (!asked && Date.now() - started > QUIET_MS) {
          asked = true;
          await ext.tabs.update(tabId, { active: true }); // it needs the person: the tab comes to the front
        }
        if (now && !now.old && now.check) { // (put up over a page that is there: from here it is the person's time, not the page's)
          met = true;
          there = 0;
        }
        continue;
      }
      if (!now || now.old || !/^https:/.test(now.url || "")) continue; // (still on its way, or the page before)
      if (from && new URL(now.url).origin !== from) return { moved: new URL(now.url).origin };
      seen = now;
      if (!there && (t.status === "complete" || now.ready !== "loading")) there = Date.now();
      if (!now.n && t.status === "complete" && REFUSED_TITLE.test(t.title || "")) return { error: "the site refuses the browser too (" + String(t.title).slice(0, 40) + ")" };
      if (opened < opens.length) {
        if (t.status !== "complete" && Date.now() - there < 5000) continue;
        const did = await askShown(tabId, "open", { ...want, at: opened, again }).catch(() => false);
        again = false;
        if (did) {
          if (did === "more") more = Math.min(more + 1500, 90 * 1000); // (some of the volumes opened, and others left: they get the time it takes)
          else opened++;
          openedAt = Date.now();
          last = "";
          same = 0;
          continue;
        }
        if (Date.now() - Math.max(there, openedAt) < 8000) continue; // (not on the page yet)
        opened++; // (never came: the page is read without it)
        continue;
      } else if (openedAt && !now.n && !now.coming && !twice && Date.now() - openedAt > 6000) {
        // (pressed before the page's script was listening)
        twice = again = true;
        opened = opens.length - 1;
        continue;
      }
      if (soon && !now.n && there && Date.now() - Math.max(there, openedAt) > FRAMES_AFTER_MS) return { nothing: true };
      if (now.coming) {
        last = "";
        same = 0;
        continue;
      }
      if (was !== undefined && now.refused && now.key === was) {
        if (++stuck >= 6) return { seen, empty: true, refused: true };
        continue;
      }
      if (now.n && now.key === last && now.key !== was) {
        if (++same >= 2 && (t.status === "complete" || Date.now() - there > 5000)) return { seen };
      } else {
        last = now.key;
        same = 0;
      }
    }
    if (!there) return { error: "the site's check was not passed within " + CHECK_WAIT_MS / 1000 + " seconds" };
    const empty = !seen || !seen.n || seen.key === was;
    // (nothing new after a check that was put up: it is not the list's end. Pressed again, or said)
    if (met && empty && was === undefined) return { error: "nothing came after the site's check: try again" };
    return { seen, empty, ...(met && empty ? { refused: true } : {}) };
  }
  // Where a row that is no link leads: pressed in the list's tab, the address the tab has then. -> { ok, went } (went "": the tab stayed where it was)
  async function went(c, want, empty) {
    const at = async () => String((await ext.tabs.get(c.tabId)).url || "").replace(FRAMES, "");
    const from = await at();
    if (empty || !(await askShown(c.tabId, "go", want).catch(() => false))) return { ok: false, error: "the row is not there" };
    c.address = ""; // (another page is in the tab now)
    for (let i = 0, last = from; i < 40; i++) {
      await sleep(250);
      const now = await at();
      if (now !== from && now === last) return { ok: true, went: now };
      last = now;
    }
    return { ok: true, went: "" };
  }
  // A page of the list the site refused, with too many asked of it: once more after a while. Its number, its part or its menu again; with a button that only says next,
  // back and on again, until a list comes that was not seen yet. -> as settled
  async function pressedAgain(c, want, was, page) {
    const look = async () => (await askShown(c.tabId, "look", want)) || {};
    for (const wait of REFUSED_WAITS_MS) {
      await sleep(wait);
      const how = await askShown(c.tabId, "press", { ...want, page, again: true });
      if (!how) break;
      let s = null;
      if (how === "back") {
        await sleep(3000);
        for (let i = 0; i < 3 && !(s && (s.error || s.refused)); i++) {
          const from = (await look()).key;
          if (!(await askShown(c.tabId, "press", { ...want, page: 0 }))) break;
          s = await settled(c.tabId, { ...want, within: 10000 }, from);
          if (!s.error && !s.empty && !c.seen.has(s.seen.key)) return s;
        }
      } else s = await settled(c.tabId, want, was);
      if (s && (s.error || !s.refused)) return s.error || !c.seen.has((s.seen || {}).key) ? s : { ...s, empty: true }; // (nothing refused this time, and no more of the list: its end)
    }
    return { error: (c.refused = "the site refused page " + page + " of the list, too many requests: try again later") };
  }
  async function readShown(origin, address, want, press) {
    let c = shownTabs.get(origin);
    if (c && c.tabId !== null) {
      const there = await Promise.resolve(ext.tabs.get(c.tabId)).then(() => true, () => false);
      if (!there) c.tabId = null;
    }
    let was;
    // (whatever is pressed, scrolled or turned: the page's script may only begin to listen once it gets its frames, toonkotsu.com's page buttons)
    const acts = !!(want.frames || want.scroll || want.turn || want.next || (want.open && want.open.length));
    // Opens the page in the site's tab, a new one or the one there is
    const open = async (withFrames) => {
      const own = address.includes("#");
      const url = withFrames && canFrames && !own ? address + FRAMES : address;
      if (withFrames && canFrames) await framesOn(origin);
      if (c.tabId === null) c.tabId = (await ext.tabs.create({ url, active: false })).id;
      else {
        // (the tab's page is told it is the one before: what is read is the one that comes)
        await askShown(c.tabId, "mark", want).catch(() => null);
        if (withFrames && canFrames && own) await wanted(c.tabId);
        const at = String((await ext.tabs.get(c.tabId)).url || "");
        if (at !== url) await ext.tabs.update(c.tabId, { url });
        if (at.split("#")[0] === address.split("#")[0]) {
          // (the same page with another end to its address is not loaded again by that)
          for (let i = 0; i < 40 && (await ext.tabs.get(c.tabId)).url !== url; i++) await sleep(50);
          await ext.tabs.reload(c.tabId);
        }
      }
      c.address = address;
      c.seen = new Set();
      c.refused = "";
      if (withFrames && canFrames && own) await framesIn(c.tabId);
    };
    if (press) {
      if (c.tabId === null || c.address !== address) return { ok: false, error: "the list's tab was closed" };
      if (c.refused) return { ok: false, error: c.refused }; // (which page the buttons lead to is not known any more)
      const before = await askShown(c.tabId, "look", want);
      was = before && before.key;
      c.seen.add(was);
      if (!(await askShown(c.tabId, "press", { ...want, page: press.page }))) return { ok: true, url: address, html: "", end: true };
    } else await open(acts);
    let s = await settled(c.tabId, want, was, canFrames && !press && !acts, canFrames && !press && acts && !c.moved ? origin : "");
    if (s.moved) {
      // (an old address of the site, which sends its visitors on to the new one: the frames are for that one, and the page is loaded again with them. comix.to)
      c.moved = s.moved;
      await framesOn(c.moved);
      await askShown(c.tabId, "mark", want).catch(() => null);
      await ext.tabs.reload(c.tabId);
      s = await settled(c.tabId, want, was);
    }
    if (s.nothing) {
      // (a page that draws itself in frames, and got none in the background)
      await open(true);
      s = await settled(c.tabId, want, was);
    }
    if (press && s.refused) s = await pressedAgain(c, want, was, press.page);
    if (s.error) return { ok: false, error: s.error };
    if (press && s.empty) return { ok: true, url: address, html: "", end: true }; // (pressed, and the list stayed as it was)
    if (want.goes) return went(c, want, s.empty);
    if (want.rows && want.rows.to && !s.empty) await rowsIn(c.tabId, want.list, want.rows).catch(() => {});
    let html = await askShown(c.tabId, "html", { max: MAX_BODY, text: want.text || "" });
    const pictures = want.images && !s.empty ? (want.turn ? await turned(c.tabId, want) : want.scroll ? await scrolled(c.tabId, want) : undefined) : undefined;
    if (pictures === null) return { ok: false, error: "the site put up its check while the chapter was being read" };
    if (pictures && want.each) html = (await askShown(c.tabId, "html", { max: MAX_BODY, text: "" }).catch(() => "")) || html; // (what its script put on the page meanwhile: which chapter is next)
    return { ok: true, url: ((s.seen && s.seen.url) || address).replace(FRAMES, ""), html: html || "", ...(pictures ? { pictures } : {}), ...(s.empty ? { empty: true } : {}) };
  }
  function shown(url, want, press) {
    let origin = "";
    let address = "";
    try {
      const u = new URL(url);
      origin = u.origin;
      address = u.protocol === "https:" ? (/^#[!/]/.test(u.hash) ? u.href : u.href.split("#")[0]) : ""; // (#/ and #!: a page's address on a site drawn by its script)
    } catch (e) {
      address = "";
    }
    if (!address) return Promise.resolve({ ok: false, error: "not an https address" });
    const w = { ...(want || {}), nextWords: NEXT_WORDS + "|^>+$", prevWords: PREV_WORDS, partWords: PART_WORDS, moreWords: "\\b(?:load|show|view|see)\\b.*\\b(?:more|all)\\b|^more$|加载更多|載入更多|更多|もっと|더 ?보기" };
    if (!shownTabs.has(origin)) shownTabs.set(origin, { tabId: null, address: "", line: Promise.resolve(), waiting: 0, timer: null, free: null, paging: null });
    const c = shownTabs.get(origin);
    c.waiting++;
    clearTimeout(c.timer);
    const read = () => readShown(origin, address, w, press).catch((e) => ({ ok: false, error: (e && e.message) || String(e) }));
    const free = () => {
      clearTimeout(c.paging);
      if (c.free) c.free();
      c.free = null;
    };
    const wait = () => {
      clearTimeout(c.paging);
      c.paging = setTimeout(free, PAGING_MS);
    };
    // (a page of the list being paged: its turn already, whoever else waits)
    const held = press && c.free;
    if (held) clearTimeout(c.paging);
    const mine = held ? read() : c.line.then(read);
    const after = mine.then((r) => {
      if (!w.next || !r.ok || r.end || r.empty) free();
      else if (c.free) wait();
      else return new Promise((go) => { c.free = go; wait(); });
    });
    if (!held) c.line = after;
    mine.then(() => {
      if (--c.waiting) return;
      c.timer = setTimeout(() => {
        if (c.waiting) return;
        shownTabs.delete(origin);
        framesOff(origin);
        if (c.moved && !shownTabs.has(c.moved)) framesOff(c.moved);
        if (c.tabId !== null) Promise.resolve(ext.tabs.remove(c.tabId)).catch(() => {});
      }, SHOWN_IDLE_MS);
    });
    return mine;
  }

  return { visit, fetchIn, shown, rowsIn, bringPass, relearnPictures, MARK };
})();
