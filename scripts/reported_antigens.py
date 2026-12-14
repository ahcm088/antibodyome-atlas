"""Curation helper for metadata/reported_antigens.json: the antigens each
publication reports as findings, read from its abstract.

  fetch   download every publication's abstract into data/abstracts/
          (git-ignored): PubMed by DOI or PMID, then Europe PMC, which also
          indexes preprints and conference abstracts.
  queue   print the abstracts of publications not yet in the file, N at a
          time, for a curator to read.
  check   offline: every quote must appear verbatim in its cached abstract,
          and every gene symbol must be a current HGNC symbol (from the
          cache of scripts/build_antigen_index.py). Skips what is not cached.

Usage:
  python scripts/reported_antigens.py fetch
  python scripts/reported_antigens.py queue [--n 10]
  python scripts/reported_antigens.py check
"""
import argparse
import csv
import json
import re
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
PUBLICATIONS = ROOT / "metadata" / "publications.json"
REPORTED = ROOT / "metadata" / "reported_antigens.json"
CACHE = ROOT / "data" / "abstracts"
HGNC = ROOT / "data" / "antigen_cache" / "hgnc_complete_set.txt"
EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"
EUROPEPMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"


def get(url, tries=4, **params):
    for i in range(tries):
        try:
            resp = requests.get(url, params=params, timeout=60)
            resp.raise_for_status()
            return resp
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))


def pmid_of(pub):
    m = re.search(r"(\d{6,9})", pub.get("pubmed_link") or "")
    if m:
        return m.group(1)
    if pub.get("doi"):
        ids = get(EUTILS + "esearch.fcgi", db="pubmed", term=f"{pub['doi']}[doi]", retmode="json").json()
        time.sleep(0.35)  # NCBI: <= 3 requests/s without an API key
        hits = ids["esearchresult"]["idlist"]
        return hits[0] if len(hits) == 1 else None
    return None


def pubmed_abstracts(pmids):
    """PMID -> (title, abstract). Labelled sections keep their label."""
    out = {}
    for i in range(0, len(pmids), 100):
        root = ET.fromstring(get(EUTILS + "efetch.fcgi", db="pubmed", id=",".join(pmids[i:i + 100]), retmode="xml").content)
        for art in root.iter("PubmedArticle"):
            pmid = art.findtext(".//PMID")
            parts = []
            for t in art.iterfind(".//Abstract/AbstractText"):
                text = " ".join("".join(t.itertext()).split())
                parts.append(f"{t.get('Label')}: {text}" if t.get("Label") else text)
            out[pmid] = ("".join(art.find(".//ArticleTitle").itertext()), " ".join(parts))
        time.sleep(0.35)
    return out


def europepmc_abstract(pub):
    q = f'DOI:"{pub["doi"]}"' if pub.get("doi") else None
    if not q:
        return None
    rs = get(EUROPEPMC, query=q, resultType="core", format="json").json().get("resultList", {}).get("result", [])
    if not rs or not rs[0].get("abstractText"):
        return None
    text = re.sub(r"<[^>]+>", " ", rs[0]["abstractText"])
    return rs[0].get("title"), " ".join(text.split())


def fetch():
    CACHE.mkdir(parents=True, exist_ok=True)
    pubs = [p for p in json.loads(PUBLICATIONS.read_text(encoding="utf-8")) if not (CACHE / f"{p['publication_id']}.json").exists()]
    print(f"{len(pubs)} publications to fetch")
    pmids = {}
    for n, p in enumerate(pubs, 1):
        pmids[p["publication_id"]] = pmid_of(p)
        if n % 25 == 0:
            print(f"  {n}/{len(pubs)} PMIDs looked up")
    abstracts = pubmed_abstracts([x for x in pmids.values() if x])
    for p in pubs:
        pmid = pmids[p["publication_id"]]
        entry = {"pmid": pmid, "source": None, "title": None, "abstract": None}
        if pmid in abstracts and abstracts[pmid][1]:
            entry.update(source="pubmed", title=abstracts[pmid][0], abstract=abstracts[pmid][1])
        else:
            got = europepmc_abstract(p)
            if got:
                entry.update(source="europepmc", title=got[0], abstract=got[1])
        (CACHE / f"{p['publication_id']}.json").write_text(json.dumps(entry, ensure_ascii=False, indent=1), encoding="utf-8")
    cached = [json.loads(f.read_text(encoding="utf-8")) for f in CACHE.glob("*.json")]
    print(f"{sum(bool(c['abstract']) for c in cached)} of {len(cached)} publications have an abstract")


def load_reported():
    return json.loads(REPORTED.read_text(encoding="utf-8")) if REPORTED.exists() else []


def queue(n):
    done = {r["publication_id"] for r in load_reported()}
    todo = [p for p in json.loads(PUBLICATIONS.read_text(encoding="utf-8")) if p["publication_id"] not in done]
    datasets = json.loads((ROOT / "metadata" / "datasets.json").read_text(encoding="utf-8"))
    print(f"{len(todo)} publications not yet curated\n")
    for p in todo[:n]:
        path = CACHE / f"{p['publication_id']}.json"
        c = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        # The atlas's own groups, so a finding gets the MONDO id already curated.
        groups = sorted({f"{g['name']} ({g.get('mondo_id') or '-'})" for d in datasets if d.get("publication_id") == p["publication_id"]
                         for g in d.get("conditions", []) if g.get("role") in ("case", "disease_control", None)})
        print(f"=== {p['publication_id']}\n{c.get('title') or p['citation'][:200]}\nGROUPS: {'; '.join(groups)}\n"
              f"{c.get('abstract') or '(no abstract cached)'}\n")


def check():
    # References and status consistency are in validate_metadata.py.
    reported = load_reported()
    symbols = None
    if HGNC.exists():
        symbols = {r["symbol"] for r in csv.DictReader(HGNC.read_text(encoding="utf-8").splitlines(), delimiter="\t")}
    errors, unchecked = [], 0
    for r in reported:
        pid = r["publication_id"]
        path = CACHE / f"{pid}.json"
        abstract = json.loads(path.read_text(encoding="utf-8"))["abstract"] if path.exists() else None
        if abstract is None:
            unchecked += 1
        for f in r["findings"]:
            if abstract is not None and " ".join(f["quote"].split()) not in abstract:
                errors.append(f"{pid}: quote not in the abstract: {f['quote'][:80]!r}")
            for a in f["antigens"]:
                for s in a["gene_symbols"]:
                    if symbols is not None and s not in symbols:
                        errors.append(f"{pid}: {s!r} is not a current HGNC symbol ({a['name']})")
    print(f"{len(reported)} publications, {sum(len(r['findings']) for r in reported)} findings, "
          f"{len(errors)} errors, {unchecked} without a cached abstract (quotes not checked)")
    for e in errors:
        print("  " + e)
    sys.exit(1 if errors else 0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["fetch", "queue", "check"])
    ap.add_argument("--n", type=int, default=10)
    args = ap.parse_args()
    {"fetch": fetch, "queue": lambda: queue(args.n), "check": check}[args.command]()


if __name__ == "__main__":
    main()
