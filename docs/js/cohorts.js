// Cohort finder logic: which records profile a disease, how many cases and
// controls each contributes, and which combination of records is independent.
// No DOM here; the page (cohorts-app.js) and tests/site/ import the same code.

const CASE_ROLES = new Set(["case", "disease_control", null]);
const BRUTE_FORCE_MAX = 20;
// Family filter value for custom arrays that belong to no platform family.
export const NO_FAMILY = "__none__";

export function prepare(datasets, platforms, mondo) {
  const platformById = new Map(platforms.map((p) => [p.platform_id, p]));
  const byId = new Map(datasets.map((d) => [d.atlas_id, d]));
  mondo = mondo || { mapped: {}, labels: {} };

  // MONDO term -> records with a group under it (the term itself or a subtype).
  const termRecords = new Map();
  for (const d of datasets) {
    for (const c of d.conditions || []) {
      if (!c.mondo_id) continue;
      const ancestors = (mondo.mapped[c.mondo_id] || {}).ancestors || [];
      for (const t of [c.mondo_id, ...ancestors]) {
        if (!termRecords.has(t)) termRecords.set(t, new Set());
        termRecords.get(t).add(d.atlas_id);
      }
    }
  }
  // Subseries of one superseries are often the same specimens on another
  // array or isotype (AAB-000003/004: the same 425 sera for IgM and IgG), so
  // siblings count as a probable overlap unless a recorded relation says more.
  const siblings = new Map();
  for (const d of datasets) {
    const kids = (d.relations || []).filter((r) => r.type === "superseries_of").map((r) => r.atlas_id);
    for (const a of kids) {
      for (const b of kids) {
        if (a === b) continue;
        if (!siblings.has(a)) siblings.set(a, []);
        siblings.get(a).push({ atlas_id: b, type: "sibling_subseries", evidence: "probable", basis: `both subseries of ${d.atlas_id}` });
      }
    }
  }
  return { datasets, byId, platformById, mondo, termRecords, siblings };
}

export function relationsOf(id, ctx) {
  const recorded = ctx.byId.get(id).relations || [];
  const known = new Set(recorded.map((r) => r.atlas_id));
  return [...recorded, ...(ctx.siblings.get(id) || []).filter((r) => !known.has(r.atlas_id))];
}

// A disease query is "MONDO:0007915" (the term and its subtypes) or
// "text:lupus" (condition names containing the text, mapped or not).
export function groupMatcher(query, ctx) {
  if (!query) return () => false;
  if (query.startsWith("MONDO:")) {
    return (c) => {
      if (!c.mondo_id) return false;
      if (c.mondo_id === query) return true;
      return ((ctx.mondo.mapped[c.mondo_id] || {}).ancestors || []).includes(query);
    };
  }
  const text = query.replace(/^text:/, "").trim().toLowerCase();
  return (c) => text.length > 0 && c.name.toLowerCase().includes(text);
}

export function queryLabel(query, ctx) {
  if (!query) return "";
  if (query.startsWith("MONDO:")) return ctx.mondo.labels[query] || query;
  return `"${query.replace(/^text:/, "")}" in condition name`;
}

