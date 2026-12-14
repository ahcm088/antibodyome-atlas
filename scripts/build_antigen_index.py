"""Freezes which antigens were printed on the array of each GEO-deposited
record, so the site can answer "was this antigen on the array?" offline.

The content of an array comes from its GEO platform (GPL) table, not from the
paper. Each feature is resolved to an HGNC gene symbol:
  1. accessions (RefSeq, GenBank, UniProt, Ensembl) via mygene.info and the
     HGNC table;
  2. otherwise a symbol column (HuProt ORF, NAPPA SPOT_ID, ...): the current
     HGNC symbol, or a previous symbol naming one gene. Aliases are used only
     on proteome-scale arrays, where the column is systematic.
Small panels also keep their feature labels as printed ("Ro52", "Beta
2-glycoprotein"). The site matches those by name and shows the label, since
a name is weaker evidence than an identifier.

Output, docs/data/antigens.json:
  records  atlas_id -> GEO series and its GPLs
  arrays   GPL -> title, kind, feature count, gene set index, panel labels
  genes    sorted HGNC symbols; sets are delta-encoded indices into it
  synonyms symbol -> its previous symbols and HGNC aliases ("|"-joined), for
           search; limited to genes on some array
  clinical clinical autoantigen names -> symbols (CLINICAL below)

Usage:
  python scripts/build_antigen_index.py          # fetch what is not cached, rebuild
  python scripts/build_antigen_index.py --check  # offline: fail if a GEO record is missing

Downloads are cached in data/antigen_cache/ (git-ignored). Run after adding
or changing a geo_id; CI runs --check.
"""
import argparse
import collections
import csv
import datetime
import json
import re
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATASETS = ROOT / "metadata" / "datasets.json"
OUT = ROOT / "docs" / "data" / "antigens.json"
CACHE = ROOT / "data" / "antigen_cache"
GEO = "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc={}&targ=self&form=text&view={}"
HGNC = "https://storage.googleapis.com/public-download-files/hgnc/tsv/tsv/hgnc_complete_set.txt"
MYGENE = "https://mygene.info/v3/query"

# Platforms in atlas series that measure something other than antibodies to
# printed antigens: their tables list analytes or capture antibodies.
OTHER_ANALYTE = {
    "GPL14556": "cytokine and chemokine assay",
    "GPL22566": "antibody (capture) array",
    "GPL22567": "antibody (capture) array",
    "GPL22568": "antibody (capture) array",
    "GPL22569": "antibody (capture) array",
}
PROTEOME_MIN_GENES = 1000

# Clinical autoantigen names that HGNC lacks or maps elsewhere (HGNC lists
# "SSA" as a calreticulin alias). Used only to expand a search, never to
# resolve an array feature.
CLINICAL = {
    "Ro52": ["TRIM21"], "Ro60": ["RO60"], "Ro": ["TRIM21", "RO60"], "SSA": ["TRIM21", "RO60"],
    "SS-A": ["TRIM21", "RO60"], "La": ["SSB"], "SS-B": ["SSB"],
    "Sm": ["SNRPB", "SNRPD1", "SNRPD2", "SNRPD3"], "SmD": ["SNRPD1", "SNRPD2", "SNRPD3"],
    "RNP": ["SNRNP70", "SNRPA", "SNRPC"], "U1-RNP": ["SNRNP70", "SNRPA", "SNRPC"],
    "U1-70K": ["SNRNP70"], "Scl-70": ["TOP1"], "topoisomerase I": ["TOP1"],
    "Jo-1": ["HARS1"], "PL-7": ["TARS1"], "PL-12": ["AARS1"], "EJ": ["GARS1"], "OJ": ["IARS1"],
    "Mi-2": ["CHD4", "CHD3"], "SRP": ["SRP54"], "MDA5": ["IFIH1"], "TIF1-gamma": ["TRIM33"],
    "NXP2": ["MORC3"], "SAE": ["SAE1", "UBA2"], "Ku": ["XRCC6", "XRCC5"],
    "PM-Scl": ["EXOSC10", "EXOSC9"], "PM-Scl100": ["EXOSC10"], "PM-Scl75": ["EXOSC9"],
    "RNA polymerase III": ["POLR3A", "POLR3B"], "fibrillarin": ["FBL"],
    "ribosomal P": ["RPLP0", "RPLP1", "RPLP2"], "DFS70": ["PSIP1"], "LEDGF": ["PSIP1"],
    "Hu": ["ELAVL4", "ELAVL3", "ELAVL2"], "HuD": ["ELAVL4"], "Yo": ["CDR2", "CDR2L"],
    "Ri": ["NOVA1", "NOVA2"], "Ma2": ["PNMA2"], "Ta": ["PNMA2"], "CV2": ["DPYSL5"],
    "CRMP5": ["DPYSL5"], "Tr": ["DNER"], "GAD65": ["GAD2"], "GAD67": ["GAD1"],
    "IA-2": ["PTPRN"], "ZnT8": ["SLC30A8"], "AChR": ["CHRNA1"], "titin": ["TTN"],
    "NMDAR": ["GRIN1"], "NMDA receptor": ["GRIN1"], "CASPR2": ["CNTNAP2"],
    "AMPAR": ["GRIA1", "GRIA2"], "GABA-B receptor": ["GABBR1"], "DPPX": ["DPP6"],
    "GlyR": ["GLRA1"], "mGluR1": ["GRM1"], "mGluR5": ["GRM5"],
    "PR3": ["PRTN3"], "proteinase 3": ["PRTN3"], "myeloperoxidase": ["MPO"],
    "PLA2R": ["PLA2R1"], "tTG": ["TGM2"], "tissue transglutaminase": ["TGM2"],
    "thyroglobulin": ["TG"], "thyroid peroxidase": ["TPO"], "intrinsic factor": ["CBLIF"],
    "H+/K+ ATPase": ["ATP4A", "ATP4B"], "21-hydroxylase": ["CYP21A2"],
    "beta2GPI": ["APOH"], "beta 2-glycoprotein": ["APOH"], "beta 2-glycoprotein I": ["APOH"],
    "BP180": ["COL17A1"], "BP230": ["DST"], "collagen VII": ["COL7A1"],
    "SLA": ["SEPSECS"], "LKM-1": ["CYP2D6"], "LC-1": ["FTCD"], "PDC-E2": ["DLAT"],
    "gp210": ["NUP210"], "insulin": ["INS"], "IFN-alpha": ["IFNA2"], "IFN-omega": ["IFNW1"],
    "IFN-gamma": ["IFNG"], "GM-CSF": ["CSF2"], "calreticulin": ["CALR"],
}

