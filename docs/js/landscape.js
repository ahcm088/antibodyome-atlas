// Disease x platform-family grid: where autoantibody data exists, counted the
// same way as the cohort finder (overlapping records collapsed). No DOM.
import { findCohorts, antibodyPlatforms, NO_FAMILY } from "./cohorts.js";

// Broad MONDO groupings for the "categories" view. A disease can sit under
// several (lupus is autoimmune and connective tissue), so rows overlap.
export const CATEGORIES = [
  "MONDO:0004992", // cancer
  "MONDO:0007179", // autoimmune disease
  "MONDO:0005550", // infectious disease
  "MONDO:0005071", // nervous system disorder
  "MONDO:0002025", // psychiatric disorder
  "MONDO:0005151", // endocrine system disorder
  "MONDO:0004335", // digestive system disorder
  "MONDO:0005087", // respiratory system disorder
  "MONDO:0002081", // musculoskeletal system disorder
  "MONDO:0003900", // connective tissue disorder
  "MONDO:0004995", // cardiovascular disorder
  "MONDO:0005240", // kidney disorder
  "MONDO:0005039", // reproductive system disorder
  "MONDO:0002051", // integumentary system disorder
  "MONDO:0005328", // eye disorder
  "MONDO:0018882", // vasculitis
];

// Rows: diseases as curated (the MONDO ids on condition groups) or broad categories.
export function landscapeRows(ctx, mode, top) {
  // Some groups are curated directly to a broad term ("autoimmune disease");
  // those rows belong to the categories view, not next to specific diseases.
  const ids = mode === "category"
    ? CATEGORIES.filter((id) => ctx.termRecords.has(id))
    : Object.keys(ctx.mondo.mapped).filter((id) => ctx.termRecords.has(id) && !CATEGORIES.includes(id));
  const rows = ids.map((id) => ({ id, label: ctx.mondo.labels[id] || id, records: ctx.termRecords.get(id).size }));
  if (mode !== "category") rows.sort((a, b) => b.records - a.records || a.label.localeCompare(b.label));
  return top ? rows.slice(0, top) : rows;
}

// Columns: antibody platform families, most-used first; custom arrays without
// a family share one column.
export function landscapeColumns(ctx) {
  const n = new Map();
  for (const d of ctx.datasets) {
    for (const fam of new Set(antibodyPlatforms(d, ctx).filter((p) => p.info).map((p) => p.info.family || NO_FAMILY))) {
      n.set(fam, (n.get(fam) || 0) + 1);
    }
  }
  return [...n.entries()]
    .sort((a, b) => (a[0] === NO_FAMILY) - (b[0] === NO_FAMILY) || b[1] - a[1])
    .map(([id, records]) => ({ id, records }));
}

// One cell per row x column: independent cases (as in the cohort finder,
// conservative overlap policy, any control) and the number of records.
export function landscape(ctx, { mode = "disease", top = 25 } = {}) {
  const rows = landscapeRows(ctx, mode, top);
  const cols = landscapeColumns(ctx);
  const cells = new Map();
  let max = { cases: 0, records: 0 };
  for (const r of rows) {
    for (const c of cols) {
      const res = findCohorts(ctx, { disease: r.id, family: c.id, controlType: "any", policy: "all" });
      const cell = { records: res.matched, cases: res.totals.cases, lowerBound: res.totals.unknownN };
      cells.set(`${r.id}|${c.id}`, cell);
      max = { cases: Math.max(max.cases, cell.cases), records: Math.max(max.records, cell.records) };
    }
  }
  return { rows, cols, cells, max };
}

// Log-scaled step (1..steps) for a positive value; 0 stays empty. Counts are
// heavily skewed, so a linear scale would leave most cells near-white.
export const STEPS = 5;

export function step(value, max, steps = STEPS) {
  if (!value || !max) return 0;
  // The epsilon keeps values on a step boundary in the lower step, as stepRanges assumes.
  return Math.max(1, Math.min(steps, Math.ceil((Math.log1p(value) / Math.log1p(max)) * steps - 1e-9)));
}

// Value range covered by each step, for the scale legend: [[lo, hi], ...].
export function stepRanges(max, steps = STEPS) {
  const out = [];
  let lo = 1;
  for (let k = 1; k <= steps; k++) {
    const hi = k === steps ? max : Math.min(max, Math.floor(Math.expm1((k / steps) * Math.log1p(max)) + 1e-9));
    out.push(hi >= lo ? [lo, hi] : null);
    if (hi >= lo) lo = hi + 1;
  }
  return out;
}
