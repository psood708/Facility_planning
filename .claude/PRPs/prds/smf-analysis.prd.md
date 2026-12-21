# Site Master File analysis

## Problem Statement

A planner who wants to sell into another market (e.g. a Schedule M site aiming for EU-GMP) has to retype their facility into the wizard, and then gets a verdict for every authority but no direct answer to the questions they actually have:
- what do I change, and where, to move from the standard I hold to the one I want?
- what should I build in now so that a later market doesn't mean rebuilding?

Their facility is already described in a document every GMP site keeps: the Site Master File (SMF).

## Evidence

- The product owner asked for exactly these four answers (cross-compliance, critical factors per authority, path to a higher standard, provisions for expansion).
- Two real downloaded gap reports (Plant 1, Plant 2) list 9 and 68 changes, all in one flat list. Nothing separates "needed for the market I want" from "needed for markets I don't care about".
- An SMF is mandatory in India (GSR 922(E), Dec 2023), the EU, PIC/S members, WHO prequalification and NMPA overseas inspections, and is accepted by PMDA. It uses one format (PIC/S PE 008-4), so one reader covers most of it.
- **Assumption, not yet validated:** a text-based reader can pull enough out of a real SMF to be worth using. No real SMF has been read yet.

## Proposed Solution

Read the SMF in the browser with the existing PDF intake. Add an SMF extractor that knows the PE 008-4 chapters, takes the site's current GMP certificates from §1, and takes premises, HVAC, water and utility values only from §4. The planner still reviews every value before anything is filled in.

On the results page, add three answers built from data the engine already computes:
- one line saying whether a single design meets every authority;
- the critical factors each authority drives;
- the changes needed beyond what the site already meets, for each market it wants.

Add a "keep room to expand" list: the strictest value any authority sets, with structural items first.

This reuses the intake, engine and results paths instead of adding a new pipeline.

## Key Hypothesis

We believe reading the SMF, and showing only the changes needed beyond the current standard, will let a planner see their upgrade path without retyping their facility.

We'll know we're right when a planner can upload their SMF and name their top three changes for the target market within 10 minutes, on a real SMF.

## What We're NOT Building

- **Checking QMS, personnel, documentation, QC or recalls (SMF chapters 2–3 and 5–9).** The app checks facility design. Listing those chapters would suggest they were reviewed.
- **An AI extractor.** It is planned separately (`.claude/plans/ai-intake-later.md`).
- **Reading layout drawings (Appendix 6), beyond what the current OCR already gets.** Labels can't be reliably matched to rooms.
- **Per-authority severity.** The data has one severity per benchmark. "Critical factors per authority" is derived from which authority sets the strictest bound.

## Success Metrics

| Metric | Target | How measured |
|---|---|---|
| Values correctly pre-filled from a real SMF | TBD: needs real SMFs | Count reviewed values on 3 real SMFs |
| Current certificates found | All listed in §1 | Same 3 SMFs |
| Time to the top three changes for a target market | Under 10 minutes | Planner session |

## Open Questions

- [ ] **Real SMFs to tune against.** The owner will share a folder. They stay local and are never committed.
- [ ] Expert confirms the retrofit tiers (`expert-review/retrofit_review.csv`, task 5).
- [ ] Expert checks 4 suspect benchmarks (`expert-review/README.md`, task 6).
- [ ] Should the "higher standard" also be offered as a ladder, e.g. Schedule M → WHO → PIC/S, or only as the markets the planner picks? For now, only the picked markets.

---

## Users & Context

**Primary user:** a facility planner or QA/regulatory lead at a pharma manufacturer whose site holds one GMP standard and is being asked to qualify for another market.

**Job to be done:** When my site needs to qualify for a new market, I want to see what must change beyond what we already meet, and where, so I can scope the project and protect what we have already built.

**Non-users:** inspectors and auditors (the output is advisory, not a sign-off); sites seeking a full QMS gap assessment.

---

## Solution Detail

| Priority | Capability |
|---|---|
| Must | Planner can state the standards the site meets today, pre-filled from the SMF and confirmed by them |
| Must | Path to a higher standard: changes for each target market beyond the held standards, with room or system |
| Must | Critical factors per authority |
| Must | One-line cross-compliance answer |
| Should | SMF extractor scoped to §1 and §4 |
| Should | Keep room to expand: strictest-of-all values, structural items first |
| Should | Minimal UI rework (after the features) |
| Won't | Chapters 2–3 and 5–9 checks; reading drawings; AI extraction |

