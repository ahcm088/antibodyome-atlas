// Landscape page: disease x platform-family heatmap. Each cell links to the
// cohort finder with that disease and platform preselected.
import { html, render, useState, useEffect, useMemo } from "../vendor/htm-preact-3.1.1.module.js";
import { landscape, step, stepRanges } from "./landscape.js";
import { csvCell } from "./catalog.js";
import { REF, loadAtlas, readParams, writeParams, today, downloadText } from "./data.js";

const DEFAULTS = { rows: "disease", metric: "cases", top: 25 };
const METRIC = { cases: "independent cases", records: "records" };
const fmt = (n) => n.toLocaleString("en-US");
const refQs = REF !== "main" ? `&ref=${REF}` : "";

function App() {
  const [ctx, setCtx] = useState(null);
  const [error, setError] = useState(null);
  const [s, setS] = useState(() => readParams(DEFAULTS));
  const set = (patch) => setS((prev) => ({ ...prev, ...patch }));
  useEffect(() => { loadAtlas().then(setCtx, (e) => setError(e.message)); }, []);
  useEffect(() => writeParams(s, DEFAULTS), [s]);
  if (error) return html`<div class="wrap empty"><div class="big">Could not load the atlas</div>${error}</div>`;
  if (!ctx) return html`<div class="loading">Loading the atlas…</div>`;
  return html`<${Landscape} ctx=${ctx} s=${s} set=${set} />`;
}

function Landscape({ ctx, s, set }) {
  const grid = useMemo(() => landscape(ctx, { mode: s.rows, top: s.rows === "disease" ? s.top : 0 }), [ctx, s.rows, s.top]);
  const [tip, setTip] = useState(null);
  const max = grid.max[s.metric];
  const seg = (key, options) => html`
    <div class="seg" role="radiogroup">
      ${options.map(([v, label]) => html`<button role="radio" aria-checked=${s[key] === v} class=${s[key] === v ? "on" : ""}
        onClick=${() => set({ [key]: v })}>${label}</button>`)}
    </div>`;
  const colLabel = (c) => ctx.familyLabel.get(c.id) || c.id;

  const showTip = (e, r, c, cell) => {
    const box = e.currentTarget.getBoundingClientRect();
    setTip({ x: box.left + box.width / 2, y: box.top, r, c, cell });
  };

  const exportCsv = () => {
    const head = ["disease", "mondo_id", ...grid.cols.map(colLabel)];
    const lines = [head.map(csvCell).join(",")];
    for (const r of grid.rows) {
      lines.push([r.label, r.id, ...grid.cols.map((c) => grid.cells.get(`${r.id}|${c.id}`)[s.metric])].map(csvCell).join(","));
    }
    lines.push("", csvCell(`# ${METRIC[s.metric]} per disease x platform family; overlapping records collapsed (conservative); data ref ${REF}; ${today()}`));
    downloadText(lines.join("\n"), `atlas-landscape-${today()}.csv`);
  };

  return html`
    <section class="intro">
      <div class="wrap">
        <h1>Where is the data?</h1>
        <p>Autoantibody data by disease and platform. Each cell counts what the cohort finder would give you: ${s.metric === "cases"
          ? "independent cases, with records that reuse the same specimens counted once"
          : "records that profiled the disease on that platform"}. Empty cells are gaps. Click a cell to open those cohorts.</p>
      </div>
    </section>
    <div class="wrap">
      <div class="controls">
        <span class="label-caps">Rows</span>${seg("rows", [["disease", "Diseases"], ["category", "Disease categories"]])}
        <span class="label-caps">Show</span>${seg("metric", [["cases", "Independent cases"], ["records", "Records"]])}
        ${s.rows === "disease" && html`<span class="label-caps">Diseases</span>${seg("top", [[25, "Top 25"], [0, "All"]])}`}
        <button class="btn" style="margin-left:auto" onClick=${exportCsv}>Download CSV</button>
      </div>
      <${Legend} max=${max} metric=${s.metric} />
      <div class="heat-scroll" onScroll=${() => setTip(null)}>
        <table class="heat">
          <caption class="sr-only">${METRIC[s.metric]} by ${s.rows === "category" ? "disease category" : "disease"} and platform family</caption>
          <thead><tr>
            <th scope="col" class="corner"><span class="label-caps">${s.rows === "category" ? "Category" : "Disease"} / platform</span></th>
            ${grid.cols.map((c) => html`<th scope="col" class="col-h"><span>${colLabel(c)}</span><span class="sub">${c.records} rec.</span></th>`)}
          </tr></thead>
          <tbody>
            ${grid.rows.map((r) => html`<tr>
              <th scope="row" class="row-h"><a href=${`cohorts.html?d=${encodeURIComponent(r.id)}${refQs}`}>${r.label}</a><span class="sub">${r.records}</span></th>
              ${grid.cols.map((c) => {
                const cell = grid.cells.get(`${r.id}|${c.id}`);
                const v = cell[s.metric];
                const k = step(v, max);
                if (!v) return html`<td><span class="cell s0" aria-label=${`${r.label}, ${colLabel(c)}: no data`}>·</span></td>`;
                return html`<td><a class=${"cell s" + k}
                  href=${`cohorts.html?d=${encodeURIComponent(r.id)}&fam=${encodeURIComponent(c.id)}&ctrl=any${refQs}`}
                  aria-label=${`${r.label}, ${colLabel(c)}: ${fmt(v)} ${METRIC[s.metric]}`}
                  onMouseEnter=${(e) => showTip(e, r, c, cell)} onFocus=${(e) => showTip(e, r, c, cell)}
                  onMouseLeave=${() => setTip(null)} onBlur=${() => setTip(null)}>${v >= 1000 ? (v / 1000).toFixed(1) + "k" : v}</a></td>`;
              })}
            </tr>`)}
          </tbody>
        </table>
      </div>
      <p class="note">
        ${s.rows === "category" ? "Categories overlap: a disease counts under every category it belongs to (lupus is both autoimmune and connective tissue). " : ""}
        A record with several platforms counts in each of their columns. "Other arrays" are custom arrays that belong to no platform family.
        ${s.metric === "cases" ? " Some cells are lower bounds where group sizes were not reported." : ""}
      </p>
      ${tip && html`<${Tip} tip=${tip} metric=${s.metric} colLabel=${colLabel} />`}
    </div>`;
}

