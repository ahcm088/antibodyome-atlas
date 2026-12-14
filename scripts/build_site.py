"""Builds the GitHub Pages site into one folder:

- everything in docs/ (catalog, cohort finder, scripts, styles);
- data/metadata/: a snapshot of metadata/*.json from the same commit, so the
  pages always read data that matches their code;
- records/AAB-xxxxxx.html: one static page per record, readable without
  JavaScript, with schema.org Dataset JSON-LD for DATASET records so search
  engines (Google Dataset Search) can index them;
- records/index.html (a crawlable list of every record) and sitemap.xml.

Usage:
  python scripts/build_site.py --out _site [--site-url https://...]

Run by .github/workflows/pages.yml on every push to main. Standard library only.
"""
import argparse
import html
import json
import shutil
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE_URL = "https://ahcm088.github.io/antibodyome-atlas/"
REPO = "ahcm088/antibodyome-atlas"
DATA_FILES = ["datasets.json", "publications.json", "platforms.json", "link_status.json", "reported_antigens.json"]

ROLE = {"case": "case", "healthy_control": "healthy control", "disease_control": "disease control",
        "experimental_control": "experimental control", "technical_control": "technical control"}
REL = {"superseries_of": "superseries of", "subseries_of": "subseries of",
       "same_measurements": "same measurements as", "shared_samples": "shares specimens with",
       "sibling_subseries": "sibling subseries of"}
STATUS = {"available": "Available", "upon_request": "Upon request", "unavailable": "Not available", "unknown": "Unknown"}

e = html.escape


def words(v):
    return str(v).replace("_", " ")


def load(name):
    return json.loads((ROOT / "metadata" / name).read_text(encoding="utf-8"))


def siblings(datasets):
    """Subseries of one superseries count as a probable overlap (same rule as
    docs/js/cohorts.js, so the static pages and the catalog agree)."""
    out = {}
    for d in datasets:
        kids = [r["atlas_id"] for r in d.get("relations", []) if r["type"] == "superseries_of"]
        for a in kids:
            for b in kids:
                if a != b:
                    out.setdefault(a, []).append({"atlas_id": b, "type": "sibling_subseries", "evidence": "probable",
                                                  "basis": f"both subseries of {d['atlas_id']}"})
    return out


def relations_of(d, sib):
    recorded = d.get("relations", [])
    known = {r["atlas_id"] for r in recorded}
    return recorded + [r for r in sib.get(d["atlas_id"], []) if r["atlas_id"] not in known]


def json_ld(d, pub, plats, site_url):
    """schema.org Dataset. Google requires name and a description of 50+
    characters; everything else is what the record actually states."""
    ids = d.get("source_ids", {})
    identifiers = [d["atlas_id"]] + [x for x in (ids.get("geo_id"), ids.get("arrayexpress_id")) if x]
    identifiers += ids.get("other_accessions", [])
    description = " ".join((d.get("summary") or "").split())
    if len(description) < 50:
        groups = ", ".join(c["name"] for c in d.get("conditions", []))
        description = f"{d['title']}. Autoantibody profiling of {groups or 'human samples'}; record {d['atlas_id']} in the antibodyome-atlas."
    keywords = ["autoantibodies", "antibody profiling"] + [c["name"] for c in d.get("conditions", [])]
    keywords += d.get("sample_tissue", []) + plats
    ld = {
        "@context": "https://schema.org",
        "@type": "Dataset",
        "name": d["title"],
        "description": description[:5000],
        "url": f"{site_url}records/{d['atlas_id']}.html",
        "sameAs": d["dataset_link"],
        "identifier": identifiers,
        "keywords": list(dict.fromkeys(keywords)),
        "measurementTechnique": plats,
        "variableMeasured": ["autoantibody reactivity"] + d.get("available_metadata", []),
        "includedInDataCatalog": {"@type": "DataCatalog", "name": "antibodyome-atlas", "url": site_url},
    }
    if d.get("country"):
        ld["spatialCoverage"] = d["country"]
    if pub:
        ld["citation"] = f"https://doi.org/{pub['doi']}" if pub.get("doi") else pub["citation"]
    if d.get("total_sample_n"):
        ld["size"] = f"{d['total_sample_n']} samples"
    # </script> inside a value would end the script element early.
    return json.dumps(ld, ensure_ascii=False, indent=1).replace("</", "<\\/")


HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{description}">
<link rel="canonical" href="{canonical}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%230a0a0a'/%3E%3Crect x='2' y='2' width='4' height='4' fill='%230059d6'/%3E%3Crect x='10' y='2' width='4' height='4' fill='%23fff'/%3E%3Crect x='2' y='10' width='4' height='4' fill='%23fff'/%3E%3Crect x='10' y='10' width='4' height='4' fill='%230059d6'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="../css/base.css">
<link rel="stylesheet" href="../css/record.css">
{extra_head}
</head>
<body>
<header class="masthead">
  <div class="wrap">
    <a class="wordmark" href="../" aria-label="antibodyome-atlas"><span class="swatch"></span><span class="text">antibodyome-atlas</span></a>
    <nav>
      <a class="nav-link" href="../">Catalog</a>
      <a class="nav-link" href="../cohorts.html">Cohort finder</a>
      <a class="nav-link" href="../landscape.html">Landscape</a>
      <a class="nav-link" href="../antigens.html">Antigens</a>
      <a class="nav-link ext" href="https://github.com/{repo}" target="_blank" rel="noopener">GitHub</a>
      <button class="icon-btn" id="themeToggle" aria-label="Toggle dark mode" title="Toggle dark mode">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
      </button>
    </nav>
  </div>
</header>
"""

FOOT = """<footer>
  <div class="wrap">
    <div>Generated from the atlas JSON at build time.{note}</div>
    <div class="links">
      <a href="index.html">All records</a>
      <a href="https://github.com/{repo}/blob/main/schema/README.md" target="_blank" rel="noopener">Data model</a>
    </div>
  </div>
