import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare, findCohorts, diseaseSuggestions, evaluate, groupMatcher } from "../../docs/js/cohorts.js";

const platforms = [
  { platform_id: "huprot-a", family: "huprot", technology: "protein_microarray", measures_antibodies: true },
  { platform_id: "proto-a", family: "protoarray", technology: "protein_microarray", measures_antibodies: true },
  { platform_id: "rnaseq", family: null, technology: "sequencing", measures_antibodies: false },
];
const mondo = {
  mapped: {
    "MONDO:2": { label: "systemic lupus erythematosus", synonyms: ["SLE"], ancestors: ["MONDO:1"] },
    "MONDO:3": { label: "cutaneous lupus", synonyms: [], ancestors: ["MONDO:1"] },
  },
  labels: { "MONDO:1": "lupus erythematosus", "MONDO:2": "systemic lupus erythematosus", "MONDO:3": "cutaneous lupus" },
};

function rec(id, { cases = 0, healthy = 0, other = 0, mondoId = "MONDO:2", relations = [], platform = "huprot-a", geo = true, tissue = ["Serum"] } = {}) {
  const conditions = [{ name: "SLE", n: cases, role: "case", mondo_id: mondoId }];
  if (healthy) conditions.push({ name: "healthy", n: healthy, role: "healthy_control", mondo_id: null });
  if (other) conditions.push({ name: "RA", n: other, role: "disease_control", mondo_id: null });
  return {
    atlas_id: id, organism: ["Homo sapiens"], sample_tissue: tissue, conditions, relations,
    platforms: [{ platform_id: platform }], available_metadata: ["age", "sex"],
    source_ids: { geo_id: geo ? "GSE1" : null }, curated_availability: { data_status: "available", data_content: ["raw"] },
    provenance: { enrichment_method: "manual" },
  };
}
const rel = (atlas_id, type, evidence) => ({ atlas_id, type, evidence, basis: "test" });

test("subtypes match through MONDO ancestors", () => {
  const ctx = prepare([rec("A", { cases: 10 }), rec("B", { cases: 5, mondoId: "MONDO:3" })], platforms, mondo);
  const res = findCohorts(ctx, { disease: "MONDO:1" });
  assert.equal(res.matched, 2);
  assert.equal(res.totals.cases, 15);
  assert.equal(findCohorts(ctx, { disease: "MONDO:2" }).matched, 1);
});

test("confirmed overlap keeps only the heavier record", () => {
  const ctx = prepare([
    rec("A", { cases: 50, healthy: 50, relations: [rel("B", "same_measurements", "confirmed")] }),
    rec("B", { cases: 40, healthy: 60, relations: [rel("A", "same_measurements", "confirmed")] }),
    rec("C", { cases: 20, healthy: 20 }),
  ], platforms, mondo);
  const res = findCohorts(ctx, { disease: "MONDO:2", controlType: "healthy" });
  assert.deepEqual(res.rows.filter((r) => r.selected).map((r) => r.d.atlas_id).sort(), ["A", "C"]);
  assert.equal(res.totals.cases, 70);
  assert.equal(res.blocks, 2);
  assert.deepEqual(res.rows.find((r) => r.d.atlas_id === "B").excludedBy.map((x) => x.atlas_id), ["A"]);
});

test("probable overlap collapses only under the conservative policy", () => {
  const ctx = prepare([
    rec("A", { cases: 30, relations: [rel("B", "shared_samples", "probable")] }),
    rec("B", { cases: 20, relations: [rel("A", "shared_samples", "probable")] }),
  ], platforms, mondo);
  const all = findCohorts(ctx, { disease: "MONDO:2", policy: "all" });
  const confirmed = findCohorts(ctx, { disease: "MONDO:2", policy: "confirmed" });
  assert.equal(all.totals.cases, 30);
  assert.equal(confirmed.totals.cases, 50);
  assert.equal(all.alt.cases, 50);
  assert.ok(confirmed.rows.every((r) => r.warnings.some((w) => w.key === "probable")));
});

