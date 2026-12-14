// Antigen search page: was this antigen on the array of each record? State
// lives in the URL (?q=TRIM21&d=MONDO:...) so a search can be shared.
import { html, render, useState, useEffect, useMemo } from "../vendor/htm-preact-3.1.1.module.js";
import { resolveAntigen, antigenSearch, antigenStatus, reportedFindings, STATUS_ORDER } from "./antigens.js";
import { groupMatcher, evaluate, queryLabel } from "./cohorts.js";
import { csvCell } from "./catalog.js";
import { REF, loadAtlas, loadAntigens, loadReported, readParams, writeParams, today, codeSnippet, downloadText, recordUrl, compareUrl, MAX_COMPARE } from "./data.js";
import { DiseasePicker, AntigenPicker, CopyButton, Code } from "./ui.js";

const DEFAULTS = { q: "", d: "" };
const QUICK = ["TRIM21", "Ro60", "La", "Scl-70", "CENPB", "Jo-1", "GAD65", "IA-2", "AQP4", "TP53", "IFN-alpha", "dsDNA"];
const STATUS = {
  gene: { icon: "✓", label: "On the array", help: "by gene symbol or accession in the platform table" },
  name: { icon: "?", label: "Name match, check", help: "only a printed label matches; read it before relying on it" },
  absent: { icon: "–", label: "Not on the array", help: "the platform table is known and does not list it" },
  unknown: { icon: "·", label: "Content unknown", help: "no platform table: not in GEO, or none deposited" },
};
const KIND = { proteome: "proteome-scale", panel: "panel", peptides: "peptide library", no_table: "no table deposited" };
const fmt = (n) => (n == null ? "—" : n.toLocaleString("en-US"));
const plural = (n, w) => `${fmt(n)} ${w}${n === 1 ? "" : "s"}`;
const geoUrl = (acc) => `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${acc}`;
const refQs = REF !== "main" ? `&ref=${REF}` : "";

function App() {
  const [ctx, setCtx] = useState(null);
  const [ax, setAx] = useState(null);
  const [reported, setReported] = useState(null);
  const [error, setError] = useState(null);
  const [s, setS] = useState(() => readParams(DEFAULTS));
  const set = (patch) => setS((prev) => ({ ...prev, ...patch }));
  useEffect(() => {
    Promise.all([loadAtlas(), loadAntigens(), loadReported()])
      .then(([c, a, r]) => { setCtx(c); setAx(a); setReported(r); }, (e) => setError(e.message));
  }, []);
  useEffect(() => writeParams(s, DEFAULTS), [s]);
  if (error) return html`<div class="wrap empty"><div class="big">Could not load the atlas</div>${error}</div>`;
  if (!ctx || !ax) return html`<div class="loading">Loading the atlas and array contents…</div>`;
  return html`<${Search} ctx=${ctx} ax=${ax} reported=${reported} s=${s} set=${set} />`;
}