</footer>
<script src="../js/theme.js"></script>
</body>
</html>
"""


def dl(label, value):
    return f"<dt>{e(label)}</dt><dd>{value}</dd>" if value else ""


def record_page(d, ctx, site_url):
    pub = ctx["pubs"].get(d.get("publication_id"))
    plat_info = ctx["platforms"]
    ab_plats = [p for p in d.get("platforms", []) if plat_info.get(p["platform_id"], {}).get("measures_antibodies", True)]
    plat_names = [plat_info.get(p["platform_id"], {}).get("name", p["platform_id"]) for p in ab_plats]
    ids = d.get("source_ids", {})
    avail = d.get("curated_availability", {})
    prov = d.get("provenance", {})
    rels = relations_of(d, ctx["siblings"])
    atlas_id = d["atlas_id"]

    groups = ""
    for c in d.get("conditions", []):
        source = f'<div class="muted">from {e(c["source_collection"])}</div>' if c.get("source_collection") else ""
        n = c["n"] if c.get("n") is not None else "—"
        role = e(ROLE.get(c.get("role"), c.get("role") or "—"))
        mondo = f'<a href="https://monarchinitiative.org/{e(c["mondo_id"])}">{e(c["mondo_id"])}</a>' if c.get("mondo_id") else "—"
        groups += f'<tr><td>{e(c["name"])}{source}</td><td class="num">{n}</td><td>{role}</td><td>{mondo}</td></tr>'

    multi = len(d.get("platforms", [])) > 1
    platforms = ""
    for p, name in zip(ab_plats, plat_names):
        parts = [e(name)]
        if p.get("n_proteins_reported"):
            parts.append(f"{p['n_proteins_reported']:,} proteins")
        if multi and p.get("n_samples") is not None:
            parts.append(f"{p['n_samples']} samples")
        platforms += f"<li>{' · '.join(parts)}</li>"

    overlaps = ""
    for r in rels:
        basis = f' <span class="muted">{e(r["basis"])}</span>' if r.get("basis") else ""
        overlaps += (f'<li>{e(REL.get(r["type"], words(r["type"])))} <a href="{e(r["atlas_id"])}.html">{e(r["atlas_id"])}</a> '
                     f'<span class="evidence {e(r["evidence"])}">{e(r["evidence"])}</span>{basis}</li>')
    if not overlaps:
        overlaps = "<li>None detected</li>" if ids.get("geo_id") else "<li>Not checked (not deposited in GEO)</li>"
    accessions = []
    if ids.get("geo_id"):
        accessions.append(f"<a href=\"https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc={e(ids['geo_id'])}\">{e(ids['geo_id'])}</a>")
    if ids.get("arrayexpress_id"):
        accessions.append(f"<a href=\"https://www.ebi.ac.uk/biostudies/arrayexpress/studies/{e(ids['arrayexpress_id'])}\">{e(ids['arrayexpress_id'])}</a>")
    accessions += [e(x) for x in ids.get("other_accessions", [])]
    publication = ""
    if pub:
        publication = e(pub["citation"]) + (f" <a href=\"https://doi.org/{e(pub['doi'])}\">doi:{e(pub['doi'])}</a>" if pub.get("doi") else "")
    curation = " · ".join(filter(None, [
        "LLM-assisted" if prov.get("enrichment_method") == "llm_assisted" else "Manual",
        prov.get("curated_at"),
        f"reviewed by {prov['reviewed_by']}" + (f" on {prov['reviewed_at']}" if prov.get("reviewed_at") else "")
        if prov.get("reviewed_by") else "not yet human-reviewed",
    ]))
    case_mondo = next((c["mondo_id"] for c in d.get("conditions", []) if c.get("role") == "case" and c.get("mondo_id")), None)
    issue = f"https://github.com/{REPO}/issues/new?" + urllib.parse.urlencode({
        "title": f"[{atlas_id}] ",
        "body": f"Record: {atlas_id} ({d['title']})\nPage: {site_url}records/{atlas_id}.html\n\n"
                "What is wrong? Please name the field and the correct value, with a source (paper section, GEO page) if you can.\n\n",
    })

    buttons = [f"<a class=\"btn primary\" href=\"{e(d['dataset_link'])}\">View source ↗</a>",
               f"<a class=\"btn\" href=\"../?id={atlas_id}\">Open in catalog</a>"]
    if case_mondo:
        label = ctx["mondo_labels"].get(case_mondo, case_mondo)
        buttons.append(f"<a class=\"btn\" href=\"../cohorts.html?d={e(case_mondo)}\">Find cohorts: {e(label)}</a>")
    buttons.append(f"<a class=\"btn\" href=\"{e(issue)}\">Report a problem ↗</a>")

    summary = (d.get("summary") or "").strip()
    meta_desc = (summary or d["title"]).replace("\n", " ")[:300]
    extra_head = (f"<script type=\"application/ld+json\">\n{json_ld(d, pub, plat_names, site_url)}\n</script>"
                  if d.get("record_type") == "DATASET" else "")
    head = HEAD.format(title=e(f"{d['title']} · {atlas_id}"), description=e(meta_desc),
                       canonical=f"{site_url}records/{atlas_id}.html", extra_head=extra_head, repo=REPO)
    body = f"""
<main class="wrap record">
  <p class="crumbs"><a href="index.html">Records</a> / <span class="mono">{atlas_id}</span> · {'Dataset' if d.get('record_type') == 'DATASET' else 'Paper'} · {e(', '.join(d.get('organism', [])))}</p>
  <h1>{e(d['title'])}</h1>
  <div class="btn-row">{''.join(buttons)}</div>
  <div class="record-grid">
    <section>
      <h2 class="label-caps">Summary</h2>
      <p class="summary">{e(summary) or 'No summary available.'}</p>
      <h2 class="label-caps">Groups</h2>
      <div class="table-scroll"><table class="groups">
        <thead><tr><th>Group</th><th class="num">n</th><th>Role</th><th>MONDO</th></tr></thead>
        <tbody>{groups}</tbody>
      </table></div>
      <p class="muted">Distinct antibody-profiled samples: {d['total_sample_n'] if d.get('total_sample_n') is not None else 'not reported'}</p>
      <h2 class="label-caps">Overlaps with other records</h2>
      <ul class="plain">{overlaps}</ul>
    </section>
    <aside>
      <dl>
        {dl('Sample type', e(', '.join(d.get('sample_tissue', []))))}
        {dl('Study design', e(', '.join(words(x) for x in d.get('study_design', []))))}
        {dl('Platforms', f'<ul class="plain">{platforms}</ul>' if platforms else '')}
        {dl('Variables', e(', '.join(d.get('available_metadata', []))))}
        {dl('Isotype', e(', '.join(d.get('ig_type', []))))}
        {dl('Data', e(' · '.join(filter(None, [STATUS.get(avail.get('data_status'), avail.get('data_status')), ', '.join(words(x) for x in avail.get('data_content', [])), avail.get('notes')]))))}
        {dl('Accessions', ', '.join(accessions))}
        {dl('Country', e(', '.join(d.get('country', []))))}
        {dl('Publication', publication)}
        {dl('Curation', e(curation))}
      </dl>
    </aside>
  </div>
