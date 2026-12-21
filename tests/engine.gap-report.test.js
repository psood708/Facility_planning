// Milestone 4 — cross-authority gap report, engine side:
//  - the report compares every covered authority, once per dataset (EU-GMP and
//    PIC/S share identical data, so they are one combined authority);
//  - every gap has a concrete suggested change (an action and a target), never
//    a vague "review this".
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadData, makeState, engine } = require("./helpers.js");
const ps = require("../project-state.js");

const DATA = loadData();

test("reportAuthorities: the six covered authorities, EU-GMP and PIC/S combined", () => {
  const r = engine.reportAuthorities(DATA);
  assert.deepEqual(r.map((a) => a.key), ["schedule_m", "us_fda", "eu_gmp", "who_gmp", "china_nmpa", "japan_pmda"]);
  const eu = r.find((a) => a.key === "eu_gmp");
  assert.deepEqual(eu.keys, ["eu_gmp", "pics"]);
  assert.equal(eu.label, "EU-GMP / PIC/S");
  for (const a of r) assert.equal(DATA.authorityByKey[a.key].covered, true);
});

test("reportKeyFor / reportLabel map any chosen market to its report authority", () => {
  assert.equal(engine.reportKeyFor(DATA, "pics"), "eu_gmp");
  assert.equal(engine.reportKeyFor(DATA, "eu_gmp"), "eu_gmp");
  assert.equal(engine.reportKeyFor(DATA, "us_fda"), "us_fda");
  assert.equal(engine.reportKeyFor(DATA, "uk_mhra"), null, "no data, not in the report");
  assert.equal(engine.reportLabel(DATA, "pics"), "EU-GMP / PIC/S");
  assert.equal(engine.reportLabel(DATA, "us_fda"), "US FDA");
});

test("reportState evaluates every covered authority whatever was ticked, without changing the project", () => {
  const s = makeState({ targetMarkets: ["schedule_m"] });
  const r = engine.reportState(DATA, s);
  assert.deepEqual(r.targetMarkets, engine.reportAuthorities(DATA).map((a) => a.key));
  assert.deepEqual(s.targetMarkets, ["schedule_m"], "the project's own markets are untouched");
});

// Every parameter, every category, extreme values (too low, negative, huge),
// all covered authorities: each gap must say what to change and to what.
test("every gap has a concrete suggested change", () => {
  const ACTION = /^(Increase|Decrease|Adjust|Upgrade|Add|Set|Change)\b/;
  let seen = 0;
  for (const cat of ["ext_prep", "osd_production", "osd_rnd_pilot", "sterile"]) {
    for (const v of [0, -50, 1e6]) {
      const rooms = DATA.rooms.filter((r) => r.applies_to[cat]).map((r) => r.id);
      const params = DATA.parameters.filter((p) => p.applicability[cat]);
      const value = (p) => {
        const k = ps.resolveInputKind(p);
        return k === "number" ? v : k === "number-range" ? { min: v, max: v } : k === "boolean" ? false : k === "boolean-text" ? { value: false, text: "" } : k === "select" ? "zzz" : "x";
      };
      const fv = Object.fromEntries(params.map((p) => [p.id, value(p)]));
      const rv = Object.fromEntries(rooms.map((r) => [r, { ...fv, "DIM-001": v }]));
      const s = engine.reportState(DATA, makeState({ category: cat, specificForms: ["x"], devStage: "Pilot Plant", selectedRooms: rooms, facilityValues: fv, roomValues: rv }));
      for (const r of engine.evaluateAll(DATA, s).recommendations) {
        seen += 1;
        assert.match(r.text, ACTION, `${r.id}: ${r.text}`);
        assert.ok(r.text.length > 25, `${r.id}: "${r.text}" is too thin to act on`);
        assert.doesNotMatch(r.text, /\bnull\b|\bundefined\b|(\d+(?:\.\d+)?)–\1\b/, `${r.id}: ${r.text}`);
        assert.ok(["mandatory", "recommended", "unclassified"].includes(r.obligation), `${r.id}: obligation ${r.obligation}`);
      }
    }
  }
  assert.ok(seen > 1000, `only ${seen} gaps exercised`);
});

