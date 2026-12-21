// PDF intake: turning a read document into proposed values (candidates), then
// into validated wizard inputs. Documents are built from synthetic text items
// laid out like real ones (see doc-lines.test.js): a printed results report
// with a long ROOM | PARAMETER | ENTERED table, a feature checklist, "Param
// (Room): value" lines and recommendation sentences; and a designer's wide
// room-per-row table with units in the headers.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadData, makeState } = require("./helpers.js");
const ProjectState = require("../project-state.js");
const DocLines = require("../doc-lines.js");
const IntakeVocab = require("../intake-vocab.js");
const IntakeMatch = require("../intake-match.js");

const DATA = loadData();
const it = (str, x, y, opts = {}) => ({ str, x, y, w: opts.w ?? str.length * 5.2, h: opts.h ?? 10, rot: opts.rot ?? 0, conf: opts.conf ?? 1 });
const page = (items, index = 1, source = "text") => ({ index, source, lines: DocLines.toLines(items) });
const textPage = (lines, index = 1) => page(lines.map((t, i) => it(t, 40, 40 + i * 14, { w: Math.min(500, t.length * 5.2) })), index);
const doc = (...pages) => ({ name: "test.pdf", pages });
const run = (d) => IntakeMatch.runAll(d, { DATA });
const find = (cands, pred) => cands.find(pred) || null;
const param = (cands, roomId, paramId) => find(cands, (c) => c.target.kind === "param" && c.target.paramId === paramId && (roomId === null ? c.target.scope === "facility" : c.target.roomId === roomId));

// A printed results report: long table with wrapped cells (as in a real export).
function reportPage() {
  return page([
    it("ROOM", 72, 45), it("PARAMETER", 229, 45), it("ENTERED", 306, 45), it("SEVERITY", 398, 45), it("STATUS", 463, 45),
    it("Facility", 72, 71), it("Water TOC", 229, 71), it("500", 306, 71), it("Partial", 402, 71),
    it("Facility", 72, 120), it("Personnel", 229, 120), it("Flow Type", 229, 135), it("Unidirectional", 306, 120), it("Partial", 402, 120),
    it("Facility", 72, 170), it("Material Flow", 229, 170), it("Segregation", 229, 185), it("Dedicated de-", 306, 170), it("boxing room", 306, 185),
    it("Inward Material / Goods", 72, 230), it("Receiving Bay", 72, 245), it("Room Clear", 229, 230), it("Height", 229, 245), it("2.75", 306, 230), it("Significant", 402, 230),
    it("Inward Material / Goods", 72, 290), it("Receiving Bay", 72, 305), it("Temperature", 229, 290), it("?–25", 306, 290), it("Partial", 402, 290),
    it("Inward Material / Goods", 72, 350), it("Receiving Bay", 72, 365), it("Air Changes", 229, 350), it("per Hour", 229, 365), it("(ACH)", 229, 380), it("—", 306, 350),
    it("In-Process Hold / Bulk Hold", 72, 420), it("Cleanroom", 229, 420), it("Grade / ISO", 229, 435), it("Class", 229, 450), it("Grade C (ISO 7)", 306, 420),
    it("In-Process Hold / Bulk Hold", 72, 490), it("HEPA Filter", 229, 490), it("Efficiency", 229, 505), it("0.3", 306, 490),
  ]);
}

function featurePage() {
  return page([
    it("ROOM", 72, 45), it("FEATURE", 117, 45), it("ENTERED", 333, 45), it("SEVERITY", 388, 45), it("STATUS", 444, 45),
    it("Facility", 72, 71), it("Emergency Shower / Eyewash Provision", 117, 71), it("Yes", 333, 71), it("Critical", 392, 71),
    it("Facility", 72, 113), it("Grey Water (Process Effluent) Treatment", 117, 113), it("—", 333, 113), it("Critical", 392, 113),
    it("Facility", 72, 141), it("Black Water (Sewage) Treatment", 117, 141), it("No", 333, 141), it("Aligned", 392, 141),
  ], 2);
}

