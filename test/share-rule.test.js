// The calibration a novel's share link carries (src/shared/import-open.js rule): the person's own rule handed to the site's page, one from a link looked at and
// kept. Run: node test/share-rule.test.js
const assert = require("assert");
const path = require("path");
const src = (f) => path.join(__dirname, "..", "src", "shared", f);
const kept = { userRules: {}, bookCapturedAt: { "plain.test/7": 1, "other.test/1": 2 } };
const sent = [];
globalThis.chrome = {
  storage: { local: {
    get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => kept[k] !== undefined).map((k) => [k, JSON.parse(JSON.stringify(kept[k]))])),
    set: async (o) => { Object.assign(kept, JSON.parse(JSON.stringify(o))); },
    remove: async (keys) => { for (const k of [].concat(keys)) delete kept[k]; }
  } },
  runtime: { sendMessage: async (m) => { sent.push(m); throw new Error("Receiving end does not exist"); } }
};
globalThis.RawSources = require(src("raw-sources.js"));
globalThis.UserRules = require(src("user-rules.js"));
const ImportOpen = require(src("import-open.js"));

const URL1 = "https://www.plain.test/book/7#top";
const spec = { host: "plain.test", selector: "#text", toc: { list: "ul a" }, book: { title: "h1" } };
const use = (rules) => { kept.userRules = rules; UserRules.apply(rules); };
const fails = (p, re) => p.then(() => assert.fail("should have failed: " + re), (e) => assert.ok(re.test(e.message), e.message));

