// Cohort finder page. State lives in the URL so any result can be shared or cited.
import { html, render, useState, useEffect, useMemo } from "../vendor/htm-preact-3.1.1.module.js";
import { findCohorts, queryLabel, groupMatcher, evaluate, antibodyPlatforms, largestPanel, NO_FAMILY } from "./cohorts.js";
import { detectableD, detectableProportion } from "./power.js";
import { csvCell } from "./catalog.js";
import { resolveAntigen, antigenStatus } from "./antigens.js";
import { REF, loadAtlas, loadAntigens, readParams, writeParams, today, codeSnippet, downloadText, recordUrl, compareUrl, MAX_COMPARE } from "./data.js";
import { DiseasePicker, AntigenPicker, CopyButton, Code } from "./ui.js";

const DEFAULTS = { d: "", ag: "", ctrl: "healthy", pol: "all", tis: [], fam: "", tech: "", avail: false, raw: false, cov: [], minc: 0, minh: 0, inc: [], exc: [], m: null, a: 0.05, pw: 0.8, p0: 0.02 };

const STATUS = {
  available: ["good", "Data available"],
  upon_request: ["warning", "Upon request"],
  unavailable: ["critical", "Not available"],
  unknown: ["muted", "Availability unknown"],
};
const REL_LABEL = {
  superseries_of: "superseries of",
  subseries_of: "subseries of",
  same_measurements: "same measurements as",
  shared_samples: "shares specimens with",
  sibling_subseries: "sibling subseries of",
};
const CONTROL_LABEL = { healthy: "healthy controls", other: "other-disease controls", any: "controls" };

const fmt = (n) => (n == null ? "—" : n.toLocaleString("en-US"));
const pct = (x) => (x * 100).toFixed(x < 0.1 ? 1 : 0) + "%";

function App() {
  const [ctx, setCtx] = useState(null);
  const [error, setError] = useState(null);
  const [s, setS] = useState(() => readParams(DEFAULTS));
  const set = (patch) => setS((prev) => ({ ...prev, ...patch }));

  useEffect(() => { loadAtlas().then(setCtx, (e) => setError(e.message)); }, []);
  useEffect(() => writeParams(s, DEFAULTS), [s]);

  // The antigen index is loaded only once an antigen is asked for.
  const [ax, setAx] = useState(null);
  const [axError, setAxError] = useState(null);
  const wantAntigens = () => { if (!ax) loadAntigens().then(setAx, (e) => setAxError(e.message)); };
  useEffect(() => { if (s.ag) wantAntigens(); }, [s.ag]);

  if (error) return html`<div class="wrap empty"><div class="big">Could not load the atlas</div>${error}</div>`;
  if (!ctx) return html`<div class="loading">Loading the atlas…</div>`;
  if (s.ag && axError) return html`<div class="wrap empty"><div class="big">Could not load the array contents</div>${axError}</div>`;
  if (s.ag && !ax) return html`<div class="loading">Loading array contents…</div>`;
  return html`<${Finder} ctx=${ctx} ax=${ax} wantAntigens=${wantAntigens} s=${s} set=${set} />`;
}