function Legend({ max, metric }) {
  const ranges = stepRanges(max);
  return html`
    <div class="legend" aria-label="Color scale">
      <span class="label-caps">${METRIC[metric]}</span>
      <span class="lg-i"><span class="sw s0">·</span><span class="lg-l">0</span></span>
      ${ranges.map((r, i) => r && html`<span class="lg-i"><span class=${"sw s" + (i + 1)}></span><span class="lg-l">${r[0] === r[1] ? fmt(r[0]) : `${fmt(r[0])}–${fmt(r[1])}`}</span></span>`)}
      <span class="lg-note">log scale</span>
    </div>`;
}

function Tip({ tip, metric, colLabel }) {
  const { cell, r, c } = tip;
  const style = `left:${tip.x}px; top:${tip.y}px`;
  return html`
    <div class="tip" style=${style} role="tooltip">
      <div class="tip-v">${metric === "cases" && cell.lowerBound ? "≥ " : ""}${fmt(cell[metric])} <span>${METRIC[metric]}</span></div>
      <div class="tip-sub">${metric === "cases" ? `${cell.records} record${cell.records === 1 ? "" : "s"}` : `${cell.lowerBound ? "≥ " : ""}${fmt(cell.cases)} independent cases`}</div>
      <div class="tip-k">${r.label} · ${colLabel(c)}</div>
      <div class="tip-hint">Click to open in the cohort finder</div>
    </div>`;
}

render(html`<${App} />`, document.getElementById("app"));
