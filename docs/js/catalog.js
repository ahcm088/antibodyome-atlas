// Catalog search: free text, disease (MONDO), and faceted filters whose counts
// update with every other active filter. No DOM; tests in tests/site/.
import { groupMatcher, antibodyPlatforms, relationsOf } from "./cohorts.js";

const STATUS_NAME = { available: "Available", upon_request: "Upon request", unavailable: "Not available", unknown: "Unknown" };
const OVERLAP_NAME = { has: "Overlaps other records", none: "No overlap detected", unchecked: "Not checked (not in GEO)" };
const CURATION_NAME = { reviewed: "Human-reviewed", manual: "Curated manually", llm: "LLM-assisted, not reviewed" };
const words = (v) => v.replace(/_/g, " ");

export function overlapState(d, ctx) {
  if (relationsOf(d.atlas_id, ctx).length) return "has";
  return (d.source_ids || {}).geo_id ? "none" : "unchecked";
}

export function curationState(d) {
  const p = d.provenance || {};
  if (p.reviewed_by) return "reviewed";
  return p.enrichment_method === "llm_assisted" ? "llm" : "manual";
}

// `all: true` means a record must have every selected value (variables);
// other facets match any selected value.
export const FACETS = [
  { key: "org", label: "Organism", values: (d) => d.organism || [] },
  { key: "type", label: "Record type", values: (d) => [d.record_type], name: (v) => (v === "DATASET" ? "Dataset" : "Paper") },
  { key: "status", label: "Data availability", values: (d) => [(d.curated_availability || {}).data_status || "unknown"], name: (v) => STATUS_NAME[v] || v },
  { key: "content", label: "Data deposited", values: (d) => (d.curated_availability || {}).data_content || [], name: words },
  { key: "tissue", label: "Sample type", values: (d) => d.sample_tissue || [] },
  { key: "design", label: "Study design", values: (d) => d.study_design || [], name: words },
  { key: "fam", label: "Platform family", values: (d, ctx) => antibodyPlatforms(d, ctx).map((p) => p.info && p.info.family).filter(Boolean), name: (v, ctx) => (ctx.familyLabel && ctx.familyLabel.get(v)) || v },
  { key: "tech", label: "Technology", values: (d, ctx) => antibodyPlatforms(d, ctx).map((p) => p.info && p.info.technology).filter(Boolean), name: words },
  { key: "ig", label: "Isotype", values: (d) => d.ig_type || [] },
  { key: "cov", label: "Variables available", values: (d) => d.available_metadata || [], all: true },
  { key: "overlap", label: "Overlap", values: (d, ctx) => [overlapState(d, ctx)], name: (v) => OVERLAP_NAME[v] },
  { key: "cur", label: "Curation", values: (d) => [curationState(d)], name: (v) => CURATION_NAME[v] },
];

function haystack(d, ctx) {
  if (!ctx.haystacks) ctx.haystacks = new Map();
  let h = ctx.haystacks.get(d.atlas_id);
  if (h) return h;
  const pub = d.publication_id && ctx.pubById ? ctx.pubById.get(d.publication_id) : null;
  const ids = d.source_ids || {};
  h = [
    d.atlas_id, d.title, d.summary,
    ...(d.conditions || []).flatMap((c) => [c.name, c.source_collection]),
    ids.geo_id, ids.arrayexpress_id, ...(ids.other_accessions || []),
    ...antibodyPlatforms(d, ctx).map((p) => (p.info ? p.info.name : p.platform_id)),
    ...(d.country || []),
    pub && pub.doi, pub && pub.citation,
  ].filter(Boolean).join(" ").toLowerCase();
  ctx.haystacks.set(d.atlas_id, h);
  return h;
}

function facetMatch(d, facet, selected, ctx) {
  if (!selected || !selected.length) return true;
  const vals = new Set(facet.values(d, ctx));
  return facet.all ? selected.every((v) => vals.has(v)) : selected.some((v) => vals.has(v));
}

// s: { q, d, [facet keys]: string[] }. skip leaves one facet out (for its counts).
export function filterRecords(ctx, s, skip = null) {
  const tokens = (s.q || "").toLowerCase().split(/\s+/).filter(Boolean);
  const match = s.d ? groupMatcher(s.d, ctx) : null;
  return ctx.datasets.filter((d) => {
    if (match && !(d.conditions || []).some(match)) return false;
    if (tokens.length) {
      const h = haystack(d, ctx);
      if (!tokens.every((t) => h.includes(t))) return false;
    }
    return FACETS.every((f) => f.key === skip || facetMatch(d, f, s[f.key], ctx));
  });
}

export function facetCounts(ctx, s) {
  const out = new Map();
  for (const f of FACETS) {
    const counts = new Map();
    for (const d of filterRecords(ctx, s, f.key)) {
      for (const v of new Set(f.values(d, ctx))) counts.set(v, (counts.get(v) || 0) + 1);
    }
    for (const v of s[f.key] || []) if (!counts.has(v)) counts.set(v, 0);
    out.set(f.key, [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))));
  }
  return out;
}

export function sortRecords(rows, key, dir) {
  const val = (d) => {
    if (key === "n") return d.total_sample_n ?? -1;
    if (key === "organism") return (d.organism || []).join(", ");
    return d[key] || "";
  };
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
}

export function csvCell(v) {
  const t = v == null ? "" : String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function toCsv(rows, ctx) {
  const header = ["atlas_id", "record_type", "title", "organism", "total_sample_n", "conditions", "sample_type", "study_design",
    "platforms", "variables", "data_status", "data_deposited", "geo_id", "arrayexpress_id", "link", "doi", "citation", "overlaps"];
  const lines = [header.join(",")];
  for (const d of rows) {
    const pub = d.publication_id && ctx.pubById ? ctx.pubById.get(d.publication_id) : null;
    const avail = d.curated_availability || {};
    const ids = d.source_ids || {};
    lines.push([
      d.atlas_id, d.record_type, d.title, (d.organism || []).join("; "), d.total_sample_n,
      (d.conditions || []).map((c) => `${c.name} (n=${c.n ?? "?"}, ${c.role || "role?"})`).join("; "),
      (d.sample_tissue || []).join("; "), (d.study_design || []).join("; "),
      antibodyPlatforms(d, ctx).map((p) => (p.info ? p.info.name : p.platform_id)).join("; "),
      (d.available_metadata || []).join("; "), avail.data_status, (avail.data_content || []).join("; "),
      ids.geo_id, ids.arrayexpress_id, d.dataset_link, pub && pub.doi, pub && pub.citation,
      relationsOf(d.atlas_id, ctx).map((r) => `${r.atlas_id} (${r.type}, ${r.evidence})`).join("; "),
    ].map(csvCell).join(","));
  }
  return lines.join("\n");
}

export function dois(rows, ctx) {
  const out = [];
  for (const d of rows) {
    const pub = d.publication_id && ctx.pubById ? ctx.pubById.get(d.publication_id) : null;
    if (pub && pub.doi && !out.includes(pub.doi)) out.push(pub.doi);
  }
  return out;
}
