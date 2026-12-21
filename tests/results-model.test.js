// Results page model: one pure function turns the compact results snapshot
// (live or as saved) into what the charts draw, so the live view and the
// read-only saved view can never disagree. numericGaps() adds the live-only
// numeric comparison from evaluateAll rows.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadData, makeState, engine } = require("./helpers.js");
const snap = require("../results-snapshot.js");
const model = require("../results-model.js");

const DATA = loadData();
const LABELS = {
  market: (mk) => engine.marketLabel(DATA, mk),
  room: (id) => (DATA.roomById[id] || {}).name || id,
  param: (id) => (DATA.paramById[id] || {}).name || (id === "DIM-001-area" ? "Room Net Area" : id),
  threshold: (id) => (DATA.boolean_thresholds.find((b) => b.id === id) || {}).parameter_name || id,
};

const demo = (over = {}) =>
  makeState({
    category: "sterile",
    specificForms: ["Sterile Liquid (Vial)"],
    targetMarkets: ["schedule_m", "us_fda", "eu_gmp", "who_gmp"],
    selectedRooms: ["Z-29", "Z-01"],
    facilityValues: { "UTIL-001": "Class 2" },
    roomValues: { "Z-29": { "DIM-001": 120, "HVAC-001": "Grade B", "HVAC-002": { min: 19, max: 24 } } },
    ...over,
  });
const compactOf = (s) => snap.compact(engine.evaluateAll(DATA, s), s);
const noNaN = (v) => JSON.stringify(v, (k, x) => { if (typeof x === "number") assert.ok(Number.isFinite(x), `${k} is ${x}`); return x; });

test("markets: verdict from the rollup, counts per status, X of Y checks met", () => {
  const m = model.build(compactOf(demo()), LABELS);
  assert.deepEqual(m.markets.map((x) => x.key), ["schedule_m", "us_fda", "eu_gmp", "who_gmp"]);
  const eu = m.markets.find((x) => x.key === "eu_gmp");
  assert.equal(eu.label, "EU-GMP");
  assert.equal(eu.verdict, "Non-Compliant");
  assert.equal(eu.verdictKey, "non_compliant");
  const c = eu.counts;
  const total = c.compliant + c.non_compliant + c.not_regulated + c.not_covered + c.no_value;
  const sn = compactOf(demo());
  assert.equal(total, sn.evaluations.length + sn.checklist.length, "checklist rows count toward every market");
  assert.equal(eu.checked, c.compliant + c.non_compliant);
  assert.equal(eu.met, c.compliant);
  assert.equal(c.non_compliant, 3);
  assert.deepEqual(eu.gapsBySeverity, { Critical: 1, Significant: 1, Partial: 1 });
  noNaN(m);
});

test("fallback results never count toward an authority's verdict or gaps", () => {
  const m = model.build(compactOf(demo()), LABELS);
  const sm = m.markets.find((x) => x.key === "schedule_m");
  // UTIL-001 and HVAC-002 miss only the international standard for Schedule M.
  assert.equal(sm.counts.non_compliant, 2); // area + grade
  assert.deepEqual(sm.gapsBySeverity, { Critical: 0, Significant: 2, Partial: 0 });
});

// ---------------------------------------------------------------- gap report (Milestone 4)

// Six authorities; each evaluation row fails in a known set of them.
const SIX = ["schedule_m", "us_fda", "eu_gmp", "who_gmp", "china_nmpa", "japan_pmda"];
function gapSnapshot() {
  const row = (threshold, failing, fallback) => ({
    room: null, param: threshold, threshold,
    markets: Object.fromEntries(SIX.map((mk) => [mk, { status: failing.includes(mk) ? "non_compliant" : "not_regulated", fallback: fallback || null }])),
  });
  const rec = (id, severity, obligation, basis = "authority") => ({ id, severity, obligation, basis, change: `Set ${id} to the required value to satisfy the failing authorities.` });
  return {
    rollup: Object.fromEntries(SIX.map((mk) => [mk, "Partial"])),
    evaluations: [
      row("M-two-sig", ["schedule_m", "us_fda"]),
      row("M-three", ["schedule_m", "us_fda", "eu_gmp"]),
      row("M-two-crit", ["eu_gmp", "who_gmp"]),
      row("R-one", ["japan_pmda"]),
      row("R-four", ["schedule_m", "us_fda", "who_gmp", "china_nmpa"]),
      row("U-one", ["china_nmpa"]),
      row("R-two-crit", ["us_fda", "japan_pmda"]),
      row("A-fallback", [], "non_compliant"),
    ],
    checklist: [],
    recommendations: [
      rec("M-two-sig", "Significant", "mandatory"), rec("M-three", "Partial", "mandatory"), rec("M-two-crit", "Critical", "mandatory"),
      rec("R-one", "Critical", "recommended"), rec("R-four", "Partial", "recommended"), rec("R-two-crit", "Critical", "recommended"),
      rec("U-one", "Significant", "unclassified"), rec("A-fallback", "Partial", "unclassified", "fallback"),
    ],
  };
}
// ---------------------------------------------------------------- fix list (results redesign, Phase 1)
// One list ranked by severity, then authorities satisfied, then label
// (mandatory, recommended, not yet classified); advisory gaps stay apart.

