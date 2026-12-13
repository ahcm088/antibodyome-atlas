// Catalog page: faceted search over every record. State lives in the URL;
// ?id=AAB-000001 opens one record.
import { html, render, useState, useEffect, useMemo } from "../vendor/htm-preact-3.1.1.module.js";
import { queryLabel, antibodyPlatforms, relationsOf } from "./cohorts.js";
import { FACETS, filterRecords, facetCounts, sortRecords, toCsv, dois, overlapState, curationState } from "./catalog.js";
import { REF, loadAtlas, readParams, writeParams, today, codeSnippet, downloadText, issueUrl, recordUrl, readBasket, writeBasket, compareUrl, MAX_COMPARE } from "./data.js";
import { DiseasePicker, CopyButton, Code } from "./ui.js";

const PAGE_SIZE = 25;
const FILTER_DEFAULTS = { q: "", d: "", ...Object.fromEntries(FACETS.map((f) => [f.key, []])) };
const DEFAULTS = { ...FILTER_DEFAULTS, sort: "atlas_id", dir: 1, page: 1, id: "" };

const STATUS = {
  available: ["good", "Available"],
  upon_request: ["warning", "Upon request"],
  unavailable: ["critical", "Not available"],
  unknown: ["muted", "Unknown"],
};
const ROLE = { case: "case", healthy_control: "healthy control", disease_control: "disease control", experimental_control: "experimental control", technical_control: "technical control" };
const REL = { superseries_of: "superseries of", subseries_of: "subseries of", same_measurements: "same measurements as", shared_samples: "shares specimens with", sibling_subseries: "sibling subseries of" };
const words = (v) => String(v).replace(/_/g, " ");
const fmt = (n) => (n == null ? "—" : n.toLocaleString("en-US"));

function linkHealth(ctx, id) {
  const e = ctx.linkByAtlasId.get(id);
  if (!e) return ["muted", "Not yet checked"];
  if (e.reachable) return ["good", "OK"];
  if (e.likely_bot_blocked) return ["serious", "Blocked by publisher"];
  return ["critical", "Unreachable"];
}

function App() {
  const [ctx, setCtx] = useState(null);
  const [error, setError] = useState(null);
  const [s, setS] = useState(() => readParams(DEFAULTS));
  const [jump, setJump] = useState(() => readParams(DEFAULTS).id || null);
  const set = (patch) => setS((prev) => ({ ...prev, page: 1, ...patch }));

  useEffect(() => { loadAtlas({ linkStatus: true }).then(setCtx, (e) => setError(e.message)); }, []);
  useEffect(() => writeParams(s, DEFAULTS), [s]);

  if (error) return html`<div class="wrap empty"><div class="big">Could not load the atlas</div>${error}</div>`;
  if (!ctx) return html`<div class="loading">Loading the atlas…</div>`;
  return html`<${Catalog} ctx=${ctx} s=${s} set=${set} jump=${jump} setJump=${setJump} />`;
}

