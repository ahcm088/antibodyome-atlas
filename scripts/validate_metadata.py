"""Validates metadata/*.json against schema/*.schema.json.

Usage: python scripts/validate_metadata.py
"""
import json
from pathlib import Path

from jsonschema import Draft202012Validator

from atlas_common import METADATA_FUSED, METADATA_JUNK, METADATA_SYNONYMS

ROOT = Path(__file__).resolve().parent.parent

PAIRS = [
    ("datasets.json", "dataset.schema.json"),
    ("publications.json", "publication.schema.json"),
    ("platforms.json", "platform.schema.json"),
    ("link_status.json", "link_status.schema.json"),
    ("seeds.json", "seed.schema.json"),
    ("reported_antigens.json", "reported_antigens.schema.json"),
]


def check_references(datasets, publications, platforms):
    pub_ids = {p["publication_id"] for p in publications}
    plat_ids = {p["platform_id"] for p in platforms}
    antibody_plats = {p["platform_id"] for p in platforms if p.get("measures_antibodies", True)}
    atlas_ids = {d["atlas_id"] for d in datasets}
    synonym_of = {s: canon for canon, syns in METADATA_SYNONYMS.items() for s in syns}
    reciprocal = {"superseries_of": "subseries_of", "subseries_of": "superseries_of",
                  "same_measurements": "same_measurements", "shared_samples": "shared_samples"}
    relation_set = {(d["atlas_id"], r["atlas_id"], r["type"]) for d in datasets for r in d.get("relations") or []}
    errors = []
    for d in datasets:
        aid = d["atlas_id"]
        if d.get("publication_id") and d["publication_id"] not in pub_ids:
            errors.append(f"[{aid}] publication_id {d['publication_id']!r} not found in publications.json")
        for p in d.get("platforms", []):
            if p["platform_id"] not in plat_ids:
                errors.append(f"[{aid}] platforms references {p['platform_id']!r} not found in platforms.json")
        for rel in d.get("related_atlas_ids", []):
            if rel not in atlas_ids:
                errors.append(f"[{aid}] related_atlas_ids references unknown atlas_id {rel!r}")
        for r in d.get("relations") or []:
            if r["atlas_id"] not in atlas_ids:
                errors.append(f"[{aid}] relations references unknown atlas_id {r['atlas_id']!r}")
            elif (r["atlas_id"], aid, reciprocal[r["type"]]) not in relation_set:
                errors.append(f"[{aid}] relation {r['type']} -> {r['atlas_id']} has no reciprocal {reciprocal[r['type']]} entry")
        for term in d.get("available_metadata", []):
            if term in synonym_of:
                errors.append(f"[{aid}] available_metadata {term!r}: use canonical term {synonym_of[term]!r}")
            elif term in METADATA_JUNK or term in METADATA_FUSED:
                errors.append(f"[{aid}] available_metadata {term!r} is not a variable name")
        per_platform = [p.get("n_samples") for p in d.get("platforms", []) if p["platform_id"] in antibody_plats]
        total = d.get("total_sample_n")
        if total is not None and per_platform and all(isinstance(n, int) for n in per_platform):
            if not max(per_platform) <= total <= sum(per_platform):
                errors.append(f"[{aid}] total_sample_n {total} outside [max, sum] of platforms[].n_samples {per_platform}")
    return errors


def check_reported(reported, publications):
    """Quotes and HGNC symbols are checked by scripts/reported_antigens.py
    check, which needs the downloaded abstracts; this part runs anywhere."""
    pub_ids = {p["publication_id"] for p in publications}
    errors, seen = [], set()
    for r in reported:
        pid = r["publication_id"]
        if pid in seen:
            errors.append(f"[reported_antigens] {pid} listed twice")
        seen.add(pid)
        if pid not in pub_ids:
            errors.append(f"[reported_antigens] {pid} not found in publications.json")
        if (r["status"] == "findings") != bool(r["findings"]):
            errors.append(f"[reported_antigens] {pid}: status {r['status']!r} with {len(r['findings'])} findings")
    return errors


def main():
    total_errors = 0
    loaded = {}
    for data_file, schema_file in PAIRS:
        schema = json.loads((ROOT / "schema" / schema_file).read_text(encoding="utf-8"))
        data = json.loads((ROOT / "metadata" / data_file).read_text(encoding="utf-8"))
        loaded[data_file] = data
        validator = Draft202012Validator(schema)
        errors = []
        for i, item in enumerate(data):
            for err in validator.iter_errors(item):
                errors.append(f"[{data_file}#{i}] {err.json_path}: {err.message}")
        print(f"{data_file}: {len(data)} records, {len(errors)} errors")
        for e in errors[:20]:
            print("  " + e)
        total_errors += len(errors)

    ref_errors = check_references(loaded["datasets.json"], loaded["publications.json"], loaded["platforms.json"])
    ref_errors += check_reported(loaded["reported_antigens.json"], loaded["publications.json"])
    print(f"\nreferential integrity: {len(ref_errors)} errors")
    for e in ref_errors[:20]:
        print("  " + e)
    total_errors += len(ref_errors)

    print(f"\nTOTAL ERRORS: {total_errors}")
    raise SystemExit(1 if total_errors else 0)


if __name__ == "__main__":
    main()