// ---------------------------------------------------------------- vocabulary

test("vocabulary: every target exists in the dataset or the form (no typos)", () => {
  const grades = ProjectState.optionsFor(DATA.paramById["HVAC-001"]);
  for (const [, option] of IntakeVocab.GRADES) assert.ok(grades.includes(option), option);
  for (const key of Object.keys(IntakeVocab.MARKET_WORDS)) assert.ok(DATA.authorityByKey[key], key);
  for (const [, id] of IntakeVocab.PARAM_HEADERS) assert.ok(DATA.paramById[id], id);
  for (const id of Object.values(IntakeVocab.ROOM_EXTRAS)) assert.ok(DATA.roomById[id], id);
  for (const key of Object.keys(IntakeVocab.CATEGORY_WORDS)) assert.ok(ProjectState.SPECIFIC_FORMS[key], key);
  for (const form of Object.values(IntakeVocab.FORM_WORDS)) assert.ok(Object.values(ProjectState.SPECIFIC_FORMS).flat().includes(form), form);
});

// ---------------------------------------------------------------- tables

test("long table: room + parameter + entered value become room and facility candidates", () => {
  const c = run(doc(reportPage()));
  assert.deepEqual(param(c, null, "WTR-003").value, 500);
  assert.equal(param(c, null, "FLOW-004").value, "Unidirectional");
  assert.equal(param(c, null, "FLOW-005").value, "Dedicated de-boxing room", "wrapped value rejoined and matched to the option");
  const h = param(c, "Z-01", "DIM-004");
  assert.equal(h.value, 2.75);
  assert.equal(h.confidence, "high");
  assert.equal(h.source.page, 1);
  assert.match(h.reason, /table/i);
  assert.deepEqual(param(c, "Z-01", "HVAC-002").value, { min: null, max: 25 }, "'?–25' is an open-ended range");
  assert.equal(param(c, "Z-01", "HVAC-004"), null, "'—' is no value");
  const holdId = DATA.rooms.find((r) => /In-Process Hold/.test(r.name)).id;
  assert.equal(param(c, holdId, "HVAC-001").value, "Grade C (ISO 7)");
  assert.equal(param(c, holdId, "HVAC-008").value, 0.3);
  assert.ok(find(c, (x) => x.target.kind === "room" && x.target.roomId === "Z-01"), "the room itself is proposed");
});

test("feature table: yes/no features map to their parameters; '—' is skipped", () => {
  const c = run(doc(featurePage()));
  assert.equal(param(c, null, "SHE-006").value, true);
  assert.deepEqual(param(c, null, "WTR-007").value, { value: false });
  assert.equal(param(c, null, "WTR-006"), null);
});

test("wide table: one row per room, units in the headers, partial room names", () => {
  const p = page([
    it("Room", 40, 50), it("Area (sq ft)", 220, 50), it("Grade", 300, 50), it("Temp (°C)", 360, 50), it("RH (%)", 420, 50), it("ΔP (Pa)", 470, 50),
    it("Dispensing Booth", 40, 70), it("200", 220, 70), it("ISO 8", 300, 70), it("20-25", 360, 70), it("NMT 60", 420, 70), it("+15", 470, 70),
    it("Aseptic Filling", 40, 88), it("1,292", 220, 88), it("Grade B", 300, 88), it("22 ± 2", 360, 88), it("45-55", 420, 88), it("30", 470, 88),
  ]);
  const c = run(doc(p));
  const fill = "Z-29";
  const area = param(c, fill, "DIM-001");
  assert.equal(area.value, 120.03);
  assert.match(area.converted, /1,292 sq ft/);
  assert.equal(param(c, fill, "HVAC-001").value, "Grade B");
  assert.deepEqual(param(c, fill, "HVAC-002").value, { min: 20, max: 24 });
  assert.deepEqual(param(c, fill, "HVAC-003").value, { min: 45, max: 55 });
  assert.equal(param(c, fill, "HVAC-005").value, 30);
  assert.notEqual(param(c, fill, "DIM-001").confidence, "high", "a partial room name is never high confidence");
  const disp = param(c, "Z-07", "HVAC-001");
  assert.equal(disp.value, "Grade D (ISO 8)");
  assert.deepEqual(param(c, "Z-07", "HVAC-003").value, { min: null, max: 60 });
});