const ids = (fixes) => fixes.map((f) => f.id);

test("fix list: most severe first, then most authorities satisfied, then mandatory before recommended", () => {
  const m = model.build(gapSnapshot(), LABELS);
  assert.deepEqual(ids(m.fixes), ["M-two-crit", "R-two-crit", "R-one", "M-two-sig", "U-one", "R-four", "M-three", "A-fallback"]);
  const byId = Object.fromEntries(m.fixes.map((f) => [f.id, f]));
  assert.equal(byId["M-three"].satisfies, 3);
  assert.equal(byId["R-four"].satisfies, 4);
  assert.equal(byId["A-fallback"].satisfies, 0);
  assert.equal(m.authorityCount, 6, "'satisfies N of 6'");
});

test("fix list: one ranked list of authority gaps, then a separate advisory group", () => {
  const m = model.build(gapSnapshot(), LABELS);
  assert.deepEqual(m.gapGroups.map((g) => g.key), ["gaps", "advisory"]);
  assert.deepEqual(ids(m.gapGroups[0].fixes), ids(m.fixes).filter((id) => id !== "A-fallback"));
  assert.deepEqual(ids(m.gapGroups[1].fixes), ["A-fallback"]);
  assert.match(m.gapGroups[1].label, /international standard/i);
});

test("fix list: the legal label is a tag on each fix, with a mandatory flag for the filter", () => {
  const byId = Object.fromEntries(model.build(gapSnapshot(), LABELS).fixes.map((f) => [f.id, f]));
  assert.equal(byId["M-two-crit"].mandatory, true);
  assert.equal(byId["R-one"].mandatory, false);
  assert.equal(byId["U-one"].labelText, "Not yet classified");
  assert.equal(byId["A-fallback"].labelText, "Advisory (international standard)");
  assert.equal(byId["A-fallback"].mandatory, false);
});

test("fix list: each fix has a short title (requirement · room) and keeps the full sentence", () => {
  const s = engine.reportState(DATA, demo());
  const m = model.build(snap.compact(engine.evaluateAll(DATA, s), s), LABELS);
  const area = m.fixes.find((f) => f.id === "AREA-Z-29-Z-29");
  assert.equal(area.title, `${area.label} · ${area.roomLabel}`);
  assert.ok(area.change.length > 25);
  assert.equal(area.draft, true, "draft labels are flagged for the 'await expert confirmation' note");
});

test("every gap carries its suggested change (real engine output, every covered authority)", () => {
  const s = engine.reportState(DATA, demo());
  const m = model.build(snap.compact(engine.evaluateAll(DATA, s), s), LABELS);
  assert.ok(m.fixes.length > 0);
  for (const f of m.fixes) assert.ok(typeof f.change === "string" && f.change.length > 25, `${f.id}: ${f.change}`);
  const RANK = { Critical: 0, Significant: 1, Partial: 2 };
  const gaps = m.gapGroups[0].fixes;
  for (let i = 1; i < gaps.length; i++) {
    const a = gaps[i - 1], b = gaps[i];
    assert.ok(RANK[a.severity] < RANK[b.severity] || (RANK[a.severity] === RANK[b.severity] && a.satisfies >= b.satisfies), `${a.id} before ${b.id}`);
  }
  for (const f of m.gapGroups[1].fixes) assert.equal(f.basis, "fallback");
});

// ---------------------------------------------------------------- shared vocabulary

test("one vocabulary for verdicts, severities and check statuses", () => {
  const V = model.VOCAB;
  assert.deepEqual(V.verdict, { non_compliant: "Non-compliant", partial: "Has gaps", compliant: "Meets", insufficient: "Not enough data", not_covered: "Not covered" });
  assert.deepEqual(V.severity, { Critical: "Critical", Significant: "Significant", Partial: "Minor" });
  assert.deepEqual(V.status, { compliant: "Met", non_compliant: "Not met", no_value: "Needs value", not_regulated: "No rule set", not_covered: "No rule set" });
  assert.equal(model.severityWord("Partial"), "Minor");
  assert.equal(model.severityWord("constructor"), "Minor");
});

test("markets read by country first: 'China (NMPA)'", () => {
  const m = model.build(gapSnapshot(), LABELS);
  const place = Object.fromEntries(m.markets.map((x) => [x.key, x.place]));
  assert.equal(place.china_nmpa, "China (NMPA)");
  assert.equal(place.japan_pmda, "Japan (PMDA)");
  assert.equal(place.us_fda, "United States (FDA)");
  assert.equal(place.schedule_m, "India (Schedule M)");
  assert.match(place.eu_gmp, /European Union/);
  assert.equal(model.build({ rollup: { xx_new: "Partial" } }, { market: () => "New Authority" }).markets[0].place, "New Authority", "unknown keys fall back to the label");
});

// ---------------------------------------------------------------- verdict per market + honest counts

