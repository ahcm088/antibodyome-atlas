import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepareAntigens, resolveAntigen, antigenStatus, antigenSearch, antigenSuggestions, reportedFindings, norm } from "../../docs/js/antigens.js";
import { prepare, findCohorts } from "../../docs/js/cohorts.js";

// genes:      0 CALR, 1 GAD2, 2 RO60, 3 TOP1, 4 TRIM21
// GPL1 proteome {GAD2, RO60, TOP1, TRIM21}; GPL2 panel {RO60} plus printed
// names; GPL3 no table; GPL4 another analyte.
const raw = {
  generated: "2026-12-13",
  genes: ["CALR", "GAD2", "RO60", "TOP1", "TRIM21"],
  sets: [[2, 1, 1, 1], [3]],
  arrays: {
    GPL1: { title: "HuProt", kind: "proteome", features: 9, set: 0 },
    GPL2: { title: "Autoantigen panel", kind: "panel", features: 6, set: 1, labels: ["Ro52", "Scl-70, full-length", "SSA/Ro 52 kDa", "Lupus anticoagulant assay"] },
    GPL3: { title: "Sequencer", kind: "no_table", features: 0 },
    GPL4: { title: "Cytokine assay", kind: "other", features: 3, note: "cytokine assay" },
  },
  records: {
    A: { gse: "GSE1", arrays: ["GPL1"] },
    B: { gse: "GSE2", arrays: ["GPL2"] },
    C: { gse: "GSE3", arrays: ["GPL3"] },
    D: { gse: "GSE4", arrays: ["GPL1", "GPL3"] },
    E: { gse: "GSE5", arrays: ["GPL4"] },
    G: { gse: "GSE6", arrays: ["GPL2", "GPL4"] },
  },
  synonyms: { TRIM21: "RNF81|RO52|SSA1", CALR: "SSA|CC1QR", GAD2: "GAD65" },
  clinical: { SSA: ["TRIM21", "RO60"], "Scl-70": ["TOP1"], Ro52: ["TRIM21"] },
};
const ax = prepareAntigens(raw);
const status = (id, text) => antigenStatus(ax, id, resolveAntigen(ax, text));

test("antigens: gene sets decode from deltas", () => {
  assert.deepEqual([...ax.arrays.get("GPL1").genes].sort(), ["GAD2", "RO60", "TOP1", "TRIM21"]);
  assert.deepEqual([...ax.arrays.get("GPL2").genes], ["RO60"]);
  assert.equal(norm("Scl-70"), "scl70");
});

test("antigens: a symbol wins, then a clinical name, then an HGNC synonym", () => {
  assert.deepEqual(resolveAntigen(ax, "trim21").symbols, ["TRIM21"]);
  assert.equal(resolveAntigen(ax, "trim21").via, "symbol");
  // HGNC lists SSA under calreticulin; clinically it is Ro52/Ro60.
  const ssa = resolveAntigen(ax, "SSA");
  assert.equal(ssa.via, "clinical");
  assert.deepEqual(ssa.symbols, ["RO60", "TRIM21"]);
  assert.deepEqual(resolveAntigen(ax, "GAD65").symbols, ["GAD2"]);
  assert.equal(resolveAntigen(ax, "GAD65").via, "synonym");
  const free = resolveAntigen(ax, "dsDNA");
  assert.equal(free.via, "name");
  assert.deepEqual(free.symbols, []);
  assert.equal(resolveAntigen(ax, "  "), null);
});

test("antigens: gene, name, absent and unknown", () => {
  assert.equal(status("A", "TRIM21").status, "gene");
  const b = status("B", "TRIM21");
  assert.equal(b.status, "name");
  assert.deepEqual(b.hits[0].labels, ["Ro52", "SSA/Ro 52 kDa"]);
  assert.equal(status("B", "TOP1").status, "name", "Scl-70 is printed, not TOP1");
  assert.equal(status("B", "RO60").status, "gene");
  assert.equal(status("B", "GAD2").status, "absent");
  assert.equal(status("C", "TRIM21").status, "unknown");
  assert.equal(status("C", "TRIM21").reason, "no_table");
  assert.equal(status("D", "TRIM21").status, "gene", "a hit on one array is enough");
  assert.equal(status("D", "CALR").status, "unknown", "absent from one array, the other unreadable");
  assert.equal(status("D", "CALR").reason, "partial");
  assert.equal(status("E", "TRIM21").reason, "no_table", "an analyte assay is no antigen list");
  assert.equal(status("F", "TRIM21").reason, "not_geo");
  assert.equal(status("G", "GAD2").status, "absent", "the analyte assay is ignored, the panel is known");
});

test("antigens: printed names match whole words, not substrings", () => {
  // "assay" contains "ssa", but no word of it is SSA.
  const hits = status("B", "SSA").hits;
  assert.equal(hits[0].how, "gene", "RO60 is on the panel");
  const calr = antigenStatus(ax, "B", { symbols: ["CALR"], terms: ["ssa"] });
  assert.deepEqual(calr.hits[0].labels, ["SSA/Ro 52 kDa"]);
});

