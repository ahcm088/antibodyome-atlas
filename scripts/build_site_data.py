"""Freezes the external reference data the site computes on, so visitors never
depend on a third-party API being up.

Currently one file, docs/data/mondo_terms.json: for every conditions[].mondo_id
in metadata/datasets.json, its MONDO label, synonyms and is_a ancestors (from
EBI OLS4), plus the labels of those ancestors. The cohort finder uses it to
match a disease together with its subtypes ("lupus" also finds cutaneous lupus).

Usage:
  python scripts/build_site_data.py            # fetch ids missing from the file
  python scripts/build_site_data.py --refresh  # refetch every id
  python scripts/build_site_data.py --check    # offline: fail if any id is missing

Run it after adding mondo_ids; CI runs --check.
"""
import argparse
import datetime
import json
import sys
import time
import urllib.parse
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATASETS = ROOT / "metadata" / "datasets.json"
OUT = ROOT / "docs" / "data" / "mondo_terms.json"
OLS_TERM = "https://www.ebi.ac.uk/ols4/api/ontologies/mondo/terms/{}"

# Roots and MONDO's "disease by ..." grouping classes match everything; a
# search for them is never what a biologist means.
SKIP_ANCESTORS = {"MONDO:0000001", "MONDO:0700096"}


def skip(obo_id):
    return not obo_id.startswith("MONDO:") or obo_id in SKIP_ANCESTORS or obo_id.startswith("MONDO:777")


def get(url, tries=5):
    for i in range(tries):
        try:
            resp = requests.get(url, timeout=60)
            resp.raise_for_status()
            return resp.json()
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))


def term_url(obo_id, suffix=""):
    iri = "http://purl.obolibrary.org/obo/" + obo_id.replace(":", "_")
    return OLS_TERM.format(urllib.parse.quote(urllib.parse.quote(iri, safe=""), safe="")) + suffix


def fetch(obo_id):
    term = get(term_url(obo_id))
    ancestors, page = [], 0
    while True:
        resp = get(term_url(obo_id, f"/ancestors?size=200&page={page}"))
        ancestors += [(t["obo_id"], t["label"]) for t in resp.get("_embedded", {}).get("terms", [])]
        page += 1
        if page >= resp["page"]["totalPages"]:
            break
    time.sleep(0.2)
    return {
        "label": term["label"],
        "synonyms": sorted(set(term.get("synonyms") or []) - {term["label"]}),
        "ancestors": sorted(a for a, _ in ancestors if not skip(a)),
    }, {a: label for a, label in ancestors if not skip(a)}


def used_ids():
    datasets = json.loads(DATASETS.read_text(encoding="utf-8"))
    return sorted({c["mondo_id"] for d in datasets for c in d.get("conditions", []) if c.get("mondo_id")})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    current = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"mapped": {}, "labels": {}}
    ids = used_ids()
    missing = [i for i in ids if args.refresh or i not in current["mapped"]]

    if args.check:
        if missing:
            print(f"{OUT.relative_to(ROOT)} lacks {len(missing)} mondo_id(s): {', '.join(missing)}")
            print("Run: python scripts/build_site_data.py")
            sys.exit(1)
        print(f"{OUT.relative_to(ROOT)} covers all {len(ids)} mondo_ids.")
        return

    mapped = {} if args.refresh else {i: current["mapped"][i] for i in ids if i in current["mapped"]}
    labels = {}
    for n, obo_id in enumerate(missing, 1):
        print(f"[{n}/{len(missing)}] {obo_id}")
        mapped[obo_id], anc_labels = fetch(obo_id)
        labels.update(anc_labels)
    # Keep labels only for ids still reachable from a mapped term.
    reachable = set(mapped) | {a for t in mapped.values() for a in t["ancestors"]}
    labels = {i: l for i, l in {**current["labels"], **labels}.items() if i in reachable}
    labels.update({i: t["label"] for i, t in mapped.items()})

    out = {
        "source": "MONDO is_a ancestors via EBI OLS4",
        "generated": datetime.date.today().isoformat(),
        "mapped": dict(sorted(mapped.items())),
        "labels": dict(sorted(labels.items())),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{len(mapped)} mapped terms, {len(labels)} labels -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
