"""Finds GEO-deposited atlas records that share samples or measurements,
and proposes typed `relations` for curator review.

Three signals, strongest first:
  1. the same GSM accession in two series (GEO allows a sample in several
     series; a series containing all of another's GSMs is its superseries);
  2. raw files (.gpr etc.) with identical content under different GSMs,
     i.e. the same scan deposited again;
  3. the same internal sample label (GSM title or original file name) on
     different GSMs, i.e. the same specimens or donors measured again.
Signal 3 alone is only `probable`: generic labels ("prototype histone",
"subject hc 1") also collide across unrelated series, so every proposal
must be reviewed before it is applied.
Sibling subseries of one superseries are compared differently: there even
generic titles identify a subject, once the analyte is removed
("Patient#1-IgG" / "Patient#1-IgM"). A one-to-one match of every title is
`confirmed` shared_samples; a partial match is `probable`.

Usage:
  python scripts/detect_overlap.py detect [--report data/overlap_report.json]
  python scripts/detect_overlap.py apply data/overlap_report.json

`detect` downloads GEO sample metadata into data/geo_cache/ (git-ignored)
and writes the report. Delete the entries you reject from its "proposals"
list, then `apply` writes the rest into metadata/datasets.json as reciprocal
`relations` (and `related_atlas_ids`). Nothing is written without `apply`.
"""
import argparse
import collections
import gzip
import hashlib
import itertools
import json
import re
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "geo_cache"
GEO_SOFT = "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc={}&targ=gsm&form=text&view=brief"
GEO_FILE = "https://ftp.ncbi.nlm.nih.gov/geo/samples/{}nnn/{}/suppl/{}"
MIN_SHARED_LABELS = 3
FILES_TO_COMPARE = 2

# Labels too generic to identify a specimen across series.
GENERIC_LABEL = re.compile(
    r"(?i)^((healthy|normal|negative|positive)?\s*(control|patient|sample|serum|plasma|case|subject|hc|nc|pc)?[\s_#-]*\d{1,3}"
    r"|prototype .*|blank|buffer|empty)$"
)
RECIPROCAL = {"superseries_of": "subseries_of", "subseries_of": "superseries_of",
              "same_measurements": "same_measurements", "shared_samples": "shared_samples"}


def get(url, binary=False, tries=5):
    for i in range(tries):
        try:
            resp = requests.get(url, timeout=180)
            resp.raise_for_status()
            return resp.content if binary else resp.text
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(5 * (i + 1))


def fetch_series(gse):
    """GSM-level metadata for one series, cached as JSON."""
    path = CACHE / f"{gse}.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    samples, cur = [], None
    for line in get(GEO_SOFT.format(gse)).splitlines():
        if line.startswith("^SAMPLE = "):
            cur = {"gsm": line.split("=", 1)[1].strip(), "title": None, "supp_files": []}
            samples.append(cur)
        elif cur is not None and line.startswith("!Sample_title = "):
            cur["title"] = line.split("=", 1)[1].strip()
        elif cur is not None and re.match(r"!Sample_supplementary_file(_\d+)? = ", line):
            name = line.split("=", 1)[1].strip().rsplit("/", 1)[-1]
            if name and name.upper() != "NONE":
                cur["supp_files"].append(name)
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(samples), encoding="utf-8")
    time.sleep(0.4)  # NCBI asks for <= 3 requests/s without an API key
    return samples


def file_digest(gsm, name):
    """SHA-1 of a GSM's raw file, decompressed. Cached next to the metadata."""
    path = CACHE / "sha1.json"
    cache = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if name not in cache:
        raw = get(GEO_FILE.format(gsm[:-3], gsm, name), binary=True)
        if name.endswith(".gz"):
            raw = gzip.decompress(raw)
        cache[name] = hashlib.sha1(raw).hexdigest()
        path.write_text(json.dumps(cache, indent=0), encoding="utf-8")
    return cache[name]


def labels(sample):
    out = set()
    if sample["title"]:
        out.add(sample["title"].strip().lower())
    for name in sample["supp_files"]:
        stem = re.sub(r"^GSM\d+_", "", name)
        out.add(re.sub(r"(\.(gpr|txt|csv|tsv|dat|gz|zip))+$", "", stem, flags=re.I).lower())
    return {v for v in out if len(v) >= 4 and not GENERIC_LABEL.match(v)}


# Analyte tokens that distinguish sibling subseries measuring the same
# specimens ("Patient#1-IgG" / "Patient#1-IgM" / "Patient#1-C3").
ANALYTE = re.compile(r"(?i)(^|[\s_#-])(igg\d?|igm|iga\d?|ige|igd|c1q|c3|c4)(?=$|[\s_#-])")


def subject_label(sample):
    return ANALYTE.sub(r"\1", (sample["title"] or "").lower()).strip(" _#-")


