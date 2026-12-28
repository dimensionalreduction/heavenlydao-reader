// manhuarm.com (ManhuaRMTL; manhuarmtl.com before). No WebToEpub parser (it is a comics site): the layout was read off the site, 2026-12-28. A WordPress of the Madara theme.
// Its pictures have empty bubbles. The English is laid over them by the page's script, from the data in the page (<script type="application/json" id="mrm-ocr-json">): for each
// picture, by its file name, the texts with their boxes in the picture's own pixels. `words` says where; they are kept beside the pictures, and the library lays them over them (picture-words.js).
// (All 66 chapters looked at that day, of 28 books or more, had it.)
// Its script has another way to show a chapter too, switched off (2026-12-18): pictures cut up on canvases, the words sent encrypted. That one is not read: a chapter shown so
// has no such data, or no pictures, and is not kept, with the reason said.
RawSources.register("manhuarm.com", {
  selector: ".reading-content",
  pictures: true,
  images: ".reading-content img.wp-manga-chapter-img",
  words: { script: "mrm-ocr-json", picture: "image", texts: "texts", text: "text", box: "box", style: "style", kind: "kind", fill: "color.fill", back: "color.background", outline: "color.outline" },
  // what the text reader found that is not the comic's: the names of publishers and studios, which the site's script leaves out too, and a pirate site's notice
  junkLines: ["jiyun data", "jiyun data.", "sumanku", "sumanku nanko", "suman ku", "sumankuw", "sumankuu", "sumanculture", "changxin mianjun manga", "tencent moving face", "tencent animation",
    "tencent dong xiang man", "tencent dong liang", "*newtoki*"],
  nav: { next: "a.next_page", prev: "a.prev_page" },
  toc: { list: "li.wp-manga-chapter > a", reverse: true, listUrl: { match: "^https://(?:www\\.)?manhuarm\\.com/manga/([^/?#]+)", to: "https://manhuarm.com/manga/$1/" } },
  book: { title: "h1.mrm-hero__title", author: ".author-content a", description: ".description-summary .summary__content", cover: ".mrm-hero__cover img", genre: "a.mrm-tchip--genre" }
});