function Finder({ ctx, ax, wantAntigens, s, set }) {
  // Records whose array carried the antigen, by gene or by printed name.
  const antigen = useMemo(() => {
    const q = s.ag && ax ? resolveAntigen(ax, s.ag) : null;
    if (!q) return null;
    const status = new Map(ctx.datasets.map((d) => [d.atlas_id, antigenStatus(ax, d.atlas_id, q)]));
    const records = new Set([...status].filter(([, st]) => st.status === "gene" || st.status === "name").map(([id]) => id));
    return { q, status, records, name: q.symbols.length ? q.symbols.join(", ") : q.text };
  }, [ctx, ax, s.ag]);
  const f = {
    disease: s.d, controlType: s.ctrl, policy: s.pol, tissues: s.tis, family: s.fam, technology: s.tech,
    available: s.avail, raw: s.raw, covariates: s.cov, minCases: s.minc, minControls: s.minh, include: s.inc, exclude: s.exc,
    records: antigen ? antigen.records : null,
  };
  const res = useMemo(() => (s.d ? findCohorts(ctx, f) : null), [ctx, JSON.stringify(f), antigen]);
  const diseaseRows = useMemo(() => {
    if (!s.d) return [];
    const match = groupMatcher(s.d, ctx);
    return ctx.datasets.filter((d) => evaluate(d, match).cases.length);
  }, [ctx, s.d]);
  const facetRows = useMemo(() => (antigen ? diseaseRows.filter((d) => antigen.records.has(d.atlas_id)) : diseaseRows), [diseaseRows, antigen]);

  const pickDisease = (q) => set({ d: q, inc: [], exc: [], m: null });
  const resetFilters = () => set({ ...DEFAULTS, d: s.d, ctrl: s.ctrl, pol: s.pol, m: s.m, a: s.a, pw: s.pw, p0: s.p0 });
  const filters = html`<${Filters} ctx=${ctx} s=${s} set=${set} rows=${facetRows} onReset=${resetFilters}
    antigen=${antigen} diseaseRows=${diseaseRows} ax=${ax} wantAntigens=${wantAntigens} />`;

  return html`
    <section class="intro">
      <div class="wrap">
        <h1>Find independent cohorts for a disease</h1>
        <p>Pick a disease. The finder lists every record that profiled it, keeps one record from each group that reuses the same specimens, and estimates what the pooled cohort could detect.</p>
        ${s.d ? html`<${Chosen} ctx=${ctx} query=${s.d} n=${facetRows.length} onClear=${() => set({ d: "", inc: [], exc: [] })} />`
              : html`<${DiseasePicker} ctx=${ctx} onPick=${pickDisease} autofocus /><${QuickPicks} ctx=${ctx} onPick=${pickDisease} />`}
      </div>
    </section>
    ${s.d ? html`
      <div class="wrap layout">
        ${filters}
        <main>
          ${res.matched === 0
            ? html`<div class="empty"><div class="big">No record matches these filters</div>
                <button class="btn" onClick=${resetFilters}>Clear filters</button></div>`
            : html`
              <${Summary} res=${res} s=${s} antigen=${antigen} />
              <${Power} res=${res} s=${s} set=${set} />
              <${Results} ctx=${ctx} res=${res} s=${s} set=${set} antigen=${antigen} />`}
        </main>
      </div>` : html`<${Explainer} />`}
  `;
}

function QuickPicks({ ctx, onPick }) {
  const top = useMemo(() => Object.keys(ctx.mondo.mapped)
    .map((id) => [id, (ctx.termRecords.get(id) || new Set()).size])
    .sort((a, b) => b[1] - a[1]).slice(0, 8), [ctx]);
  if (!top.length) return null;
  return html`<div class="quick"><span class="label-caps">Most profiled</span>
    ${top.map(([id, n]) => html`<button onClick=${() => onPick(id)}>${ctx.mondo.labels[id]} · ${n}</button>`)}</div>`;
}

function Chosen({ ctx, query, n, onClear }) {
  const subtypes = query.startsWith("MONDO:")
    ? Object.entries(ctx.mondo.mapped).filter(([id, t]) => id !== query && t.ancestors.includes(query)).length : 0;
  return html`
    <div class="chosen">
      <span class="name">${queryLabel(query, ctx)}</span>
      <span class="meta">${query.startsWith("MONDO:") ? query : "free-text match"}${subtypes ? ` · includes ${subtypes} subtype${subtypes === 1 ? "" : "s"}` : ""} · ${n} record${n === 1 ? "" : "s"}</span>
      <button class="btn" onClick=${onClear}>Change disease</button>
    </div>`;
}