// ---------------------------------------------------------------- free text

test("'Param (Room): value' lines, including rooms with brackets in their names", () => {
  const c = run(doc(textPage([
    "Room Length (Inward Material / Goods Receiving Bay): 4.77",
    "Room Length (Quarantine Warehouse (RM & Packaging)): 10.47",
    "No authority prescribes room length directly",
  ])));
  assert.equal(param(c, "Z-01", "DIM-002").value, 4.77);
  assert.equal(param(c, "Z-03", "DIM-002").value, 10.47);
  assert.equal(param(c, "Z-01", "DIM-002").confidence, "high");
});

test("recommendation sentences give the current value, medium confidence, even across line breaks", () => {
  const c = run(doc(textPage([
    "Significant",
    "Increase Room Net Area in 'Aseptic Filling Suite (Vials/Ampoules/PFS/Cartridge)' from 93.7 m²",
    "to at least 150 m² to satisfy Schedule M: 150 m² minimum (Aseptic Filling Suite, SVP).",
    "Upgrade Cleanroom Grade in 'Dispensing / Weighing Room' from 'Grade C (ISO 7)' to 'Grade",
    "B' — this is this room's designated grade per the Room-Zone Master List.",
    "Adjust Temperature in 'Vial Capping / Crimping Room' from undefined–25 to fall within 18–22",
  ])));
  const area = param(c, "Z-29", "DIM-001");
  assert.equal(area.value, 93.7);
  assert.equal(area.confidence, "medium");
  assert.equal(param(c, "Z-07", "HVAC-001").value, "Grade C (ISO 7)", "the 'from' value, not the target");
  const cap = DATA.rooms.find((r) => /Vial Capping/.test(r.name)).id;
  assert.deepEqual(param(c, cap, "HVAC-002").value, { min: null, max: 25 });
});

test("numbers without a unit or header are never guessed (room numbers, revisions)", () => {
  const c = run(doc(textPage(["Room 12 Rev 3 Drawing A-101", "Page 4 of 53"])));
  assert.equal(c.filter((x) => x.target.kind === "param").length, 0);
});

// ---------------------------------------------------------------- facility level

test("markets: covered authorities are proposed; uncovered ones only noted", () => {
  const c = run(doc(textPage(["Which frameworks does this facility qualify under?", "India — Schedule M  Partial   EU-GMP  Partial   WHO GMP  Partial", "Also reviewed against UK MHRA guidance"])));
  const markets = c.filter((x) => x.target.kind === "market").map((x) => x.value).sort();
  assert.deepEqual(markets, ["eu_gmp", "schedule_m", "who_gmp"]);
  assert.ok(c.some((x) => x.target.kind === "note" && /UK MHRA/.test(x.display)), "uncovered authority is a note");
});

test("category: stated words win; otherwise inferred from the rooms found", () => {
  const stated = run(doc(textPage(["Sterile injectables facility — design basis"])));
  assert.equal(find(stated, (x) => x.target.kind === "category").value, "sterile");
  const inferred = run(doc(reportPage(), textPage(["Increase Room Net Area in 'Aseptic Filling Suite (Vials/Ampoules/PFS/Cartridge)' from 93.7 m² to 150 m²"], 2)));
  const cat = find(inferred, (x) => x.target.kind === "category");
  assert.equal(cat.value, "sterile");
  assert.equal(cat.confidence, "medium");
  assert.match(cat.reason, /room/i);
});

test("specific forms by name or short form", () => {
  const c = run(doc(textPage(["Products: sterile liquid in vials and PFS; ophthalmic drops"])));
  const forms = c.filter((x) => x.target.kind === "form").map((x) => x.value).sort();
  assert.deepEqual(forms, ["Ophthalmic Drops", "Sterile Liquid (PFS)", "Sterile Liquid (Vial)"]);
});

