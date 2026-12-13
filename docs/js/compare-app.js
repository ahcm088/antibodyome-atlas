// Compare page: records side by side, with the checks that matter before
// pooling them. ?ids=AAB-000001|AAB-000002 or, without it, this browser's basket.
import { html, render, useState, useEffect, useMemo } from "../vendor/htm-preact-3.1.1.module.js";
import { compareRecords } from "./compare.js";
import { csvCell } from "./catalog.js";
import { REF, loadAtlas, readParams, writeParams, today, codeSnippet, downloadText, readBasket, writeBasket, MAX_COMPARE } from "./data.js";
import { CopyButton, Code } from "./ui.js";

const DEFAULTS = { ids: [], diff: false };
const LEVEL = {
  bad: ["critical", "✕", "Do not pool as is"],
  warn: ["warning", "!", "Needs care"],
  ok: ["good", "✓", "OK"],
};

function App() {
  const [ctx, setCtx] = useState(null);
  const [error, setError] = useState(null);
  const [s, setS] = useState(() => {
    const p = readParams(DEFAULTS);
    return p.ids.length ? { ...p, fromBasket: false } : { ...p, ids: readBasket(), fromBasket: true };
  });
  const set = (patch) => setS((prev) => ({ ...prev, ...patch }));
  useEffect(() => { loadAtlas().then(setCtx, (e) => setError(e.message)); }, []);
  useEffect(() => {
    writeParams(s, DEFAULTS);
    if (s.fromBasket) writeBasket(s.ids);
  }, [s]);
  if (error) return html`<div class="wrap empty"><div class="big">Could not load the atlas</div>${error}</div>`;
  if (!ctx) return html`<div class="loading">Loading the atlas…</div>`;
  return html`<${Compare} ctx=${ctx} s=${s} set=${set} />`;
}

function Compare({ ctx, s, set }) {
  const [code, setCode] = useState(null);
  const ids = s.ids.filter((id) => ctx.byId.has(id)).slice(0, MAX_COMPARE);
  const cmp = useMemo(() => compareRecords(ctx, ids), [ctx, ids.join("|")]);
  const remove = (id) => set({ ids: s.ids.filter((x) => x !== id) });

  if (ids.length === 0) {
    return html`
      <section class="intro"><div class="wrap"><h1>Compare records</h1>
        <p>Nothing selected yet. Tick “Compare” on up to ${MAX_COMPARE} records in the <a href="./">catalog</a>, or use “Compare counted” in the <a href="cohorts.html">cohort finder</a>.</p></div></section>`;
  }
  const fields = s.diff ? cmp.fields.filter((f) => !f.same) : cmp.fields;
  const dl = cmp.records.filter((d) => d.curated_availability?.data_status === "available").map((d) => d.atlas_id);

  const exportCsv = () => {
    const lines = [["field", ...ids].map(csvCell).join(",")];
    for (const f of cmp.fields) lines.push([f.label, ...f.values].map(csvCell).join(","));
    lines.push("", "check,detail");
    for (const c of cmp.checks) lines.push([LEVEL[c.level][2], c.text].map(csvCell).join(","));
    lines.push("", csvCell(`# data ref ${REF}; ${today()}; ${location.href}`));
    downloadText(lines.join("\n"), `atlas-compare-${today()}.csv`);
  };

  return html`
    <section class="intro">
      <div class="wrap">
        <h1>Compare ${ids.length} record${ids.length === 1 ? "" : "s"}</h1>
        <p>Side by side, with the checks that matter before pooling them: shared specimens, platforms, sample types, isotypes, variables in common and data access.</p>
      </div>
    </section>
    <div class="wrap">
      ${cmp.checks.length > 0 && html`
        <section class="checks" aria-labelledby="checks-h">
          <h2 id="checks-h" class="label-caps">Before pooling</h2>
          <ul>${cmp.checks.map((c) => {
            const [cls, icon, label] = LEVEL[c.level];
            return html`<li class=${"check " + cls}><span class="icon" aria-hidden="true">${icon}</span><span class="lvl">${label}</span><span>${c.text}</span></li>`;
          })}</ul>
        </section>`}
      <div class="results-head">
        <label class="opt"><input type="checkbox" checked=${s.diff} onChange=${() => set({ diff: !s.diff })} />Only rows that differ</label>
        <span style="margin-left:auto"></span>
        <${CopyButton} text=${() => location.href} label="Copy link" />
        <button class="btn" onClick=${exportCsv}>CSV</button>
        <button class="btn" aria-pressed=${code === "r"} onClick=${() => setCode(code === "r" ? null : "r")}>R</button>
        <button class="btn" aria-pressed=${code === "py"} onClick=${() => setCode(code === "py" ? null : "py")}>Python</button>
      </div>
      ${code && html`<${Code} text=${codeSnippet(code, ids, dl, `antibodyome-atlas comparison, ${today()}, data ref "${REF}"`)} />`}
      <div class="cmp-scroll">
        <table class="cmp">
          <thead><tr>
            <th scope="col" class="field"></th>
            ${cmp.records.map((d) => html`<th scope="col">
              <div class="rec-h">
                <a class="mono" href=${`records/${d.atlas_id}.html`}>${d.atlas_id}</a>
                <button class="x" aria-label=${`Remove ${d.atlas_id}`} title="Remove" onClick=${() => remove(d.atlas_id)}>×</button>
              </div>
              <a class="t" href=${d.dataset_link} target="_blank" rel="noopener">${d.title}</a>
            </th>`)}
          </tr></thead>
          <tbody>
            ${fields.map((f) => html`<tr class=${f.same ? "" : "differs"}>
              <th scope="row" class="field">${f.label}${!f.same && html`<span class="tag">differs</span>`}</th>
              ${f.values.map((v) => html`<td>${v}</td>`)}
            </tr>`)}
          </tbody>
        </table>
      </div>
      ${s.diff && fields.length === 0 && html`<p class="note">Every field is the same across these records.</p>`}
      <p class="note">${s.fromBasket ? "This selection is kept in this browser. " : ""}Add records from the <a href="./">catalog</a> (up to ${MAX_COMPARE}).</p>
    </div>`;
}

render(html`<${App} />`, document.getElementById("app"));
