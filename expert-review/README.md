# Expert review — tasks for the domain expert

Everything in this folder is work only the domain expert can do. Nothing here
needs programming. When these tasks are done, PRD milestone 1 ("trusted
benchmark engine") is complete.

| # | Task | File | Status |
|---|---|---|---|
| 1 | Confirm or correct the 49 **draft** mandatory/recommended labels | `provenance_review.csv` | pending |
| 2 | Label the 31 **unclassified** benchmarks as mandatory or recommended | `provenance_review.csv` | pending |
| 3 | Add a **citation** (document + clause, e.g. "EU GMP Annex 1 §4.12") for each benchmark | `provenance_review.csv` | pending |
| 4 | Write 2–3 **reference facilities** with the verdicts you expect | `reference-cases/` | pending |
| 5 | Confirm how hard each requirement is to **change after construction** | `retrofit_review.csv` | pending |
| 6 | Check 4 benchmark values that look wrong in real reports | below | pending |

## Tasks 1–3: the review sheet

Open `provenance_review.csv` in Excel or Google Sheets. One row = one benchmark
under one authority.

- Read-only columns (generated): `benchmark_id`, `authority`, `current_obligation`,
  `obligation_status` (`draft` = guessed from wording, `unclassified` = no guess),
  `draft_basis` (the wording behind the guess), `current_citation`, `citation_status`.
- **Fill these columns:**
  - `expert_obligation` — `mandatory` or `recommended`
  - `expert_citation` — the source document and clause
  - `reviewed_by` — your name
  - `reviewed_on` — date, `YYYY-MM-DD`

Leave a row's expert columns empty to keep it as it is. Save as CSV, then the
developer runs:

```bash
python3 scripts/build_provenance.py   # applies your edits to data/provenance.json
npm test                              # confirms nothing broke
```

Your edits are marked "expert confirmed" and survive every later re-run. In the
app, "(draft)" and "Citation pending expert review" disappear for every row you
complete.

Benchmark IDs: `THR-…` thresholds are in `data/thresholds.json`, `THR-B…` are
checklist items, `AREA-Z-…` are room minimum areas (room IDs in `data/rooms.json`).

## Task 4: reference facilities

See `reference-cases/README.md`. Each case is a facility you have assessed by
hand; the test suite fails if the engine disagrees with you. This is the last
open acceptance check for milestone 1.

## Task 5: how hard is each change after construction?

The results page will get a "Keep room to expand" section. It lists the values
that meet the planner's markets today but would block another market later, and
puts the hardest-to-change items first. The tiers in `retrofit_review.csv` are a
**proposal from desk research**, not a confirmed judgement:

- `structural`: walls, building or AHU sizing has to change
- `plant`: equipment or plant changes, no walls moved
- `operational`: a setpoint, procedure or monitoring change

For each row, put `structural`, `plant` or `operational` in `expert_tier` (leave
it empty to accept the proposal), and add your name and the date. Use `notes`
for "it depends" cases, e.g. HVAC-005 pressure differential is a setpoint change
if the fans have margin, but structural if it needs an extra cascade step.

## Task 6: values to check

These came up in real gap reports (Plant 1, Plant 2). Each one may be a data
error or may be correct; say which and the developer will fix the data.

| Benchmark | What the report said | Question |
|---|---|---|
| THR-025 Corridor / Buffer Zone Width | A 10.27 m corridor was flagged **Critical** because the industry range is 1.8–2.5 m | Should there be an upper limit at all, or only a minimum? |
| THR-026 Airlock Internal Dimension (smallest side) | Airlocks of 3.3–5.7 m flagged **Critical** (range 2–3 m) | Same: is the 3 m maximum real? |
| THR-024 Room Clear Height | 2.68 m flagged **Significant** against 2.7–6 m | Is 2.7 m a firm minimum, and is "Significant" the right severity? |
| Room Z-06 Raw Material Sampling Room / Booth | Designated **Grade A** (`grade_tag`), so a Grade C room is told to upgrade to Grade A | Typical grade in the data is "Grade C/D + LAF (Sterile: Grade A env.)". Should the designated grade depend on the dosage form? |
