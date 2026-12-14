// Components shared by the site's pages.
import { html, useState, useMemo, useRef } from "../vendor/htm-preact-3.1.1.module.js";
import { diseaseSuggestions } from "./cohorts.js";
import { antigenSuggestions } from "./antigens.js";

// Text box with a suggestion list. suggest(q) returns [{ value, label, via, n }];
// with freeText, Enter also accepts what was typed when nothing is highlighted.
function Combobox({ suggest, onPick, placeholder, label, autofocus = false, id, freeText = false, onFocus }) {
  const [q, setQ] = useState("");
  const [active, setActiveState] = useState(freeText ? -1 : 0);
  // Keys can arrive faster than renders; the ref always holds the latest.
  const activeRef = useRef(active);
  const setActive = (fn) => setActiveState((activeRef.current = typeof fn === "function" ? fn(activeRef.current) : fn));
  const [open, setOpen] = useState(false);
  const items = useMemo(() => suggest(q), [q, suggest]);
  const pick = (value) => { setQ(""); setOpen(false); onPick(value); };
  const onKey = (e) => {
    const cur = activeRef.current;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); setOpen(true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, freeText ? -1 : 0)); }
    else if (e.key === "Enter" && items[cur]) { e.preventDefault(); pick(items[cur].value); }
    else if (e.key === "Enter" && freeText && q.trim()) { e.preventDefault(); pick(q.trim()); }
    else if (e.key === "Escape") setOpen(false);
  };
  return html`
    <div class="picker">
      <input type="search" placeholder=${placeholder} value=${q} autofocus=${autofocus}
        role="combobox" aria-label=${label} aria-expanded=${open && items.length > 0} aria-controls=${id} aria-autocomplete="list"
        aria-activedescendant=${open && items[active] ? `${id}-${active}` : undefined}
        onInput=${(e) => { setQ(e.target.value); setActive(freeText ? -1 : 0); setOpen(true); }}
        onFocus=${() => { setOpen(true); if (onFocus) onFocus(); }} onBlur=${() => setOpen(false)} onKeyDown=${onKey} />
      ${open && items.length > 0 && html`
        <ul class="suggest" id=${id} role="listbox">
          ${items.map((it, i) => html`
            <li id=${`${id}-${i}`} role="option" aria-selected=${i === active} onMouseDown=${(e) => { e.preventDefault(); pick(it.value); }}>
              <span class="s-label">${it.label}${it.via && html` <span class="s-via">(${it.via})</span>`}</span>
              <span class="s-n">${it.n}</span>
            </li>`)}
        </ul>`}
    </div>`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function DiseasePicker({ ctx, onPick, placeholder = "Disease, e.g. lupus, Alzheimer, lung cancer…", autofocus = false, id = "suggest" }) {
  const suggest = useMemo(() => (q) => diseaseSuggestions(q, ctx)
    .map((it) => ({ value: it.query, label: it.label, via: it.via, n: plural(it.records, "record") })), [ctx]);
  return html`<${Combobox} suggest=${suggest} onPick=${onPick} placeholder=${placeholder} label="Disease" autofocus=${autofocus} id=${id} />`;
}

// ax may still be loading (null): the box then takes free text only.
export function AntigenPicker({ ax, onPick, onFocus, placeholder = "Antigen, e.g. TRIM21, Ro52, GAD65, dsDNA…", autofocus = false, id = "antigen-suggest" }) {
  const suggest = useMemo(() => (q) => (ax ? antigenSuggestions(ax, q) : [])
    .map((it) => ({ ...it, n: it.arrays ? `on ${plural(it.arrays, "array")}` : "name search" })), [ax]);
  return html`<${Combobox} suggest=${suggest} onPick=${onPick} onFocus=${onFocus} placeholder=${placeholder} label="Antigen"
    autofocus=${autofocus} id=${id} freeText />`;
}

export function CopyButton({ text, label = "Copy", className = "btn" }) {
  const [done, setDone] = useState(false);
  const copy = () => {
    const value = typeof text === "function" ? text() : text;
    navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1400); });
  };
  return html`<button class=${className} onClick=${copy}>${done ? "Copied" : label}</button>`;
}

export function Code({ text }) {
  return html`<div class="code"><pre>${text}</pre><${CopyButton} text=${text} /></div>`;
}