ACC_COLUMN = re.compile(r"(?i)acc|database|uniprot|ensembl|identifier|^name$|^pt_list$")
SYMBOL_COLUMN = re.compile(r"(?i)^(orf|spot_id|antigen|antigen name|autoantigen|name|source molecule name|"
                           r"antigen source molecule|description)$")
LABEL_COLUMNS = ["antigen name", "antigen", "autoantigen", "source molecule name", "antigen source molecule",
                 "name", "full_name", "orf", "spot_id"]
ACCESSION = re.compile(r"\b((?:NM|NR|XM|XR|NP|XP)_\d+|ENSG\d{11}|[A-Z]{1,2}\d{5,6}|"
                       r"[OPQ]\d[A-Z0-9]{3}\d|[A-NR-Z]\d[A-Z][A-Z0-9]{2}\d)(?:\.\d+)?\b")
NOT_A_NAME = re.compile(r"^([ACDEFGHIKLMNPQRSTVWY-]{8,}"  # peptide sequence
                        r"|(?=.*\()(?:[ACDEFGHIKLMNPQRSTVWY]|\([A-Za-z0-9]{1,4}\))+"  # modified, "AK(Ac)S"
                        r"|[A-P]\s?\d{1,2}"  # grid position
                        r"|[A-Za-z]{2,}\d{3,}[A-Za-z0-9.]*"  # clone or spot id
                        r"|[\d.\s-]*|[?#].*|(?i:.*nonspot.*))$")
CONTROL = re.compile(r"(?i)\b(blank|empty|buffer|bare bead|positioning|unknown|control|anti-human|"
                     r"goat anti|alexa\w*|#n/a)\b")
WELL = re.compile(r"^[A-P]\s?\d{1,2}$")  # plate or grid position, "F10"


def get(url, tries=5, **kw):
    for i in range(tries):
        try:
            resp = requests.request("POST" if "data" in kw else "GET", url, timeout=300, **kw)
            resp.raise_for_status()
            return resp
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(5 * (i + 1))


def cached(name, url):
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        path.write_bytes(get(url).content)
        time.sleep(0.4)  # NCBI asks for <= 3 requests/s without an API key
    return path.read_text(encoding="utf-8")


def series_platforms(gse):
    return sorted(set(re.findall(r"^!Series_platform_id = (GPL\d+)", cached(f"{gse}.txt", GEO.format(gse, "brief")), re.M)))


def platform_table(gpl):
    text = cached(f"{gpl}.txt", GEO.format(gpl, "full"))
    title = fix_text(re.search(r"^!Platform_title = (.*)$", text, re.M).group(1))
    organisms = set(re.findall(r"^!Platform_organism = (.*)$", text, re.M))
    m = re.search(r"^!platform_table_begin\n(.*?)\n!platform_table_end", text, re.S | re.M)
    lines = [l for l in m.group(1).splitlines() if l.strip()] if m else []
    rows = list(csv.DictReader(lines, delimiter="\t", quoting=csv.QUOTE_NONE))
    return title, organisms, rows


