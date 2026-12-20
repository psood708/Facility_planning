/* Results model — what the Step 4 charts draw, derived ONLY from the compact
 * results snapshot (results-snapshot.js compact()), so the live view and the
 * read-only "as saved" view share one code path.
 *
 *   build(snapshot, labels, { targets }) -> { markets, verdicts, completeness, headline,
 *     rooms, fixes, gapGroups, severity, totals, empty }
 *   VOCAB: the one set of words the page and the exported report use.
 *   numericGaps(rows, targetMarkets, labels) -> live-only numeric comparison
 *     from FacilityEngine.evaluateAll(...).rows (never stored in snapshots).
 *   Site Master File analysis: crossCompliance(model), upgradePath(model,
 *     currentKeys, keyOf) work from saved results too; criticalFactors(model,
 *     headroomRows) and expansionProvisions(headroomRows, tiers) also need the
 *     live-only FacilityEngine.headroom(DATA, state).
 *
 * labels = { market(mk), room(id), param(id), threshold(id) }; any missing
 * label falls back to the id. International-standard (fallback) results never
 * count toward an authority's counts, gaps or verdict.
 * Browser: window.ResultsModel; Node: module.exports.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else root.ResultsModel = mod;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const STATUSES = ["compliant", "non_compliant", "no_value", "not_regulated", "not_covered"];
  const GAP_SEVERITIES = ["Critical", "Significant", "Partial"];
  const VERDICT_KEY = {
    Compliant: "compliant",
    Partial: "partial",
    "Non-Compliant": "non_compliant",
    "Insufficient Data": "insufficient",
    "Not Covered by Dataset": "not_covered",
  };

  // One vocabulary for every screen and the export (results redesign, Phase 1).
  // Internal keys stay as saved in snapshots ("Partial" severity, rollup
  // strings); only what people read is mapped here.
  const VOCAB = Object.freeze({
    verdict: Object.freeze({ non_compliant: "Non-compliant", partial: "Has gaps", compliant: "Meets", insufficient: "Not enough data", not_covered: "Not covered" }),
    severity: Object.freeze({ Critical: "Critical", Significant: "Significant", Partial: "Minor" }),
    status: Object.freeze({ compliant: "Met", non_compliant: "Not met", no_value: "Needs value", not_regulated: "No rule set", not_covered: "No rule set" }),
    // Country first, the authority in brackets: "China (NMPA)".
    place: Object.freeze({
      schedule_m: "India (Schedule M)", us_fda: "United States (FDA)", eu_gmp: "European Union (EU-GMP / PIC/S)", pics: "PIC/S member states",
      who_gmp: "WHO GMP (international)", china_nmpa: "China (NMPA)", japan_pmda: "Japan (PMDA)", uk_mhra: "United Kingdom (MHRA)",
      tga_australia: "Australia (TGA)", sahpra: "South Africa (SAHPRA)", sfda: "Saudi Arabia (SFDA)",
    }),
    tier: Object.freeze({ structural: "Structural", plant: "Plant", operational: "Operational" }),
  });
  // Notes the fix list carries, on screen and in the export.
  const NOTES = Object.freeze({
    order: "Most severe first; within a severity, the change that satisfies the most authorities comes first.",
    draft: "Labels marked draft and sources not yet cited await expert confirmation.",
    advisory: "Where an authority gives no number, the value is compared with the international/industry standard. This advisory group does not affect any authority's verdict.",
    path: "Changes this market needs beyond what you already meet.",
    pathNone: "Nothing beyond what you already meet among the values checked.",
    critical: "Its own gaps first, then the critical and significant requirements where it sets the strictest figure.",
    expand: "Not required by your markets today. Building to these now keeps every authority open.",
    tiers: "Tiers are proposed and await expert confirmation.",
  });
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const severityWord = (sev) => VOCAB.severity[own(VOCAB.severity, sev) ? sev : "Partial"];
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
  const placeOf = (mk) => (own(VOCAB.place, mk) ? VOCAB.place[mk] : String(mk));

  const label = (labels, kind) => (id) => {
    const fn = labels && labels[kind];
    const v = typeof fn === "function" ? fn(id) : null;
    return v === null || v === undefined || v === "" ? String(id) : String(v);
  };
  // Saved snapshots are untrusted: skip malformed entries, and never let an
  // inherited name ("constructor", "toString") act as a verdict or severity.
  const list = (v) => (Array.isArray(v) ? v.filter((x) => !!x && typeof x === "object") : []);
  const verdictKeyOf = (v) => (Object.prototype.hasOwnProperty.call(VERDICT_KEY, v) ? VERDICT_KEY[v] : "insufficient");
  const idOf = (threshold, room) => threshold + (room ? "-" + room : "");
  const zeroCounts = () => Object.fromEntries(STATUSES.map((s) => [s, 0]));
  const zeroSev = () => Object.fromEntries(GAP_SEVERITIES.map((s) => [s, 0]));
  const sevKey = (s) => (GAP_SEVERITIES.includes(s) ? s : "Partial");

  // Every check as { id, room, label, status[mk], fallback[mk] }: evaluation
  // rows carry per-market results; checklist rows have one status everywhere.
  function checksOf(snapshot, markets, L) {
    const evals = list(snapshot.evaluations).map((e) => ({
      id: idOf(e.threshold, e.room),
      room: e.room === undefined ? null : e.room,
      label: L.param(e.param),
      status: Object.fromEntries(markets.map((mk) => [mk, ((e.markets || {})[mk] || {}).status || "no_value"])),
      fallback: Object.fromEntries(markets.map((mk) => [mk, ((e.markets || {})[mk] || {}).fallback || null])),
    }));
    const checklist = list(snapshot.checklist).map((c) => ({
      id: idOf(c.threshold, c.room),
      room: c.room === undefined ? null : c.room,
      label: L.threshold(c.threshold),
      status: Object.fromEntries(markets.map((mk) => [mk, c.status || "no_value"])),
      fallback: {},
    }));
    // Unknown statuses read as "no value" so counts always add up.
    return evals.concat(checklist).map((c) => {
      Object.keys(c.status).forEach((mk) => { if (!STATUSES.includes(c.status[mk])) c.status[mk] = "no_value"; });
      return c;
    });
  }

  // The fix list (results redesign): one list of authority gaps ranked by
  // severity, then authorities satisfied, then label; advisory gaps apart.
  const GAP_GROUPS = [
    { key: "gaps", label: "Changes to make" },
    { key: "advisory", label: "Advisory: international standard only" },
  ];
  const OBLIGATIONS = ["mandatory", "recommended", "unclassified"];
  const SEV_ORDER = { Critical: 0, Significant: 1, Partial: 2 };

  // How a gap's label reads, on screen and in the exported report.
  function labelText(f) {
    if (f.group === "advisory") return "Advisory (international standard)";
    if (f.group === "unclassified") return "Not yet classified";
    const word = f.group === "mandatory" ? "Mandatory" : "Recommended";
    return f.obligationStatus === "draft" ? `${word} (draft)` : word;
  }

  // opts.targets: the planner's target markets as report authority keys
  // (engine.reportKeyFor), marked on the scorecards.
  function build(snapshot, labels, opts = {}) {
    const targets = Array.isArray(opts.targets) ? opts.targets : [];
    const L = { market: label(labels, "market"), room: label(labels, "room"), param: label(labels, "param"), threshold: label(labels, "threshold") };
    const sn = snapshot || {};
    const keys = Object.keys(sn.rollup || {});
    const checks = checksOf(sn, keys, L);
    // An authority the dataset does not cover checks nothing — including the
    // checklist rows, which otherwise carry one status for every market.
    const uncovered = keys.filter((mk) => VERDICT_KEY[sn.rollup[mk]] === "not_covered");
    checks.forEach((c) => uncovered.forEach((mk) => { c.status[mk] = "not_covered"; c.fallback[mk] = null; }));
    const recSeverity = new Map(list(sn.recommendations).map((r) => [r.id, sevKey(r.severity)]));
    const severityOf = (id) => recSeverity.get(id) || "Partial";

    const markets = keys.map((mk) => {
      const counts = zeroCounts();
      const gapsBySeverity = zeroSev();
      checks.forEach((c) => {
        counts[c.status[mk]] += 1;
        if (c.status[mk] === "non_compliant") gapsBySeverity[severityOf(c.id)] += 1;
      });
      const verdict = String(sn.rollup[mk]);
      return {
        key: mk,
        label: L.market(mk),
        place: own(VOCAB.place, mk) ? VOCAB.place[mk] : L.market(mk),
        target: targets.includes(mk),
        verdict,
        verdictKey: verdictKeyOf(verdict),
        counts,
        checked: counts.compliant + counts.non_compliant,
        met: counts.compliant,
        gapsBySeverity,
      };
    });
    const coveredCount = markets.filter((m) => m.verdictKey !== "not_covered").length;
    const covered = keys.filter((mk) => !uncovered.includes(mk));

    // Completeness: of the checks some covered authority (or the international
    // standard) applies to, how many have a value to judge.
    // judged / failing: checks a covered authority judged / failed (crossCompliance).
    const judged = (st) => st === "compliant" || st === "non_compliant";
    const completeness = { withValue: 0, total: 0, judged: 0, failing: 0 };
    checks.forEach((c) => {
      const st = covered.map((mk) => c.status[mk]);
      const fb = covered.map((mk) => c.fallback[mk]);
      const hasValue = st.some(judged) || fb.some(judged);
      if (hasValue || st.includes("no_value") || fb.includes("no_value")) completeness.total += 1;
      if (hasValue) completeness.withValue += 1;
      if (st.some(judged)) completeness.judged += 1;
      if (st.includes("non_compliant")) completeness.failing += 1;
    });

    // Rooms × markets. Facility-level checks are the "Facility" row.
    const byRoom = new Map();
    checks.forEach((c) => {
      const k = c.room === null ? "\u0000facility" : c.room;
      if (!byRoom.has(k)) byRoom.set(k, { room: c.room, checks: [] });
      byRoom.get(k).checks.push(c);
    });
    // The most severe of a set of severities, or null.
    const worstOf = (sevs) => sevs.reduce((w, k) => (k && (w === null || SEV_ORDER[k] < SEV_ORDER[w]) ? k : w), null);
    const rooms = [...byRoom.values()].map(({ room, checks: list }, order) => {
      let failTotal = 0;
      const cells = Object.fromEntries(keys.map((mk) => {
        const st = list.map((c) => c.status[mk]);
        const failing = list.filter((c) => c.status[mk] === "non_compliant");
        const fails = failing.length;
        const passes = st.filter((s) => s === "compliant").length;
        failTotal += fails;
        const state = fails ? "fail" : passes ? "pass" : st.includes("no_value") ? "empty" : "na";
        return [mk, { state, fails, passes, worst: worstOf(failing.map((c) => severityOf(c.id))) }];
      }));
      return { room, label: room === null ? "Facility" : L.room(room), cells, failTotal, worst: worstOf(keys.map((mk) => cells[mk].worst)), order };
    });
    rooms.sort((a, b) => b.failTotal - a.failTotal || a.order - b.order);
    rooms.forEach((r) => delete r.order);

    // Fixes: one per recommendation id; basis is derived from the checks so a
    // saved snapshot (ids + severities only) yields the same list.
    const checkById = new Map();
    checks.forEach((c) => { if (!checkById.has(c.id)) checkById.set(c.id, c); });
    const fixes = list(sn.recommendations).map((r) => {
      const c = checkById.get(r.id);
      const failing = c ? keys.filter((mk) => c.status[mk] === "non_compliant") : [];
      const fbFailing = c ? keys.filter((mk) => c.fallback[mk] === "non_compliant") : [];
      const basis = failing.length || !fbFailing.length ? "authority" : "fallback";
      const obligation = OBLIGATIONS.includes(r.obligation) ? r.obligation : "unclassified";
      const reqLabel = c ? c.label : String(r.id);
      const roomLabel = c && c.room !== null ? L.room(c.room) : "Facility";
      return {
        id: r.id,
        label: reqLabel,
        title: `${reqLabel} · ${roomLabel}`,
        room: c ? c.room : null,
        roomLabel,
        severity: sevKey(r.severity),
        marketsFailing: basis === "authority" ? failing : fbFailing,
        satisfies: basis === "authority" ? failing.length : 0,
        of: coveredCount,
        basis,
        obligation,
        group: basis === "fallback" ? "advisory" : obligation,
        // Older saves stored no suggested change; the page says so.
        change: typeof r.change === "string" && r.change ? r.change : null,
        // null = not available (saved results don't keep sources); [] = none recorded.
        sources: Array.isArray(r.sources) ? r.sources.filter((x) => typeof x === "string" && x) : null,
        obligationStatus: typeof r.obligationStatus === "string" ? r.obligationStatus : null,
      };
    });
    // Authority gaps before advisory ones; then most severe first, then the
    // change that satisfies the most authorities, then mandatory before
    // recommended before not yet classified.
    fixes.sort((a, b) =>
      (a.basis === "fallback") - (b.basis === "fallback") ||
      SEV_ORDER[a.severity] - SEV_ORDER[b.severity] ||
      b.satisfies - a.satisfies ||
      OBLIGATIONS.indexOf(a.obligation) - OBLIGATIONS.indexOf(b.obligation) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    fixes.forEach((f) => {
      f.labelText = labelText(f);
      f.mandatory = f.group === "mandatory";
      f.draft = f.group !== "advisory" && f.obligationStatus === "draft";
    });
    const gapGroups = GAP_GROUPS.map((g) => ({ key: g.key, label: g.label, fixes: fixes.filter((f) => (f.basis === "fallback") === (g.key === "advisory")) }));

    const gaps = fixes.filter((f) => f.basis === "authority");
    const severity = zeroSev();
    gaps.forEach((f) => (severity[f.severity] += 1));
    severity.total = gaps.length;
    const headline = {
      changes: gaps.length,
      authorityGaps: gaps.reduce((a, f) => a + f.satisfies, 0),
      critical: severity.Critical,
    };

    // The planner's target markets first, then the rest in dataset order.
    const verdicts = markets.filter((m) => m.target).concat(markets.filter((m) => !m.target))
      .map((m) => {
        // A saved verdict that claims a result with nothing checked reads as not enough data.
        const key = !m.checked && m.verdictKey !== "not_covered" ? "insufficient" : m.verdictKey;
        return { key: m.key, place: m.place, target: m.target, verdictKey: key, word: VOCAB.verdict[key], detail: verdictDetail(m) };
      });

    return {
      markets,
      verdicts,
      completeness,
      headline,
      rooms,
      fixes,
      gapGroups,
      authorityCount: coveredCount,
      severity,
      totals: { checks: checks.length, gaps: gaps.length, advisory: fixes.length - gaps.length },
      structural: (sn.structural || []).slice(),
      empty: !keys.length || !checks.length,
    };
  }

  // What a market's verdict rests on, in plain words. Never "0 of N met":
  // with nothing checked it says so; a verdict on one or two checks says how few.
  function verdictDetail(m) {
    if (m.verdictKey === "not_covered") return "This dataset has no requirements for it, so nothing was checked. This is not a pass.";
    if (!m.checked) return "No values checked yet.";
    const thin = m.checked < 3 ? ` (${plural(m.checked, "check")})` : "";
    const g = m.gapsBySeverity;
    const n = GAP_SEVERITIES.reduce((a, k) => a + g[k], 0);
    if (!n) return m.checked < 3 ? `Only ${plural(m.checked, "check")}, and it meets ${m.checked === 1 ? "it" : "them"}.` : `All ${m.checked} checked values meet it.`;
    const parts = GAP_SEVERITIES.filter((k) => g[k]).map((k) => `${g[k]} ${severityWord(k).toLowerCase()}`);
    return `${plural(n, "gap")}: ${parts.join(", ")}${thin}.`;
  }

  // "4 of 31 checks have values" — shown next to the verdicts.
  function completenessText(model) {
    const c = (model && model.completeness) || { withValue: 0, total: 0 };
    if (!c.total) return "No checks apply to the authorities this dataset covers.";
    const base = `${c.withValue} of ${plural(c.total, "check")} ${c.total === 1 ? "has" : "have"} values`;
    return c.withValue < c.total ? `${base} — this is not a full assessment.` : `${base}.`;
  }

  // The fix list's summary line, on screen and in the export.
  function fixSummary(model) {
    const m = model || {};
    const hd = m.headline || { changes: 0, authorityGaps: 0, critical: 0 };
    const markets = m.markets || [];
    if (!hd.changes && markets.every((x) => !x.checked)) return "Nothing was checked yet, so there is nothing to fix. Enter values, or choose authorities this dataset covers.";
    if (!hd.changes) return "Nothing to fix against any covered authority among the values checked." + (markets.some((x) => (x.counts || {}).no_value) ? " Some checks need a value." : "");
    return `${plural(hd.changes, "change")} (${plural(hd.authorityGaps, "authority-gap")})` + (hd.critical ? `, ${hd.critical} critical` : "") + ".";
  }

  // The verdict list in two groups, on screen and in the export.
  function verdictGroups(model) {
    const v = (model && model.verdicts) || [];
    const mine = v.filter((x) => x.target);
    const rest = v.filter((x) => !x.target);
    return (mine.length ? [{ title: "Your markets", verdicts: mine }, { title: "Also checked", verdicts: rest }] : [{ title: null, verdicts: rest }])
      .filter((g) => g.verdicts.length);
  }

  // The verdict's cross-compliance line; null when no authority checked anything.
  function crossText(model) {
    const c = crossCompliance(model);
    if (!c.checked) return null;
    if (c.allMet) return "This design meets every authority on every checked value.";
    const n = (model && model.authorityCount) || 0;
    return `One design meets ${n === 1 ? "the covered authority" : `all ${n} authorities`} on ${c.metByAll} of ${plural(c.checked, "checked value")}.`;
  }

  // "From India (Schedule M) to China (NMPA): 2 changes" (heldKeys: report keys).
  function pathTitle(heldKeys, path) {
    const names = (heldKeys || []).map(placeOf);
    const from = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
    return `From ${from} to ${path.place}: ${plural(path.fixes.length, "change")}`;
  }

  // "China (NMPA) — 3 critical factors (1 not met)".
  const factorSummary = (a) => `${a.place} — ${plural(a.items.length, "critical factor")} (${a.items.filter((i) => i.failing).length} not met)`;

  // "Design Temperature in 'Aseptic Filling' for 18–22 °C — set by …": the
  // value that keeps every authority open, and who sets it.
  function provisionText(p) {
    const b = p.strictest || {};
    const n = (v) => String(Math.round(v * 100) / 100);
    const u = p.unit ? " " + p.unit : "";
    const aim = b.category !== undefined ? b.category
      : b.min !== null && b.min === b.max ? `${n(b.min)}${u}`
      : b.min !== null && b.max !== null ? `${n(b.min)}–${n(b.max)}${u}`
      : b.min !== null ? `at least ${n(b.min)}${u}` : `at most ${n(b.max)}${u}`;
    const by = [...new Set(drivers(p))].map(placeOf).join(", ");
    return `Design ${p.label}${p.room ? ` in '${p.roomLabel}'` : ""} for ${aim} — set by ${by}`;
  }

  const isBlank = (v) => v === null || v === undefined || v === "";
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

  // Live only: numeric rows with a value entered, per-market bands, the
  // fallback band and the entered value — for bullet charts.
  function numericGaps(rows, targetMarkets, labels) {
    const L = { param: label(labels, "param"), room: label(labels, "room"), market: label(labels, "market") };
    const out = [];
    (rows || []).forEach((row) => {
      const t = row.threshold || {};
      if (t.type !== "numeric" || isBlank(row.entered)) return;
      const entered = typeof row.entered === "object"
        ? { min: num(row.entered.min), max: num(row.entered.max) }
        : num(Number(row.entered));
      if (entered === null || (typeof entered === "object" && entered.min === null && entered.max === null)) return;
      const per = (row.evalResult && row.evalResult.perMarket) || {};
      const bands = {};
      let fallback = null;
      targetMarkets.forEach((mk) => {
        const r = per[mk] || { status: "no_value" };
        bands[mk] = { min: num(r.min), max: num(r.max), status: r.status || "no_value" };
        if (r.fallback && (num(r.fallback.min) !== null || num(r.fallback.max) !== null)) {
          if (!fallback) fallback = { min: num(r.fallback.min), max: num(r.fallback.max), status: r.fallback.status, note: r.fallback.note || null, markets: [] };
          fallback.markets.push(mk);
        }
      });
      const statuses = Object.values(bands).map((b) => b.status);
      const state = statuses.includes("non_compliant") ? "fail"
        : fallback && fallback.status === "non_compliant" ? "advisory"
        : statuses.includes("compliant") || (fallback && fallback.status === "compliant") ? "pass" : "none";
      const room = row.room ? row.room.id : null;
      const conflict = row.evalResult && row.evalResult.conflict
        ? { markets: row.evalResult.conflict.markets.slice(), reference: row.evalResult.conflict.reference ? { min: num(row.evalResult.conflict.reference.min), max: num(row.evalResult.conflict.reference.max) } : null }
        : null;
      out.push({
        id: idOf(t.id, room),
        room,
        roomLabel: room ? (row.room.name || L.room(room)) : "Facility",
        label: (row.param && row.param.name) || L.param(row.param && row.param.id),
        unit: t.unit || "",
        entered,
        bands,
        fallback,
        conflict,
        state,
        severity: sevKey(t.severity || (row.param && row.param.gap_severity)),
      });
    });
    return out;
  }

  // One authority (Milestone 3): every requirement, room by room, with that
  // authority's status as Pass / Fail / Not covered / No value. "Not covered"
  // keeps its reason: the authority sets no figure, or the dataset has no data.
  // An international-standard (fallback) result is kept as advisory only.
  const ONE = { compliant: ["pass", null], non_compliant: ["fail", null], not_regulated: ["not_covered", "no_figure"], not_covered: ["not_covered", "no_data"], no_value: ["no_value", null] };
  const ADVISORY = { compliant: "pass", non_compliant: "fail" };
  const hasKey = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

  function forAuthority(snapshot, mk, labels) {
    const sn = snapshot || {};
    const inResults = hasKey(sn.rollup, mk) || (sn.evaluations || []).some((e) => e.markets && hasKey(e.markets, mk));
    if (!inResults) return null;
    const L = { market: label(labels, "market"), room: label(labels, "room"), param: label(labels, "param"), threshold: label(labels, "threshold") };
    const counts = { pass: 0, fail: 0, not_covered: 0, no_value: 0 };
    const groups = new Map([[null, []]]);
    for (const c of checksOf(sn, [mk], L)) {
      const [status, reason] = ONE[c.status[mk]] || ONE.no_value;
      counts[status] += 1;
      if (!groups.has(c.room)) groups.set(c.room, []);
      groups.get(c.room).push({ id: c.id, label: c.label, status, reason, advisory: hasKey(ADVISORY, c.fallback[mk]) ? ADVISORY[c.fallback[mk]] : null });
    }
    // What needs action first: failures, then passes, then gaps in the data.
    const RANK = { fail: 0, pass: 1, no_value: 2, not_covered: 3 };
    const byStatus = (rows) => rows.map((r, i) => [r, i]).sort((x, y) => RANK[x[0].status] - RANK[y[0].status] || x[1] - y[1]).map(([r]) => r);
    const rooms = [...groups].filter(([, rows]) => rows.length).map(([room, rows]) => ({ room, label: room === null ? "Facility" : L.room(room), rows: byStatus(rows) }));
    const verdict = (sn.rollup || {})[mk] || null;
    return { key: mk, label: L.market(mk), verdict, verdictKey: verdict ? verdictKeyOf(verdict) : null, counts, rooms };
  }

  // ---------------------------------------------------------------- Site Master File analysis
  // headroomRows: FacilityEngine.headroom(DATA, state), live only like numericGaps.

  // Does one design satisfy every covered authority? Counts only checks some
  // covered authority judged: an international-standard result alone is not one.
  function crossCompliance(model) {
    const c = (model && model.completeness) || {};
    const checked = c.judged || 0;
    const failingSome = c.failing || 0;
    return { checked, metByAll: checked - failingSome, failingSome, allMet: checked > 0 && !failingSome };
  }

  const coveredMarkets = (model) => ((model && model.markets) || []).filter((m) => m.verdictKey !== "not_covered");
  const authorityGaps = (model) => ((model && model.fixes) || []).filter((f) => f.basis === "authority");
  const drivers = (r) => [].concat(r.driving || [], r.drivingMin || [], r.drivingMax || []);

  // Per covered authority: its own gaps, plus the Critical and Significant
  // requirements where it sets the strictest figure (failing: false).
  function criticalFactors(model, headroomRows) {
    const rows = list(headroomRows);
    const gaps = authorityGaps(model);
    return coveredMarkets(model).map((m) => {
      const items = new Map();
      gaps.forEach((f) => {
        if (f.marketsFailing.includes(m.key)) items.set(f.id, { id: f.id, label: f.label, roomLabel: f.roomLabel, severity: f.severity, failing: true });
      });
      rows.forEach((r) => {
        if (items.has(r.id) || (r.severity !== "Critical" && r.severity !== "Significant") || !drivers(r).includes(m.key)) return;
        items.set(r.id, { id: r.id, label: r.label, roomLabel: r.roomLabel, severity: r.severity, failing: false });
      });
      const sorted = [...items.values()].sort((a, b) => b.failing - a.failing || SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
      return { key: m.key, label: m.label, place: m.place, items: sorted };
    });
  }

  // Per target market not held today: the gaps it has that no held market
  // shares ("changes needed beyond what you already meet"). Works from saved
  // results too. keyOf maps raw authority keys to report keys
  // (FacilityEngine.reportKeyFor), as the app does for opts.targets.
  function upgradePath(model, currentKeys, keyOf = (k) => k) {
    const held = new Set((Array.isArray(currentKeys) ? currentKeys : []).map(keyOf).filter(Boolean));
    const gaps = authorityGaps(model);
    return coveredMarkets(model).filter((m) => m.target && !held.has(m.key)).map((m) => ({
      key: m.key, label: m.label, place: m.place,
      fixes: gaps.filter((f) => f.marketsFailing.includes(m.key) && !f.marketsFailing.some((k) => held.has(k))),
    }));
  }

  // proposed by research, pending expert confirmation in expert-review/retrofit_review.csv
  // Hardest to change after the building exists first.
  const RETROFIT_TIERS = Object.freeze({
    structural: Object.freeze(["DIM-001", "DIM-002", "DIM-003", "DIM-004", "DIM-005", "DIM-006", "HVAC-001", "HVAC-004", "HVAC-006", "HVAC-009", "HVAC-010", "FLOW-001", "FLOW-003", "FLOW-004", "FLOW-005", "WTR-001", "WTR-005", "SHE-003", "SHE-004", "SHE-007", "DFS-007"]),
    plant: Object.freeze(["HVAC-005", "HVAC-007", "UTIL-001", "UTIL-003", "DFS-001", "DFS-002", "DFS-003", "DFS-004", "WTR-006", "LGT-001", "LGT-002", "FLOW-002", "SHE-006", "SHE-001"]),
    operational: Object.freeze(["HVAC-002", "HVAC-003", "HVAC-008", "HVAC-011", "UTIL-002", "UTIL-004", "WTR-002", "WTR-003", "WTR-004", "WTR-007", "SHE-002", "SHE-005", "DFS-005", "DFS-006"]),
  });

  // Values that meet the planner's targets but would shut out another covered
  // authority, structural first. Each keeps its headroom row: strictest is the
  // value that keeps every authority open, driving* who sets it; tier null = untiered (last).
  function expansionProvisions(headroomRows, tiers = RETROFIT_TIERS) {
    const order = Object.keys(tiers || {});
    const tierOf = (id) => order.find((k) => Array.isArray(tiers[k]) && tiers[k].includes(id)) || null;
    const rank = (t) => (t === null ? order.length : order.indexOf(t));
    return list(headroomRows)
      .filter((r) => r.meetsTargets && !r.meetsAll && !r.conflict && r.strictest)
      .map((r) => ({ ...r, severity: sevKey(r.severity), tier: tierOf(r.paramId) }))
      .sort((a, b) => rank(a.tier) - rank(b.tier));
  }

  return {
    STATUSES, GAP_SEVERITIES, VERDICT_KEY, VOCAB, NOTES, RETROFIT_TIERS, severityWord, build, numericGaps, forAuthority, labelText, completenessText, fixSummary,
    crossCompliance, criticalFactors, upgradePath, expansionProvisions, verdictGroups, crossText, pathTitle, factorSummary, provisionText,
  };
});