export function diseaseSuggestions(input, ctx, limit = 12) {
  const q = input.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits = [];
  for (const [id, records] of ctx.termRecords) {
    const label = ctx.mondo.labels[id] || id;
    const synonyms = (ctx.mondo.mapped[id] || {}).synonyms || [];
    let rank = null;
    let via = null;
    const l = label.toLowerCase();
    if (l === q) rank = 0;
    else if (l.startsWith(q)) rank = 1;
    else if (l.includes(q)) rank = 2;
    else {
      const s = synonyms.find((x) => x.toLowerCase().includes(q));
      if (s) { rank = s.toLowerCase() === q ? 0 : 3; via = s; }
    }
    if (rank !== null) hits.push({ query: id, label, via, records: records.size, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || b.records - a.records || a.label.localeCompare(b.label));
  const out = hits.slice(0, limit);
  const match = groupMatcher("text:" + q, ctx);
  const textRecords = ctx.datasets.filter((d) => (d.conditions || []).some(match)).length;
  if (textRecords) out.push({ query: "text:" + input.trim(), label: queryLabel("text:" + input.trim(), ctx), via: null, records: textRecords, rank: 9 });
  return out;
}

// Splits a record's groups into cases (matching the query), healthy controls
// and other-disease groups usable as disease controls.
export function evaluate(d, match) {
  const ev = { cases: [], healthy: [], other: [], unknownN: false, caseN: 0, healthyN: 0, otherN: 0 };
  for (const c of d.conditions || []) {
    if (match(c) && CASE_ROLES.has(c.role ?? null)) ev.cases.push(c);
    else if (c.role === "healthy_control") ev.healthy.push(c);
    else if (c.role === "case" || c.role === "disease_control") ev.other.push(c);
    else continue;
    if (c.n == null) ev.unknownN = true;
  }
  const sum = (gs) => gs.reduce((s, c) => s + (c.n || 0), 0);
  ev.caseN = sum(ev.cases);
  ev.healthyN = sum(ev.healthy);
  ev.otherN = sum(ev.other);
  return ev;
}

export function controlN(ev, controlType) {
  if (controlType === "healthy") return ev.healthyN;
  if (controlType === "other") return ev.otherN;
  return ev.healthyN + ev.otherN;
}

export function antibodyPlatforms(d, ctx) {
  return (d.platforms || [])
    .map((p) => ({ ...p, info: ctx.platformById.get(p.platform_id) }))
    .filter((p) => !p.info || p.info.measures_antibodies !== false);
}

export function passes(d, ev, f, ctx) {
  if (!ev.cases.length) return false;
  if (f.records && !f.records.has(d.atlas_id)) return false;
  if (f.organism && !(d.organism || []).includes(f.organism)) return false;
  if (f.tissues && f.tissues.length && !(d.sample_tissue || []).some((t) => f.tissues.includes(t))) return false;
  const plats = antibodyPlatforms(d, ctx);
  if (f.family && !plats.some((p) => p.info && (p.info.family || NO_FAMILY) === f.family)) return false;
  if (f.technology && !plats.some((p) => p.info && p.info.technology === f.technology)) return false;
  const avail = d.curated_availability || {};
  if (f.available && avail.data_status !== "available") return false;
  if (f.raw && !(avail.data_content || []).includes("raw")) return false;
  if (f.covariates && f.covariates.some((v) => !(d.available_metadata || []).includes(v))) return false;
  if (f.minCases && ev.caseN < f.minCases) return false;
  if (f.minControls && controlN(ev, f.controlType) < f.minControls) return false;
  return true;
}

// Relations between the given records. policy "confirmed" ignores probable
// overlaps; "all" treats every recorded relation as shared specimens.
export function overlapGraph(ids, ctx, policy) {
  const set = new Set(ids);
  const adj = new Map(ids.map((id) => [id, new Map()]));
  for (const id of ids) {
    for (const r of relationsOf(id, ctx)) {
      if (!set.has(r.atlas_id)) continue;
      if (policy === "confirmed" && r.evidence !== "confirmed") continue;
      adj.get(id).set(r.atlas_id, r);
    }
  }
  return adj;
}

export function components(adj) {
  const seen = new Set();
  const out = [];
  for (const id of adj.keys()) {
    if (seen.has(id)) continue;
    const comp = [];
    const stack = [id];
    seen.add(id);
    while (stack.length) {
      const cur = stack.pop();
      comp.push(cur);
      for (const nb of adj.get(cur).keys()) {
        if (!seen.has(nb)) { seen.add(nb); stack.push(nb); }
      }
    }
    out.push(comp.sort());
  }
  return out;
}

// Heaviest set of records in one block with no overlap between them. Blocks
// are small (a handful of GEO series), so every subset is tried; a greedy
// pass covers anything larger.
export function bestSubset(comp, adj, weight) {
  if (comp.length === 1) return new Set(comp);
  if (comp.length > BRUTE_FORCE_MAX) {
    const chosen = new Set();
    for (const id of [...comp].sort((a, b) => weight(b) - weight(a))) {
      if (![...chosen].some((c) => adj.get(id).has(c))) chosen.add(id);
    }
    return chosen;
  }
  const idx = new Map(comp.map((id, i) => [id, i]));
  const nbMask = comp.map((id) => [...adj.get(id).keys()].reduce((m, nb) => (idx.has(nb) ? m | (1 << idx.get(nb)) : m), 0));
  const w = comp.map(weight);
  let best = 0;
  let bestW = -1;
  for (let mask = 1; mask < 1 << comp.length; mask++) {
    let ok = true;
    let total = 0;
    for (let i = 0; i < comp.length && ok; i++) {
      if (!(mask & (1 << i))) continue;
      if (nbMask[i] & mask) ok = false;
      total += w[i];
    }
    if (ok && total > bestW) { bestW = total; best = mask; }
  }
  return new Set(comp.filter((_, i) => best & (1 << i)));
}

function select(rows, ctx, policy, controlType) {
  const ids = rows.map((r) => r.d.atlas_id);
  const adj = overlapGraph(ids, ctx, policy);
  const byId = new Map(rows.map((r) => [r.d.atlas_id, r]));
  // Cases first, controls break ties, then records whose study is about this
  // disease (not using it as a disease-control arm).
  const weight = (id) => {
    const ev = byId.get(id).ev;
    const primary = ev.cases.every((c) => c.role !== "disease_control") ? 1 : 0;
    return (ev.caseN * 100000 + controlN(ev, controlType)) * 2 + primary;
  };
  const comps = components(adj);
  const selected = new Set();
  for (const comp of comps) for (const id of bestSubset(comp, adj, weight)) selected.add(id);
  return { adj, comps, selected };
}

function totals(rows, selected, controlType) {
  const sel = rows.filter((r) => selected.has(r.d.atlas_id));
  return {
    records: sel.length,
    cases: sel.reduce((s, r) => s + r.ev.caseN, 0),
    controls: sel.reduce((s, r) => s + controlN(r.ev, controlType), 0),
    unknownN: sel.some((r) => r.ev.unknownN),
  };
}

function warnings(d, ev, f, ctx, adj, selected) {
  const out = [];
  if (ev.cases.some((c) => c.role === "disease_control")) out.push({ key: "role", text: "Cases were the disease-control arm of this study" });
  if (ev.unknownN) out.push({ key: "n", text: "Some group sizes not reported; totals are a lower bound" });
  if ((d.sample_tissue || []).includes("Serum or plasma (unspecified)")) out.push({ key: "tissue", text: "Serum vs plasma not specified by the source" });
  if (!(d.source_ids || {}).geo_id) out.push({ key: "unchecked", text: "Not in GEO: overlap with other records was not checked" });
  const probable = relationsOf(d.atlas_id, ctx).filter((r) => r.evidence !== "confirmed" && selected.has(r.atlas_id) && !adj.get(d.atlas_id).has(r.atlas_id));
  if (probable.length && selected.has(d.atlas_id)) out.push({ key: "probable", text: "Probably shares specimens with " + probable.map((r) => r.atlas_id).join(", ") });
  if (f.family || f.technology) {
    const plats = antibodyPlatforms(d, ctx);
    const on = plats.filter((p) => p.info && (!f.family || (p.info.family || NO_FAMILY) === f.family) && (!f.technology || p.info.technology === f.technology));
    if (plats.length > on.length) {
      const n = on.every((p) => p.n_samples != null) ? on.reduce((s, p) => s + p.n_samples, 0) : null;
      out.push({ key: "split", text: n != null ? `Only ${n} of ${d.total_sample_n ?? "?"} samples on the chosen platform` : "Samples split across platforms; share on the chosen one unknown" });
    }
  }
  const p = d.provenance || {};
  if (p.enrichment_method === "llm_assisted" && !p.reviewed_by) out.push({ key: "review", text: "LLM-assisted curation, not yet human-reviewed" });
  return out;
}

// f: { disease, controlType, tissues, family, technology, available, raw,
//      covariates, minCases, minControls, policy, include, exclude, records }
// records, when set, is the only atlas_ids allowed (e.g. those whose array
// carried an antigen).
export function findCohorts(ctx, f) {
  const match = groupMatcher(f.disease, ctx);
  const controlType = f.controlType || "any";
  const rows = [];
  for (const d of ctx.datasets) {
    const ev = evaluate(d, match);
    if (passes(d, ev, f, ctx)) rows.push({ d, ev });
  }
  const policy = f.policy || "all";
  const auto = select(rows, ctx, policy, controlType);
  const alt = select(rows, ctx, policy === "all" ? "confirmed" : "all", controlType);

  const include = new Set(f.include || []);
  const exclude = new Set(f.exclude || []);
  const selected = new Set([...auto.selected, ...include].filter((id) => !exclude.has(id) && rows.some((r) => r.d.atlas_id === id)));

  const blockOf = new Map();
  auto.comps.forEach((comp, i) => comp.forEach((id) => blockOf.set(id, i)));
  for (const r of rows) {
    const id = r.d.atlas_id;
    r.controlN = controlN(r.ev, controlType);
    r.selected = selected.has(id);
    r.auto = auto.selected.has(id);
    r.block = blockOf.get(id);
    r.blockSize = auto.comps[r.block].length;
    r.overlaps = [...auto.adj.get(id).values()];
    r.conflicts = r.selected ? r.overlaps.filter((rel) => selected.has(rel.atlas_id)) : [];
    r.excludedBy = r.selected ? [] : r.overlaps.filter((rel) => selected.has(rel.atlas_id));
    r.warnings = warnings(r.d, r.ev, f, ctx, auto.adj, selected);
  }
  // Blocks with the most selected cases first; within a block, selected first.
  const blockCases = new Map();
  for (const r of rows) if (r.selected) blockCases.set(r.block, (blockCases.get(r.block) || 0) + r.ev.caseN);
  rows.sort((a, b) => (blockCases.get(b.block) || 0) - (blockCases.get(a.block) || 0) || a.block - b.block ||
    Number(b.selected) - Number(a.selected) || b.ev.caseN - a.ev.caseN);

  const conflictPairs = new Set();
  for (const r of rows) for (const c of r.conflicts) conflictPairs.add([r.d.atlas_id, c.atlas_id].sort().join("|"));

  return {
    rows,
    blocks: auto.comps.length,
    totals: { ...totals(rows, selected, controlType), conflicts: conflictPairs.size },
    auto: totals(rows, auto.selected, controlType),
    alt: { policy: policy === "all" ? "confirmed" : "all", ...totals(rows, alt.selected, controlType) },
    matched: rows.length,
  };
}

export function largestPanel(rows) {
  let m = 0;
  for (const r of rows) {
    if (!r.selected) continue;
    for (const p of r.d.platforms || []) if (p.n_proteins_reported > m) m = p.n_proteins_reported;
  }
  return m || null;
}