// ---------------------------------------------------------------- value parsing

test("parseValue: ranges, units, OCR noise and junk", () => {
  const P = (id, raw) => IntakeMatch.parseValue(DATA.paramById[id], raw);
  assert.deepEqual(P("HVAC-002", "22 ± 2 °C").value, { min: 20, max: 24 });
  assert.deepEqual(P("HVAC-002", "20–25").value, { min: 20, max: 25 });
  assert.deepEqual(P("HVAC-002", "68-77 °F").value, { min: 20, max: 25 });
  assert.match(P("HVAC-002", "68-77 °F").converted, /°F/);
  assert.deepEqual(P("HVAC-003", "NMT 60 %RH").value, { min: null, max: 60 });
  assert.deepEqual(P("HVAC-003", "≥ 30").value, { min: 30, max: null });
  assert.equal(IntakeMatch.parseValue(DATA.paramById["DIM-001"], "12O m2", null, { ocr: true }).value, 120, "OCR O→0 inside a number");
  assert.equal(P("DIM-001", "1 200 m²").value, 1200);
  assert.equal(P("HVAC-005", "1.5 mmWC").value, 14.71);
  assert.equal(P("HVAC-001", "Class 10,000").value, "Grade C (ISO 7)");
  assert.equal(P("HVAC-001", "ISO Class 5").value, "Grade A (ISO 5)");
  assert.equal(P("HVAC-007", "G4 + F8 + H13").value, "G4+F8+H13");
  assert.equal(P("SHE-006", "Provided").value, true);
  for (const junk of ["—", "-", "", "n/a", "?", "undefined", "NaN", "1e99"]) assert.equal(P("DIM-001", junk), null, junk);
  assert.equal(P("HVAC-001", "Grade Z"), null);
});

// ---------------------------------------------------------------- resolve + apply

test("resolve: agreeing values merge; disagreeing values become a conflict with no default", () => {
  const c = run(doc(textPage(["Room Length (Inward Material / Goods Receiving Bay): 4.77"]), textPage(["Room Length (Inward Material / Goods Receiving Bay): 4.77", "Room Length (Approved Raw Material Store): 10.47"], 2), textPage(["Room Length (Approved Raw Material Store): 9"], 3)));
  const items = IntakeMatch.resolve(c, makeState({ category: "sterile", selectedRooms: [] }), DATA);
  const z01 = items.find((i) => i.key === "param:room:Z-01:DIM-002");
  assert.equal(z01.conflict, false);
  assert.equal(z01.sources.length, 2);
  assert.equal(z01.checked, true);
  const z04 = items.find((i) => i.key === "param:room:Z-04:DIM-002");
  assert.equal(z04.conflict, true);
  assert.deepEqual(z04.options.map((o) => o.value).sort(), [10.47, 9]);
  assert.equal(z04.checked, false);
});

test("resolve: a value that would replace one already entered says so; an equal one is marked same", () => {
  const c = run(doc(textPage(["Room Length (Inward Material / Goods Receiving Bay): 4.77", "Room Length (Approved Raw Material Store): 10.47"])));
  const st = makeState({ category: "sterile", selectedRooms: ["Z-01", "Z-04"], roomValues: { "Z-01": { "DIM-002": 4 }, "Z-04": { "DIM-002": 10.47 } } });
  const items = IntakeMatch.resolve(c, st, DATA);
  assert.equal(items.find((i) => i.key === "param:room:Z-01:DIM-002").replaces, "4 m");
  assert.equal(items.find((i) => i.key === "param:room:Z-04:DIM-002").same, true);
});

