"""Shared helpers for id generation and value normalization, used by
convert_legacy_xlsx.py, add_candidate.py, and seeds_csv_to_json.py."""
import re

ROOT_ATLAS_PREFIX = "AAB-"


def is_na(v):
    if v is None:
        return True
    if isinstance(v, str) and v.strip().upper() in ("", "NA"):
        return True
    return False


def slugify(text):
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return re.sub(r"-{2,}", "-", s)


def extract_doi(citation):
    if not citation:
        return None
    m = re.search(r"https?://doi\.org/(\S+?)[.,]?$", citation.strip())
    return m.group(1) if m else None


def extract_pmid(pubmed_link):
    if is_na(pubmed_link):
        return None
    m = re.search(r"/(\d+)/?$", pubmed_link.strip())
    return m.group(1) if m else None


def make_publication_id(citation, doi=None, pubmed_link=None):
    """Same derivation rule used across the codebase: prefer DOI, then PMID,
    then a slug of the citation text — so independently-run enrichment always
    lands on the same publication_id as an existing record for the same paper."""
    doi = doi or extract_doi(citation)
    pmid = extract_pmid(pubmed_link)
    if doi:
        return f"doi-{slugify(doi)}"
    if pmid:
        return f"pmid-{pmid}"
    return f"cite-{slugify(citation[:60])}"


def make_platform_id(name):
    return slugify(name)


# Canonical available_metadata terms -> spellings found in the data. Only the
# variables people filter on; study-specific variables stay as the source
# names them. validate_metadata.py rejects any synonym listed here.
METADATA_SYNONYMS = {
    "age": ["Age", "age,", "HuProt: age", "BCBIO: age", "COVID-19 age", "thymoma patient age", "age at interview"],
    "sex": ["Sex", "gender", "COVID-19 sex", "thymoma patient sex"],
    "race/ethnicity": ["race", "ethnicity", "ethnic group", "race/ethniticity", "self-identified race/ethniticity",
                       "thymoma patient ethnicity"],
    "body mass index": ["BMI", "bmi", "Body mass index", "body mass index (BMI)"],
    "height": [],
    "weight": [],
    "country": ["Country", "country of birth"],
    "smoking": ["smoker", "smoke", "Smoker", "smoking history", "smoking status", "Current smoking", "pack-years",
                "mean pack-years", "categories of pack-years smoking", "smoking years", "years of smoking",
                "cigarretes per day", "<20 pack years"],
    "alcohol": ["drinker", "drinking", "Drinking alcohol", "alcohol coonsumption"],
    "diagnosis": ["disease", "condition", "disease status", "disease state", "Revised diagnosis (WHO 2016)"],
    "disease stage": ["stage", "Stage", "clinical stage", "disease staging", "COVID-19 disease stage"],
    "TNM stage": ["TNM", "TNM Stage", "TNm stage"],
    "tumor stage": [],
    "disease subtype": ["subgroup"],
    "disease severity": ["COVID-19 disease severity"],
    "disease duration": ["years of disease duration", "time since diagnosis"],
    "age at onset": ["Age of onset", "age at disease onset", "age at symptom onset"],
    "age at diagnosis": ["Age of diagnosis"],
    "histology": ["histologic type", "Histological type", "histological type", "histo type"],
    "tumor differentiation": ["differentiation", "Differentation", "differentitation"],
    "lymph node metastasis": ["Lymph node Metastasis", "Lymph nodes metastasis", "lymph node metastasis status"],
    "distant metastasis": ["Distant Metastasis"],
    "tumor grade": ["grade", "disease grade", "Initial Grade"],
    "Gleason grade": ["Gleason grate"],
    "treatment": ["Treatment", "medications", "medication", "COVID-19 medications"],
    "comorbidities": ["Chronic diseases", "COVID-19 comorbidities"],
    "family history": ["family_history", "Familiarity for allergy/autoimmunity"],
    "medical history": ["Past Medical History", "clinical history", "case history"],
    "outcome": ["COVID-19 outcome"],
    "time point": ["timepoint", "collection time point", "disease timepoint", "treatment timepoint"],
    "subject identifier": ["patient identifier", "patient ID", "participant identifier (barcode_pub)", "study ID"],
    "specimen type": ["sample tissue", "specimen type (serum or CSF)", "CSF versus plasma compartment"],
    "cohort": ["study cohort"],
    "array batch": ["printing batch", "array lot", "array printing lot"],
    "C-reactive protein": ["crp", "C-reactive protein (CRP)"],
    "erythrocyte sedimentation rate": ["erythrocyte sedimentation rate (ESR)"],
    "alpha-fetoprotein": ["AFP", "serum AFP", "alpha-fetoprotein levels"],
    "lactate dehydrogenase": ["lactic dehydrogenase", "Baseline LDH (U/L)"],
    "anti-CCP antibody": ["anti-cyclic citrulinnated protein", "anti-cyclic citrullinated peptide"],
    "MMSE score": ["mini mental state exam (mmse) score", "Mini Mental State Exam (MMSE) Score", "MMSE neuropsychological score"],
    "EDSS score": ["Expanded Disability Status Scale score", "expanded disability status scale"],
    "ECOG performance status": ["Eastern Cooperative Oncology Group", "Baseline ECOG"],
    "BCLC stage": ["BCLC Stage", "Barcelona Clinic Liver Cancer"],
    "Child-Pugh class": ["Child-Pugh", "Child Pugh Grading"],
    "blood pressure": ["Systolic pressure", "Diastolic pressure", "systolic blood pressure", "diastolic blood pressure"],
}
# Conversion artifacts with no meaning as a variable name.
METADATA_JUNK = {"no", "yes", "0"}
# Two variables fused into one string by the legacy conversion.
METADATA_FUSED = {"sex, disease stage": ["sex", "disease stage"]}


def normalize_metadata_terms(terms):
    """Map available_metadata values onto canonical terms, dropping junk and
    duplicates while keeping first-seen order."""
    lookup = {syn: canon for canon, syns in METADATA_SYNONYMS.items() for syn in syns}
    out = []
    for t in terms:
        for part in METADATA_FUSED.get(t, [t]):
            part = part.strip()
            if part and part not in METADATA_JUNK:
                out.append(lookup.get(part, part))
    return list(dict.fromkeys(out))


def next_atlas_id(existing_datasets):
    max_n = 0
    for d in existing_datasets:
        m = re.match(rf"^{ROOT_ATLAS_PREFIX}(\d{{6}})$", d["atlas_id"])
        if m:
            max_n = max(max_n, int(m.group(1)))
    return f"{ROOT_ATLAS_PREFIX}{max_n + 1:06d}"