test("antigens: search counts and the arrays that carry it", () => {
  const res = antigenSearch(ax, ["A", "B", "C", "D", "F"].map((atlas_id) => ({ atlas_id })), resolveAntigen(ax, "TRIM21"));
  assert.deepEqual(res.counts, { gene: 2, name: 1, absent: 0, unknown: 2 });
  assert.deepEqual(res.arrays.map((a) => [a.array.gpl, a.how, a.records]), [["GPL1", "gene", 2], ["GPL2", "name", 1]]);
});

test("antigens: suggestions put exact symbols and clinical names first", () => {
  assert.equal(antigenSuggestions(ax, "tri")[0].value, "TRIM21");
  const ssa = antigenSuggestions(ax, "ssa");
  assert.equal(ssa[0].value, "SSA");
  assert.match(ssa[0].via, /RO60, TRIM21/);
  assert.equal(antigenSuggestions(ax, "s").length, 0);
});

test("cohort finder: the records filter keeps only allowed ids", () => {
  const mondo = { mapped: { "MONDO:2": { label: "SLE", synonyms: [], ancestors: [] } }, labels: { "MONDO:2": "SLE" } };
  const rec = (id) => ({ atlas_id: id, title: id, conditions: [{ name: "SLE", n: 10, role: "case", mondo_id: "MONDO:2" }], platforms: [], source_ids: { geo_id: "GSE1" }, relations: [] });
  const ctx = prepare([rec("A"), rec("B"), rec("C")], [], mondo);
  const res = findCohorts(ctx, { disease: "MONDO:2", records: new Set(["A", "C"]) });
  assert.deepEqual(res.rows.map((r) => r.d.atlas_id).sort(), ["A", "C"]);
  assert.equal(res.totals.cases, 20);
});

test("antigens: the shipped index matches the metadata and finds known autoantigens", () => {
  const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
  const real = prepareAntigens(load("../../docs/data/antigens.json"));
  const datasets = load("../../metadata/datasets.json");
  const geo = new Map(datasets.filter((d) => d.source_ids.geo_id).map((d) => [d.atlas_id, d.source_ids.geo_id]));
  assert.equal(real.records.size, geo.size);
  for (const [id, r] of real.records) {
    assert.equal(r.gse, geo.get(id), id);
    for (const g of r.arrays) assert.ok(real.arrays.has(g), `${id}: ${g}`);
  }
  assert.deepEqual(resolveAntigen(real, "Ro52").symbols, ["TRIM21"]);
  const huprot = [...real.arrays.values()].filter((a) => a.kind === "proteome" && /HuProt/i.test(a.title));
  assert.ok(huprot.length >= 2);
  for (const a of huprot) assert.ok(a.genes.size > 10000, a.gpl);
  // Deposited tables differ: two HuProt GPLs do not list TRIM21 at all.
  assert.ok(huprot.some((a) => a.genes.has("TRIM21")));
  const found = antigenSearch(real, datasets, resolveAntigen(real, "TRIM21"));
  assert.ok(found.counts.gene >= 10, `TRIM21 on ${found.counts.gene} records`);
});

const finding = (antigens, extra = {}) => ({
  antigens: antigens.map(([name, syms]) => ({ name, gene_symbols: syms })),
  comparison: "SLE vs controls", mondo_id: null, direction: "higher_in_cases", stage: "discovery", quote: "q", ...extra,
});
const reported = [
  { publication_id: "p1", source: "abstract", status: "findings", findings: [finding([["Ro52", ["TRIM21"]], ["La", ["SSB"]]])] },
  { publication_id: "p2", source: "abstract", status: "findings", findings: [finding([["dsDNA", []]]), finding([["GAD65", ["GAD2"]]], { stage: "validated" })] },
  { publication_id: "p3", source: "abstract", status: "none_named", findings: [] },
];

test("reported findings: matched by gene symbol, then by the name the source used", () => {
  const byGene = reportedFindings(reported, resolveAntigen(ax, "Ro52"));
  assert.deepEqual(byGene.map((r) => [r.publication_id, r.how, r.antigens.map((a) => a.name)]), [["p1", "gene", ["Ro52"]]]);
  const byName = reportedFindings(reported, resolveAntigen(ax, "dsDNA"));
  assert.deepEqual(byName.map((r) => [r.publication_id, r.how]), [["p2", "name"]]);
  const gad = reportedFindings(reported, resolveAntigen(ax, "GAD65"));
  assert.equal(gad[0].finding.stage, "validated");
  assert.deepEqual(reportedFindings(reported, resolveAntigen(ax, "TOP1")), []);
  assert.deepEqual(reportedFindings(null, resolveAntigen(ax, "Ro52")), []);
});

test("reported findings: the curated file names known autoantigens and only real publications", () => {
  const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
  const real = prepareAntigens(load("../../docs/data/antigens.json"));
  const rep = load("../../metadata/reported_antigens.json");
  const pubs = new Set(load("../../metadata/publications.json").map((p) => p.publication_id));
  for (const r of rep) assert.ok(pubs.has(r.publication_id), r.publication_id);
  const trim21 = reportedFindings(rep, resolveAntigen(real, "Ro52"));
  assert.ok(new Set(trim21.map((r) => r.publication_id)).size >= 3, "Ro52/TRIM21 reported by several papers");
  const snrpa = reportedFindings(rep, resolveAntigen(real, "SNRPA"));
  assert.ok(snrpa.some((r) => r.finding.mondo_id === "MONDO:0005100"), "anti-SNRPA in systemic sclerosis");
});
