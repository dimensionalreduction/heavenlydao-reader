// Calibrate, the ads step: what is in the story's box and is not story.
function calibrateAds(cal) {
  const { state, save } = cal;
  const { norm, q, qa, pageOf, junkSel } = cal; // calibrate-read.js
  const { step } = cal; // calibrate-steps.js
  const { part } = cal; // calibrate-selectors.js
  const { render } = cal; // calibrate-bar.js

  // What is not story: a name the site gives it (a class or id), inside the story's box
  // (an ad in a plain paragraph, or a line between two <br>s: by its words, its numbers any number)
  const linePattern = (t, box) => {
    let words = t === box ? "" : norm(t.textContent);
    if (!words || words.length > 300 || t.querySelector("p, br")) {
      const at = document.caretRangeFromPoint ? document.caretRangeFromPoint(cal.lastX, cal.lastY) : null;
      const pos = !at && document.caretPositionFromPoint ? document.caretPositionFromPoint(cal.lastX, cal.lastY) : null;
      const n = at ? at.startContainer : pos ? pos.offsetNode : null;
      words = n && n.nodeType === 3 && box.contains(n) ? norm(n.nodeValue) : "";
    }
    return words.length > 1 && words.length <= 300 ? words.replace(/[*#]/g, "*").replace(/\d+(?:[.,]\d+)*/g, "#") : "";
  };
  async function addJunk(t) {
    const box = q(document, state.picks.text || "");
    if (!box || !box.contains(t)) return cal.show({ status: "error", note: "Outside the story: nothing to remove" });
    let node = t;
    while (node && node !== box && part(node) === node.tagName.toLowerCase()) node = node.parentElement;
    if (!node || node === box) {
      const line = linePattern(t, box);
      if (!line) return cal.show({ status: "error", note: "Nothing tells it apart from the story" });
      state.junkLines = [...new Set([...(state.junkLines || []), line])];
    } else if (!state.junk.includes(part(node))) state.junk.push(part(node));
    cal.result = null;
    await save();
    markJunk();
    junkResult();
  }
  async function dropJunk(sel, line) {
    if (line) state.junkLines = (state.junkLines || []).filter((s) => s !== line);
    else state.junk = state.junk.filter((s) => s !== sel);
    cal.result = null;
    await save();
    markJunk();
    junkResult();
  }
  function markJunk() {
    const box = q(document, state.picks.text || "");
    for (const j of document.querySelectorAll(".p2pcal-junk")) j.classList.remove("p2pcal-junk");
    if (box) for (const s of state.junk) for (const j of qa(box, s)) j.classList.add("p2pcal-junk");
    const line = box && RawSources.lineTest(state.junkLines);
    if (line) for (const e of box.querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6, blockquote, span")) if (line(norm(e.textContent))) e.classList.add("p2pcal-junk");
  }
  // What the site's styles keep out of sight in the story (a note against copying, a "read more" of its own), by its name, when that finds nothing seen: put among
  // the ads by itself, once. (Hidden by the page itself, it is left out of any text: raw-sources.js)
  function hiddenJunk() {
    const box = q(document, state.picks.text || "");
    if (!box || state.hiddenSeen === state.picks.text) return;
    state.hiddenSeen = state.picks.text;
    const known = RawSources.hiddenIn(document, box);
    const unseen = (e) => !e.getClientRects().length && getComputedStyle(e).display === "none";
    for (const e of box.querySelectorAll("*")) {
      if (!norm(e.textContent) || /^(?:script|style|template|noscript)$/i.test(e.tagName) || !unseen(e) || known.some((k) => k.contains(e))) continue;
      const sel = part(e);
      if (sel === e.tagName.toLowerCase() || state.junk.includes(sel) || !qa(box, sel).every(unseen)) continue;
      state.junk.push(sel);
      if (state.junk.length > 12) break;
    }
  }
  async function junkResult() {
    const d = await pageOf(location.href, "text");
    if (step().kind !== "junk") return; // (gone on to the next step meanwhile)
    const before = d.doc ? RawSources.readText(d.doc.cloneNode(true), { selector: state.picks.text, junk: "script, style, ins, iframe" }).text.length : 0;
    const after = d.doc ? RawSources.readText(d.doc.cloneNode(true), { selector: state.picks.text, junk: junkSel(), junkLines: state.junkLines }).text.length : 0;
    cal.junkCount = { before, after };
    if (!cal.result || cal.result.status !== "error") cal.result = null;
    cal.picking = true;
    render();
  }

  Object.assign(cal, { addJunk, dropJunk, markJunk, hiddenJunk, junkResult });
}