test("buildInputs: fills exactly the accepted values and passes validateInputs", () => {
  const c = run(doc(reportPage(), featurePage()));
  const st = makeState({ category: "sterile", selectedRooms: [], targetMarkets: ["schedule_m"], primaryAuthority: "schedule_m" });
  const items = IntakeMatch.resolve(c, st, DATA).filter((i) => !i.conflict);
  const accepted = items.filter((i) => i.key !== "param:room:Z-01:HVAC-002");
  const r = IntakeMatch.buildInputs(st, accepted, DATA);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.inputs.roomValues["Z-01"]["DIM-004"], 2.75);
  assert.equal(r.inputs.roomValues["Z-01"]["HVAC-002"], undefined, "unticked values are not filled");
  assert.ok(r.inputs.selectedRooms.includes("Z-01"));
  assert.equal(r.inputs.facilityValues["SHE-006"], true);
  assert.equal(r.inputs.facilityValues["WTR-003"], 500);
  assert.deepEqual(st.selectedRooms, [], "the state passed in is not changed");
});

test("buildInputs: a new category sets aside forms and rooms like the Step 1 switch; primary authority stays consistent", () => {
  const st = makeState({ category: "osd_production", specificForms: ["Capsule"], selectedRooms: [], targetMarkets: ["schedule_m"], primaryAuthority: "schedule_m" });
  const accepted = [
    { target: { kind: "category" }, value: "sterile" },
    { target: { kind: "form" }, value: "Sterile Liquid (Vial)" },
    { target: { kind: "market" }, value: "us_fda" },
  ];
  const memory = {};
  const r = IntakeMatch.buildInputs(st, accepted, DATA, memory);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.inputs.category, "sterile");
  assert.deepEqual(r.inputs.specificForms, ["Sterile Liquid (Vial)"]);
  assert.deepEqual(r.memory.osd_production.specificForms, ["Capsule"], "the old category's forms are kept for switching back");
  assert.deepEqual(r.inputs.targetMarkets.sort(), ["schedule_m", "us_fda"]);
  assert.equal(r.inputs.primaryAuthority, "schedule_m");
});

test("buildInputs rejects junk without touching anything", () => {
  const st = makeState({});
  const before = JSON.stringify(st);
  const r = IntakeMatch.buildInputs(st, [{ target: { kind: "param", scope: "room", roomId: "Z-01", paramId: "DIM-001" }, value: Number.NaN }], DATA);
  assert.equal(r.ok, false);
  const r2 = IntakeMatch.buildInputs(st, [{ target: { kind: "param", scope: "room", roomId: "__proto__", paramId: "DIM-001" }, value: 5 }], DATA);
  assert.equal(r2.ok, false);
  assert.equal(JSON.stringify(st), before);
  assert.equal({}.polluted, undefined);
});

test("document text can't reach object prototypes or crash the matcher", () => {
  const c = run(doc(textPage(["__proto__ (constructor): 5", "constructor: toString", "Room Length (__proto__): 4"])));
  assert.ok(Array.isArray(c));
  assert.equal(({}).constructor, Object);
});

test("extractors: the rule and SMF extractors are registered and every candidate has the contract's shape", () => {
  assert.deepEqual(IntakeMatch.extractors.map((e) => e.id), ["rules", "smf"]);
  for (const x of run(doc(reportPage(), featurePage())).concat(run(smfDoc()))) {
    assert.ok(["category", "form", "devStage", "market", "held", "room", "param", "note"].includes(x.target.kind), x.target.kind);
    assert.ok(["high", "medium", "low"].includes(x.confidence));
    assert.ok(typeof x.display === "string" && x.display.length);
    assert.ok(x.source && Number.isInteger(x.source.page) && typeof x.source.text === "string" && x.source.text.length <= 200);
  }
});

// ---------------------------------------------------------------- review follow-ups

test("buildInputs reports exactly what it applied: rooms outside the category and their values are left out", () => {
  const st = makeState({ category: "osd_production", specificForms: [], selectedRooms: [], targetMarkets: ["schedule_m"], primaryAuthority: "schedule_m" });
  const accepted = [
    { key: "param:room:Z-07:DIM-001", target: { kind: "param", scope: "room", roomId: "Z-07", paramId: "DIM-001" }, value: 18 }, // used in OSD
    { key: "param:room:Z-29:DIM-001", target: { kind: "param", scope: "room", roomId: "Z-29", paramId: "DIM-001" }, value: 120 }, // sterile only
    { key: "room:Z-29", target: { kind: "room", roomId: "Z-29" }, value: "Z-29" },
    { key: "form:Implant", target: { kind: "form" }, value: "Implant" }, // a sterile form
  ];
  const r = IntakeMatch.buildInputs(st, accepted, DATA);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.applied, ["param:room:Z-07:DIM-001"]);
  assert.deepEqual(r.skipped.sort(), ["form:Implant", "param:room:Z-29:DIM-001", "room:Z-29"]);
});

