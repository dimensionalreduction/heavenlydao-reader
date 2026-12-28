// Import › From a link, on the library site: the link's page opened for Calibrate or Detect with AI, which work on the page itself (the person picks its parts;
// Detect's bar shows what it found, with Undo). A tab showing that page already is used and brought to the front; otherwise the page opens in a new tab beside
// the site's (a tab on another page of the same site is left where it is). A site the browser has not let the extension read is asked for first: the Allow card
// comes up in the site's tab (access-offer.js) and this waits for the answer. Runs in the background (Chrome's service worker, Firefox's background page), after
// site-matches.js, site-access.js, access-offer.js, raw-sources.js and user-rules.js.
// And the calibration a novel's share link carries (the site's #/import/<address>/~<calibration>): the person's own rule for a site handed to the site's page for a
// link, one from a link looked at, and kept when the person chooses it there (rule).
var ImportOpen = (function () {
  const ext = typeof browser !== "undefined" ? browser : chrome;
  const ALLOW_MS = 2 * 60 * 1000; // (the card waits for a click)
  const LOAD_MS = 60 * 1000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const SITE = typeof SITE_BRIDGE_MATCHES !== "undefined" ? SITE_BRIDGE_MATCHES : [];

  // only the library site's own tab asks (site-bridge.js)
  const fromSite = (sender) => !!sender && !!sender.tab && typeof sender.url === "string" && SITE.some((m) => sender.url.startsWith(m.replace(/\*$/, "")));
  // a link to a page: https or http, without its #
  function linkOf(raw) {
    let u;
    try { u = new URL(String(raw || "").trim()); } catch (e) { throw new Error("that is not a link"); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("that is not a link to a page");
    u.hash = "";
    return u.href;
  }
  // the same page: without #, a trailing / or www.
  const pageOf = (u) => {
    try {
      const x = new URL(u);
      return x.host.replace(/^www\./, "") + x.pathname.replace(/\/$/, "") + x.search;
    } catch (e) {
      return "";
    }
  };

  async function allowed(url) {
    if (await SiteAccess.has(url, ext)) return true;
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    await AccessOffer.unmute([host], ext);
    await SiteAccess.note(host, ext, true);
    await AccessOffer.offer(true, ext);
    for (const end = Date.now() + ALLOW_MS; Date.now() < end; ) {
      await sleep(700);
      if (await SiteAccess.has(url, ext)) return true;
      if ((await AccessOffer.muted(ext)).has(host)) return false; // (answered "Not now")
    }
    return false;
  }

  async function loaded(tabId) {
    for (const end = Date.now() + LOAD_MS; Date.now() < end; ) {
      const t = await ext.tabs.get(tabId).catch(() => null);
      if (!t) throw new Error("the tab was closed");
      if (t.status === "complete") return t;
      await sleep(300);
    }
    return ext.tabs.get(tabId);
  }

  // -> the tab, loaded and in front; throws { declined } when the site was not allowed
  async function tabFor(raw, siteTab) {
    const url = linkOf(raw);
    if (!(await allowed(url))) throw Object.assign(new Error("not allowed to read " + new URL(url).hostname), { declined: true });
    const want = pageOf(url);
    const open = (await ext.tabs.query({}).catch(() => [])).find((t) => t.url && pageOf(t.url) === want);
    const tab = open
      ? await ext.tabs.update(open.id, { active: true })
      : await ext.tabs.create({ url, active: true, ...(siteTab ? { windowId: siteTab.windowId, index: siteTab.index + 1, openerTabId: siteTab.id } : {}) });
    if (ext.windows && tab.windowId != null) await Promise.resolve(ext.windows.update(tab.windowId, { focused: true })).catch(() => {});
    return loaded(tab.id);
  }

  // Detect with AI as the popup starts it: with no Gemini key, tickets or sign-in, the page is only looked at (book-detect.js, nothing sent)
  async function detectOptions(url) {
    const s = await ext.storage.local.get(["profileKeys", "geminiApiKey", "playgroundToken"]).catch(() => ({}));
    const keys = s.profileKeys || {};
    const gemini = typeof GEMINI_KEY_BASE !== "undefined" ? GEMINI_KEY_BASE : "https://generativelanguage.googleapis.com/v1beta/openai";
    const local = !(keys[gemini] || keys["https://openrouter.ai/api/v1"] || s.geminiApiKey || s.playgroundToken);
    const rule = typeof RawSources !== "undefined" ? RawSources.ruleFor(url) : null;
    return { local, book: false, hasList: !!(rule && rule.toc) };
  }

  // ---------- a share link's calibration ----------
  // what: "rule" { url } -> { rule }: the person's own rule for the link's site as JSON, "" with none in use (a built-in rule is everyone's already).
  // "offer" { url, rule } -> { host, holds, has, back }: what a link brought, nothing kept (has: "same" the person's rule is this one, "yours" they have another, ""
  // none; back: this one stands in place of one they had, which is still here).
  // "take" { url, rule } -> { host }: kept, as Paste calibration keeps one, theirs set aside (UserRules.replace). It must be for the link's own site and is checked as
  // any rule is (UserRules.readShared).
  // "back" { url, rule } -> { host }: the one set aside is theirs again, while the link's is the one in use (UserRules.putBack)
  const mineFor = (host) => Object.values(UserRules.current()).find((e) => e && e.spec && UserRules.cleanHost(e.spec.host) === host) || null;
  function readOffer(url, text) {
    const read = UserRules.readShared(text);
    if (!read.ok) throw new Error(read.errors.length ? read.errors[0].message : "there is no calibration in it");
    if (read.spec.host !== RawSources.hostOf(url)) throw new Error("it is for " + read.spec.host);
    return read.spec;
  }
  async function rule({ what, url: raw, rule: text }) {
    const url = linkOf(raw);
    await UserRules.ready;
    if (what === "rule") {
      const mine = mineFor(RawSources.hostOf(url));
      return { rule: mine && mine.enabled !== false ? UserRules.shareJson(mine.spec) : "" };
    }
    const spec = readOffer(url, text);
    const mine = mineFor(spec.host);
    const same = !!mine && mine.enabled !== false && UserRules.sameRule(mine.spec, spec);
    if (what === "offer") return { host: spec.host, holds: UserRules.holds(spec), has: same ? "same" : mine ? "yours" : "", back: same && !!(await UserRules.aside(ext, spec.host)) };
    if (what === "take") await UserRules.replace(ext, spec);
    else if (what === "back") await UserRules.putBack(ext, spec.host);
    else throw new Error("not something a link's calibration does");
    const { calibration, [UserRules.KEY]: all } = await ext.storage.local.get(["calibration", UserRules.KEY]);
    if (calibration && calibration.host === spec.host) await ext.storage.local.remove(["calibration", "calibrateTab"]); // (steps begun on the site: their bar goes)
    // (in use before this answers, the engine's page in Chrome too: the link is read next)
    UserRules.apply(all || {});
    await Promise.resolve(ext.runtime.sendMessage({ target: "user-rules", stored: all || {} })).catch(() => {});
    return { host: spec.host };
  }

  return { fromSite, linkOf, tabFor, detectOptions, rule };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ImportOpen;