**User flow:**
1. Step 1: upload the SMF.
2. Review the values, grouped by SMF section, and apply them.
3. Confirm "Standards the site meets today" and "Markets you want to meet".
4. Steps 2–3: fill the gaps.
5. Results: a cross-compliance line, then "Path to …" for each target market, then the critical factors, then "Keep room to expand".

---

## Technical Approach

**Feasibility: HIGH** for the results answers, which build on what the engine already computes. **MEDIUM** for the SMF reader, which is unproven on real files.

- `state.currentCompliance` holds a list of authority keys. It uses the same keys as `targetMarkets`. It is validated like `targetMarkets` and needs no DB migration.
- Upgrade path = the fixes whose failing markets include a target and exclude every held market. It is derived from the saved snapshot, so saved projects get it too.
- `engine.headroom()` takes the strictest bound across all authorities, using the existing private `strictestBound`. It is additive, so there is no `ENGINE_VERSION` bump.
- Retrofit tiers are a display-only map in `results-model.js`, kept out of `data/` so it doesn't make every saved project stale. The expert's CSV is the source.
- The SMF extractor uses the existing extractor slot (`intake-match.js`) and adds a new candidate kind, `held`.

| Risk | Likelihood | Mitigation |
|---|---|---|
| Real SMFs are stamped scans with no text | H | The OCR path already exists (40 pages). Tune on real files before claiming quality. |
| An SMF names authorities everywhere, giving false target-market candidates | H | When the file is an SMF, take held certificates from §1 only. |
| About 19 of 54 inputs are absent from a typical SMF | H | The planner PDF and typing values in by hand stay available. |

---

## Implementation Phases

| # | Phase | Owner | Status | Parallel | Depends | Merge gate |
|---|---|---|---|---|---|---|
| 1A | Engine text fixes, `headroom()`, analysis model (cross-compliance, critical factors, upgrade path, expansion) | agent (worktree) | complete (9877a48) | with 1B | - | `npm test` green; contract reported |
| 1B | `currentCompliance` state, step-1 "meets today", SMF extractor with `held` candidates, review grouped by section | agent (worktree) | complete (1c2ca8a) | with 1A | - | `npm test` green; existing intake tests unchanged |
| 1C | Expert sheet for retrofit tiers, suspect-value questions, this PRD | integrator | complete | - | - | files reviewed |
| 2A | Results sections and downloaded report for the four answers, plus the results-page design items; parity tests | agent (worktree) | complete | with 2B | 1A, 1B | `npm test`; a11y + projects e2e; export parity |
| 3 | Tune the SMF reader on real SMFs | integrator | blocked: needs the SMF folder | - | 1B | Success metrics measured on 3 files |
| 2B | Minimal UI rework and animations for every screen except results | agent (worktree) | complete | with 2A | 1B | `npm test`; a11y, sign-in, intake e2e at 390 and 1440 px |

**Parallelism:** 1A and 1B own separate files (1A: `engine.js`, `results-model.js`; 1B: `project-state.js`, `intake-*.js`, step 1 in `app.js`). They share only the `currentCompliance` contract. Phase 2 needs both. 2A owns the results files (`results-view.js`, `report-export.js`, `results.css`, `renderResults`); 2B owns `styles.css`, `intake-view.js`, `projects-view.js` and the rest of `app.js`.

---

## Decisions Log

| Decision | Choice | Alternatives | Rationale |
|---|---|---|---|
| Where "current standard" comes from | Read from the SMF, planner confirms | Planner picks only | Owner's choice |
| "Critical factors according to their …" | Per authority | Per dosage form, per room | Owner's choice |
| Basis for expansion advice | Data plus expert-confirmed retrofit tiers | Expert-written text; data only | Owner's choice |
| Higher-standard target | The planner's target markets | A new "target standard" field | No new input. Targets already mean "where I want to be". |
| Retrofit tiers location | `results-model.js` map, CSV for the expert | `data/` | Data files are content-hashed, so editing them would make every saved project stale |

## Research Summary

- An SMF is about 25–30 pages in 9 chapters plus 8 appendices. EU, PIC/S, WHO and NMPA share the format. India's Appendix-I has 12 headings, does not ask for HVAC numbers, and lists export countries instead of inspections. FDA has no SMF requirement.
- What an SMF can fill: dosage forms, current certificates, room grades (sterile), per-grade HVAC values (§4.1.1), water and utilities. What it usually leaves empty: room dimensions, lux, noise, most SHE values.
- Sources: EU SMF notes (health.ec.europa.eu, 2011), PIC/S PE 008-4, WHO TRS 961 Annex 14, India GSR 922(E), NMPA overseas inspection rules (Annex 4), PMDA foreign GMP inspection page.

*Generated: 2026-12-20 · Status: DRAFT, needs validation on real SMFs*