test("verdicts: one per market, the planner's targets first, in plain words", () => {
  const s = engine.reportState(DATA, demo());
  const targets = ["us_fda", "who_gmp"];
  const m = model.build(snap.compact(engine.evaluateAll(DATA, s), s), LABELS, { targets });
  assert.deepEqual(m.verdicts.slice(0, 2).map((v) => v.key), targets);
  assert.equal(m.verdicts.length, 6);
  const eu = m.verdicts.find((v) => v.key === "eu_gmp");
  assert.equal(eu.word, "Non-compliant");
  assert.match(eu.detail, /1 critical/);
  const fda = m.verdicts.find((v) => v.key === "us_fda");
  assert.equal(fda.word, "Has gaps");
  for (const v of m.verdicts) assert.doesNotMatch(`${v.word} ${v.detail}`, /Partial|\b0 of\b/);
});

test("thin verdicts say how few checks they rest on", () => {
  const sn = { rollup: { schedule_m: "Partial" }, evaluations: [{ room: null, param: "P", threshold: "T1", markets: { schedule_m: { status: "non_compliant" } } }], checklist: [], recommendations: [{ id: "T1", severity: "Significant", obligation: "mandatory" }] };
  assert.match(model.build(sn, LABELS).verdicts[0].detail, /\(1 check\)/);
});

test("verdicts never say '0 of N met' when nothing was checked", () => {
  const m = model.build(compactOf(demo({ facilityValues: {}, roomValues: {} })), LABELS);
  for (const v of m.verdicts) {
    assert.equal(v.word, "Not enough data");
    assert.match(v.detail, /No values checked yet/);
  }
  const uk = model.build(compactOf(demo({ targetMarkets: ["uk_mhra"] })), LABELS).verdicts[0];
  assert.equal(uk.word, "Not covered");
  assert.match(uk.detail, /not a pass/);
});

test("completeness: how many applicable checks have a value", () => {
  const m = model.build(compactOf(demo()), LABELS);
  assert.ok(m.completeness.total > m.completeness.withValue && m.completeness.withValue === 4, JSON.stringify(m.completeness));
  assert.match(model.completenessText(m), new RegExp(`^4 of ${m.completeness.total} checks have values`));
  const none = model.build(compactOf(demo({ facilityValues: {}, roomValues: {} })), LABELS);
  assert.equal(none.completeness.withValue, 0);
  assert.ok(none.completeness.total > 0);
});

test("headline: N changes (M authority-gaps), counted without double-counting changes", () => {
  const s = engine.reportState(DATA, demo());
  const m = model.build(snap.compact(engine.evaluateAll(DATA, s), s), LABELS);
  const gaps = m.fixes.filter((f) => f.basis === "authority");
  assert.equal(m.headline.changes, gaps.length);
  assert.equal(m.headline.authorityGaps, gaps.reduce((a, f) => a + f.satisfies, 0));
  assert.equal(m.headline.critical, gaps.filter((f) => f.severity === "Critical").length);
  assert.match(model.fixSummary(m), new RegExp(`^${gaps.length} changes \\(${m.headline.authorityGaps} authority-gaps\\)`));
});

test("fixSummary covers nothing checked, nothing to fix and advisory-only", () => {
  assert.match(model.fixSummary(model.build(compactOf(demo({ facilityValues: {}, roomValues: {} })), LABELS)), /^Nothing was checked yet/);
  const pass = model.build({ rollup: { schedule_m: "Compliant" }, evaluations: [{ room: null, param: "P", threshold: "T1", markets: { schedule_m: { status: "compliant" } } }], checklist: [], recommendations: [] }, LABELS);
  assert.match(model.fixSummary(pass), /^Nothing to fix against any covered authority/);
});

test("target markets are marked (the app maps chosen markets to report authorities first)", () => {
  const targets = ["schedule_m", "pics"].map((k) => engine.reportKeyFor(DATA, k));
  const m = model.build(gapSnapshot(), LABELS, { targets });
  assert.deepEqual(m.markets.filter((x) => x.target).map((x) => x.key), ["schedule_m", "eu_gmp"]);
});

test("severity totals and headline totals", () => {
  const m = model.build(compactOf(demo()), LABELS);
  assert.deepEqual(m.severity, { Critical: 1, Significant: 2, Partial: 1, total: 4 });
  assert.equal(m.totals.gaps, 4);
  assert.equal(m.totals.advisory, 0);
  assert.equal(m.totals.checks, compactOf(demo()).evaluations.length + compactOf(demo()).checklist.length);
  assert.equal(m.empty, false);
});

test("advisory (fallback-only) fixes are kept separate with basis 'fallback'", () => {
  // Only Schedule M: UTIL-001 Class 2 misses only the international standard.
  const m = model.build(compactOf(demo({ targetMarkets: ["schedule_m"] })), LABELS);
  const util = m.fixes.find((f) => f.id === "THR-018");
  assert.equal(util.basis, "fallback");
  assert.equal(util.satisfies, 0);
  assert.deepEqual(util.marketsFailing, ["schedule_m"]);
  assert.ok(m.fixes.indexOf(util) > m.fixes.findIndex((f) => f.basis === "authority"));
  assert.ok(m.totals.advisory >= 1);
  assert.equal(m.severity.total, m.totals.gaps, "advisory fixes are not gaps");
});