test("sibling subseries are a probable overlap", () => {
  const ctx = prepare([
    rec("P", { cases: 0, relations: [rel("A", "superseries_of", "confirmed"), rel("B", "superseries_of", "confirmed")] }),
    rec("A", { cases: 30, relations: [rel("P", "subseries_of", "confirmed")] }),
    rec("B", { cases: 30, relations: [rel("P", "subseries_of", "confirmed")] }),
  ], platforms, mondo);
  assert.equal(findCohorts(ctx, { disease: "MONDO:2", policy: "all" }).totals.cases, 30);
  assert.equal(findCohorts(ctx, { disease: "MONDO:2", policy: "confirmed" }).totals.cases, 60);
});

test("on a tie, the record studying the disease beats one using it as a disease control", () => {
  const a = rec("A", { cases: 54, relations: [rel("B", "same_measurements", "confirmed")] });
  a.conditions[0].role = "disease_control";
  const ctx = prepare([a, rec("B", { cases: 54, relations: [rel("A", "same_measurements", "confirmed")] })], platforms, mondo);
  assert.deepEqual(findCohorts(ctx, { disease: "MONDO:2" }).rows.filter((r) => r.selected).map((r) => r.d.atlas_id), ["B"]);
});

test("the optimizer prefers two compatible records over one heavier hub", () => {
  // B overlaps A and C; A + C (60) beat B (45).
  const ctx = prepare([
    rec("A", { cases: 30, relations: [rel("B", "superseries_of", "confirmed")] }),
    rec("B", { cases: 45, relations: [rel("A", "subseries_of", "confirmed"), rel("C", "subseries_of", "confirmed")] }),
    rec("C", { cases: 30, relations: [rel("B", "superseries_of", "confirmed")] }),
  ], platforms, mondo);
  assert.equal(findCohorts(ctx, { disease: "MONDO:2" }).totals.cases, 60);
});

test("manual include of an overlapping record is reported as a conflict", () => {
  const ctx = prepare([
    rec("A", { cases: 50, relations: [rel("B", "same_measurements", "confirmed")] }),
    rec("B", { cases: 40, relations: [rel("A", "same_measurements", "confirmed")] }),
  ], platforms, mondo);
  const res = findCohorts(ctx, { disease: "MONDO:2", include: ["B"] });
  assert.equal(res.totals.conflicts, 1);
  assert.equal(findCohorts(ctx, { disease: "MONDO:2", exclude: ["A"] }).totals.cases, 0);
});

test("filters: platform family, tissue, minimum controls", () => {
  const ctx = prepare([
    rec("A", { cases: 10, healthy: 10 }),
    rec("B", { cases: 10, other: 30, platform: "proto-a", tissue: ["Plasma"] }),
  ], platforms, mondo);
  assert.equal(findCohorts(ctx, { disease: "MONDO:2", family: "protoarray" }).matched, 1);
  assert.equal(findCohorts(ctx, { disease: "MONDO:2", tissues: ["Serum"] }).matched, 1);
  assert.equal(findCohorts(ctx, { disease: "MONDO:2", controlType: "other", minControls: 1 }).matched, 1);
});

test("text queries match unmapped condition names; suggestions find synonyms", () => {
  const ctx = prepare([rec("A", { cases: 10, mondoId: null })], platforms, mondo);
  assert.equal(evaluate(ctx.datasets[0], groupMatcher("text:sle", ctx)).caseN, 10);
  const ctx2 = prepare([rec("A", { cases: 10 })], platforms, mondo);
  assert.equal(diseaseSuggestions("SLE", ctx2)[0].query, "MONDO:2");
});

test("real data: AAB-000042..046 reuse the same scans and are never selected together", () => {
  const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
  const ctx = prepare(load("../../metadata/datasets.json"), load("../../metadata/platforms.json"), load("../../docs/data/mondo_terms.json"));
  const res = findCohorts(ctx, { disease: "text:", policy: "confirmed" });
  assert.equal(res.matched, 0);
  const ad = findCohorts(ctx, { disease: "MONDO:0004975", policy: "confirmed" });
  const chosen = ad.rows.filter((r) => r.selected).map((r) => r.d.atlas_id);
  for (const r of ad.rows) for (const c of r.conflicts) assert.fail(`${r.d.atlas_id} conflicts with ${c.atlas_id}`);
  assert.ok(chosen.filter((id) => ["AAB-000042", "AAB-000043", "AAB-000044", "AAB-000045", "AAB-000046"].includes(id)).length <= 1);
});