class Genes:
    """HGNC symbols, with accession lookups cached from mygene.info."""

    def __init__(self):
        rows = list(csv.DictReader(cached("hgnc_complete_set.txt", HGNC).splitlines(), delimiter="\t"))
        self.symbols = {r["symbol"] for r in rows}
        self.upper = {s.upper(): s for s in self.symbols}
        self.by_entrez = {r["entrez_id"]: r["symbol"] for r in rows if r["entrez_id"]}
        self.prev = collections.defaultdict(set)
        self.alias = collections.defaultdict(set)
        self.by_acc = {}
        for r in rows:
            for p in filter(None, r["prev_symbol"].split("|")):
                self.prev[p.upper()].add(r["symbol"])
            for a in filter(None, r["alias_symbol"].split("|")):
                self.alias[a.upper()].add(r["symbol"])
            for col in ("ensembl_gene_id", "refseq_accession", "uniprot_ids"):
                for acc in filter(None, r[col].split("|")):
                    self.by_acc[acc] = r["symbol"]
        path = CACHE / "mygene.json"
        self.mygene = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        self.mygene_path = path

    def lookup_accessions(self, accs):
        todo = sorted({a for a in accs if a not in self.by_acc and a not in self.mygene})
        for i in range(0, len(todo), 1000):
            batch = todo[i:i + 1000]
            print(f"  mygene.info: {i + len(batch)}/{len(todo)} accessions")
            hits = collections.defaultdict(set)
            resp = get(MYGENE, data={"q": ",".join(batch), "scopes": "refseq,accession,uniprot",
                                     "fields": "symbol", "species": "human"}).json()
            for h in resp:
                if not h.get("notfound"):
                    hits[h["query"]].add(h["_id"])
            for a in batch:
                ids = hits.get(a, set())
                self.mygene[a] = next(iter(ids)) if len(ids) == 1 else None
            self.mygene_path.write_text(json.dumps(self.mygene, indent=0, sort_keys=True), encoding="utf-8")

    def from_accession(self, acc):
        return self.by_acc.get(acc) or self.by_entrez.get(self.mygene.get(acc) or "")

    def from_symbol(self, token, systematic):
        """Current symbol; in a systematic column also a previous symbol or an
        alias naming exactly one gene."""
        t = token.strip().upper()
        for key in (t, t.replace("-", "")):
            if key in self.upper:
                return self.upper[key]
        if not systematic or len(t) < 3:
            return None
        for table in (self.prev, self.alias):
            if len(table.get(t, ())) == 1:
                return next(iter(table[t]))
        return None


def symbol_tokens(value):
    """Uppercase gene-symbol-shaped tokens written in a free-text value: the
    whole value ("TPO", "C4A;C4B (PrEST ID: 29081)") or a parenthesised
    symbol ("BAI1-associated protein 2 (BAIAP2)")."""
    yield from re.findall(r"\(([A-Z][A-Z0-9-]+)\)", value)
    for part in re.split(r"[;,]", re.sub(r"\(.*?\)", "", value)):
        part = part.strip()
        if re.fullmatch(r"[A-Z][A-Z0-9-]{1,19}", part):
            yield part


def fix_text(s):
    """Undo GEO's double-encoded UTF-8 ("HuProtâ\x84¢" -> "HuProt™")."""
    for _ in range(3):
        try:
            fixed = s.encode("latin-1").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            break
        if fixed == s:
            break
        s = fixed
    return s.strip().strip('"\\').strip()


def label_of(row):
    lower = {k.strip().lower(): v for k, v in row.items() if k}
    for col in LABEL_COLUMNS + ["id"]:
        v = fix_text(lower.get(col) or "")
        if v:
            return v
    return ""


def symbol_columns(genes, rows):
    """Symbol columns split into systematic ones, where most values are
    already exact HGNC symbols (HuProt ORF, NAPPA SPOT_ID), and free text.
    Columns of grid positions ("A 1", "F10") are neither."""
    systematic, free = set(), set()
    for col in {c for r in rows for c in r if c and SYMBOL_COLUMN.match(c.strip())}:
        values = [r[col].strip() for r in rows if (r.get(col) or "").strip()]
        if not values or sum(bool(WELL.match(v)) for v in values) >= 0.5 * len(values):
            continue
        exact = sum(v.upper() in genes.upper for v in values)
        (systematic if exact >= 0.5 * len(values) else free).add(col)
    return systematic, free


