// "Was this antigen on the array?" Reads docs/data/antigens.json, which
// scripts/build_antigen_index.py builds from GEO platform tables. No DOM here;
// the antigen page, the cohort finder and tests/site/ import the same code.

// Lowercase letters and digits only: "Scl-70" and "SCL70" are one key.
export const norm = (s) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const MAX_WINDOW = 4;

// Every run of 1..4 adjacent words of a printed label, joined: "Ro 52 kDa"
// gives "ro52" but "assay" never gives "ssa".
function labelKeys(label) {
  const words = label.normalize("NFKD").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const keys = new Set();
  for (let i = 0; i < words.length; i++) {
    let k = "";
    for (let j = i; j < Math.min(words.length, i + MAX_WINDOW); j++) keys.add((k += words[j]));
  }
  return keys;
}

export function prepareAntigens(raw) {
  const sets = raw.sets.map((deltas) => {
    const s = new Set();
    let i = -1;
    for (const d of deltas) s.add(raw.genes[(i += d)]);
    return s;
  });
  const arrays = new Map(Object.entries(raw.arrays).map(([gpl, a]) => [gpl, {
    gpl, title: a.title, kind: a.kind, features: a.features, note: a.note || null,
    genes: a.set != null ? sets[a.set] : new Set(),
    names: (a.labels || []).map((label) => ({ label, keys: labelKeys(label) })),
  }]));

  // Normalised name -> the genes it can mean, by how it names them.
  const lookup = new Map();
  const entry = (name) => {
    const k = norm(name);
    if (!lookup.has(k)) lookup.set(k, { key: k, display: name, symbol: null, clinical: new Set(), synonym: new Set() });
    return lookup.get(k);
  };
  for (const g of raw.genes) entry(g).symbol = g;
  for (const [g, joined] of Object.entries(raw.synonyms)) for (const name of joined.split("|")) entry(name).synonym.add(g);
  for (const [name, genes] of Object.entries(raw.clinical)) {
    const e = entry(name);
    e.display = name;
    for (const g of genes) e.clinical.add(g);
  }
  // Other names of a gene, searched in printed labels: only names that mean
  // this gene alone ("Ro52" for TRIM21, not "SSA", which is also Ro60).
  const namesOf = new Map();
  for (const e of lookup.values()) {
    const genes = e.symbol ? [] : [...(e.clinical.size ? e.clinical : e.synonym)];
    if (genes.length !== 1) continue;
    if (!namesOf.has(genes[0])) namesOf.set(genes[0], []);
    namesOf.get(genes[0]).push(e.display);
  }
  return { generated: raw.generated, genes: raw.genes, arrays, records: new Map(Object.entries(raw.records)), lookup, namesOf };
}

// The genes a query names, and the words to look for in printed labels.
// A current symbol wins, then a clinical name (curated: "SSA" is Ro52/Ro60),
// then HGNC synonyms (which list "SSA" under calreticulin).
export function resolveAntigen(ax, text) {
  const key = norm(text || "");
  if (!key) return null;
  const e = ax.lookup.get(key);
  let symbols = [];
  let via = "name";
  if (e && e.symbol) { symbols = [e.symbol]; via = "symbol"; }
  else if (e && e.clinical.size) { symbols = [...e.clinical].sort(); via = "clinical"; }
  else if (e && e.synonym.size) { symbols = [...e.synonym].sort(); via = "synonym"; }
  const terms = new Set([key]);
  for (const g of symbols) {
    terms.add(norm(g));
    for (const n of ax.namesOf.get(g) || []) terms.add(norm(n));
  }
  return { text: text.trim(), key, symbols, via, terms: [...terms].filter((t) => t.length >= 2) };
}

