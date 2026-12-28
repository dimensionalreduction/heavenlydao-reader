// Calibrate, the steps: what is asked for, in order, and which of them this book has none of.
function calibrateSteps(cal) {
  const { state } = cal;
  const { inPage } = cal; // calibrate-read.js

  const STEPS = [
    { id: "title", page: "book", label: "Book title", kind: "text", ask: "Click the book's title" },
    { id: "cover", page: "book", label: "Cover", kind: "cover", ask: "Click the cover" },
    { id: "author", page: "book", label: "Author", kind: "text", ask: "Click the author's name" },
    { id: "description", page: "book", label: "Synopsis", kind: "text", ask: "Click the synopsis" },
    { id: "list", page: "book", label: "Chapter list", kind: "list", ask: "Click a chapter in the list" },
    { id: "pages", page: "book", label: "List pages", kind: "pages", ask: "Click the list's next page, a page number, or its page menu" },
    { id: "text", page: "chapter", label: "Chapter text", kind: "box", ask: "Click a paragraph of the story, or a picture" },
    { id: "junk", page: "chapter", label: "Ads", kind: "junk", ask: "Click each ad in the story" },
    { id: "next", page: "chapter", label: "Next chapter", kind: "link", ask: "Click the next chapter link" },
    { id: "review", page: "", label: "Save", kind: "review" }
  ];
  const stepAt = (id) => STEPS.findIndex((s) => s.id === id);

  const step = () => STEPS[stepAt(state.step)] || STEPS[0];
  const kindNow = () => (step().id === "text" && cal.pictureMode ? "pictures" : step().kind);
  const labelOf = (s) => (s.id === "text" && (s === step() ? cal.pictureMode || state.gallery : state.pictures) ? "Chapter pictures" : s.id === "list" && s === step() && cal.oneMode ? "One chapter" : s.label);
  // The steps not asked for: a comic has no ads in its text; a book of one chapter no pages of a list, and no next chapter
  const isMenu = () => /\boption$/.test(state.picks.list || ""); // (a list that is a menu has every chapter in it)
  const skipped = (id) => (id === "pages" && isMenu()) || (id === "junk" && (state.pictures || state.gallery || state.dataText)) || (state.gallery && (id === "pages" || id === "next")) || (id === "pages" && !!state.source && !inPage()) || (id === "next" && !!(state.dataText && state.dataText.next));
  const nextStep = (id) => { let i = stepAt(id) + 1; while (skipped(STEPS[i].id)) i++; return STEPS[i].id; };
  const stepBefore = (id) => { let i = stepAt(id) - 1; while (i > 0 && skipped(STEPS[i].id)) i--; return STEPS[i].id; };
  const askOf = (s) => (s.id === "list" && cal.oneMode ? "Click the picture of one of its pages, or the link that opens it" : s.id === "text" && state.gallery ? "Click the page's picture" : s.ask);

  Object.assign(cal, { STEPS, stepAt, step, kindNow, labelOf, skipped, nextStep, stepBefore, askOf });
}
