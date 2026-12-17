const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const q = require("../gui/models");
const rules = require("./fixture-rules.json");
const source = fs.readFileSync(require.resolve("../gui/models"), "utf8");
const sandbox = { module: {}, Intl: undefined, structuredClone };
vm.runInNewContext(source, sandbox);
const rune = sandbox.module.exports;
const plain = (v) => JSON.parse(JSON.stringify(v));
function fixture() {
  const now = Date.now();
  const row = (id, percent, window) => ({
    id: "test." + id,
    providerId: "test",
    label: id,
    account: "Team",
    window,
    type: "quota",
    prominence: "primary",
    percentRemaining: percent,
    windowStartedAt: new Date(now - 86400000).toISOString(),
    resetsAt: new Date(now + 5 * 86400000).toISOString(),
  });
  const snapshot = {
    version: 6,
    serverId: "synthetic",
    sessionID: "test",
    revision: 8,
    generatedAtMs: now,
    settings: { values: {} },
    sessionTokens: {
      input: 1200000,
      cachedInput: 150000,
      output: 18564,
      models: [{ modelID: "test-model", input: 800000, cacheRead: 120000, cacheWrite: 100 }],
    },
    providers: [
      {
        providerId: "test",
        label: "Test",
        okAtMs: now - 60000,
        rows: [row("5h", 80, "five_hour"), row("week", 26, "week")],
      },
    ],
    currentModelProviderIds: ["test"],
    resetNotices: [],
  };
  return { snapshot, now };
}
test("Desktop number formatting and limit calculations agree with Intl", () => {
  const { snapshot, now } = fixture();
  for (const n of [0, 1, 1000, 1234, 1200000, 3215000000])
    assert.equal(q.formatTokens(n), rune.formatTokens(n));
  for (const n of [0, 0.001, 2.4, 12345.61]) assert.equal(q.formatUsd(n), rune.formatUsd(n));
  for (const mode of ["left", "used", "remaining", "bare"]) {
    snapshot.settings.values["words.percent"] = mode;
    snapshot.words = q.surfaceSettings(snapshot).words;
    const cards = (lib) => lib.limitCards(snapshot, lib.displayOf(snapshot), now);
    assert.deepEqual(plain(cards(q)), plain(cards(rune)));
    const r = cards(q)[0].rows[1];
    assert(r.pace.fast && r.evenLeft > 80);
    assert.match(r.pace.words, /runs out/);
    assert.equal(q.barPositions(snapshot.words, r).fill, mode === "used" ? 74 : 26);
  }
  assert.match(q.panelView(snapshot, q.surfaceSettings(snapshot), now).lowCache, /low cache/);
});
test("filtering follows the current provider and configurable quota window", () => {
  const { snapshot, now } = fixture();
  assert.equal(q.currentModelPick(snapshot, q.surfaceSettings(snapshot), now).row.id, "test.week");
  let s = q.surfaceSettings(snapshot, { "statusLine.window": { test: "five_hour" } });
  assert.equal(q.currentModelPick(snapshot, s, now).row.id, "test.5h");
  assert.equal(
    q.currentModelPick(
      snapshot,
      q.surfaceSettings(snapshot, { "statusLine.hidden": ["test"] }),
      now,
    ),
    undefined,
  );
  snapshot.currentModelProviderIds = [];
  assert.equal(q.currentModelPick(snapshot, s, now), undefined);
  assert(
    !q.statusStripShows(q.surfaceSettings(snapshot, { "statusLine.withSidePanel": false }), {
      home: false,
      panelOnScreen: true,
    }),
  );
});
test("all editable rules have a section or a provider/tree control", () => {
  const keys = new Set(
    q.SECTIONS.flatMap((s) => s.keys.concat(s.editor ? q.editorKeys(s.editor, rules) : [])),
  );
  keys.add("statusLine.withSidebar");
  assert.deepEqual(
    Object.keys(rules)
      .filter((k) => !keys.has(k))
      .sort(),
    q.fileOnlyKeys(rules).sort(),
  );
  assert.equal(keys.size, 85);
});
test("draft writes changed keys only, preserves provider fingerprint and discard", async () => {
  const shape = q.settingsShape(rules);
  const saved = {
    values: shape.defaults,
    fromFile: [],
    providers: [],
    custom: [{ id: "extra", enabled: false, fingerprint: "mock" }],
  };
  const writes = [];
  const d = q.createSettingsDraft(
    {
      settings: async () => saved,
      saveSettings: async (x) => {
        writes.push(x);
        return { ok: true, issues: [] };
      },
    },
    shape,
  );
  d.receive(saved);
  d.set("toast.afterReply", "always");
  d.discard();
  await d.save();
  assert.equal(writes.length, 0);
  d.set("sidebar.names", { "test.week": "Weekly cap" });
  d.switchCustom("extra", true);
  await d.save();
  assert.deepEqual(writes, [
    {
      patch: { sidebar: { names: { "test.week": "Weekly cap" } } },
      customEnabled: { extra: { fingerprint: "mock", enabled: true } },
    },
  ]);
});
test("session scope, dates, native report and cache hit by type", () => {
  const choice = {
    range: "between",
    scope: "all",
    from: "2026-02-29",
    to: "2026-03-10",
    sessionID: "sess",
  };
  assert.equal(q.usageQuery(choice), undefined);
  assert.equal(q.usageQuery({ ...choice, from: "2026-03-30" }), undefined);
  assert.deepEqual(q.usageQuery({ ...choice, from: "2026-02-28" }), {
    range: "between",
    from: "2026-02-28",
    to: "2026-03-10",
  });
  assert.equal(q.usageQuery({ ...choice, scope: "session" }).subagents, false);
  assert.equal(q.usageQuery({ ...choice, scope: "tree" }).subagents, undefined);
  const parts = q.typeShares({ input: 10, cacheRead: 50, cacheWrite: 15, output: 25 });
  assert.deepEqual(
    parts.map((p) => p.share),
    [0.1, 0.5, 0.15, 0.25],
  );
});
test("reset deduplication, questions, compactions, failures and suppression for children", async () => {
  const { snapshot, now } = fixture();
  const shown = [];
  const display = q.surfaceSettings(snapshot, {
    "toast.resetNotice": "weekly",
    "toast.afterQuestion": true,
    "toast.afterReply": "off",
  });
  const t = q.createToasts({
    show: (toast) => {
      shown.push(toast);
    },
    display: () => display,
    terminalWidth: () => 75,
    quota: { snapshot: () => snapshot, refresh: async () => snapshot },
    now: () => now,
    isChildSession: (id) => id === "child",
  });
  await t.afterTurn("compaction", "child");
  assert.equal(shown.length, 0);
  await t.afterTurn("compaction", "main");
  await t.afterTurn("question", "main");
  assert.equal(shown.length, 2);
  snapshot.resetNotices = [
    {
      providerId: "test",
      rowId: "test.week",
      id: "a",
      account: "Team",
      atMs: now + 5,
      window: "week",
      percentRemaining: 100,
    },
  ];
  t.showResetNotices(snapshot);
  t.showResetNotices(snapshot);
  assert.equal(shown.filter((t) => t.variant === "success").length, 1);
  snapshot.providers[0].error = { code: "network" };
  await t.afterTurn("reply", "main");
  await t.afterTurn("reply", "main");
  assert.equal(shown.filter((t) => t.variant === "error").length, 1);
});
