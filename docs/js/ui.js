// Components shared by the site's pages.
import { html, useState, useMemo } from "../vendor/htm-preact-3.1.1.module.js";
import { diseaseSuggestions } from "./cohorts.js";

export function DiseasePicker({ ctx, onPick, placeholder = "Disease, e.g. lupus, Alzheimer, lung cancer…", autofocus = false, id = "suggest" }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const items = useMemo(() => diseaseSuggestions(q, ctx), [q, ctx]);
  const pick = (query) => { setQ(""); setOpen(false); onPick(query); };
  const onKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); setOpen(true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter" && items[active]) { e.preventDefault(); pick(items[active].query); }
    else if (e.key === "Escape") setOpen(false);
  };
  return html`
    <div class="picker">
      <input type="search" placeholder=${placeholder} value=${q} autofocus=${autofocus}
        role="combobox" aria-label="Disease" aria-expanded=${open && items.length > 0} aria-controls=${id} aria-autocomplete="list"
        aria-activedescendant=${open && items[active] ? `${id}-${active}` : undefined}
        onInput=${(e) => { setQ(e.target.value); setActive(0); setOpen(true); }}
        onFocus=${() => setOpen(true)} onBlur=${() => setOpen(false)} onKeyDown=${onKey} />
      ${open && items.length > 0 && html`
        <ul class="suggest" id=${id} role="listbox">
          ${items.map((it, i) => html`
            <li id=${`${id}-${i}`} role="option" aria-selected=${i === active} onMouseDown=${(e) => { e.preventDefault(); pick(it.query); }}>
              <span class="s-label">${it.label}${it.via && html` <span class="s-via">(${it.via})</span>`}</span>
              <span class="s-n">${it.records} record${it.records === 1 ? "" : "s"}</span>
            </li>`)}
        </ul>`}
    </div>`;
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