function Search({ ctx, ax, reported, s, set }) {
  const q = useMemo(() => resolveAntigen(ax, s.q), [ax, s.q]);
  const datasets = useMemo(() => {
    if (!s.d) return ctx.datasets;
    const match = groupMatcher(s.d, ctx);
    return ctx.datasets.filter((d) => evaluate(d, match).cases.length);
  }, [ctx, s.d]);
  const res = useMemo(() => {
    if (!q) return null;
    const out = antigenSearch(ax, datasets, q);
    // Findings of the publications behind these records.
    const pubs = new Set(datasets.map((d) => d.publication_id).filter(Boolean));
    out.reported = reportedFindings(reported, q).filter((r) => pubs.has(r.publication_id));
    const byPub = new Map();
    for (const r of out.reported) byPub.set(r.publication_id, [...(byPub.get(r.publication_id) || []), r]);
    for (const row of out.rows) row.reported = byPub.get(row.d.publication_id) || [];
    return out;
  }, [ax, datasets, q, reported]);

  return html`
    <section class="intro">
      <div class="wrap">
        <h1>Was this antigen on the array?</h1>
        <p>Type a gene symbol or a clinical name (Ro52, Scl-70, GAD65). The atlas reads the platform table each GEO series deposited, so you see which datasets <em>could</em> show antibodies to it, and the abstracts that report it as a finding.</p>
        ${q ? html`<${ChosenAntigen} ax=${ax} q=${q} onClear=${() => set({ q: "" })} />`
            : html`<${AntigenPicker} ax=${ax} onPick=${(v) => set({ q: v })} autofocus />
                   <div class="quick"><span class="label-caps">Try</span>${QUICK.map((x) => html`<button onClick=${() => set({ q: x })}>${x}</button>`)}</div>`}
        <div style="margin-top:10px">
          ${s.d ? html`<div class="chosen"><span class="name">${queryLabel(s.d, ctx)}</span>
                <span class="meta">only records that profiled it · ${plural(datasets.length, "record")}</span>
                <button class="btn" onClick=${() => set({ d: "" })}>All diseases</button></div>`
              : html`<div class="search-row"><div><span class="label-caps">Limit to a disease (optional)</span>
                <${DiseasePicker} ctx=${ctx} onPick=${(v) => set({ d: v })} id="disease-suggest" /></div></div>`}
        </div>
      </div>
    </section>
    <div class="wrap">
      ${res ? html`<${Results} ctx=${ctx} q=${q} res=${res} s=${s} />` : html`<${Coverage} ctx=${ctx} ax=${ax} />`}
    </div>`;
}

function ChosenAntigen({ ax, q, onClear }) {
  const names = q.symbols.flatMap((g) => ax.namesOf.get(g) || []);
  const how = q.via === "symbol" ? "HGNC gene symbol"
    : q.via === "name" ? "not a gene symbol on any array: searching printed labels only"
    : `${q.text} → ${q.symbols.join(", ")} (${q.via === "clinical" ? "clinical name" : "HGNC synonym"})`;
  return html`
    <div class="chosen">
      <span class="name">${q.symbols.length ? q.symbols.join(", ") : q.text}</span>
      <span class="meta">${how}${names.length ? ` · labels also matched as ${names.slice(0, 8).join(", ")}${names.length > 8 ? "…" : ""}` : ""}</span>
      <button class="btn" onClick=${onClear}>Change antigen</button>
    </div>`;
}

function St({ k, n }) {
  const st = STATUS[k];
  return html`<span class=${"st " + k}><span class="icon" aria-hidden="true">${st.icon}</span>${st.label}${n != null ? html` <span class="mono">${fmt(n)}</span>` : ""}</span>`;
}