</main>
"""
    note = f' The same record in the interactive catalog: <a href="../?id={atlas_id}">{atlas_id}</a>.'
    return head + body + FOOT.format(note=note, repo=REPO)


def records_index(datasets, site_url):
    rows = "".join(
        f"<tr><td class=\"mono\"><a href=\"{d['atlas_id']}.html\">{d['atlas_id']}</a></td><td>{e(d['title'])}</td>"
        f"<td>{e(', '.join(d.get('organism', [])))}</td><td class=\"num\">{d['total_sample_n'] if d.get('total_sample_n') is not None else '—'}</td></tr>"
        for d in datasets)
    head = HEAD.format(title="All records · antibodyome-atlas", description="Every record in the antibodyome-atlas, one page each.",
                       canonical=f"{site_url}records/", extra_head="", repo=REPO)
    body = f"""
<main class="wrap record">
  <h1>All records</h1>
  <p class="muted">{len(datasets)} records. For search and filters, use the <a href="../">catalog</a>.</p>
  <div class="table-scroll"><table class="groups">
    <thead><tr><th>ID</th><th>Title</th><th>Organism</th><th class="num">N</th></tr></thead>
    <tbody>{rows}</tbody>
  </table></div>
</main>
"""
    return head + body + FOOT.format(note="", repo=REPO)


def sitemap(datasets, site_url):
    urls = [(site_url, None), (f"{site_url}cohorts.html", None), (f"{site_url}records/", None)]
    urls += [(f"{site_url}records/{d['atlas_id']}.html",
              (d.get("provenance") or {}).get("reviewed_at") or (d.get("provenance") or {}).get("curated_at")) for d in datasets]
    items = "".join(f"<url><loc>{e(u)}</loc>{f'<lastmod>{m}</lastmod>' if m else ''}</url>\n" for u, m in urls)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{items}</urlset>\n'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="_site")
    ap.add_argument("--site-url", default=SITE_URL)
    args = ap.parse_args()
    site_url = args.site_url.rstrip("/") + "/"
    out = Path(args.out)

    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "docs", out)
    (out / "data" / "metadata").mkdir(parents=True, exist_ok=True)
    for name in DATA_FILES:
        shutil.copy2(ROOT / "metadata" / name, out / "data" / "metadata" / name)

    datasets = load("datasets.json")
    mondo_path = ROOT / "docs" / "data" / "mondo_terms.json"
    ctx = {
        "pubs": {p["publication_id"]: p for p in load("publications.json")},
        "platforms": {p["platform_id"]: p for p in load("platforms.json")},
        "siblings": siblings(datasets),
        "mondo_labels": json.loads(mondo_path.read_text(encoding="utf-8"))["labels"] if mondo_path.exists() else {},
    }
    rec_dir = out / "records"
    rec_dir.mkdir()
    n_ld = 0
    for d in datasets:
        page = record_page(d, ctx, site_url)
        if "application/ld+json" in page:
            n_ld += 1
            ld = page.split('<script type="application/ld+json">', 1)[1].split("</script>", 1)[0]
            json.loads(ld.replace("<\\/", "</"))  # fail the build on invalid JSON-LD
        (rec_dir / f"{d['atlas_id']}.html").write_text(page, encoding="utf-8")
    (rec_dir / "index.html").write_text(records_index(datasets, site_url), encoding="utf-8")
    (out / "sitemap.xml").write_text(sitemap(datasets, site_url), encoding="utf-8")
    (out / ".nojekyll").write_text("", encoding="utf-8")
    print(f"{len(datasets)} record pages ({n_ld} with Dataset JSON-LD), data snapshot, sitemap -> {out}")


if __name__ == "__main__":
    main()
