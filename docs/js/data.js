// Loads the atlas JSON for every page. ?ref=v1.0.0 pins a data release;
// ?ref=local reads ../metadata when the repo root is served locally.
import { prepare, NO_FAMILY } from "./cohorts.js";
import { prepareAntigens } from "./antigens.js";

export const REPO = "ahcm088/antibodyome-atlas";

// Short display names for platform families; a family not listed here falls
// back to the shortest platform name in it.
const FAMILY_LABEL = {
  "huprot": "HuProt",
  "protoarray": "ProtoArray",
  "phip-seq": "PhIP-seq",
  "nappa": "NAPPA",
  "utz-lab": "Utz Lab arrays",
  "utsw-autoantigen-array": "UTSW autoantigen array",
  "pepperchip": "PEPperCHIP",
  "synovial-protein-array": "Synovial protein array",
  "ait-protein-array": "AIT protein array",
  "lampe-lab-antibody-array": "Lampe Lab array",
  "plasmonic-gold": "Plasmonic gold chip",
  "prest": "PrEST bead array",
  "elisa": "ELISA",
};
const ref = new URLSearchParams(location.search).get("ref") || "";
export const REF = /^[\w.\/-]+$/.test(ref) ? ref : "main";

const get = (url) => fetch(url).then((r) => {
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
});

// The deployed site carries a snapshot of metadata/ from its own commit
// (scripts/build_site.py), so code and data always match. Other refs, and a
// plain docs/ preview without the snapshot, read GitHub directly.
async function getData(name) {
  if (REF === "local") return get(`../metadata/${name}`);
  if (REF === "main") {
    try { return await get(`data/metadata/${name}`); } catch (e) { /* no snapshot: fall through */ }
  }
  return get(`https://raw.githubusercontent.com/${REPO}/${REF}/metadata/${name}`);
}

export async function loadAtlas({ linkStatus = false } = {}) {
  const [datasets, platforms, publications, mondo, links] = await Promise.all([
    getData("datasets.json"),
    getData("platforms.json"),
    getData("publications.json"),
    get("data/mondo_terms.json").catch(() => null),
    linkStatus ? getData("link_status.json") : Promise.resolve([]),
  ]);
  const ctx = prepare(datasets, platforms, mondo);
  ctx.platforms = platforms;
  ctx.publications = publications;
  ctx.pubById = new Map(publications.map((p) => [p.publication_id, p]));
  ctx.familyLabel = new Map(Object.entries(FAMILY_LABEL));
  ctx.familyLabel.set(NO_FAMILY, "Other arrays");
  for (const p of platforms) {
    if (!p.family || p.family in FAMILY_LABEL) continue;
    const cur = ctx.familyLabel.get(p.family);
    if (!cur || p.name.length < cur.length) ctx.familyLabel.set(p.family, p.name);
  }
  ctx.linkByAtlasId = new Map();
  for (const r of links) {
    const prev = ctx.linkByAtlasId.get(r.atlas_id);
    if (!prev || r.checked_at > prev.checked_at) ctx.linkByAtlasId.set(r.atlas_id, r);
  }
  return ctx;
}

// What was printed on each GEO-deposited array (about 300 KB compressed), so
// pages load it only when an antigen is asked for.
let antigens = null;
export function loadAntigens() {
  antigens = antigens || get("data/antigens.json").then(prepareAntigens);
  antigens.catch(() => { antigens = null; });
  return antigens;
}

// Antigens each publication reports as findings (curated from abstracts).
// Older data refs predate the file, so it is optional.
export function loadReported() {
  return getData("reported_antigens.json").catch(() => []);
}

// URL <-> state for flat objects of strings, numbers, booleans and string lists.
export function readParams(defaults) {
  const s = { ...defaults };
  for (const [k, v] of new URLSearchParams(location.search)) {
    if (!(k in defaults)) continue;
    const d = defaults[k];
    if (Array.isArray(d)) s[k] = v ? v.split("|") : [];
    else if (typeof d === "boolean") s[k] = v === "1";
    else if (typeof d === "number" || d === null) s[k] = v === "" || isNaN(+v) ? d : +v;
    else s[k] = v;
  }
  return s;
}

export function writeParams(s, defaults) {
  const p = new URLSearchParams();
  if (REF !== "main") p.set("ref", REF);
  for (const k of Object.keys(defaults)) {
    const v = s[k];
    const d = defaults[k];
    if (Array.isArray(d)) { if (v.length) p.set(k, v.join("|")); }
    else if (typeof d === "boolean") { if (v) p.set(k, "1"); }
    else if (v !== d && v !== "" && v != null) p.set(k, String(v));
  }
  const qs = p.toString();
  history.replaceState(null, "", qs ? "?" + qs : location.pathname);
}

export const today = () => new Date().toISOString().slice(0, 10);

export function codeSnippet(lang, ids, downloadable, header) {
  const q = (xs) => xs.map((x) => `"${x}"`).join(", ");
  if (lang === "r") {
    return `# ${header}\nlibrary(AAbAtlas)\nids <- c(${q(ids)})\nds <- aab_datasets(ref = "${REF}")\nselection <- ds[ds$atlas_id %in% ids, ]\n` +
      (downloadable.length ? `\n# records with downloadable data\nfor (id in c(${q(downloadable)})) aab_download(id, destdir = "atlas_data", ref = "${REF}")\n` : "");
  }
  return `# ${header}\nimport aabatlas\n\nids = [${q(ids)}]\nds = aabatlas.list_datasets(ref="${REF}")\nselection = ds[ds["atlas_id"].isin(ids)]\n` +
    (downloadable.length ? `\n# records with downloadable data\nfor atlas_id in [${q(downloadable)}]:\n    aabatlas.download(atlas_id, destdir="atlas_data", ref="${REF}")\n` : "");
}

export function downloadText(text, filename, type = "text/csv;charset=utf-8") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// Records picked for comparison, kept in this browser only; compare.html?ids=
// carries a selection to share.
export const MAX_COMPARE = 6;
const BASKET_KEY = "aab-compare";

export function readBasket() {
  try {
    const ids = JSON.parse(localStorage.getItem(BASKET_KEY) || "[]");
    return Array.isArray(ids) ? ids.filter((x) => /^AAB-\d{6}$/.test(x)).slice(0, MAX_COMPARE) : [];
  } catch (e) {
    return [];
  }
}

export function writeBasket(ids) {
  try { localStorage.setItem(BASKET_KEY, JSON.stringify(ids)); } catch (e) { /* storage blocked: selection lasts this page only */ }
}

export function compareUrl(ids) {
  return `compare.html?ids=${ids.join("|")}` + (REF !== "main" ? `&ref=${REF}` : "");
}

// The catalog page with one record open (relative to docs/).
export function recordUrl(id) {
  return `./?id=${id}` + (REF !== "main" ? `&ref=${REF}` : "");
}

export function issueUrl(d) {
  const body = `Record: ${d.atlas_id} (${d.title})\nPage: ${new URL(recordUrl(d.atlas_id), location.href).href}\n\n` +
    "What is wrong? Please name the field and the correct value, with a source (paper section, GEO page) if you can.\n\n";
  return `https://github.com/${REPO}/issues/new?` + new URLSearchParams({ title: `[${d.atlas_id}] `, body });
}