// gene: on the array by gene symbol or accession. name: only a printed label
// matches, so check it. absent: every array's content is known and the
// antigen is not on it. unknown: no platform table (not in GEO, or none
// deposited) for at least one array, and no hit on the others.
export function antigenStatus(ax, atlasId, q) {
  const rec = ax.records.get(atlasId);
  if (!rec) return { status: "unknown", reason: "not_geo", hits: [], arrays: [] };
  const arrays = rec.arrays.map((g) => ax.arrays.get(g)).filter((a) => a && a.kind !== "other");
  const hits = [];
  let unknown = 0;
  for (const a of arrays) {
    if (a.kind === "no_table" || a.kind === "peptides") { unknown++; continue; }
    const genes = q.symbols.filter((g) => a.genes.has(g));
    if (genes.length) { hits.push({ array: a, how: "gene", genes }); continue; }
    const labels = a.names.filter((n) => q.terms.some((t) => n.keys.has(t))).map((n) => n.label);
    if (labels.length) hits.push({ array: a, how: "name", labels });
  }
  let status = "unknown";
  if (hits.some((h) => h.how === "gene")) status = "gene";
  else if (hits.length) status = "name";
  else if (arrays.length && !unknown) status = "absent";
  const reason = status !== "unknown" ? null : !arrays.length || unknown === arrays.length ? "no_table" : "partial";
  return { status, reason, hits, arrays };
}

export const STATUS_ORDER = ["gene", "name", "absent", "unknown"];

// Status of each given record, plus the arrays that carry the antigen.
export function antigenSearch(ax, datasets, q) {
  const rows = datasets.map((d) => ({ d, ...antigenStatus(ax, d.atlas_id, q) }));
  const counts = Object.fromEntries(STATUS_ORDER.map((k) => [k, 0]));
  for (const r of rows) counts[r.status]++;
  const onArrays = new Map();
  for (const r of rows) {
    for (const h of r.hits) {
      const k = h.array.gpl;
      if (!onArrays.has(k)) onArrays.set(k, { array: h.array, how: h.how, genes: h.genes || [], labels: h.labels || [], records: 0 });
      onArrays.get(k).records++;
    }
  }
  const arrays = [...onArrays.values()].sort((a, b) => (a.how === b.how ? 0 : a.how === "gene" ? -1 : 1) || b.records - a.records);
  return { rows, counts, arrays };
}

// Findings of metadata/reported_antigens.json that name the antigen: by gene
// symbol, or by the name the source used ("dsDNA", "Ro52").
export function reportedFindings(reported, q) {
  const out = [];
  for (const p of reported || []) {
    for (const f of p.findings || []) {
      const genes = f.antigens.filter((a) => a.gene_symbols.some((g) => q.symbols.includes(g)));
      const named = genes.length ? [] : f.antigens.filter((a) => q.terms.some((t) => labelKeys(a.name).has(t)));
      if (genes.length || named.length) {
        out.push({ publication_id: p.publication_id, source: p.source, provenance: p.provenance, finding: f, antigens: genes.length ? genes : named, how: genes.length ? "gene" : "name" });
      }
    }
  }
  return out;
}

export function antigenSuggestions(ax, input, limit = 10) {
  const key = norm(input || "");
  if (key.length < 2) return [];
  const hits = [];
  for (const e of ax.lookup.values()) {
    if (!e.key.startsWith(key)) continue;
    const kind = e.symbol ? 0 : e.clinical.size ? 1 : 2;
    hits.push({ e, rank: (e.key === key ? 0 : 3) + kind, len: e.key.length });
  }
  hits.sort((a, b) => a.rank - b.rank || a.len - b.len || a.e.display.localeCompare(b.e.display));
  return hits.slice(0, limit).map(({ e }) => {
    const genes = e.symbol ? [e.symbol] : [...(e.clinical.size ? e.clinical : e.synonym)].sort();
    const arrays = [...ax.arrays.values()].filter((a) => genes.some((g) => a.genes.has(g))).length;
    return {
      value: e.symbol || e.display,
      label: e.symbol || e.display,
      via: e.symbol ? null : `${genes.join(", ")}${e.clinical.size ? "" : ", HGNC synonym"}`,
      arrays,
    };
  });
}