test("rooms: facility row first-class, cells per market, sorted by failures", () => {
  const m = model.build(compactOf(demo()), LABELS);
  assert.equal(m.rooms[0].room, "Z-29");
  assert.match(m.rooms[0].label, /Aseptic Filling/);
  const fac = m.rooms.find((r) => r.room === null);
  assert.equal(fac.label, "Facility");
  assert.equal(fac.cells.eu_gmp.state, "fail");
  assert.equal(fac.cells.schedule_m.state === "fail", false, "fallback miss is not a failure");
  for (let i = 1; i < m.rooms.length; i++) assert.ok(m.rooms[i - 1].failTotal >= m.rooms[i].failTotal);
  const z01 = m.rooms.find((r) => r.room === "Z-01");
  assert.equal(z01.failTotal, 0);
  assert.ok(["empty", "na", "pass"].includes(z01.cells.us_fda.state));
});

test("checklist failures count as a gap in every market", () => {
  const sn = compactOf(demo());
  const t = sn.checklist[0].threshold;
  sn.checklist[0] = { ...sn.checklist[0], status: "non_compliant" };
  sn.recommendations = sn.recommendations.concat([{ id: t + (sn.checklist[0].room ? "-" + sn.checklist[0].room : ""), severity: "Critical" }]);
  const m = model.build(sn, LABELS);
  m.markets.forEach((mk) => assert.equal(mk.gapsBySeverity.Critical >= 1, true, mk.key));
  const f = m.fixes.find((x) => x.id.startsWith(t));
  assert.equal(f.satisfies, 4);
  assert.equal(f.label, LABELS.threshold(t));
});

test("not covered markets are never green and never 'met'", () => {
  const m = model.build(compactOf(demo({ targetMarkets: ["uk_mhra"] })), LABELS);
  const uk = m.markets[0];
  assert.equal(uk.verdictKey, "not_covered");
  assert.equal(uk.met, 0);
  assert.equal(uk.checked, 0);
  assert.ok(uk.counts.not_covered > 0);
  // Checklist rows carry one status everywhere, but an uncovered authority checks nothing.
  assert.equal(uk.counts.not_covered, m.totals.checks);
  assert.deepEqual(uk.gapsBySeverity, { Critical: 0, Significant: 0, Partial: 0 });
  noNaN(m);
});

test("no values entered: insufficient data, no gaps, no_value counted", () => {
  const m = model.build(compactOf(demo({ facilityValues: {}, roomValues: {} })), LABELS);
  assert.equal(m.fixes.length, 0);
  assert.equal(m.severity.total, 0);
  m.markets.forEach((x) => { assert.equal(x.verdictKey, "insufficient"); assert.ok(x.counts.no_value > 0); });
  noNaN(m);
});

test("empty / missing snapshot pieces never throw or emit NaN", () => {
  const m = model.build({ rollup: {} }, LABELS);
  assert.equal(m.empty, true);
  assert.deepEqual(m.markets, []);
  noNaN(m);
  assert.equal(model.build(null, LABELS).empty, true);
  // Labels fall back to ids.
  const m2 = model.build(compactOf(demo()), {});
  assert.equal(m2.markets[0].label, "schedule_m");
});

test("works from a frozen snapshot read back from JSON (saved view)", () => {
  const sn = JSON.parse(JSON.stringify(compactOf(demo())));
  const deepFreeze = (o) => (o && typeof o === "object" ? (Object.values(o).forEach(deepFreeze), Object.freeze(o)) : o);
  assert.deepEqual(model.build(deepFreeze(sn), LABELS), model.build(compactOf(demo()), LABELS));
});

test("50+ rooms build quickly and stay sorted", () => {
  const rooms = DATA.rooms.map((r) => r.id);
  const m = model.build(compactOf(demo({ selectedRooms: rooms })), LABELS);
  assert.ok(m.rooms.length >= 50);
  noNaN(m);
});

// ---------------------------------------------------------------- numeric (live only)

test("numericGaps: entered numeric rows with authority bands, fallback and units", () => {
  const s = demo();
  const { rows } = engine.evaluateAll(DATA, s);
  const g = model.numericGaps(rows, s.targetMarkets, LABELS);
  const temp = g.find((x) => x.id === "THR-001-Z-29");
  assert.ok(temp, JSON.stringify(g.map((x) => x.id)));
  assert.equal(temp.unit, "°C");
  assert.deepEqual(temp.entered, { min: 19, max: 24 });
  assert.deepEqual(temp.bands.eu_gmp, { min: 18, max: 22, status: "non_compliant" });
  assert.equal(temp.bands.schedule_m.status, "not_regulated");
  assert.equal(temp.bands.schedule_m.min, null);
  assert.deepEqual({ min: temp.fallback.min, max: temp.fallback.max, status: temp.fallback.status }, { min: 18, max: 22, status: "non_compliant" });
  assert.deepEqual(temp.fallback.markets, ["schedule_m", "us_fda", "who_gmp"]);
  assert.equal(temp.state, "fail");
  assert.equal(temp.room, "Z-29");
  assert.equal(temp.severity, "Partial");
  const area = g.find((x) => x.id === "AREA-Z-29-Z-29");
  assert.equal(area.entered, 120);
  assert.equal(area.bands.schedule_m.status, "non_compliant");
  assert.ok(area.bands.schedule_m.min > 120);
  // Categorical (grade, utility class) and blank rows are excluded.
  assert.equal(g.some((x) => x.id.startsWith("GRADE-") || x.id === "THR-018"), false);
  noNaN(g);
});

