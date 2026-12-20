// Room to expand: for each entered value, the strictest figure across every
// covered authority, who sets it, and whether the value meets it and the
// planner's own targets.
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine, loadData, makeState, thresholdById } = require("./helpers.js");

const DATA = loadData();
const z29 = (values, over = {}) =>
  makeState({ category: "sterile", selectedRooms: ["Z-29"], roomValues: { "Z-29": values }, ...over });
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));

test("headroom: numeric strictest bound across every covered authority, with who sets each side", () => {
  const t = byId(engine.headroom(DATA, z29({ "HVAC-002": { min: 19, max: 21 } })))["THR-001-Z-29"];
  assert.deepEqual(t.strictest, { min: 18, max: 22 });
  assert.deepEqual(t.drivingMin, ["eu_gmp", "china_nmpa", "japan_pmda"]);
  assert.deepEqual(t.drivingMax, ["eu_gmp", "china_nmpa"]);
  assert.equal(t.meetsAll, true);
  assert.equal(t.meetsTargets, true);
  assert.equal(t.conflict, false);
  assert.deepEqual([t.paramId, t.room, t.label, t.unit, t.severity], ["HVAC-002", "Z-29", "Temperature", "°C", "Partial"]);
  assert.deepEqual(t.entered, { min: 19, max: 21 });
});

test("headroom: a value that meets the planner's target but not every authority", () => {
  const ach = byId(engine.headroom(DATA, z29({ "HVAC-004": 25 }, { targetMarkets: ["us_fda"] })))["THR-005-Z-29"];
  assert.deepEqual(ach.strictest, { min: 30, max: null });
  assert.deepEqual(ach.drivingMin, ["china_nmpa", "japan_pmda"]);
  assert.deepEqual(ach.drivingMax, []);
  assert.equal(ach.meetsTargets, true, "US FDA asks for at least 20");
  assert.equal(ach.meetsAll, false);
  assert.equal(ach.severity, "Critical");
  const pics = byId(engine.headroom(DATA, z29({ "HVAC-004": 25 }, { targetMarkets: ["pics", "japan_pmda"] })))["THR-005-Z-29"];
  assert.equal(pics.meetsTargets, false, "target keys are mapped to report authorities");
});

test("headroom: categorical strictest class and its driving authority", () => {
  const air = byId(engine.headroom(DATA, makeState({ category: "sterile", targetMarkets: ["china_nmpa"], facilityValues: { "UTIL-001": "Class 2" } })))["THR-018"];
  assert.deepEqual(air.strictest, { category: "Class 1.2.1" });
  assert.deepEqual(air.driving, ["eu_gmp"]);
  assert.equal(air.room, null);
  assert.equal(air.roomLabel, "Facility");
  assert.equal(air.meetsTargets, true);
  assert.equal(air.meetsAll, false);
});

test("headroom: only entered values some covered authority sets a figure for", () => {
  const rows = engine.headroom(DATA, z29({ "DIM-001": 120, "HVAC-001": "Grade B", "DIM-004": 3, "HVAC-002": "" }));
  assert.deepEqual(rows, [], "area, grade, a fallback-only figure and a blank value give no row");
  const osd = engine.headroom(DATA, makeState({ category: "osd_production", selectedRooms: ["Z-24"], roomValues: { "Z-24": { "DFS-001": false } } }));
  assert.deepEqual(osd, [], "checklist rows have no bound");
});

test("headroom: authorities that cannot all be met report a conflict and no strictest", () => {
  const D = loadData();
  Object.assign(thresholdById(D, "THR-001").authorities.japan_pmda, { min: 23, max: 26 });
  const t = byId(engine.headroom(D, z29({ "HVAC-002": { min: 19, max: 21 } })))["THR-001-Z-29"];
  assert.equal(t.conflict, true);
  assert.equal(t.strictest, null);
  assert.equal(t.meetsAll, false);
});