function Catalog({ ctx, s, set, jump, setJump }) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [basket, setBasket] = useState(readBasket);
  useEffect(() => writeBasket(basket), [basket]);
  const updateBasket = (ids) => setBasket(ids);
  // Functional update: several quick clicks must each see the previous one.
  const toggleBasket = (id) => setBasket((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, MAX_COMPARE)));
  const filterKey = JSON.stringify(FACETS.map((f) => s[f.key]).concat([s.q, s.d]));
  const rows = useMemo(() => sortRecords(filterRecords(ctx, s), s.sort, s.dir), [ctx, filterKey, s.sort, s.dir]);
  const counts = useMemo(() => facetCounts(ctx, s), [ctx, filterKey]);

  // Open a record from anywhere: clear filters, go to its page, scroll to it.
  const openRecord = (id) => {
    const all = sortRecords(ctx.datasets, s.sort, s.dir);
    const i = all.findIndex((d) => d.atlas_id === id);
    set({ ...FILTER_DEFAULTS, id, page: i < 0 ? 1 : Math.floor(i / PAGE_SIZE) + 1 });
    setJump(id);
  };

  // A record linked with ?id= on load: show the page it is on.
  useEffect(() => {
    if (!jump) return;
    const i = rows.findIndex((d) => d.atlas_id === jump);
    if (i < 0) return;
    const page = Math.floor(i / PAGE_SIZE) + 1;
    if (page !== s.page) { set({ page }); return; }
    const el = document.getElementById("rec-" + jump);
    if (el) el.scrollIntoView({ block: "start" });
    setJump(null);
  }, [jump, rows, s.page]);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, s.page), totalPages);
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const active = FACETS.reduce((n, f) => n + s[f.key].length, 0) + (s.d ? 1 : 0);

  return html`
    <section class="intro">
      <div class="wrap">
        <h1>Autoantibody profiling data, indexed and kept honest.</h1>
        <p>Protein and antigen array datasets and papers from GEO, ArrayExpress and the literature, curated into one searchable catalog. Links are checked weekly, overlaps between records are flagged, and every filter below counts what is actually in the data.</p>
      </div>
      <div class="wrap stat-wrap"><${Stats} ctx=${ctx} /></div>
    </section>
    <div class="toolbar">
      <div class="wrap">
        <div class="search-box">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input type="search" placeholder="Search title, summary, condition, accession, platform, author…" aria-label="Search"
            value=${s.q} onInput=${(e) => set({ q: e.target.value })} />
        </div>
        <button class="btn filters-toggle" aria-expanded=${filtersOpen} onClick=${() => setFiltersOpen(!filtersOpen)}>Filters${active ? ` (${active})` : ""}</button>
        <span class="result-count">${rows.length.toLocaleString("en-US")} of ${ctx.datasets.length.toLocaleString("en-US")} records</span>
      </div>
    </div>
    <div class="wrap layout">
      <aside class=${"filters" + (filtersOpen ? " open" : "")} aria-label="Filters">
        <fieldset>
          <legend class="label-caps">Disease (MONDO)</legend>
          ${s.d
            ? html`<div class="chip-row"><span class="chip active-chip">${queryLabel(s.d, ctx)} <button aria-label="Remove disease filter" onClick=${() => set({ d: "" })}>×</button></span></div>
                   <a class="small-link" href=${`cohorts.html?d=${encodeURIComponent(s.d)}${REF !== "main" ? `&ref=${REF}` : ""}`}>Find independent cohorts →</a>`
            : html`<${DiseasePicker} ctx=${ctx} onPick=${(d) => set({ d })} placeholder="Type a disease…" id="disease-suggest" />`}
        </fieldset>
        ${FACETS.map((f) => html`<${Facet} key=${f.key} ctx=${ctx} facet=${f} entries=${counts.get(f.key)} selected=${s[f.key]}
          onToggle=${(v) => set({ [f.key]: s[f.key].includes(v) ? s[f.key].filter((x) => x !== v) : [...s[f.key], v] })} />`)}
      </aside>
      <main>
        <${ActiveFilters} ctx=${ctx} s=${s} set=${set} />
        <${ResultsHead} ctx=${ctx} rows=${rows} />
        ${rows.length === 0
          ? html`<div class="empty"><div class="big">No matches</div><p>Try clearing a filter or the search box.</p>
              <button class="btn" onClick=${() => set(FILTER_DEFAULTS)}>Clear all</button></div>`
          : html`
            <div class="table-scroll">
              <table>
                <thead><tr>
                  <th style="width:22px"></th>
                  ${[["atlas_id", "ID"], ["title", "Title"], ["organism", "Organism"], ["n", "N"]].map(([k, label]) => html`
                    <th class=${k === "n" ? "num" : ""} aria-sort=${s.sort === k ? (s.dir === 1 ? "ascending" : "descending") : "none"}>
                      <button class="sort" onClick=${() => set({ sort: k, dir: s.sort === k ? -s.dir : k === "n" ? -1 : 1 })}>
                        ${label}<span class="car">${s.sort === k ? (s.dir === 1 ? "▲" : "▼") : ""}</span></button></th>`)}
                  <th>Type</th><th>Availability</th><th>Link</th><th>Compare</th>
                </tr></thead>
                <tbody>
                  ${pageRows.map((d) => html`<${Row} key=${d.atlas_id} ctx=${ctx} d=${d} open=${s.id === d.atlas_id}
                    onToggle=${() => set({ id: s.id === d.atlas_id ? "" : d.atlas_id, page })} openRecord=${openRecord}
                    picked=${basket.includes(d.atlas_id)} full=${basket.length >= MAX_COMPARE} onPick=${() => toggleBasket(d.atlas_id)} />`)}
                </tbody>
              </table>
            </div>
            ${totalPages > 1 && html`
              <div class="pagination">
                <button class="btn" disabled=${page === 1} onClick=${() => set({ page: page - 1 })}>← Prev</button>
                <span class="page-indicator">Page ${page} / ${totalPages}</span>
                <button class="btn" disabled=${page === totalPages} onClick=${() => set({ page: page + 1 })}>Next →</button>
              </div>`}`}
      </main>
    </div>
    ${basket.length > 0 && html`
      <div class="basket-bar" role="region" aria-label="Comparison selection">
        <div class="wrap">
          <span><strong>${basket.length}</strong> of ${MAX_COMPARE} selected for comparison: <span class="mono">${basket.join(", ")}</span></span>
          <a class="btn primary" href=${compareUrl(basket)}>Compare →</a>
          <button class="btn" onClick=${() => updateBasket([])}>Clear</button>
        </div>
      </div>`}`;
}