test("suggested changes name the combined EU authority the way the report does", () => {
  const s = engine.reportState(DATA, makeState({ category: "sterile", specificForms: ["x"], selectedRooms: ["Z-29"], roomValues: { "Z-29": { "DIM-001": 120, "HVAC-001": "Grade B", "HVAC-002": { min: 19, max: 24 } } } }));
  const temp = engine.evaluateAll(DATA, s).recommendations.find((r) => /Temperature/.test(r.text));
  assert.ok(temp, "a temperature gap");
  assert.match(temp.text, /EU-GMP \/ PIC\/S/);
});

// ---------------------------------------------------------------- suggested change wording (seen in downloaded reports)

const snap = require("../results-snapshot.js");
const RM = require("../results-model.js");
const recsFor = (category, room, values) =>
  engine.evaluateAll(DATA, engine.reportState(DATA, makeState({ category, selectedRooms: [room], roomValues: { [room]: values } }))).recommendations;

test("a range with one side blank reads in words, never 'null–25' or 'undefined–26'", () => {
  const recs = recsFor("osd_production", "Z-24", { "HVAC-002": { min: null, max: 30 }, "HVAC-003": { min: 30, max: null } });
  const temp = recs.find((r) => r.id === "THR-002-Z-24");
  const rh = recs.find((r) => r.id === "THR-004-Z-24");
  assert.match(temp.text, /from up to 30 to fall within 20–25 °C/);
  assert.match(rh.text, /from at least 30 to fall within 45–65 % RH/);
  const undef = recsFor("osd_production", "Z-24", { "HVAC-002": { max: 26 } }).find((r) => r.id === "THR-002-Z-24");
  assert.match(undef.text, /from up to 26 /);
  for (const r of recs.concat(undef)) assert.doesNotMatch(r.text, /null|undefined|NaN/, r.text);
});

test("strictest bounds that meet read 'to 20 ACH', not 'fall within 20–20'", () => {
  // Non-sterile production: US FDA at least 20, PMDA 15–20.
  const ach = recsFor("osd_production", "Z-01", { "HVAC-004": 10 }).find((r) => r.id === "THR-008-Z-01");
  assert.match(ach.text, /from 10 to 20 ACH to satisfy/);
  assert.doesNotMatch(ach.text, /20–20/);
});

test("a suggested change names every authority it satisfies, as the fix's 'Satisfies N of M' does", () => {
  const labels = { market: (mk) => engine.reportLabel(DATA, mk), room: (id) => DATA.roomById[id].name, param: (id) => (DATA.paramById[id] || {}).name || id };
  const s = engine.reportState(DATA, makeState({
    category: "sterile", selectedRooms: ["Z-29", "Z-01"], facilityValues: { "UTIL-001": "Class 2" },
    roomValues: { "Z-29": { "HVAC-004": 10, "HVAC-002": { min: 19, max: 30 }, "HVAC-003": { min: 20, max: 60 } }, "Z-01": { "HVAC-004": 10 } },
  }));
  const fixes = RM.build(snap.compact(engine.evaluateAll(DATA, s), s), labels).fixes.filter((f) => f.basis === "authority" && !f.id.startsWith("AREA-") && / to satisfy /.test(f.change));
  assert.ok(fixes.length >= 4, fixes.map((f) => f.id).join());
  for (const f of fixes) assert.ok(f.change.endsWith(` to satisfy ${engine.labelList(DATA, f.marketsFailing)}.`), `${f.id}: ${f.change} / ${f.marketsFailing}`);
  const ach = fixes.find((f) => f.id === "THR-005-Z-29");
  assert.match(ach.change, /to satisfy US FDA, NMPA \(China\), PMDA \(Japan\)\.$/, "US FDA's lower minimum is still failed, so it is named");
});