test("numericGaps: fallback-only miss is 'advisory', not a failure", () => {
  const s = demo({ targetMarkets: ["schedule_m"] });
  const { rows } = engine.evaluateAll(DATA, s);
  const temp = model.numericGaps(rows, s.targetMarkets, LABELS).find((x) => x.id === "THR-001-Z-29");
  assert.equal(temp.state, "advisory");
});

// ---------------------------------------------------------------- one authority (Milestone 3)

const STATUSES = ["pass", "fail", "not_covered", "no_value"];

test("forAuthority: per room, per requirement status against one authority only", () => {
  const a = model.forAuthority(compactOf(demo()), "schedule_m", LABELS);
  assert.equal(a.key, "schedule_m");
  assert.equal(a.label, LABELS.market("schedule_m"));
  assert.equal(a.rooms[0].room, null, "facility-level requirements come first");
  assert.equal(a.rooms[0].label, "Facility");
  const rows = a.rooms.flatMap((r) => r.rows);
  for (const r of rows) assert.ok(STATUSES.includes(r.status), r.status);
  assert.equal(rows.length, STATUSES.reduce((n, k) => n + a.counts[k], 0));
  const area = a.rooms.find((r) => r.room === "Z-29").rows.find((r) => /Area/i.test(r.label));
  assert.equal(area.status, "fail", "120 m² is below Schedule M's 150 m²");
});

test("forAuthority: each status appears with real engine output", () => {
  const failing = model.forAuthority(compactOf(demo()), "schedule_m", LABELS).counts;
  assert.ok(failing.fail > 0 && failing.not_covered > 0 && failing.no_value > 0, JSON.stringify(failing));
  const passing = model.forAuthority(compactOf(demo({ roomValues: { "Z-29": { "DIM-001": 200, "HVAC-001": "Grade A (ISO 5)" } } })), "schedule_m", LABELS).counts;
  assert.ok(passing.pass > 0, JSON.stringify(passing));
});

test("forAuthority: 'sets no figure' and 'no data' both read Not covered, with the reason kept", () => {
  const snapshot = {
    rollup: { schedule_m: "Partial" },
    evaluations: [
      { room: null, param: "UTIL-001", threshold: "T1", markets: { schedule_m: { status: "not_regulated", fallback: "non_compliant" } } },
      { room: null, param: "UTIL-002", threshold: "T2", markets: { schedule_m: { status: "not_covered", fallback: null } } },
    ],
    checklist: [{ room: null, threshold: "THR-B03", status: "compliant" }],
  };
  const rows = model.forAuthority(snapshot, "schedule_m", LABELS).rooms[0].rows;
  // Passes sort before gaps in the data; the two Not covered rows keep their order and reasons.
  assert.deepEqual(rows.map((r) => [r.status, r.reason]), [["pass", null], ["not_covered", "no_figure"], ["not_covered", "no_data"]]);
  assert.equal(rows[1].advisory, "fail", "the international standard is kept as advisory, never as the status");
});

test("forAuthority: an authority outside the results gives null; the saved view gives the same answer", () => {
  const c = compactOf(demo());
  assert.equal(model.forAuthority(c, "japan_pmda", LABELS), null);
  assert.deepEqual(model.forAuthority(JSON.parse(JSON.stringify(c)), "us_fda", LABELS), model.forAuthority(c, "us_fda", LABELS));
});

test("forAuthority: within each room, failures come first, then passes, then no value, then not covered", () => {
  const rank = { fail: 0, pass: 1, no_value: 2, not_covered: 3 };
  for (const room of model.forAuthority(compactOf(demo()), "schedule_m", LABELS).rooms) {
    const ranks = room.rows.map((r) => rank[r.status]);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), room.label);
  }
});

test("forAuthority: an unexpected saved fallback value never shows as advisory", () => {
  const snapshot = { rollup: { schedule_m: "Partial" }, evaluations: [{ room: null, param: "UTIL-001", threshold: "T1", markets: { schedule_m: { status: "not_regulated", fallback: "constructor" } } }] };
  assert.equal(model.forAuthority(snapshot, "schedule_m", LABELS).rooms[0].rows[0].advisory, null);
});

test("malformed saved entries are skipped; inherited names never act as verdicts or severities", () => {
  const snapshot = {
    rollup: { schedule_m: "constructor" },
    evaluations: [null, { room: null, param: "UTIL-001", threshold: "T1", markets: { schedule_m: { status: "non_compliant", fallback: null } } }],
    checklist: [null],
    recommendations: [null, { id: "T1", severity: "toString", obligation: "mandatory" }],
  };
  const m = model.build(snapshot, LABELS);
  assert.equal(m.markets[0].verdictKey, "insufficient");
  assert.deepEqual(Object.keys(m.markets[0].gapsBySeverity).sort(), ["Critical", "Partial", "Significant"]);
  assert.equal(m.fixes.length, 1);
  assert.equal(model.forAuthority(snapshot, "schedule_m", LABELS).rooms[0].rows.length, 1);
});

