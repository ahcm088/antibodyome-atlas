import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare, findCohorts, NO_FAMILY } from "../../docs/js/cohorts.js";
import { compareRecords } from "../../docs/js/compare.js";
import { landscape, landscapeColumns, step, stepRanges, STEPS, CATEGORIES } from "../../docs/js/landscape.js";

const platforms = [
  { platform_id: "huprot-a", name: "HuProt v3", family: "huprot", technology: "protein_microarray", measures_antibodies: true },
  { platform_id: "proto", name: "ProtoArray v5", family: "protoarray", technology: "protein_microarray", measures_antibodies: true },
  { platform_id: "custom", name: "Lab array", family: null, technology: "protein_microarray", measures_antibodies: true },
];
const mondo = { mapped: { "MONDO:2": { label: "SLE", synonyms: [], ancestors: ["MONDO:0007179"] } }, labels: { "MONDO:2": "SLE", "MONDO:0007179": "autoimmune disease" } };

function rec(id, o = {}) {
  return {
    atlas_id: id, record_type: "DATASET", title: id, organism: o.org || ["Homo sapiens"], sample_tissue: o.tissue || ["Serum"],
    study_design: ["case_control"], total_sample_n: 20, ig_type: o.ig || ["IgG"],
    conditions: [{ name: "SLE", n: o.cases ?? 10, role: "case", mondo_id: "MONDO:2" }, { name: "healthy", n: 10, role: "healthy_control", mondo_id: null }],
    platforms: [{ platform_id: o.platform || "huprot-a" }], available_metadata: o.cov || ["age", "sex"],
    source_ids: { geo_id: o.geo === false ? null : "GSE1" }, curated_availability: { data_status: o.status || "available", data_content: ["raw"] },
    relations: o.relations || [], provenance: { enrichment_method: "manual" },
  };
}
const rel = (atlas_id, type, evidence) => ({ atlas_id, type, evidence, basis: "" });

test("compare: differing fields are flagged, identical ones are not", () => {
  const ctx = prepare([rec("A"), rec("B", { tissue: ["Plasma"] })], platforms, mondo);
  const { fields } = compareRecords(ctx, ["A", "B"]);
  const by = Object.fromEntries(fields.map((f) => [f.label, f]));
  assert.equal(by["Sample type"].same, false);
  assert.equal(by["Organism"].same, true);
});

test("compare: confirmed overlap is a blocking check, probable a warning", () => {
  const ctx = prepare([
    rec("A", { relations: [rel("B", "same_measurements", "confirmed"), rel("C", "shared_samples", "probable")] }),
    rec("B", { relations: [rel("A", "same_measurements", "confirmed")] }),
    rec("C", { relations: [rel("A", "shared_samples", "probable")] }),
  ], platforms, mondo);
  const checks = compareRecords(ctx, ["A", "B", "C"]).checks;
  assert.equal(checks.filter((c) => c.level === "bad" && c.text.includes("same measurements")).length, 1);
  assert.equal(checks.filter((c) => c.level === "warn" && c.text.includes("shares specimens")).length, 1);
});

test("compare: platform, organism, variables and availability checks", () => {
  const ctx = prepare([
    rec("A", { cov: ["age", "sex"] }),
    rec("B", { platform: "proto", org: ["Mus musculus"], cov: ["age"], status: "upon_request", geo: false }),
  ], platforms, mondo);
  const texts = compareRecords(ctx, ["A", "B"]).checks.map((c) => `${c.level}: ${c.text}`);
  assert.ok(texts.some((t) => t.startsWith("bad: Different organisms")));
  assert.ok(texts.some((t) => t.startsWith("warn: Different platforms")));
  assert.ok(texts.some((t) => t.startsWith("ok: Variables available in every record: age")));
  assert.ok(texts.some((t) => t.startsWith("warn: Data not downloadable now for B")));
  assert.ok(texts.some((t) => t.includes("B is not in GEO")));
});

test("compare: the same custom array (no family) counts as a shared platform; different ones do not", () => {
  const same = prepare([rec("A", { platform: "custom" }), rec("B", { platform: "custom" })], platforms, mondo);
  assert.ok(compareRecords(same, ["A", "B"]).checks.some((c) => c.level === "ok" && c.text === "All records include Lab array."));
  const diff = prepare([rec("A", { platform: "custom" }), rec("B")], platforms, mondo);
  assert.ok(compareRecords(diff, ["A", "B"]).checks.some((c) => c.level === "warn" && c.text.startsWith("Different platforms (Lab array, HuProt v3)")));
});

test("custom arrays without a family filter as one column", () => {
  const ctx = prepare([rec("A", { platform: "custom" }), rec("B")], platforms, mondo);
  assert.deepEqual(findCohorts(ctx, { disease: "MONDO:2", family: NO_FAMILY }).rows.map((r) => r.d.atlas_id), ["A"]);
  assert.deepEqual(landscapeColumns(ctx).map((c) => c.id), ["huprot", NO_FAMILY]);
});

test("landscape cells match the cohort finder and collapse overlaps", () => {
  const ctx = prepare([
    rec("A", { cases: 30, relations: [rel("B", "same_measurements", "confirmed")] }),
    rec("B", { cases: 20, relations: [rel("A", "same_measurements", "confirmed")] }),
    rec("C", { cases: 5, platform: "proto" }),
  ], platforms, mondo);
  const grid = landscape(ctx, { mode: "disease" });
  assert.deepEqual(grid.cells.get("MONDO:2|huprot"), { records: 2, cases: 30, lowerBound: false });
  assert.equal(grid.cells.get("MONDO:2|protoarray").cases, 5);
  const cats = landscape(ctx, { mode: "category" });
  assert.deepEqual(cats.rows.map((r) => r.id), ["MONDO:0007179"]);
});

test("log step: 0 is empty, max is the darkest step, monotone in between", () => {
  assert.equal(step(0, 100), 0);
  assert.equal(step(100, 100), STEPS);
  const steps = [1, 3, 10, 30, 100].map((v) => step(v, 100));
  assert.deepEqual([...steps].sort((a, b) => a - b), steps);
  assert.ok(steps[0] >= 1);
});

test("legend ranges cover 1..max without gaps and agree with step()", () => {
  for (const max of [1, 7, 24, 1931]) {
    const ranges = stepRanges(max).filter(Boolean);
    assert.equal(ranges[0][0], 1);
    assert.equal(ranges[ranges.length - 1][1], max);
    for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i][0], ranges[i - 1][1] + 1);
    stepRanges(max).forEach((r, k) => { if (r) { assert.equal(step(r[0], max), k + 1); assert.equal(step(r[1], max), k + 1); } });
  }
});

test("real data: every category id exists in the frozen MONDO labels", () => {
  const m = JSON.parse(readFileSync(new URL("../../docs/data/mondo_terms.json", import.meta.url), "utf8"));
  for (const id of CATEGORIES) assert.ok(m.labels[id], id);
});