function count(rows, fn) {
  const m = new Map();
  for (const d of rows) for (const k of new Set(fn(d))) if (k != null) m.set(k, (m.get(k) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function AntigenFilter({ s, set, antigen, diseaseRows, ax, wantAntigens }) {
  if (!antigen) {
    return html`
      <fieldset>
        <legend class="label-caps">Antigen on the array</legend>
        <${AntigenPicker} ax=${ax} onFocus=${wantAntigens} onPick=${(v) => set({ ag: v, inc: [], exc: [] })} placeholder="e.g. TRIM21, Ro52" id="ag-suggest" />
        <div class="opt-help" style="margin-left:0">Keeps records whose GEO platform table lists it.</div>
      </fieldset>`;
  }
  const n = { gene: 0, name: 0, absent: 0, unknown: 0 };
  for (const d of diseaseRows) n[antigen.status.get(d.atlas_id).status]++;
  return html`
    <fieldset>
      <legend class="label-caps">Antigen on the array</legend>
      <span class="chip">${antigen.name}${" "}<button class="link-btn" aria-label="Remove antigen filter" onClick=${() => set({ ag: "", inc: [], exc: [] })}>✕</button></span>
      <div class="opt-help" style="margin-left:0">
        Of ${diseaseRows.length} records for this disease: ${n.gene} list it by gene${n.name ? `, ${n.name} by a printed name (check)` : ""}.
        Left out: ${n.absent} whose array lacks it and ${n.unknown} with no platform table (most are not in GEO).${" "}
        <a href=${`antigens.html?q=${encodeURIComponent(s.ag)}&d=${encodeURIComponent(s.d)}${REF !== "main" ? `&ref=${REF}` : ""}`}>Details</a>
      </div>
    </fieldset>`;
}

function Filters({ ctx, s, set, rows, onReset, antigen, diseaseRows, ax, wantAntigens }) {
  const tissues = count(rows, (d) => d.sample_tissue || []);
  const families = count(rows, (d) => antibodyPlatforms(d, ctx).map((p) => p.info && (p.info.family || NO_FAMILY)));
  const techs = count(rows, (d) => antibodyPlatforms(d, ctx).map((p) => p.info && p.info.technology));
  const covs = count(rows, (d) => d.available_metadata || []);
  const shownCovs = [...covs.slice(0, 10), ...covs.slice(10).filter(([k]) => s.cov.includes(k))];
  const toggleIn = (key, v) => set({ [key]: s[key].includes(v) ? s[key].filter((x) => x !== v) : [...s[key], v] });
  const radio = (key, value, label, help) => html`
    <label class="opt"><input type="radio" name=${key} checked=${s[key] === value} onChange=${() => set({ [key]: value })} />${label}</label>
    ${help && html`<div class="opt-help">${help}</div>`}`;
  const num = (v) => Math.max(0, parseInt(v, 10) || 0);

  return html`
    <aside class="filters" aria-label="Filters">
      <${AntigenFilter} s=${s} set=${set} antigen=${antigen} diseaseRows=${diseaseRows} ax=${ax} wantAntigens=${wantAntigens} />
      <fieldset>
        <legend class="label-caps">Controls</legend>
        ${radio("ctrl", "healthy", "Healthy controls")}
        ${radio("ctrl", "other", "Other-disease controls")}
        ${radio("ctrl", "any", "Any control")}
      </fieldset>
      <fieldset>
        <legend class="label-caps">Overlapping records</legend>
        ${radio("pol", "all", "Conservative", "Probable overlaps also count as shared specimens.")}
        ${radio("pol", "confirmed", "Confirmed overlaps only", "Probable overlaps are kept and flagged.")}
      </fieldset>
      <fieldset>
        <legend class="label-caps">Sample type</legend>
        ${tissues.map(([t, n]) => html`
          <label class="opt"><input type="checkbox" checked=${s.tis.includes(t)} onChange=${() => toggleIn("tis", t)} />${t}<span class="n">${n}</span></label>`)}
      </fieldset>
      <fieldset>
        <legend class="label-caps">Platform</legend>
        <select aria-label="Platform family" value=${s.fam} onChange=${(e) => set({ fam: e.target.value })}>
          <option value="">Any platform family</option>
          ${families.map(([k, n]) => html`<option value=${k}>${ctx.familyLabel.get(k) || k} (${n})</option>`)}
        </select>
        <select aria-label="Technology" value=${s.tech} onChange=${(e) => set({ tech: e.target.value })}>
          <option value="">Any technology</option>
          ${techs.map(([k, n]) => html`<option value=${k}>${k.replace(/_/g, " ")} (${n})</option>`)}
        </select>
      </fieldset>
      <fieldset>
        <legend class="label-caps">Data access</legend>
        <label class="opt"><input type="checkbox" checked=${s.avail} onChange=${() => set({ avail: !s.avail })} />Downloadable now</label>
        <label class="opt"><input type="checkbox" checked=${s.raw} onChange=${() => set({ raw: !s.raw })} />Raw files deposited</label>
      </fieldset>
      <fieldset>
        <legend class="label-caps">Must include variable</legend>
        ${shownCovs.length ? shownCovs.map(([v, n]) => html`
          <label class="opt"><input type="checkbox" checked=${s.cov.includes(v)} onChange=${() => toggleIn("cov", v)} />${v}<span class="n">${n}</span></label>`)
          : html`<div class="opt-help" style="margin-left:0">No variables listed for these records.</div>`}
      </fieldset>
      <fieldset>
        <legend class="label-caps">Minimum per record</legend>
        <div class="min-row">
          <label>Cases<input type="number" min="0" value=${s.minc || ""} placeholder="0" onInput=${(e) => set({ minc: num(e.target.value) })} /></label>
          <label>Controls<input type="number" min="0" value=${s.minh || ""} placeholder="0" onInput=${(e) => set({ minh: num(e.target.value) })} /></label>
        </div>
      </fieldset>
      <p><button class="btn" onClick=${onReset}>Clear filters</button></p>
    </aside>`;
}

function Summary({ res, s, antigen }) {
  const t = res.totals;
  const ge = t.unknownN ? "≥ " : "";
  const alt = res.alt;
  const altText = alt.policy === "confirmed"
    ? "Counting only confirmed overlaps"
    : "Also treating probable overlaps as shared specimens";
  const changed = s.inc.length + s.exc.length > 0;
  return html`
    <div class="tiles">
      <div class="tile"><span class="n">${ge}${fmt(t.cases)}</span><span class="l label-caps">Independent cases</span></div>
      <div class="tile"><span class="n">${ge}${fmt(t.controls)}</span><span class="l label-caps">${CONTROL_LABEL[s.ctrl]}</span></div>
      <div class="tile"><span class="n">${t.records} / ${res.matched}</span><span class="l label-caps">Records used</span></div>
      <div class="tile"><span class="n">${res.blocks}</span><span class="l label-caps">Independent groups</span></div>
    </div>
    ${antigen && html`<p class="note">Only records whose array carried ${antigen.name}, from the GEO platform tables. Records outside GEO cannot be checked and are left out.</p>`}
    ${t.conflicts > 0 && html`<p class="note bad">${t.conflicts} pair${t.conflicts === 1 ? "" : "s"} of selected records overlap, so the totals count some specimens twice.</p>`}
    ${(alt.cases !== res.auto.cases || alt.controls !== res.auto.controls) && html`
      <p class="note">${altText}: ${fmt(alt.cases)} cases and ${fmt(alt.controls)} ${CONTROL_LABEL[s.ctrl]} from ${alt.records} records.</p>`}
    ${changed && html`<p class="note">You changed the automatic selection (${s.inc.length} added, ${s.exc.length} removed). Automatic: ${fmt(res.auto.cases)} cases, ${fmt(res.auto.controls)} controls.</p>`}
    ${t.unknownN && html`<p class="note">Some selected groups have no reported size, so totals are lower bounds.</p>`}`;
}

function sizeWord(d) {
  if (d < 0.2) return "very small";
  if (d < 0.5) return "small";
  if (d < 0.8) return "medium";
  return "large";
}

function Power({ res, s, set }) {
  const n1 = res.totals.cases;
  const n2 = res.totals.controls;
  const mAuto = largestPanel(res.rows) || 1000;
  const m = s.m || mAuto;
  const args = { n1, n2, alpha: s.a, m, power: s.pw };
  const d = detectableD(args);
  const p1 = detectableProportion({ ...args, p0: s.p0 });
  const field = (label, key, value, attrs) => html`
    <label>${label}<input type="number" value=${value} ...${attrs}
      onChange=${(e) => { const v = parseFloat(e.target.value); set({ [key]: isNaN(v) ? DEFAULTS[key] : v }); }} /></label>`;
  return html`
    <section class="panel" aria-labelledby="power-h">
      <h2 id="power-h">What could this pooled cohort detect?</h2>
      <p class="sub">Two-group comparison of ${fmt(n1)} cases and ${fmt(n2)} ${CONTROL_LABEL[s.ctrl]}, every antigen tested (Bonferroni). Normal approximations, for planning only; pooling studies also adds platform and batch effects that lower the real power.</p>
      <div class="power-inputs">
        ${field("Antigens tested", "m", m, { min: 1, step: 1, title: `Default: largest panel among the selected records (${fmt(mAuto)})` })}
        ${field("Significance (family)", "a", s.a, { min: 0.001, max: 0.2, step: 0.01 })}
        ${field("Power", "pw", s.pw, { min: 0.5, max: 0.99, step: 0.05 })}
        ${field("Control positivity", "p0", s.p0, { min: 0, max: 0.5, step: 0.01 })}
      </div>
      ${d == null ? html`<p class="note">Needs at least 2 cases and 2 controls.</p>` : html`
        <div class="power-out">
          <div class="box">
            <div class="label-caps">Mean signal difference</div>
            <div class="big">d ≥ ${d.toFixed(2)}</div>
            <p>An antigen whose mean reactivity differs by ${d.toFixed(2)} SD (${sizeWord(d)} effect) would be found with ${pct(s.pw)} power.</p>
          </div>
          <div class="box">
            <div class="label-caps">Seropositivity</div>
            <div class="big">${p1 == null ? "—" : "≥ " + pct(p1)}</div>
            <p>${p1 == null
              ? "No positivity rate in cases would reach significance with these numbers."
              : `An antibody present in ${pct(p1)} of cases, against ${pct(s.p0)} of controls, would be found with ${pct(s.pw)} power.`}</p>
          </div>
        </div>`}
    </section>`;
}

function Results({ ctx, res, s, set, antigen }) {
  const [code, setCode] = useState(null);
  const toggle = (r) => {
    const id = r.d.atlas_id;
    const inc = s.inc.filter((x) => x !== id);
    const exc = s.exc.filter((x) => x !== id);
    const want = !r.selected;
    if (want !== r.auto) (want ? inc : exc).push(id);
    set({ inc, exc });
  };
  const blocks = [];
  for (const r of res.rows) {
    if (!blocks.length || blocks[blocks.length - 1].id !== r.block) blocks.push({ id: r.block, rows: [] });
    blocks[blocks.length - 1].rows.push(r);
  }
  const selected = res.rows.filter((r) => r.selected);

  return html`
    <div class="results-head">
      <h2>${res.matched} record${res.matched === 1 ? "" : "s"} in ${res.blocks} independent group${res.blocks === 1 ? "" : "s"}</h2>
      <${CopyButton} text=${() => location.href} label="Copy link" />
      <button class="btn" onClick=${() => downloadCsv(ctx, res, s, antigen)}>Download CSV</button>
      <button class="btn" aria-pressed=${code === "r"} onClick=${() => setCode(code === "r" ? null : "r")}>R</button>
      <button class="btn" aria-pressed=${code === "py"} onClick=${() => setCode(code === "py" ? null : "py")}>Python</button>
      ${selected.length >= 2 && html`<a class="btn" href=${compareUrl([...selected].sort((a, b) => b.ev.caseN - a.ev.caseN).slice(0, MAX_COMPARE).map((r) => r.d.atlas_id))}
        title=${selected.length > MAX_COMPARE ? `The ${MAX_COMPARE} records with most cases` : "Side by side, with pooling checks"}>Compare ${Math.min(selected.length, MAX_COMPARE)} counted</a>`}
    </div>
    ${code && html`<${Code} text=${snippet(code, ctx, selected, s, antigen)} />`}
    ${blocks.map((b) => html`
      <div class=${"block" + (b.rows.length > 1 ? " multi" : "")}>
        ${b.rows.length > 1 && html`<div class="block-head">${b.rows.length} records that share specimens or measurements; the finder keeps the combination with the most cases.</div>`}
        ${b.rows.map((r) => html`<${Record} ctx=${ctx} r=${r} s=${s} antigen=${antigen} onToggle=${() => toggle(r)} />`)}
      </div>`)}`;
}

// "TRIM21 on HuProt v3 (GPL26811)" or a printed label to check.
function antigenEvidence(antigen, id) {
  const st = antigen && antigen.status.get(id);
  if (!st) return null;
  return st.hits.map((h) => (h.how === "gene"
    ? `${h.genes.join(", ")} on ${h.array.title} (${h.array.gpl})`
    : `label "${h.labels.slice(0, 2).join('", "')}" on ${h.array.title} (${h.array.gpl}), check`)).join("; ");
}

function Record({ ctx, r, s, antigen, onToggle }) {
  const d = r.d;
  const [cls, statusLabel] = STATUS[(d.curated_availability || {}).data_status] || STATUS.unknown;
  const multi = antibodyPlatforms(d, ctx).length > 1;
  const plats = antibodyPlatforms(d, ctx).map((p) => (p.info ? p.info.name : p.platform_id) + (multi && p.n_samples != null ? ` (n=${p.n_samples})` : ""));
  const controls = s.ctrl === "healthy" ? r.ev.healthy : s.ctrl === "other" ? r.ev.other : [...r.ev.healthy, ...r.ev.other];
  return html`
    <div class=${"rec" + (r.selected ? "" : " off")}>
      <input type="checkbox" checked=${r.selected} onChange=${onToggle} aria-label=${`Count ${d.atlas_id}`} />
      <div>
        <div class="top">
          <a class="id" href=${recordUrl(d.atlas_id)} title="Open in the catalog">${d.atlas_id}</a>
          <a class="title" href=${d.dataset_link} target="_blank" rel="noopener">${d.title}</a>
          <span class="counts">${fmt(r.ev.caseN)} cases · ${fmt(r.controlN)} controls</span>
        </div>
        <div class="chip-row">
          ${r.ev.cases.map((c) => html`<span class=${"chip" + (c.role === "disease_control" ? " role" : "")}>${c.name} · ${c.n ?? "n?"}</span>`)}
          ${controls.map((c) => html`<span class="chip" style="opacity:.75">${c.name} · ${c.n ?? "n?"}</span>`)}
        </div>
        <div class="facts">
          <span><b>Sample</b>${(d.sample_tissue || []).join(", ") || "—"}</span>
          <span><b>Platform</b>${plats.join("; ") || "—"}</span>
          <span class="dot-label"><span class=${"dot " + cls}></span>${statusLabel}</span>
          ${antigen && html`<span><b>Antigen</b>${antigenEvidence(antigen, d.atlas_id)}</span>`}
          ${(d.available_metadata || []).length > 0 && html`<span><b>Variables</b>${d.available_metadata.slice(0, 6).join(", ")}${d.available_metadata.length > 6 ? "…" : ""}</span>`}
        </div>
        ${r.excludedBy.length > 0 && html`<div class="why">Not counted: ${r.excludedBy.map((x) => `${REL_LABEL[x.type] || x.type} ${x.atlas_id} (${x.evidence})`).join("; ")}.</div>`}
        ${r.conflicts.length > 0 && html`<div class="why" style="color:var(--critical)">Overlaps ${r.conflicts.map((x) => x.atlas_id).join(", ")}, which is also counted.</div>`}
        ${r.warnings.length > 0 && html`<div class="chip-row">${r.warnings.map((w) => html`<span class="warn">${w.text}</span>`)}</div>`}
      </div>
    </div>`;
}

function snippet(lang, ctx, selected, s, antigen) {
  const ids = selected.map((r) => r.d.atlas_id);
  const dl = selected.filter((r) => (r.d.curated_availability || {}).data_status === "available").map((r) => r.d.atlas_id);
  const ag = antigen ? `, array carried ${antigen.name}` : "";
  return codeSnippet(lang, ids, dl, `antibodyome-atlas cohort finder: ${queryLabel(s.d, ctx)}${ag}, ${today()}, data ref "${REF}"`);
}

function downloadCsv(ctx, res, s, antigen) {
  const cell = csvCell;
  const header = ["atlas_id", "counted", "title", "cases", "controls", "case_groups", "sample_type", "platforms", "data_status", "geo_id", "link", "not_counted_because", "warnings", "citation"];
  if (antigen) header.push("antigen_on_array");
  const lines = [header.join(",")];
  for (const r of res.rows) {
    const d = r.d;
    const pub = d.publication_id ? ctx.pubById.get(d.publication_id) : null;
    lines.push([
      d.atlas_id, r.selected ? "yes" : "no", d.title, r.ev.caseN, r.controlN,
      r.ev.cases.map((c) => `${c.name} (${c.n ?? "?"})`).join("; "),
      (d.sample_tissue || []).join("; "),
      antibodyPlatforms(d, ctx).map((p) => (p.info ? p.info.name : p.platform_id)).join("; "),
      (d.curated_availability || {}).data_status, (d.source_ids || {}).geo_id, d.dataset_link,
      r.excludedBy.map((x) => `${REL_LABEL[x.type] || x.type} ${x.atlas_id}`).join("; "),
      r.warnings.map((w) => w.text).join("; "),
      pub ? pub.citation : "",
      ...(antigen ? [antigenEvidence(antigen, d.atlas_id)] : []),
    ].map(cell).join(","));
  }
  const ag = antigen ? `; array carried ${antigen.name} (GEO platform tables)` : "";
  lines.push("", cell(`# ${queryLabel(s.d, ctx)}${ag}; ${CONTROL_LABEL[s.ctrl]}; overlap policy ${s.pol}; data ref ${REF}; ${today()}; ${location.href}`));
  downloadText(lines.join("\n"), `atlas-cohorts-${today()}.csv`);
}

function Explainer() {
  return html`
    <div class="wrap">
      <div class="tiles" style="margin-top:26px">
        <div class="tile"><span class="l label-caps">1 · Matches subtypes</span><p class="note">Diseases follow the MONDO ontology: "lupus erythematosus" also finds systemic and cutaneous lupus.</p></div>
        <div class="tile"><span class="l label-caps">2 · Removes double counting</span><p class="note">Records that reuse the same specimens or scans are grouped, and only one combination per group is counted.</p></div>
        <div class="tile"><span class="l label-caps">3 · Estimates power</span><p class="note">See the smallest effect the pooled cohort could detect across every antigen on the array.</p></div>
        <div class="tile"><span class="l label-caps">4 · Exports</span><p class="note">Share the exact query as a link, or take the selection to R, Python or a spreadsheet.</p></div>
      </div>
    </div>`;
}

render(html`<${App} />`, document.getElementById("app"));