function Results({ ctx, q, res, s }) {
  const [code, setCode] = useState(null);
  const match = useMemo(() => (s.d ? groupMatcher(s.d, ctx) : null), [ctx, s.d]);
  const size = (d) => (match ? evaluate(d, match).caseN : d.total_sample_n || 0);
  const groups = STATUS_ORDER.map((k) => ({ k, rows: res.rows.filter((r) => r.status === k).sort((a, b) => size(b.d) - size(a.d)) }));
  const found = [...groups[0].rows, ...groups[1].rows];
  const ids = found.map((r) => r.d.atlas_id);
  const dl = found.filter((r) => (r.d.curated_availability || {}).data_status === "available").map((r) => r.d.atlas_id);
  const name = q.symbols.length ? q.symbols.join(", ") : q.text;

  return html`
    <div class="tiles" style="margin-top:20px">
      ${STATUS_ORDER.map((k) => html`
        <div class="tile"><span class="n">${fmt(res.counts[k])}</span><span class="l"><${St} k=${k} /></span>
          <p class="note" style="margin-top:4px">${STATUS[k].help}</p></div>`)}
    </div>
    <div class="results-head" style="margin-top:18px">
      <h2>${plural(found.length, "record")} whose array carried ${name}${s.d ? ` · ${queryLabel(s.d, ctx)}` : ""}</h2>
      <${CopyButton} text=${() => location.href} label="Copy link" />
      <button class="btn" onClick=${() => downloadCsv(ctx, q, res, s, size)}>Download CSV</button>
      ${ids.length > 0 && html`
        <button class="btn" aria-pressed=${code === "r"} onClick=${() => setCode(code === "r" ? null : "r")}>R</button>
        <button class="btn" aria-pressed=${code === "py"} onClick=${() => setCode(code === "py" ? null : "py")}>Python</button>`}
      ${s.d ? html`<a class="btn primary" href=${`cohorts.html?d=${encodeURIComponent(s.d)}&ag=${encodeURIComponent(q.text)}&ctrl=any${refQs}`}
                title="Independent cases among these records, with overlaps removed">Count cohorts</a>`
            : null}
      ${found.length >= 2 && html`<a class="btn" href=${compareUrl(ids.slice(0, MAX_COMPARE))}
        title=${found.length > MAX_COMPARE ? `The ${MAX_COMPARE} largest` : "Side by side, with pooling checks"}>Compare ${Math.min(found.length, MAX_COMPARE)}</a>`}
    </div>
    ${!s.d && found.length > 0 && html`<p class="note">Limit to a disease above to count independent cases in the cohort finder.</p>`}
    ${code && html`<${Code} text=${codeSnippet(code, ids, dl, `antibodyome-atlas: records whose array carried ${name}${s.d ? `, ${queryLabel(s.d, ctx)}` : ""}, ${today()}, data ref "${REF}"`)} />`}
    <${Reported} ctx=${ctx} items=${res.reported} name=${name} />
    ${res.arrays.length > 0 && html`<${Arrays} arrays=${res.arrays} name=${name} />`}
    ${groups.map((g) => g.rows.length > 0 && html`<${Group} k=${g.k} rows=${g.rows} match=${match} size=${size}
        open=${g.k === "gene" || g.k === "name" || (g.k === "absent" && !found.length)} />`)}
    <p class="note">
      A record lists every platform of its GEO series; with several arrays, the antigen may be on only one of them. Platform tables can list
      clone or spot ids that no longer map to a gene, so an antigen missing from a table is very probably, not certainly, absent from the array.
    </p>`;
}

const DIRECTION = { higher_in_cases: "higher in", lower_in_cases: "lower in", associated: "associated with" };