def resolve(genes, rows, human):
    """The set of gene symbols on each row (empty when unresolved)."""
    if not human:
        return [set() for _ in rows]
    accs_per_row = []
    for r in rows:
        accs = []
        for col, v in r.items():
            if col and v and ACC_COLUMN.search(col):
                accs += ACCESSION.findall(v)
        accs_per_row.append(accs)
    genes.lookup_accessions(a for accs in accs_per_row for a in accs)
    systematic, free = symbol_columns(genes, rows)
    out = []
    for r, accs in zip(rows, accs_per_row):
        # A spot can be a complex listing each subunit ("Ku p70/p80").
        hits = {genes.from_accession(a) for a in accs} - {None}
        for col in sorted(systematic):
            hits = hits or {genes.from_symbol(r[col] or "", systematic=True)} - {None}
        for col in sorted(free):
            hits = hits or {next(filter(None, (genes.from_symbol(t, False) for t in symbol_tokens(r[col] or ""))), None)} - {None}
        out.append(hits)
    return out


def build_array(genes, gpl):
    title, organisms, rows = platform_table(gpl)
    entry = {"title": title, "features": len(rows)}
    if gpl in OTHER_ANALYTE:
        return {**entry, "kind": "other", "note": OTHER_ANALYTE[gpl]}, set()
    if not rows:
        return {**entry, "kind": "no_table"}, set()
    symbols = resolve(genes, rows, "Homo sapiens" in organisms)
    gene_set = set().union(*symbols)
    if len(gene_set) >= PROTEOME_MIN_GENES:
        return {**entry, "kind": "proteome"}, gene_set
    # Names are searched only where no gene was resolved. Sequences, clone ids
    # and control spots name nothing a biologist would type.
    labels = (label_of(r) for s, r in zip(symbols, rows) if not s)
    names = sorted({l for l in labels if l and not NOT_A_NAME.match(l) and not CONTROL.search(l)})
    if not gene_set and not names:
        return {**entry, "kind": "peptides"}, gene_set
    return {**entry, "kind": "panel", "labels": names}, gene_set


def geo_records():
    datasets = json.loads(DATASETS.read_text(encoding="utf-8"))
    return {d["atlas_id"]: d["source_ids"]["geo_id"] for d in datasets if d["source_ids"].get("geo_id")}


def delta(indices):
    prev, out = -1, []
    for i in sorted(indices):
        out.append(i - prev)
        prev = i
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    wanted = geo_records()

    if args.check:
        current = json.loads(OUT.read_text(encoding="utf-8"))["records"] if OUT.exists() else {}
        stale = sorted(a for a, gse in wanted.items() if current.get(a, {}).get("gse") != gse)
        stale += sorted(set(current) - set(wanted))
        if stale:
            print(f"{OUT.relative_to(ROOT)} is out of date for {len(stale)} record(s): {', '.join(stale)}")
            print("Run: python scripts/build_antigen_index.py")
            sys.exit(1)
        print(f"{OUT.relative_to(ROOT)} covers all {len(wanted)} GEO records.")
        return

    genes = Genes()
    records = {a: {"gse": gse, "arrays": series_platforms(gse)} for a, gse in sorted(wanted.items())}
    arrays, gene_sets = {}, {}
    for gpl in sorted({g for r in records.values() for g in r["arrays"]}):
        arrays[gpl], gene_sets[gpl] = build_array(genes, gpl)
        a = arrays[gpl]
        print(f"{gpl} {a['kind']:9} {a['features']:6} features {len(gene_sets[gpl]):6} genes  {a['title'][:60]}")

    all_genes = sorted(set().union(*gene_sets.values()))
    index = {g: i for i, g in enumerate(all_genes)}
    sets, set_of = [], {}
    for gpl in sorted(gene_sets):
        key = frozenset(gene_sets[gpl])
        if not key:
            continue
        if key not in set_of:
            set_of[key] = len(sets)
            sets.append(delta(index[g] for g in key))
        arrays[gpl]["set"] = set_of[key]

    present = set(all_genes)
    synonyms = collections.defaultdict(set)
    for table in (genes.prev, genes.alias):
        for name, syms in table.items():
            if name not in genes.upper:  # never shadow a current symbol
                for s in syms & present:
                    synonyms[s].add(name)
    for name, syms in CLINICAL.items():
        missing = set(syms) - genes.symbols
        if missing:
            sys.exit(f"CLINICAL {name!r}: not HGNC symbols: {sorted(missing)}")

    out = {
        "source": "GEO platform tables; gene symbols from HGNC, accessions via mygene.info",
        "generated": datetime.date.today().isoformat(),
        "records": records,
        "arrays": arrays,
        "genes": all_genes,
        "sets": sets,
        "synonyms": {s: "|".join(sorted(v)) for s, v in sorted(synonyms.items())},
        "clinical": CLINICAL,
    }
    OUT.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    kinds = collections.Counter(a["kind"] for a in arrays.values())
    print(f"{len(records)} records, {len(arrays)} arrays {dict(kinds)}, {len(all_genes)} genes, "
          f"{len(sets)} distinct gene sets -> {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