test("buildInputs never changes the category memory it was given; the new memory comes back on success", () => {
  const st = makeState({ category: "osd_production", specificForms: ["Capsule"], selectedRooms: [], targetMarkets: ["schedule_m"], primaryAuthority: "schedule_m" });
  const memory = {};
  const bad = IntakeMatch.buildInputs(st, [{ target: { kind: "category" }, value: "sterile" }, { target: { kind: "param", scope: "room", roomId: "Z-29", paramId: "DIM-001" }, value: Number.NaN }], DATA, memory);
  assert.equal(bad.ok, false);
  assert.deepEqual(memory, {}, "failed apply leaves memory alone");
  const good = IntakeMatch.buildInputs(st, [{ target: { kind: "category" }, value: "sterile" }], DATA, memory);
  assert.deepEqual(memory, {});
  assert.deepEqual(good.memory.osd_production.specificForms, ["Capsule"]);
});

test("numbers: Indian lakh grouping reads; OCR digit fixes apply to scanned text only", () => {
  const P = (id, raw, opts) => IntakeMatch.parseValue(DATA.paramById[id], raw, null, opts);
  assert.equal(P("DIM-001", "1,00,000 m²").value, 100000);
  assert.equal(P("DIM-001", "12,50,000").value, 1250000);
  assert.equal(P("DIM-001", "12O m2", { ocr: true }).value, 120);
  assert.equal(P("DIM-001", "12O m2"), null, "a typed PDF's 'O' is a letter, not a zero");
});

// ---------------------------------------------------------------- Site Master File
// Synthetic SMF for a made-up company, laid out as PIC/S PE 008-4 (cover and
// contents, then chapters 1–9 and appendices). Authorities are named all over
// it, as in a real one; only section 1 (and Appendix 3) says what the site
// holds, and only chapter 4 gives room values.
const textItems = (lines, y0 = 40) => lines.map((t, i) => it(t, 40, y0 + i * 14, { w: Math.min(500, t.length * 5.2) }));
function smfDoc() {
  return doc(
    textPage([
      "SITE MASTER FILE",
      "Example Pharma Ltd, Plot 12, Example Industrial Estate",
      "Prepared in line with PIC/S PE 008-4 and WHO TRS 961 Annex 14",
      "Contents",
      "1 General Information ........ 2",
      "4 Premises and Equipment ........ 4",
    ], 1),
    textPage([
      "Example Pharma Ltd — Site Master File — Rev 03",
      "1. GENERAL INFORMATION ON THE MANUFACTURER",
      "1.1 Example Pharma Ltd manufactures sterile injectables.",
      "1.2 GMP inspections of the site within the last 5 years",
      "3. Production of tablets for export is not carried out on this site",
      "USFDA routine inspection, June 2019, classified VAI",
      "USFDA pre-approval inspection, 14 March 2023, classified NAI",
      "EU GMP certificate issued by the national competent authority, 2022",
      "WHO-GMP certificate (COPP) issued by FDA Maharashtra, 2024",
      "UK MHRA inspection, November 2022, satisfactory",
      "TGA (Australia) inspection 2021",
      "PMDA (Japan) accreditation 2018, later suspended",
      "The site follows cGMP and 21 CFR Part 211",
    ], 2),
    textPage([
      "2. QUALITY MANAGEMENT SYSTEM OF THE MANUFACTURER",
      "Batch release follows EU GMP Annex 16 and US FDA guidance",
      "3. PERSONNEL",
      "Personnel are trained on WHO GMP and Schedule M every year",
    ], 3),
    page([
      ...textItems([
        "4. PREMISES AND EQUIPMENT",
        "4.1 Premises",
        "Block A fills vials for the domestic and EU GMP markets",
        "4.l.l Brief description of heating, ventilation and air conditioning (HVAC) systems",
      ]),
      it("Room", 40, 110), it("Area (sq m)", 220, 110), it("Grade", 300, 110), it("ΔP (Pa)", 360, 110),
      it("Aseptic Filling", 40, 128), it("120", 220, 128), it("Grade B", 300, 128), it("30", 360, 128),
      ...textItems(["4.1.2 Brief description of water systems", "Water Conductivity: 1.1", "Water for injection"], 160),
    ], 4),
    textPage([
      "7. QUALITY CONTROL (QC)",
      "QC methods are validated as required by USFDA and EU GMP",
      "Water analysis",
      "Water Conductivity: 5.1",
      "Room Length (Inward Material / Goods Receiving Bay): 4.77",
      "Sterility testing is done in a Grade A isolator",
    ], 5),
    textPage(["Appendix 3: Copy of valid GMP certificates", "NMPA (China) GMP certificate EX-0001 issued 2021-05-10"], 6),
  );
}
const kind = (cands, k) => cands.filter((x) => x.target.kind === k);