function shortCitation(ctx, pid) {
  const pub = ctx.pubById.get(pid);
  if (!pub) return pid;
  const m = pub.citation.match(/^([^,.]+)[^“"]*[“"]?([^”"]*)/);
  return m && m[2] ? `${m[1]} et al. — ${m[2].replace(/[.,]$/, "")}` : pub.citation.slice(0, 120);
}

// What the papers say: one entry per finding, with the sentence it rests on.
function Reported({ ctx, items, name }) {
  const [all, setAll] = useState(false);
  if (!items) return null;
  const pubs = new Set(items.map((r) => r.publication_id));
  const shown = all ? items : items.slice(0, FIRST_ARRAYS);
  return html`
    <section class="arrays" aria-labelledby="reported-h">
      <h2 id="reported-h">Reported as a finding <span class="sub">${items.length
        ? `${plural(pubs.size, "publication")} name ${name} in their abstract`
        : `no abstract of these records names ${name} as a finding`}</span></h2>
      ${shown.map((r) => {
        const f = r.finding;
        const recs = ctx.datasets.filter((d) => d.publication_id === r.publication_id);
        return html`
          <div class="arr">
            <span class="t">${shortCitation(ctx, r.publication_id)}</span>
            <span class="k">${f.stage === "validated" ? "validated" : "discovery"}</span>
            <span class="ev"><span class="st gene"><span class="icon" aria-hidden="true">★</span>${r.antigens.map((a) => a.name).join(", ")}</span>
              ${` · ${DIRECTION[f.direction]}: ${f.comparison}`}${r.how === "name" ? " · matched by name" : ""}</span>
            <span class="ev"><q>${f.quote}</q></span>
            <span class="ev">${recs.map((d, i) => html`${i ? ", " : ""}<a href=${recordUrl(d.atlas_id)}>${d.atlas_id}</a>`)}</span>
          </div>`;
      })}
      ${items.length > shown.length && html`<div class="more"><button class="btn" onClick=${() => setAll(true)}>Show all ${items.length}</button></div>`}
      ${items.length > 0 && html`<p class="note" style="margin:0;padding:8px 12px">Read from abstracts only (an abstract names the headline findings, not every hit), with LLM assistance; not yet reviewed by a curator.</p>`}
    </section>`;
}

const FIRST_ARRAYS = 8;

function Arrays({ arrays, name }) {
  const [all, setAll] = useState(false);
  const shown = all ? arrays : arrays.slice(0, FIRST_ARRAYS);
  return html`
    <section class="arrays" aria-labelledby="arrays-h">
      <h2 id="arrays-h">Arrays carrying ${name} <span class="sub">${plural(arrays.length, "platform")} in these records</span></h2>
      ${shown.map((a) => html`
        <div class="arr">
          <span class="t"><a href=${geoUrl(a.array.gpl)} target="_blank" rel="noopener">${a.array.gpl}</a>${a.array.title}</span>
          <span class="k">${plural(a.records, "record")}</span>
          <span class="ev"><${St} k=${a.how} />${" "}
            ${a.how === "gene" ? `as ${a.genes.join(", ")}` : html`label ${a.labels.slice(0, 4).map((l, i) => html`${i ? ", " : ""}<q>${l}</q>`)}${a.labels.length > 4 ? "…" : ""}`}
            ${` · ${KIND[a.array.kind]}, ${a.array.kind === "proteome" ? plural(a.array.genes.size, "gene") : plural(a.array.features, "feature")}`}</span>
        </div>`)}
      ${arrays.length > shown.length && html`<div class="more"><button class="btn" onClick=${() => setAll(true)}>Show all ${arrays.length}</button></div>`}
    </section>`;
}

const PAGE = 60;

function Group({ k, rows, open, match, size }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, PAGE);
  return html`
    <details class="group" open=${open}>
      <summary><h2><${St} k=${k} /> <span class="sub">${plural(rows.length, "record")} · ${STATUS[k].help}</span></h2></summary>
      ${shown.map((r) => html`<${Row} r=${r} match=${match} size=${size} />`)}
      ${rows.length > shown.length && html`<div class="more"><button class="btn" onClick=${() => setAll(true)}>Show all ${fmt(rows.length)}</button></div>`}
    </details>`;
}

function Row({ r, match, size }) {
  const d = r.d;
  return html`
    <div class="row">
      <a class="id" href=${recordUrl(d.atlas_id)} title="Open in the catalog">${d.atlas_id}</a>
      <a class="title" href=${d.dataset_link} target="_blank" rel="noopener">${d.title}</a>
      <span class="counts">${match ? `${fmt(size(d))} cases` : d.total_sample_n != null ? `n=${fmt(d.total_sample_n)}` : "n?"}</span>
      <span class="ev">${evidence(r)}</span>
      ${r.reported.length > 0 && html`<span class="ev"><span class="st gene"><span class="icon" aria-hidden="true">★</span>Reported</span>${" "}
        ${r.reported.map((x) => `${DIRECTION[x.finding.direction]} ${x.finding.comparison} (${x.finding.stage})`).join("; ")}</span>`}
    </div>`;
}

function arrayName(a) {
  return html`${a.title} <span class="mono">(${a.gpl})</span>`;
}

function evidence(r) {
  if (r.status === "gene" || r.status === "name") {
    return r.hits.map((h, i) => html`${i ? "; " : ""}${h.how === "gene"
      ? html`on ${arrayName(h.array)} as ${h.genes.join(", ")}`
      : html`label ${h.labels.slice(0, 3).map((l, j) => html`${j ? ", " : ""}<q>${l}</q>`)} on ${arrayName(h.array)}`}`);
  }
  if (r.reason === "not_geo") return "Not in GEO, so no platform table to check.";
  if (!r.arrays.length) return "Its GEO platforms measure other analytes, not antibodies to printed antigens.";
  const known = r.arrays.filter((a) => a.kind === "proteome" || a.kind === "panel");
  const blind = r.arrays.filter((a) => !known.includes(a));
  return html`${known.length > 0 && html`Not listed on ${known.map((a, i) => html`${i ? ", " : ""}${arrayName(a)}`)}. `}
    ${blind.map((a, i) => html`${i ? ", " : ""}${arrayName(a)}`)}${blind.length > 0 && ": no antigen list in GEO."}`;
}

function Coverage({ ctx, ax }) {
  const stats = useMemo(() => {
    // An antigen that matches nothing is "absent" exactly where content is known.
    const probe = { symbols: [], terms: [] };
    let known = 0;
    for (const d of ctx.datasets) if (antigenStatus(ax, d.atlas_id, probe).status === "absent") known++;
    const arrays = [...ax.arrays.values()];
    return {
      known,
      proteome: arrays.filter((a) => a.kind === "proteome").length,
      panel: arrays.filter((a) => a.kind === "panel").length,
      blind: arrays.filter((a) => a.kind === "no_table" || a.kind === "peptides").length,
    };
  }, [ctx, ax]);
  return html`
    <div class="tiles" style="margin-top:26px">
      <div class="tile"><span class="n">${fmt(stats.known)} / ${fmt(ctx.datasets.length)}</span><span class="l label-caps">Records with known array content</span>
        <p class="note">GEO series whose every antibody platform deposited a table. The rest show as "content unknown".</p></div>
      <div class="tile"><span class="n">${fmt(ax.genes.length)}</span><span class="l label-caps">Genes on some array</span>
        <p class="note">Matched to HGNC symbols from accessions (RefSeq, GenBank, UniProt) or the symbols in the table.</p></div>
      <div class="tile"><span class="n">${stats.proteome} + ${stats.panel}</span><span class="l label-caps">Proteome arrays + panels</span>
        <p class="note">Panels also keep their printed names ("Ro52", "Beta 2 Glycoprotein 1") for name search. ${stats.blind} platforms list no antigens.</p></div>
      <div class="tile"><span class="n">${ax.generated}</span><span class="l label-caps">Index built</span>
        <p class="note">From GEO platform tables by <a href="https://github.com/ahcm088/antibodyome-atlas/blob/main/scripts/build_antigen_index.py" target="_blank" rel="noopener">build_antigen_index.py</a>.</p></div>
    </div>`;
}

function downloadCsv(ctx, q, res, s, size) {
  const header = ["atlas_id", "status", "title", s.d ? "cases" : "total_n", "found_on", "labels_matched", "arrays_checked", "reported_in_abstract", "geo_id", "link"];
  const lines = [header.join(",")];
  for (const k of STATUS_ORDER) {
    for (const r of res.rows.filter((x) => x.status === k)) {
      const d = r.d;
      lines.push([
        d.atlas_id, STATUS[k].label, d.title, s.d ? size(d) : d.total_sample_n,
        r.hits.filter((h) => h.how === "gene").map((h) => `${h.array.gpl} ${h.array.title}`).join("; "),
        r.hits.filter((h) => h.how === "name").flatMap((h) => h.labels.map((l) => `${h.array.gpl}: ${l}`)).join("; "),
        r.arrays.map((a) => a.gpl).join("; "),
        r.reported.map((x) => `${x.finding.direction} ${x.finding.comparison} (${x.finding.stage})`).join("; "),
        (d.source_ids || {}).geo_id, d.dataset_link,
      ].map(csvCell).join(","));
    }
  }
  const name = q.symbols.length ? q.symbols.join(", ") : q.text;
  lines.push("", csvCell(`# antigen ${name} (query "${q.text}", ${q.via})${s.d ? `; ${queryLabel(s.d, ctx)}` : ""}; array content from GEO platform tables; data ref ${REF}; ${today()}; ${location.href}`));
  downloadText(lines.join("\n"), `atlas-antigen-${slug(name)}-${today()}.csv`);
}

const slug = (x) => x.toLowerCase().replace(/[^a-z0-9]+/g, "-");

render(html`<${App} />`, document.getElementById("app"));