// ---------------------------------------------------------------- label and source per gap (Milestone 5)

test("live gaps carry their label and source; the label reads the way the report prints it", () => {
  const s = engine.reportState(DATA, demo());
  const m = model.build(snap.compact(engine.evaluateAll(DATA, s), s), LABELS);
  for (const f of m.gapGroups.flatMap((g) => g.fixes)) {
    assert.ok(Array.isArray(f.sources) && f.sources.length > 0 && f.sources.every((x) => typeof x === "string" && x), `${f.id} sources`);
    assert.match(f.labelText, /^(Mandatory|Recommended)( \(draft\))?$|^Not yet classified$|^Advisory \(international standard\)$/, `${f.id}: ${f.labelText}`);
  }
  const area = m.fixes.find((f) => f.id === "AREA-Z-29-Z-29");
  assert.equal(area.labelText, "Mandatory (draft)");
  assert.match(area.sources[0], /Schedule M/);
});

test("labelText for every obligation and status", () => {
  const L = model.labelText;
  assert.equal(L({ group: "mandatory", obligationStatus: "draft" }), "Mandatory (draft)");
  assert.equal(L({ group: "mandatory", obligationStatus: "expert_confirmed" }), "Mandatory");
  assert.equal(L({ group: "recommended", obligationStatus: "draft" }), "Recommended (draft)");
  assert.equal(L({ group: "recommended", obligationStatus: "expert_confirmed" }), "Recommended");
  assert.equal(L({ group: "unclassified", obligationStatus: "unclassified" }), "Not yet classified");
  assert.equal(L({ group: "advisory", obligationStatus: "fixed" }), "Advisory (international standard)");
});

// ---------------------------------------------------------------- review follow-ups (Phase 1)

test("completeness with nothing applicable never reads '0 of 0'", () => {
  const m = model.build(compactOf(demo({ targetMarkets: ["uk_mhra"] })), LABELS);
  assert.equal(m.completeness.total, 0);
  assert.equal(model.completenessText(m), "No checks apply to the authorities this dataset covers.");
});

test("a saved verdict that claims a result with nothing checked reads 'Not enough data'", () => {
  const sn = { rollup: { schedule_m: "Compliant" }, evaluations: [{ room: null, param: "P", threshold: "T1", markets: { schedule_m: { status: "no_value" } } }], checklist: [], recommendations: [] };
  const v = model.build(sn, LABELS).verdicts[0];
  assert.equal(v.word, "Not enough data");
  assert.equal(v.verdictKey, "insufficient");
});

test("a thin all-clear says how few checks it rests on, once", () => {
  const sn = { rollup: { schedule_m: "Compliant" }, evaluations: ["T1", "T2"].map((t) => ({ room: null, param: t, threshold: t, markets: { schedule_m: { status: "compliant" } } })), checklist: [], recommendations: [] };
  assert.equal(model.build(sn, LABELS).verdicts[0].detail, "Only 2 checks, and it meets them.");
});

// ---------------------------------------------------------------- Phase 2: room grid tint

test("rooms: each cell and room carries its worst gap severity (null when nothing fails)", () => {
  const m = model.build(compactOf(demo()), LABELS);
  const z29 = m.rooms.find((r) => r.room === "Z-29");
  assert.equal(z29.cells.schedule_m.worst, "Significant", "area + grade, both significant");
  assert.equal(z29.cells.eu_gmp.worst, "Significant");
  const fac = m.rooms.find((r) => r.room === null);
  assert.equal(fac.cells.eu_gmp.worst, "Critical", "compressed air class is critical");
  assert.equal(fac.worst, "Critical");
  const z01 = m.rooms.find((r) => r.room === "Z-01");
  assert.equal(z01.worst, null);
  assert.equal(z01.cells.us_fda.worst, null);
});

// ---------------------------------------------------------------- Site Master File analysis

// Class 2 air (EU-GMP fails, NMPA passes), 25 ACH in a Grade A room (US FDA
// passes at 20; NMPA and PMDA want 30), temperature within every range,
// area short for Schedule M, grade below the room's designated grade.
const smf = (over = {}) => makeState({
  category: "sterile", selectedRooms: ["Z-29", "Z-01"], targetMarkets: ["us_fda", "china_nmpa", "eu_gmp"],
  facilityValues: { "UTIL-001": "Class 2" },
  roomValues: { "Z-29": { "HVAC-004": 25, "HVAC-002": { min: 19, max: 21 }, "DIM-001": 120, "HVAC-001": "Grade B" } },
  ...over,
});
const reportTargetsOf = (s) => [...new Set(s.targetMarkets.map((k) => engine.reportKeyFor(DATA, k)).filter(Boolean))];
const smfModel = (s = smf()) => {
  const rs = engine.reportState(DATA, s);
  return model.build(snap.compact(engine.evaluateAll(DATA, rs), rs), LABELS, { targets: reportTargetsOf(s) });
};
const savedModel = (s = smf()) => {
  const v = { dataHash: "h", engineVersion: engine.ENGINE_VERSION };
  return model.build(snap.expand(JSON.parse(JSON.stringify(snap.buildSnapshot(DATA, s, v))), DATA), LABELS, { targets: reportTargetsOf(s) });
};