test("SMF: section 1 and Appendix 3 give the standards held today, with the date and an honest reason", () => {
  const c = run(smfDoc());
  const held = kind(c, "held");
  assert.deepEqual([...new Set(held.map((x) => x.value))].sort(), ["china_nmpa", "eu_gmp", "us_fda", "who_gmp"]);
  const fda = held.filter((x) => x.value === "us_fda");
  assert.equal(fda.length, 2, "both inspections are sources");
  assert.equal(fda[0].display, "US FDA — 14 March 2023", "latest first, so the merged row shows it");
  assert.match(fda[0].reason, /no GMP certificate.*NAI or VAI.*inspected/);
  assert.equal(fda[0].confidence, "medium");
  assert.equal(fda[0].source.section, "1 General information");
  assert.match(held.find((x) => x.value === "who_gmp").reason, /national regulator under the WHO certification scheme/);
  assert.equal(held.find((x) => x.value === "china_nmpa").source.section, "Appendix 3");
  assert.equal(held.find((x) => x.value === "china_nmpa").display, "NMPA (China) — 2021-05-10");
});

test("SMF: authorities without data, adverse outcomes, citations and state FDAs are never held", () => {
  const c = run(smfDoc());
  const held = kind(c, "held").map((x) => x.value);
  for (const k of ["uk_mhra", "tga_australia", "japan_pmda", "pics"]) assert.ok(!held.includes(k), k);
  const notes = kind(c, "note").map((x) => x.display);
  assert.ok(notes.some((n) => /UK MHRA.*no UK MHRA data.*isn't recorded.*nor counted as any other/.test(n)), "MHRA is a note, not PIC/S");
  assert.ok(notes.some((n) => /TGA \(Australia\)/.test(n)));
  assert.ok(notes.some((n) => /PMDA \(Japan\).*adverse outcome/.test(n)));
  assert.equal(kind(c, "held").filter((x) => x.value === "us_fda").every((x) => /USFDA/.test(x.source.text)), true, "'cGMP', '21 CFR' and 'FDA Maharashtra' are not US FDA");
});

test("SMF: authorities outside section 1 are not target markets; a market served in 4.1 is, at low confidence", () => {
  const c = run(smfDoc());
  const markets = kind(c, "market");
  assert.deepEqual(markets.map((x) => [x.value, x.confidence, x.source.section]), [["eu_gmp", "low", "4.1 Premises"]]);
});

test("SMF: values come only from chapter 4, tagged with their heading (OCR'd numbers read)", () => {
  const c = run(smfDoc());
  const area = param(c, "Z-29", "DIM-001");
  assert.equal(area.value, 120);
  assert.equal(area.source.section, "4.1.1 HVAC");
  assert.equal(param(c, "Z-29", "HVAC-001").value, "Grade B");
  const conductivity = c.filter((x) => x.target.paramId === "WTR-002");
  assert.deepEqual(conductivity.map((x) => [x.value, x.source.section]), [[1.1, "4.1.2 Water"]], "the QC chapter's test limit is not a facility value");
  assert.equal(param(c, "Z-01", "DIM-002"), null, "QC chapter lines are not read for values");
  assert.equal(find(c, (x) => x.target.kind === "room" && x.target.roomId === "Z-29").source.section, "4.1.1 HVAC");
  const cat = find(c, (x) => x.target.kind === "category");
  assert.equal(cat.value, "sterile");
  assert.equal(cat.source.section, "1 General information");
});

test("SMF: India's Appendix-I numbering (Premises is 3) is read by wording; a title alone or headings alone are not an SMF", () => {
  const india = run(doc(textPage([
    "Site Master File — Example Pharma Ltd",
    "1. GENERAL INFORMATION",
    "WHO-GMP certificate issued by CDSCO and the State Licensing Authority, 12/01/2024",
    "2. PERSONNEL",
    "3. PREMISES",
    "Room Length (Inward Material / Goods Receiving Bay): 4.77",
    "8. QUALITY CONTROL",
    "Room Length (Approved Raw Material Store): 10.47",
  ])));
  assert.equal(param(india, "Z-01", "DIM-002").source.section, "3 Premises");
  assert.equal(param(india, "Z-04", "DIM-002"), null);
  assert.deepEqual(kind(india, "held").map((x) => x.value).sort(), ["schedule_m", "who_gmp"]);
  assert.equal(kind(india, "held").find((x) => x.value === "who_gmp").display, "WHO GMP — 12/01/2024");

  const titleOnly = run(doc(textPage(["Site Master File (draft)", "USFDA inspection 2023, NAI"])));
  assert.deepEqual(kind(titleOnly, "market").map((x) => x.value), ["us_fda"], "not an SMF: read as before");
  assert.equal(kind(titleOnly, "held").length, 0);
  const headingsOnly = run(doc(textPage(["1. General information", "USFDA inspection 2023", "4.1 Premises", "Room Length (Inward Material / Goods Receiving Bay): 4.77"])));
  assert.equal(kind(headingsOnly, "held").length, 0);
  assert.equal(param(headingsOnly, "Z-01", "DIM-002").source.section, undefined, "no section tags outside an SMF");
});

test("SMF: held standards resolve after markets, match the project when already held, and fill currentCompliance (EU-GMP with PIC/S)", () => {
  const c = run(smfDoc());
  const st = makeState({ category: "sterile", currentCompliance: ["us_fda"] });
  const items = IntakeMatch.resolve(c, st, DATA);
  const kinds = items.map((i) => i.target.kind);
  assert.ok(kinds.lastIndexOf("market") < kinds.indexOf("held") && kinds.lastIndexOf("held") < kinds.findIndex((k) => k === "param"));
  const fda = items.find((i) => i.key === "held:us_fda");
  assert.equal(fda.same, true, "already held: only counted");
  assert.equal(fda.sources.length, 2);
  assert.equal(items.find((i) => i.key === "held:eu_gmp").checked, false, "medium confidence starts unticked");
  const r = IntakeMatch.buildInputs(st, items.filter((i) => ["held:eu_gmp", "held:who_gmp"].includes(i.key)), DATA);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.inputs.currentCompliance.sort(), ["eu_gmp", "pics", "us_fda", "who_gmp"]);
  assert.deepEqual(r.inputs.targetMarkets, ["schedule_m"], "held standards are not target markets");
  assert.deepEqual(r.applied.sort(), ["held:eu_gmp", "held:who_gmp"]);
  const bad = IntakeMatch.buildInputs(st, [{ key: "held:uk_mhra", target: { kind: "held" }, value: "uk_mhra" }, { key: "held:x", target: { kind: "held" }, value: "__proto__" }], DATA);
  assert.equal(bad.ok, true);
  assert.deepEqual([bad.inputs.currentCompliance, bad.skipped.sort()], [["us_fda"], ["held:uk_mhra", "held:x"]]);
});