def detect(report_path):
    datasets = json.loads((ROOT / "metadata" / "datasets.json").read_text(encoding="utf-8"))
    atlas_of = collections.defaultdict(list)
    for d in datasets:
        if d["source_ids"].get("geo_id"):
            atlas_of[d["source_ids"]["geo_id"]].append(d["atlas_id"])
    existing = {(d["atlas_id"], r["atlas_id"]) for d in datasets for r in d.get("relations") or []}
    series = {gse: fetch_series(gse) for gse in sorted(atlas_of)}
    gsms = {gse: {s["gsm"]: s for s in ss} for gse, ss in series.items()}

    # Superseries in the atlas, by subseries.
    parents = collections.defaultdict(set)
    for a, b in itertools.permutations(sorted(series), 2):
        if set(gsms[b]) and set(gsms[a]) > set(gsms[b]):
            parents[b].add(a)

    proposals = []

    def propose(a, b, rel_type, evidence, basis):
        for x in atlas_of[a]:
            for y in atlas_of[b]:
                if x != y and (x, y) not in existing:
                    proposals.append({"atlas_id": x, "relation": {"atlas_id": y, "type": rel_type,
                                                                  "evidence": evidence, "basis": basis}})

    for a, b in itertools.combinations(sorted(series), 2):
        ga, gb = set(gsms[a]), set(gsms[b])
        shared = ga & gb
        if shared:
            if ga >= gb or gb >= ga:
                sup, sub = (a, b) if ga >= gb else (b, a)
                propose(sup, sub, "superseries_of", "confirmed", f"GEO: {sup} contains all {len(shared)} GSMs of {sub}")
            else:
                propose(a, b, "same_measurements", "confirmed", f"GEO: {len(shared)} GSMs deposited in both {a} and {b}")
            continue

        # Sibling subseries: within one submission, even generic numbered
        # titles identify a subject, so compare them with the analyte removed.
        common_parent = sorted(parents[a] & parents[b])
        if common_parent:
            la = collections.Counter(subject_label(s) for s in gsms[a].values())
            lb = collections.Counter(subject_label(s) for s in gsms[b].values())
            shared = sorted((set(la) & set(lb)) - {""})
            if len(shared) >= MIN_SHARED_LABELS:
                one_to_one = set(la) == set(lb) and max(la.values()) == 1 and max(lb.values()) == 1
                propose(a, b, "shared_samples", "confirmed" if one_to_one else "probable",
                        f"both subseries of {common_parent[0]}; {len(shared)} of {sum(la.values())}/{sum(lb.values())} "
                        f"sample titles match once the analyte (IgG, IgM, C3...) is removed (e.g. {', '.join(shared[:3])})")
                continue

        by_label_a = collections.defaultdict(list)
        for s in gsms[a].values():
            for lab in labels(s):
                by_label_a[lab].append(s)
        matches = [(lab, sa, sb) for sb in gsms[b].values() for lab in labels(sb) for sa in by_label_a.get(lab, [])]
        shared_labels = sorted({lab for lab, _, _ in matches})
        if len(shared_labels) < MIN_SHARED_LABELS:
            continue

        compared = identical = 0
        for _, sa, sb in matches:
            if compared == FILES_TO_COMPARE:
                break
            fa = [f for f in sa["supp_files"] if not f.lower().endswith(".tar")]
            fb = [f for f in sb["supp_files"] if not f.lower().endswith(".tar")]
            if fa and fb:
                compared += 1
                identical += file_digest(sa["gsm"], fa[0]) == file_digest(sb["gsm"], fb[0])
        examples = ", ".join(shared_labels[:3])
        if compared and identical == compared:
            propose(a, b, "same_measurements", "confirmed",
                    f"{len(shared_labels)} shared sample labels (e.g. {examples}); {identical}/{compared} raw files compared are byte-identical")
        else:
            checked = f"; {identical}/{compared} raw files compared are identical" if compared else "; no raw files to compare"
            propose(a, b, "shared_samples", "probable",
                    f"{len(shared_labels)} shared sample labels on distinct GSMs (e.g. {examples}){checked}")

    report = {"generated_from": "GEO", "series_checked": len(series), "proposals": proposals}
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    counts = collections.Counter((p["relation"]["type"], p["relation"]["evidence"]) for p in proposals)
    print(f"checked {len(series)} series; {len(proposals)} new relations proposed: {dict(counts)}")
    print(f"review and prune {report_path}, then: python scripts/detect_overlap.py apply {report_path}")


def apply(report_path):
    path = ROOT / "metadata" / "datasets.json"
    datasets = json.loads(path.read_text(encoding="utf-8"))
    by_id = {d["atlas_id"]: d for d in datasets}
    added = 0
    for p in json.loads(report_path.read_text(encoding="utf-8"))["proposals"]:
        rel = p["relation"]
        pairs = [(p["atlas_id"], rel), (rel["atlas_id"], {**rel, "atlas_id": p["atlas_id"], "type": RECIPROCAL[rel["type"]]})]
        for src, r in pairs:
            d = by_id[src]
            rels = d.setdefault("relations", [])
            if not any(x["atlas_id"] == r["atlas_id"] and x["type"] == r["type"] for x in rels):
                rels.append(r)
                added += 1
            if r["atlas_id"] not in d.setdefault("related_atlas_ids", []):
                d["related_atlas_ids"].append(r["atlas_id"])
    path.write_text(json.dumps(datasets, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {added} relation entries (reciprocal); run scripts/validate_metadata.py")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("detect")
    d.add_argument("--report", type=Path, default=ROOT / "data" / "overlap_report.json")
    a = sub.add_parser("apply")
    a.add_argument("report", type=Path)
    args = parser.parse_args()
    detect(args.report) if args.cmd == "detect" else apply(args.report)


if __name__ == "__main__":
    main()