(async () => {
  // the person's own rule, for a link
  assert.deepStrictEqual(await ImportOpen.rule({ what: "rule", url: URL1 }), { rule: "" }, "no rule of theirs: none in the link");
  use({ "plain.test": { spec: { ...spec, scripts: { chapter: "alert(1)" }, name: "mine" }, enabled: true, updatedAt: 1 } });
  const { rule } = await ImportOpen.rule({ what: "rule", url: URL1 });
  assert.deepStrictEqual(JSON.parse(rule), spec, "its data only: no scripts, no label");
  assert.deepStrictEqual(await ImportOpen.rule({ what: "rule", url: "https://other.test/book/7" }), { rule: "" }, "another site's link");
  use({ "plain.test": { spec, enabled: false, updatedAt: 1 } });
  assert.deepStrictEqual(await ImportOpen.rule({ what: "rule", url: URL1 }), { rule: "" }, "one switched off is not handed out");

  // one from a link, looked at
  const offer = (r, url = URL1) => ImportOpen.rule({ what: "offer", url, rule: typeof r === "string" ? r : JSON.stringify(r) });
  assert.deepStrictEqual(await offer(spec), { host: "plain.test", holds: "title, chapter list, chapter text", has: "yours", back: false }, "theirs is switched off: it is not the one in use");
  use({});
  assert.strictEqual((await offer(spec)).has, "");
  assert.deepStrictEqual(kept.userRules, {}, "looked at only");
  use({ "plain.test": { spec: { book: { title: "h1" }, toc: { list: "ul a" }, selector: "#text", host: "plain.test" }, enabled: true, updatedAt: 1 } });
  assert.strictEqual((await offer(spec)).has, "same", "the same rule, its fields in another order");
  use({ "plain.test": { spec: { ...spec, selector: "#other" }, enabled: true, updatedAt: 1 } });
  assert.strictEqual((await offer(spec)).has, "yours");
  await fails(offer(spec, "https://elsewhere.test/book/7"), /it is for plain\.test/);
  await fails(offer("not a rule"), /no calibration/);
  await fails(offer({ host: "plain.test" }), /./);
  await fails(offer({ ...spec, toc: { list: "ul a", listUrl: { match: "(", to: "https://plain.test/list" } } }), /./);
  await fails(offer(spec, "javascript:alert(1)"), /not a link/);

  // kept, when chosen
  kept.calibration = { host: "plain.test" };
  kept.calibrateTab = 5;
  assert.deepStrictEqual(await ImportOpen.rule({ what: "take", url: URL1, rule: JSON.stringify({ ...spec, scripts: { chapter: "alert(1)" } }) }), { host: "plain.test" });
  assert.deepStrictEqual(kept.userRules["plain.test"].spec, spec, "in place of theirs, no scripts");
  assert.strictEqual(kept.userRules["plain.test"].enabled, true);
  assert.ok(!kept.calibration && !kept.calibrateTab, "steps begun on that site are over");
  assert.deepStrictEqual(kept.bookCapturedAt, { "other.test/1": 2 }, "the site's books are recorded again");
  assert.deepStrictEqual(UserRules.current()["plain.test"].spec, spec, "in use before it answers");
  assert.ok(sent.some((m) => m.target === "user-rules" && m.stored["plain.test"]), "and told to the engine's page (Chrome)");
  const before = JSON.stringify(kept);
  await fails(ImportOpen.rule({ what: "take", url: "https://elsewhere.test/", rule: JSON.stringify(spec) }), /it is for plain\.test/);
  assert.strictEqual(JSON.stringify(kept), before, "one for another site is not kept");
  await fails(ImportOpen.rule({ what: "drop", url: URL1, rule: JSON.stringify(spec) }), /./);

  // the one it took the place of can come back, as it was stored
  const ask = (what, r = spec) => ImportOpen.rule({ what, url: URL1, rule: JSON.stringify(r) });
  assert.deepStrictEqual(kept.rulesBefore["plain.test"].was.spec, { ...spec, selector: "#other" }, "theirs is set aside");
  assert.deepStrictEqual([(await offer(spec)).has, (await offer(spec)).back], ["same", true], "the link's is in use, theirs can come back");
  await ask("take");
  assert.strictEqual(kept.rulesBefore["plain.test"].was.spec.selector, "#other", "taken twice: theirs is not lost for the link's own");
  await ask("back");
  assert.deepStrictEqual(kept.userRules["plain.test"].spec, { ...spec, selector: "#other" }, "back: theirs");
  assert.strictEqual(UserRules.current()["plain.test"].spec.selector, "#other", "in use before it answers");
  assert.ok(!kept.rulesBefore["plain.test"]);
  assert.deepStrictEqual([(await offer(spec)).has, (await offer(spec)).back], ["yours", false]);
  await fails(ask("back"), /no calibration to put back/);
  const off = { spec: { ...spec, selector: "#off", scripts: { chapter: "mine()" } }, enabled: false, updatedAt: 7 };
  use({ "plain.test": off });
  await ask("take");
  assert.strictEqual(kept.userRules["plain.test"].enabled, true);
  await ask("back");
  assert.deepStrictEqual(kept.userRules["plain.test"], off, "one switched off comes back switched off, with all it had");
  await ask("take");
  use({ "plain.test": { spec: { ...spec, selector: "#newer" }, enabled: true, updatedAt: 9 } });
  assert.strictEqual((await offer(spec)).back, false, "changed since: not offered");
  await fails(ask("back"), /changed since/);
  assert.strictEqual(kept.userRules["plain.test"].spec.selector, "#newer", "and the newer one is not lost");
  // one link's after another's: theirs is still the one from before both
  use({ "plain.test": { spec: { ...spec, selector: "#mine" }, enabled: true, updatedAt: 3 } });
  await ask("take");
  const second = { ...spec, selector: "#second" };
  await ask("take", second);
  assert.strictEqual(kept.userRules["plain.test"].spec.selector, "#second");
  await ask("back", second);
  assert.deepStrictEqual(kept.userRules["plain.test"], { spec: { ...spec, selector: "#mine" }, enabled: true, updatedAt: 3 }, "back past both");
  // their own come by a link or pasted: put back, with what the text of it lacks (its label)
  use({ "plain.test": { spec: { ...spec, selector: "#mine", name: "my note" }, enabled: true, updatedAt: 4 } });
  await ask("take");
  await ask("take", { ...spec, selector: "#mine" });
  assert.strictEqual(kept.userRules["plain.test"].spec.name, "my note");
  assert.ok(!kept.rulesBefore["plain.test"], "nothing more to put back");
  use({});
  await ask("take");
  assert.strictEqual((await offer(spec)).back, false, "with none of theirs there is nothing to put back, whatever was set aside before");
  console.log("OK — share link calibration checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
