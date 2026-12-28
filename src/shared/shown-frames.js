// The frames a tab in the background does not give its page. A page read as shown (book-visit.js, "a page read as its tab shows it") is opened in a background tab of
// the extension's own; there the browser runs no animation frames and does not say what is in view, so a reader that draws itself in a frame, or puts its pictures in
// as they come near, stays empty. This makes both from where things are on the page, ten times a second and when the document gets "p2pread:frame".
// Runs in the page's own world before its scripts, only in a page opened with the marker below (or one told by book-visit.js that it is such a page).
(() => {
  if (window.__p2preadFrames === true || !(window.__p2preadFrames === "wanted" || /#p2pread-shown$/.test(location.hash))) return;
  Object.defineProperty(window, "__p2preadFrames", { value: true, configurable: false, writable: false });
  const waiting = new Map(), looks = new Set(), sizes = new Set();
  let id = 1e9;
  window.requestAnimationFrame = (cb) => (waiting.set(++id, cb), id);
  window.cancelAnimationFrame = (n) => { waiting.delete(n); };
  const rect = (l, t, r, b) => ({ x: l, y: t, left: l, top: t, right: r, bottom: b, width: r - l, height: b - t });
  const told = (o, entries) => {
    if (entries.length) try { o.cb(entries, o); } catch (e) { console.error(e); }
  };
  window.IntersectionObserver = class IntersectionObserver {
    constructor(cb, o = {}) {
      this.cb = cb;
      this.root = o.root || null;
      this.rootMargin = o.rootMargin || "0px";
      this.thresholds = [].concat(o.threshold === undefined ? 0 : o.threshold).sort((a, b) => a - b);
      this.on = new Map();
      looks.add(this);
    }
    observe(t) { if (!this.on.has(t)) this.on.set(t, null); }
    unobserve(t) { this.on.delete(t); }
    disconnect() { this.on.clear(); }
    takeRecords() { return []; }
    look() {
      const r = this.root && this.root.getBoundingClientRect ? this.root.getBoundingClientRect() : rect(0, 0, innerWidth, innerHeight);
      const m = this.rootMargin.trim().split(/\s+/);
      const margin = (i, size) => { const v = [m[0], m[1] || m[0], m[2] || m[0], m[3] || m[1] || m[0]][i]; return (parseFloat(v) || 0) * (/%$/.test(v) ? size / 100 : 1); };
      const root = rect(r.left - margin(3, r.width), r.top - margin(0, r.height), r.right + margin(1, r.width), r.bottom + margin(2, r.height));
      const entries = [];
      for (const [t, was] of this.on) {
        const b = t.getBoundingClientRect();
        const l = Math.max(b.left, root.left), top = Math.max(b.top, root.top), right = Math.min(b.right, root.right), bottom = Math.min(b.bottom, root.bottom);
        const hit = right >= l && bottom >= top && t.getClientRects().length > 0;
        const area = b.width * b.height;
        const ratio = !hit ? 0 : area ? ((right - l) * (bottom - top)) / area : 1;
        const at = hit ? this.thresholds.filter((x) => ratio >= x).length : -1;
        if (at === was) continue;
        this.on.set(t, at);
        entries.push({ target: t, isIntersecting: hit, intersectionRatio: ratio, boundingClientRect: rect(b.left, b.top, b.right, b.bottom), intersectionRect: hit ? rect(l, top, right, bottom) : rect(0, 0, 0, 0), rootBounds: root, time: performance.now() });
      }
      told(this, entries);
    }
  };
  window.ResizeObserver = class ResizeObserver {
    constructor(cb) { this.cb = cb; this.on = new Map(); sizes.add(this); }
    observe(t) { this.on.set(t, ""); }
    unobserve(t) { this.on.delete(t); }
    disconnect() { this.on.clear(); }
    look() {
      const entries = [];
      for (const [t, was] of this.on) {
        const b = t.getBoundingClientRect();
        const now = b.width + " " + b.height;
        if (now === was) continue;
        this.on.set(t, now);
        const box = [{ inlineSize: b.width, blockSize: b.height }];
        entries.push({ target: t, contentRect: rect(0, 0, b.width, b.height), contentBoxSize: box, borderBoxSize: box, devicePixelContentBoxSize: box });
      }
      told(this, entries);
    }
  };
  // An answer that says no for now, too many asked for (429 and the like), noted on the page for book-visit.js: the list it was for stays as it was
  const note = (status) => { if ([429, 502, 503, 504].includes(status)) document.documentElement.setAttribute("data-p2pread-refused", Number(document.documentElement.getAttribute("data-p2pread-refused")) + 1); };
  const ask = window.fetch;
  window.fetch = function (...a) {
    const answer = ask.apply(this, a);
    answer.then((r) => note(r.status), () => {});
    return answer;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...a) {
    this.addEventListener("loadend", () => note(this.status));
    return open.apply(this, a);
  };
  const frame = () => {
    const now = performance.now(), due = [...waiting.values()];
    waiting.clear();
    for (const cb of due) try { cb(now); } catch (e) { console.error(e); }
    for (const o of sizes) o.look();
    for (const o of looks) o.look();
  };
  document.addEventListener("p2pread:frame", frame);
  setInterval(frame, 100);
})();
