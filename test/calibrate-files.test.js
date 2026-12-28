// Calibrate's files (src/shared/calibrate.js says what each is for) share one object, `cal`: a name taken from it that no file puts there would only show as an
// error in the middle of a step. Here: both browsers put the same files in a tab, in an order that works, and every name one file uses of another is there.
// Run: node test/calibrate-files.test.js   (the steps themselves, in a real page: e2e/calibrate*.test.js)
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const src = path.join(__dirname, "..", "src");
const read = (...p) => fs.readFileSync(path.join(src, ...p), "utf8").replace(/\r\n/g, "\n");

const listIn = (browser) => {
  const m = /const CALIBRATE_FILES = (\[[^\]]*\]);/.exec(read(browser, "background.js"));
  assert.ok(m, browser + "/background.js says which files Calibrate is");
  return JSON.parse(m[1]);
};
const files = listIn("chrome");
assert.deepStrictEqual(listIn("firefox"), files, "the same files in both browsers");
assert.strictEqual(files[files.length - 1], "calibrate.js", "calibrate.js last: it runs the others");
const parts = files.filter((f) => /^calibrate-/.test(f));
assert.deepStrictEqual([...parts].sort(), fs.readdirSync(path.join(src, "shared")).filter((f) => /^calibrate-.*\.js$/.test(f)).sort(), "every calibrate-*.js is in the list");

// each part is one function, named as its file is, and calibrate.js makes them in the files' order
const main = read("shared", "calibrate.js");
const nameOf = (f) => f.replace(/\.js$/, "").replace(/-(\w)/g, (m, c) => c.toUpperCase());
for (const f of parts) assert.ok(read("shared", f).includes("\nfunction " + nameOf(f) + "(cal) {\n"), f + " is function " + nameOf(f) + "(cal)");
assert.deepStrictEqual([...main.matchAll(/^  (calibrate[A-Z]\w*)\(cal\);$/gm)].map((m) => m[1]), parts.map(nameOf), "calibrate.js makes the parts in the files' order");

// what each puts on `cal`, and what it takes
const names = (s) => s.replace(/\/\/.*$/gm, "").split(",").map((x) => x.trim().split(":")[0]).filter(Boolean);
const given = new Map(); // name -> the file that puts it there
for (const f of [...parts, "calibrate.js"]) {
  const m = /\n  Object\.assign\(cal, \{([^}]*)\}\);/.exec(read("shared", f));
  assert.ok(m, f + " puts what it has on cal");
  for (const n of names(m[1])) {
    assert.ok(!given.has(n), n + " is put on cal by " + given.get(n) + " and by " + f);
    given.set(n, f);
  }
}
const shared = new Set(names(/\n  const cal = \{\n([\s\S]*?)\n  \};/.exec(main)[1].replace(/\/\/.*$/gm, "").replace(/\([^)]*\)/g, "")));
for (const n of ["state", "save", "picking", "locked", "result", "junkCount"]) assert.ok(shared.has(n), "calibrate.js begins cal with " + n);
for (const [i, f] of [...parts, "calibrate.js"].entries()) {
  const s = read("shared", f);
  for (const [, list, from] of s.matchAll(/^  const \{ (.*) \} = cal;(?: \/\/ (\S+))?$/gm)) {
    for (const n of names(list)) {
      if (!from) { assert.ok(shared.has(n), f + " takes " + n + " from cal, and calibrate.js does not begin it with that"); continue; }
      assert.strictEqual(given.get(n), from, f + " takes " + n + " from " + from);
      assert.ok(parts.indexOf(from) < i, f + " takes " + n + " from " + from + ", which is there before it");
    }
  }
  for (const [, n] of s.replace(/^\s*\/\/.*$/gm, "").matchAll(/\bcal\.(\w+)/g)) assert.ok(shared.has(n) || given.has(n), f + " uses cal." + n + ", which no file puts there");
}
console.log("OK — Calibrate's files fit together");