function Stats({ ctx }) {
  const orgs = new Set(ctx.datasets.flatMap((d) => d.organism || []));
  const samples = ctx.datasets.reduce((n, d) => n + (d.total_sample_n || 0), 0);
  const tiles = [[ctx.datasets.length, "Records"], [samples, "Samples profiled"], [ctx.publications.length, "Publications"], [ctx.platforms.length, "Platforms"], [orgs.size, "Organisms"]];
  return html`<div class="tiles stat-row">${tiles.map(([n, l]) => html`<div class="tile"><span class="n">${fmt(n)}</span><span class="l label-caps">${l}</span></div>`)}</div>`;
}

function Facet({ ctx, facet, entries, selected, onToggle }) {
  const [all, setAll] = useState(false);
  if (!entries || !entries.length) return null;
  const LIMIT = 6;
  const shown = all ? entries : [...entries.slice(0, LIMIT), ...entries.slice(LIMIT).filter(([v]) => selected.includes(v))];
  return html`
    <fieldset>
      <legend class="label-caps">${facet.label}</legend>
      ${facet.all && selected.length > 1 && html`<div class="opt-help">Records with all of these</div>`}
      ${shown.map(([v, n]) => html`
        <label class=${"opt" + (n === 0 ? " zero" : "")}><input type="checkbox" checked=${selected.includes(v)} onChange=${() => onToggle(v)} />
          <span class="opt-label">${facet.name ? facet.name(v, ctx) : v}</span><span class="n">${n}</span></label>`)}
      ${entries.length > LIMIT && html`<button class="link-btn" onClick=${() => setAll(!all)}>${all ? "Show fewer" : `Show all ${entries.length}`}</button>`}
    </fieldset>`;
}

function ActiveFilters({ ctx, s, set }) {
  const chips = [];
  if (s.q) chips.push([`"${s.q}"`, { q: "" }]);
  if (s.d) chips.push([queryLabel(s.d, ctx), { d: "" }]);
  for (const f of FACETS) {
    for (const v of s[f.key]) chips.push([`${f.label}: ${f.name ? f.name(v, ctx) : v}`, { [f.key]: s[f.key].filter((x) => x !== v) }]);
  }
  if (!chips.length) return null;
  return html`
    <div class="active-filters">
      ${chips.map(([label, patch]) => html`<span class="chip active-chip">${label} <button aria-label=${`Remove ${label}`} onClick=${() => set(patch)}>×</button></span>`)}
      <button class="link-btn" onClick=${() => set(FILTER_DEFAULTS)}>Clear all</button>
    </div>`;
}