test("crossCompliance: checks a covered authority judged, met by all of them, or failing at least one", () => {
  assert.deepEqual(model.crossCompliance(smfModel()), { checked: 5, metByAll: 1, failingSome: 4, allMet: false });
  assert.deepEqual(model.crossCompliance(savedModel()), model.crossCompliance(smfModel()), "saved results give the same answer");
  const one = smfModel(smf({ facilityValues: {}, roomValues: { "Z-29": { "HVAC-002": { min: 19, max: 21 } } } }));
  assert.deepEqual(model.crossCompliance(one), { checked: 1, metByAll: 1, failingSome: 0, allMet: true });
  assert.equal(model.crossCompliance(smfModel(smf({ facilityValues: {}, roomValues: {} }))).allMet, false, "nothing checked is not a pass");
  assert.deepEqual(model.crossCompliance(null), { checked: 0, metByAll: 0, failingSome: 0, allMet: false });
});

test("crossCompliance: an international-standard result alone is not an authority check", () => {
  // Room Clear Height: only the international standard gives a figure.
  const m = smfModel(smf({ facilityValues: {}, roomValues: { "Z-29": { "DIM-004": 10 } } }));
  assert.equal(m.completeness.withValue, 1);
  assert.equal(model.crossCompliance(m).checked, 0);
});

test("criticalFactors: per covered authority, its gaps, then serious requirements where it sets the strictest figure", () => {
  const s = smf({ roomValues: { "Z-29": { "HVAC-004": 35, "HVAC-002": { min: 19, max: 21 }, "HVAC-001": "Grade B" } } });
  const cf = model.criticalFactors(smfModel(s), engine.headroom(DATA, s));
  assert.deepEqual(cf.map((a) => a.key), ["schedule_m", "us_fda", "eu_gmp", "who_gmp", "china_nmpa", "japan_pmda"]);
  const by = Object.fromEntries(cf.map((a) => [a.key, a]));
  assert.equal(by.china_nmpa.place, "China (NMPA)");
  assert.deepEqual(by.china_nmpa.items.map((i) => [i.id, i.failing, i.severity]), [["GRADE-Z-29-Z-29", true, "Significant"], ["THR-005-Z-29", false, "Critical"]]);
  assert.equal(by.china_nmpa.items[1].label, "Air Changes per Hour (ACH)");
  assert.match(by.china_nmpa.items[1].roomLabel, /Aseptic Filling/);
  assert.deepEqual(by.eu_gmp.items.map((i) => [i.id, i.failing]), [["THR-018", true], ["GRADE-Z-29-Z-29", true]], "failing first, most severe first");
  assert.deepEqual(by.us_fda.items.map((i) => i.id), ["GRADE-Z-29-Z-29"], "US FDA's 20 ACH is not the strictest");
  assert.equal(cf.some((a) => a.items.some((i) => i.id === "THR-001-Z-29")), false, "a Minor requirement it merely sets is left out");
  assert.deepEqual(model.criticalFactors(smfModel(smf({ targetMarkets: ["uk_mhra"] })), null).length, 6);
  assert.deepEqual(model.criticalFactors(model.build({ rollup: { uk_mhra: "Not Covered by Dataset" } }, LABELS), []), [], "an authority without data has no factors");
});

test("upgradePath: per target not held today, the gaps no held market shares", () => {
  const up = model.upgradePath(smfModel(), ["us_fda"], (k) => engine.reportKeyFor(DATA, k));
  assert.deepEqual(up.map((u) => u.key), ["eu_gmp", "china_nmpa"], "held US FDA is not an upgrade");
  const by = Object.fromEntries(up.map((u) => [u.key, u]));
  assert.deepEqual(by.eu_gmp.fixes.map((f) => f.id), ["THR-018"]);
  assert.deepEqual(by.china_nmpa.fixes.map((f) => f.id), ["THR-005-Z-29"], "the grade gap US FDA also has is already part of keeping it");
  assert.match(by.china_nmpa.fixes[0].change, /to at least 30 ACH/);
  assert.match(by.china_nmpa.fixes[0].roomLabel, /Aseptic Filling/);
  assert.equal(by.eu_gmp.place, "European Union (EU-GMP / PIC/S)");
  // Raw keys map to report authorities: holding PIC/S means holding the combined EU authority.
  assert.deepEqual(model.upgradePath(smfModel(), ["pics"], (k) => engine.reportKeyFor(DATA, k)).map((u) => u.key), ["us_fda", "china_nmpa"]);
  const none = model.upgradePath(smfModel(), [], (k) => engine.reportKeyFor(DATA, k));
  assert.ok(none.find((u) => u.key === "us_fda").fixes.some((f) => f.id === "GRADE-Z-29-Z-29"), "nothing held: every gap counts");
  assert.deepEqual(model.upgradePath(savedModel(), ["us_fda"], (k) => engine.reportKeyFor(DATA, k)).map((u) => [u.key, u.fixes.map((f) => f.id)]),
    up.map((u) => [u.key, u.fixes.map((f) => f.id)]), "saved results give the same path");
  assert.deepEqual(model.upgradePath(null, "us_fda"), []);
});

