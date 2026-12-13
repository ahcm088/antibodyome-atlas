// Side-by-side comparison of records and the checks that matter before
// pooling them. No DOM; tests in tests/site/.
import { antibodyPlatforms, relationsOf, NO_FAMILY } from "./cohorts.js";

const STATUS = { available: "Available", upon_request: "Upon request", unavailable: "Not available", unknown: "Unknown" };
const REL = { superseries_of: "superseries of", subseries_of: "subseries of", same_measurements: "same measurements as", shared_samples: "shares specimens with", sibling_subseries: "sibling subseries of" };
const words = (v) => String(v).replace(/_/g, " ");
const list = (xs) => (xs && xs.length ? xs.join(", ") : "—");

function groups(d, pick) {
  const gs = (d.conditions || []).filter(pick);
  return gs.length ? gs.map((c) => `${c.name} (${c.n ?? "?"})`).join("; ") : "—";
}

function families(d, ctx) {
  return [...new Set(antibodyPlatforms(d, ctx).filter((p) => p.info).map((p) => p.info.family || NO_FAMILY))];
}

// label: (d) => string. `same` tells the page which rows differ.
const FIELDS = [
  ["Organism", (d) => list(d.organism)],
  ["Record type", (d) => (d.record_type === "DATASET" ? "Dataset" : "Paper")],
  ["Sample type", (d) => list(d.sample_tissue)],
  ["Study design", (d) => list((d.study_design || []).map(words))],
  ["Distinct samples", (d) => (d.total_sample_n == null ? "not reported" : String(d.total_sample_n))],
  ["Cases", (d) => groups(d, (c) => c.role === "case")],
  ["Healthy controls", (d) => groups(d, (c) => c.role === "healthy_control")],
  ["Disease controls", (d) => groups(d, (c) => c.role === "disease_control")],
  ["Platforms", (d, ctx) => list(antibodyPlatforms(d, ctx).map((p) => (p.info ? p.info.name : p.platform_id) + (p.n_proteins_reported ? ` (${p.n_proteins_reported.toLocaleString("en-US")} proteins)` : "")))],
  ["Platform family", (d, ctx) => list(families(d, ctx).map((f) => (ctx.familyLabel && ctx.familyLabel.get(f)) || f))],
  ["Isotype", (d) => list(d.ig_type)],
  ["Variables", (d) => list(d.available_metadata)],
  ["Data", (d) => {
    const a = d.curated_availability || {};
    return [STATUS[a.data_status] || a.data_status, (a.data_content || []).map(words).join(", ")].filter(Boolean).join(" · ");
  }],
  ["Accessions", (d) => list([d.source_ids?.geo_id, d.source_ids?.arrayexpress_id].filter(Boolean))],
  ["Country", (d) => list(d.country)],
  ["Curation", (d) => (d.provenance?.reviewed_by ? "human-reviewed" : d.provenance?.enrichment_method === "llm_assisted" ? "LLM-assisted, not reviewed" : "manual, not reviewed")],
];

export function compareRecords(ctx, ids) {
  const records = ids.map((id) => ctx.byId.get(id)).filter(Boolean);
  const fields = FIELDS.map(([label, fn]) => {
    const values = records.map((d) => fn(d, ctx));
    return { label, values, same: values.every((v) => v === values[0]) };
  });
  return { records, fields, checks: poolingChecks(ctx, records) };
}

// level: "bad" (do not pool as is), "warn" (needs care), "ok".
export function poolingChecks(ctx, records) {
  const out = [];
  if (records.length < 2) return out;
  const ids = new Set(records.map((d) => d.atlas_id));
  const seen = new Set();
  for (const d of records) {
    for (const r of relationsOf(d.atlas_id, ctx)) {
      const key = [d.atlas_id, r.atlas_id].sort().join("|");
      if (!ids.has(r.atlas_id) || seen.has(key)) continue;
      seen.add(key);
      out.push({ level: r.evidence === "confirmed" ? "bad" : "warn",
        text: `${d.atlas_id} ${REL[r.type] || words(r.type)} ${r.atlas_id} (${r.evidence}): counting both counts the same specimens twice.` });
    }
  }
  if (!seen.size) {
    const unchecked = records.filter((d) => !d.source_ids?.geo_id).map((d) => d.atlas_id);
    out.push(unchecked.length
      ? { level: "warn", text: `No overlap recorded between these records, but ${unchecked.join(", ")} ${unchecked.length === 1 ? "is" : "are"} not in GEO, so overlap was never checked.` }
      : { level: "ok", text: "No overlap detected between these records (all in GEO)." });
  }

  const orgs = new Set(records.flatMap((d) => d.organism || []));
  if (orgs.size > 1) out.push({ level: "bad", text: `Different organisms: ${[...orgs].join(", ")}.` });

  // A platform family, or for a custom array without one, the array itself.
  const keyName = new Map();
  const keySets = records.map((d) => new Set(antibodyPlatforms(d, ctx).filter((p) => p.info).map((p) => {
    const key = p.info.family || p.platform_id;
    keyName.set(key, p.info.family ? (ctx.familyLabel && ctx.familyLabel.get(key)) || key : p.info.name);
    return key;
  })));
  const shared = [...keySets[0]].filter((k) => keySets.every((s) => s.has(k)));
  if (shared.length) {
    out.push({ level: "ok", text: `All records include ${shared.map((k) => keyName.get(k)).join(" / ")}.` });
  } else {
    // Name the arrays themselves: "Other arrays" would hide that each is a different custom array.
    const arrays = [...new Set(records.flatMap((d) => antibodyPlatforms(d, ctx).map((p) => (p.info ? p.info.name : p.platform_id))))];
    out.push({ level: "warn", text: `Different platforms (${arrays.join(", ")}): only antigens present on every array can be compared, and platform effects need correcting.` });
  }

  const tissues = new Set(records.flatMap((d) => d.sample_tissue || []));
  if (tissues.has("Serum or plasma (unspecified)")) out.push({ level: "warn", text: "Serum vs plasma is not specified for some records." });
  else if (tissues.size > 1) out.push({ level: "warn", text: `Different sample types: ${[...tissues].join(", ")}.` });

  const igs = records.map((d) => (d.ig_type || []).join("/")).filter(Boolean);
  if (new Set(igs).size > 1) out.push({ level: "warn", text: `Different isotypes measured: ${[...new Set(igs)].join(", ")}.` });

  const vars = records.map((d) => new Set(d.available_metadata || []));
  const common = [...vars[0]].filter((v) => vars.every((s) => s.has(v)));
  out.push(common.length
    ? { level: "ok", text: `Variables available in every record: ${common.join(", ")}.` }
    : { level: "warn", text: "No clinical variable is listed for every record, so covariate adjustment across them is limited." });

  const noData = records.filter((d) => d.curated_availability?.data_status !== "available").map((d) => d.atlas_id);
  if (noData.length) out.push({ level: "warn", text: `Data not downloadable now for ${noData.join(", ")}.` });

  return out;
}