function ResultsHead({ ctx, rows }) {
  const [code, setCode] = useState(null);
  const ids = rows.map((d) => d.atlas_id);
  const dl = rows.filter((d) => (d.curated_availability || {}).data_status === "available").map((d) => d.atlas_id);
  const header = `antibodyome-atlas catalog, ${rows.length} records, ${today()}, data ref "${REF}"\n# ${location.href}`;
  const doiList = dois(rows, ctx);
  return html`
    <div class="results-head">
      <span class="label-caps">Export ${rows.length} records</span>
      <${CopyButton} text=${() => location.href} label="Copy link" />
      <button class="btn" onClick=${() => downloadText(toCsv(rows, ctx) + `\n\n# ${REF}; ${today()}; ${location.href}`, `atlas-catalog-${today()}.csv`)}>CSV</button>
      <${CopyButton} text=${doiList.join("\n")} label=${`Copy ${doiList.length} DOIs`} />
      <button class="btn" aria-pressed=${code === "r"} onClick=${() => setCode(code === "r" ? null : "r")}>R</button>
      <button class="btn" aria-pressed=${code === "py"} onClick=${() => setCode(code === "py" ? null : "py")}>Python</button>
    </div>
    ${code && html`<${Code} text=${codeSnippet(code, ids, dl, header)} />`}`;
}

function Row({ ctx, d, open, onToggle, openRecord, picked, full, onPick }) {
  const [cls, label] = STATUS[(d.curated_availability || {}).data_status] || STATUS.unknown;
  const [hcls, hlabel] = linkHealth(ctx, d.atlas_id);
  const rels = relationsOf(d.atlas_id, ctx);
  const plats = antibodyPlatforms(d, ctx).map((p) => (p.info ? p.info.name : p.platform_id));
  const meta = [(d.sample_tissue || []).join(", "), (d.study_design || []).map(words).join(", "), plats.join(", ")].filter(Boolean).join(" · ");
  return html`
    <tr class=${"row" + (open ? " open" : "")} id=${"rec-" + d.atlas_id} onClick=${onToggle}>
      <td class="chevron"><button class="chev" aria-expanded=${open} aria-label=${(open ? "Collapse " : "Expand ") + d.atlas_id}
        onClick=${(e) => { e.stopPropagation(); onToggle(); }}>${open ? "−" : "+"}</button></td>
      <td class="id-cell">${d.atlas_id}</td>
      <td class="title-cell">
        <div class="t">${d.title}</div>
        <div class="meta">${meta}</div>
        ${(rels.length > 0 || curationState(d) === "llm") && html`<div class="badges">
          ${rels.length > 0 && html`<span class="badge overlap" title="Shares specimens or measurements with other records">Overlaps ${rels.length} record${rels.length === 1 ? "" : "s"}</span>`}
          ${curationState(d) === "llm" && html`<span class="badge" title="Curated with LLM assistance; not yet reviewed by a person">Not yet reviewed</span>`}
        </div>`}
      </td>
      <td>${(d.organism || []).join(", ")}</td>
      <td class="num">${fmt(d.total_sample_n)}</td>
      <td>${d.record_type === "DATASET" ? "Dataset" : "Paper"}</td>
      <td><span class="dot-label"><span class=${"dot " + cls}></span>${label}</span></td>
      <td><span class="dot-label"><span class=${"dot " + hcls}></span>${hlabel}</span></td>
      <td class="pick" onClick=${(e) => e.stopPropagation()}>
        <input type="checkbox" checked=${picked} disabled=${!picked && full} onChange=${onPick}
          aria-label=${`Compare ${d.atlas_id}`} title=${!picked && full ? `Up to ${MAX_COMPARE} records` : "Add to comparison"} />
      </td>
    </tr>
    ${open && html`<tr class="detail-row"><td colspan="9"><${Detail} ctx=${ctx} d=${d} rels=${rels} openRecord=${openRecord} /></td></tr>`}`;
}

function Detail({ ctx, d, rels, openRecord }) {
  const pub = d.publication_id ? ctx.pubById.get(d.publication_id) : null;
  const avail = d.curated_availability || {};
  const ids = d.source_ids || {};
  const prov = d.provenance || {};
  const caseMondo = (d.conditions || []).find((c) => c.role === "case" && c.mondo_id);
  const multi = (d.platforms || []).length > 1;
  const accessions = [
    ids.geo_id && html`<a href=${`https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${ids.geo_id}`} target="_blank" rel="noopener">${ids.geo_id}</a>`,
    ids.arrayexpress_id && html`<a href=${`https://www.ebi.ac.uk/biostudies/arrayexpress/studies/${ids.arrayexpress_id}`} target="_blank" rel="noopener">${ids.arrayexpress_id}</a>`,
    ...(ids.other_accessions || []),
  ].filter(Boolean);
  const item = (label, value) => value && (!Array.isArray(value) || value.length) ? html`<dt>${label}</dt><dd>${value}</dd>` : null;
  const join = (xs) => xs.flatMap((x, i) => (i ? [", ", x] : [x]));

  return html`
    <div class="detail-inner" onClick=${(e) => e.stopPropagation()}>
      <div>
        <h4 class="label-caps">Summary</h4>
        <div class="summary">${d.summary || "No summary available."}</div>
        <div class="btn-row">
          <a class="btn primary" href=${d.dataset_link} target="_blank" rel="noopener">View source ↗</a>
          ${pub && html`<${CopyButton} text=${pub.citation} label="Copy citation" />`}
          <a class="btn" href=${`records/${d.atlas_id}.html`}>Record page</a>
          <${CopyButton} text=${() => new URL(`records/${d.atlas_id}.html`, location.href).href} label="Copy link to record" />
          ${caseMondo && html`<a class="btn" href=${`cohorts.html?d=${encodeURIComponent(caseMondo.mondo_id)}${REF !== "main" ? `&ref=${REF}` : ""}`}>Find cohorts: ${ctx.mondo.labels[caseMondo.mondo_id] || caseMondo.name}</a>`}
          <a class="btn" href=${issueUrl(d)} target="_blank" rel="noopener">Report a problem ↗</a>
        </div>
      </div>
      <dl class="detail-side">
        <dt>Groups</dt>
        <dd><ul class="groups">${(d.conditions || []).map((c) => html`
          <li><span class="g-name">${c.name}</span> <span class="g-n">n=${c.n ?? "?"}</span>
            ${c.role && html` <span class="g-role">${ROLE[c.role] || c.role}</span>`}
            ${c.mondo_id && html` <a class="g-id" href=${`https://monarchinitiative.org/${c.mondo_id}`} target="_blank" rel="noopener">${c.mondo_id}</a>`}
            ${c.source_collection && html`<div class="g-src">from ${c.source_collection}</div>`}</li>`)}</ul></dd>
        ${item("Sample type", (d.sample_tissue || []).join(", "))}
        ${item("Study design", (d.study_design || []).map(words).join(", "))}
        ${item("Platforms", antibodyPlatforms(d, ctx).map((p) => html`<div>${p.info ? p.info.name : p.platform_id}${p.n_proteins_reported ? ` · ${fmt(p.n_proteins_reported)} proteins` : ""}${multi && p.n_samples != null ? ` · ${p.n_samples} samples` : ""}</div>`))}
        ${item("Variables", (d.available_metadata || []).join(", "))}
        ${item("Isotype", (d.ig_type || []).join(", "))}
        ${item("Data", [STATUS[avail.data_status] ? STATUS[avail.data_status][1] : avail.data_status, (avail.data_content || []).map(words).join(", "), avail.notes].filter(Boolean).join(" · "))}
        ${item("Overlaps", rels.length ? rels.map((r) => html`<div>${REL[r.type] || words(r.type)}${" "}<a href=${recordUrl(r.atlas_id)}
          onClick=${(e) => { e.preventDefault(); openRecord(r.atlas_id); }}>${r.atlas_id}</a>${" "}<span class=${"evidence " + r.evidence}>${r.evidence}</span></div>`)
          : overlapState(d, ctx) === "unchecked" ? "Not checked (not deposited in GEO)" : "None detected")}
        ${item("Accessions", accessions.length ? join(accessions) : null)}
        ${item("Country", (d.country || []).join(", "))}
        ${item("Publication", pub && html`${pub.citation}${pub.doi && html` <a href=${`https://doi.org/${pub.doi}`} target="_blank" rel="noopener">doi:${pub.doi}</a>`}`)}
        ${item("Curation", [prov.enrichment_method === "llm_assisted" ? "LLM-assisted" : "Manual", prov.curated_at, prov.reviewed_by ? `reviewed by ${prov.reviewed_by}${prov.reviewed_at ? " on " + prov.reviewed_at : ""}` : "not yet human-reviewed"].filter(Boolean).join(" · "))}
      </dl>
    </div>`;
}

render(html`<${App} />`, document.getElementById("app"));
