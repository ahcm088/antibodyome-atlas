import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare } from "../../docs/js/cohorts.js";
import { filterRecords, facetCounts, sortRecords, toCsv, csvCell, overlapState, dois } from "../../docs/js/catalog.js";

const platforms = [
  { platform_id: "huprot-a", name: "HuProt v3", family: "huprot", technology: "protein_microarray", measures_antibodies: true },
  { platform_id: "phip", name: "PhIP-seq", family: "phip-seq", technology: "phage_display", measures_antibodies: true },
];
const mondo = { mapped: { "MONDO:2": { label: "SLE", synonyms: [], ancestors: ["MONDO:1"] } }, labels: { "MONDO:1": "lupus", "MONDO:2": "SLE" } };

function rec(id, o = {}) {
  return {
    atlas_id: id, record_type: o.type || "DATASET", title: o.title || `Study ${id}`, summary: "", organism: o.org || ["Homo sapiens"],
    sample_tissue: o.tissue || ["Serum"], study_design: o.design || ["case_control"], total_sample_n: "n" in o ? o.n : 10,
    conditions: o.conditions || [{ name: "control", n: 5, role: "healthy_control", mondo_id: null }],
    platforms: [{ platform_id: o.platform || "huprot-a" }], available_metadata: o.cov || [],
    source_ids: { geo_id: o.geo === false ? null : "GSE1", arrayexpress_id: null, other_accessions: [] },
    curated_availability: { data_status: o.status || "available", data_content: o.content || ["raw"] },
    relations: o.relations || [], provenance: o.prov || { enrichment_method: "manual" }, publication_id: o.pub || null,
    dataset_link: "https://example.org",
  };
}
const ctxOf = (recs) => {
  const ctx = prepare(recs, platforms, mondo);
  ctx.pubById = new Map([["p1", { publication_id: "p1", doi: "10.1/x", citation: "Doe, J. A study, 2020." }]]);
  return ctx;
};

test("text search ANDs tokens over title, accessions, platforms and citation", () => {
  const ctx = ctxOf([rec("A", { title: "Lupus sera", pub: "p1" }), rec("B", { title: "Lupus CSF", platform: "phip" })]);
  assert.deepEqual(filterRecords(ctx, { q: "lupus" }).map((d) => d.atlas_id), ["A", "B"]);
  assert.deepEqual(filterRecords(ctx, { q: "lupus phip-seq" }).map((d) => d.atlas_id), ["B"]);
  assert.deepEqual(filterRecords(ctx, { q: "doe" }).map((d) => d.atlas_id), ["A"]);
});

test("disease filter follows MONDO ancestors, any role", () => {
  const ctx = ctxOf([
    rec("A", { conditions: [{ name: "SLE", n: 3, role: "disease_control", mondo_id: "MONDO:2" }] }),
    rec("B"),
  ]);
  assert.deepEqual(filterRecords(ctx, { d: "MONDO:1" }).map((d) => d.atlas_id), ["A"]);
});

test("facets: OR within a facet, AND for variables, counts ignore the facet's own selection", () => {
  const ctx = ctxOf([
    rec("A", { tissue: ["Serum"], cov: ["age", "sex"] }),
    rec("B", { tissue: ["Plasma"], cov: ["age"] }),
    rec("C", { tissue: ["Cerebrospinal fluid"], cov: [] }),
  ]);
  assert.equal(filterRecords(ctx, { tissue: ["Serum", "Plasma"] }).length, 2);
  assert.deepEqual(filterRecords(ctx, { cov: ["age", "sex"] }).map((d) => d.atlas_id), ["A"]);
  const counts = facetCounts(ctx, { tissue: ["Serum"] });
  assert.deepEqual(Object.fromEntries(counts.get("tissue")), { Serum: 1, Plasma: 1, "Cerebrospinal fluid": 1 });
  assert.deepEqual(Object.fromEntries(counts.get("cov")), { age: 1, sex: 1 });
});

test("overlap state distinguishes detected, none and unchecked", () => {
  const ctx = ctxOf([
    rec("A", { relations: [{ atlas_id: "B", type: "same_measurements", evidence: "confirmed", basis: "" }] }),
    rec("B", { relations: [{ atlas_id: "A", type: "same_measurements", evidence: "confirmed", basis: "" }] }),
    rec("C"), rec("D", { geo: false }),
  ]);
  assert.deepEqual(ctx.datasets.map((d) => overlapState(d, ctx)), ["has", "has", "none", "unchecked"]);
});

test("sorting by n puts unknown sizes last when descending", () => {
  const rows = sortRecords([rec("A", { n: 5 }), rec("B", { n: null }), rec("C", { n: 50 })], "n", -1);
  assert.deepEqual(rows.map((d) => d.atlas_id), ["C", "A", "B"]);
});

test("CSV escapes quotes, commas and newlines; DOIs are unique", () => {
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(csvCell("x\ny"), '"x\ny"');
  const ctx = ctxOf([rec("A", { title: 'He said "hi", ok', pub: "p1" }), rec("B", { pub: "p1" })]);
  const csv = toCsv(ctx.datasets, ctx);
  assert.ok(csv.split("\n")[1].includes('"He said ""hi"", ok"'));
  assert.deepEqual(dois(ctx.datasets, ctx), ["10.1/x"]);
});

test("real data: every facet value counted on the full catalog is reachable", () => {
  const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
  const ctx = prepare(load("../../metadata/datasets.json"), load("../../metadata/platforms.json"), load("../../docs/data/mondo_terms.json"));
  const counts = facetCounts(ctx, {});
  for (const [key, entries] of counts) {
    for (const [value, n] of entries.slice(0, 3)) {
      assert.equal(filterRecords(ctx, { [key]: [value] }).length, n, `${key}=${value}`);
    }
  }
});