test("expansionProvisions: meets the targets but not every authority, structural then plant then operational", () => {
  const s = smf({ targetMarkets: ["us_fda"], roomValues: { "Z-29": { "HVAC-004": 25, "HVAC-002": { min: 19, max: 24 } } } });
  const p = model.expansionProvisions(engine.headroom(DATA, s));
  assert.deepEqual(p.map((r) => [r.id, r.tier]), [["THR-005-Z-29", "structural"], ["THR-018", "plant"], ["THR-001-Z-29", "operational"]]);
  assert.deepEqual(p[0].strictest, { min: 30, max: null });
  assert.deepEqual(p[0].drivingMin, ["china_nmpa", "japan_pmda"]);
  assert.deepEqual(p[1].strictest, { category: "Class 1.2.1" });
  assert.deepEqual(p[1].driving, ["eu_gmp"]);
  assert.equal(p[2].severity, "Partial");
  const china = model.expansionProvisions(engine.headroom(DATA, { ...s, targetMarkets: ["china_nmpa"] }));
  assert.equal(china.some((r) => r.id === "THR-005-Z-29"), false, "a value that misses a target is a gap, not a provision");
  const rows = [
    { id: "a", paramId: "Y", meetsTargets: true, meetsAll: false, conflict: false, strictest: { min: 1, max: null }, severity: "Aligned" },
    { id: "b", paramId: "X", meetsTargets: true, meetsAll: false, conflict: false, strictest: { min: 1, max: null } },
    { id: "c", paramId: "X", meetsTargets: true, meetsAll: false, conflict: true, strictest: null },
    { id: "d", paramId: "X", meetsTargets: true, meetsAll: true, conflict: false, strictest: { min: 1, max: null } },
  ];
  assert.deepEqual(model.expansionProvisions(rows, { first: ["X"] }).map((r) => [r.id, r.tier, r.severity]), [["b", "first", "Partial"], ["a", null, "Partial"]], "untiered last; conflicts and values meeting all left out");
  assert.deepEqual(model.expansionProvisions(null), []);
});

test("RETROFIT_TIERS: frozen, every id a dataset parameter, each in one tier", () => {
  const T = model.RETROFIT_TIERS;
  assert.deepEqual(Object.keys(T), ["structural", "plant", "operational"]);
  assert.ok(Object.isFrozen(T) && Object.values(T).every(Object.isFrozen));
  const all = Object.values(T).flat();
  assert.equal(new Set(all).size, all.length);
  for (const id of all) assert.ok(DATA.paramById[id], id);
});

test("shared words for the analysis sections: cross-compliance, path title, factor summary, provision sentence", () => {
  assert.equal(model.crossText(smfModel()), "One design meets all 6 authorities on 1 of 5 checked values.");
  assert.equal(model.crossText(smfModel(smf({ facilityValues: {}, roomValues: { "Z-29": { "HVAC-002": { min: 19, max: 21 } } } }))), "This design meets every authority on every checked value.");
  assert.equal(model.crossText(smfModel(smf({ facilityValues: {}, roomValues: {} }))), null, "nothing checked: no line");
  const up = model.upgradePath(smfModel(), ["us_fda", "schedule_m"]);
  assert.equal(model.pathTitle(["us_fda", "schedule_m"], up[0]), "From United States (FDA) and India (Schedule M) to European Union (EU-GMP / PIC/S): 1 change");
  assert.equal(model.factorSummary({ place: "China (NMPA)", items: [{ failing: true }, { failing: false }] }), "China (NMPA) — 2 critical factors (1 not met)");
  const p = (strictest, extra = {}) => model.provisionText({ label: "Pressure", room: "Z-29", roomLabel: "Filling", unit: "Pa", strictest, drivingMin: ["eu_gmp"], drivingMax: ["eu_gmp", "china_nmpa"], ...extra });
  assert.equal(p({ min: 10, max: 15 }), "Design Pressure in 'Filling' for 10–15 Pa — set by European Union (EU-GMP / PIC/S), China (NMPA)");
  assert.equal(p({ min: 20, max: 20 }), "Design Pressure in 'Filling' for 20 Pa — set by European Union (EU-GMP / PIC/S), China (NMPA)", "one figure, not 20–20");
  assert.equal(p({ min: null, max: 5 }, { room: null }), "Design Pressure for at most 5 Pa — set by European Union (EU-GMP / PIC/S), China (NMPA)");
  assert.deepEqual(model.verdictGroups(smfModel()).map((g) => [g.title, g.verdicts.length]), [["Your markets", 3], ["Also checked", 3]]);
  assert.deepEqual(model.verdictGroups(model.build(compactOf(demo()), LABELS)).map((g) => g.title), [null], "no targets marked: one plain list");
});
