// comix.li, with its other addresses comix.st, comix.ws and comix.to (which sends its visitors on to comix.li); comix.name lists the ones that work. No WebToEpub parser (it is a
// comics site): the layout was read off the site, 2026-12-28. A library book stays with the address it was added from.
//
// What the site sends is an empty page: its script asks for the chapter list and the pictures in requests only the page can make, and encrypted. So both are read as a tab of the
// site shows them, and nothing is asked of the site that opening the page does not ask:
//   the list      20 uploads a page, newest first, buttons 1 2 3 ... with no address; a chapter is there once for each group that uploads it (627 for 75 chapters)
//   a chapter     a box for each picture from the start, the pictures put in as they come near; from over 50 servers for one chapter, which refuse the site's own page as Referer
//                 (its <img>s say no-referrer) and let anyone read them otherwise
//   its check      "Verify you're human", in a frame over the page, when many pages of the list are asked for quickly: the tab comes to the front for the person, and the list goes on
//   next chapter  a button with no address: the page names it for MAL-Sync (RawSources syncedNext), and stays with the group being read
RawSources.register(["comix.li", "comix.st", "comix.ws", "comix.to"], {
  selector: ".rpage", // (only a chapter's page has the reader: a book's page is told from it by this)
  pictures: true,
  images: "img.rpage-page__img",
  shown: { images: "img.rpage-page__img", scroll: true, each: ".rpage-page" },
  openPictures: true,
  toc: {
    list: "a.mchap-row__primary",
    reverse: true,
    shown: true,
    gap: 3000,
    pages: { button: ".mchap-foot .npager button" },
    once: true,
    by: ".mchap-row__group",
    listUrl: { match: "^https://((?:www\\.)?comix\\.(?:li|st|ws|to))/title/([^/?#]+)", to: "https://$1/title/$2" }
  },
  book: {
    title: "h1.mpage__title",
    author: ".mpage__credit:first-child .mpage__credit-name",
    description: "p.mpage__desc",
    cover: ".mpage__poster .poster img",
    genre: ".mpage__detail:first-child a.mpage__chip[href*='genres_in=']" // (its tags are links of the same kind, in the next row)
  }
});
