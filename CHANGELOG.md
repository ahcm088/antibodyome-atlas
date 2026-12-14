# Changelog

Changes to the atlas **data and schema** (`metadata/`, `schema/`). The R and
Python clients are versioned separately (`python-v*` tags, `r-package/DESCRIPTION`).

Data releases are git tags `vMAJOR.MINOR.PATCH`, readable with
`ref="vX.Y.Z"` in both clients:

- **MAJOR** — a schema change that breaks existing consumers (field removed,
  renamed, or its meaning changed).
- **MINOR** — new records or new optional fields.
- **PATCH** — corrections to existing records only.

## [Unreleased]

### Added
- `metadata/reported_antigens.json` (schema `reported_antigens.schema.json`): the antigens each of the 259 publications reports as findings, read from its abstract with the sentence each finding rests on. 158 publications name at least one antigen (197 findings, 428 genes; 113 findings stated as validated), 94 abstracts name none, 7 have no abstract. LLM-assisted and not yet reviewed. `scripts/reported_antigens.py` fetches the abstracts (PubMed, Europe PMC), lists what is left to curate and checks every quote and HGNC symbol.
- Site: the antigen search also shows which abstracts report the antigen as a finding, including papers outside GEO whose array content is unknown.
- Site: antigen search (`antigens.html`): was an antigen on the array of each record? It reads the GEO platform tables, frozen with HGNC symbols in `docs/data/antigens.json` by `scripts/build_antigen_index.py`, which CI checks.
  - Searches accept gene symbols, old symbols and clinical names (Ro52, Scl-70, GAD65).
  - Small panels can also be searched by their printed names.
  - The cohort finder can keep only records whose array carried an antigen (`?ag=`).
- Site: landscape page, a heatmap of disease or MONDO category against platform family. Each cell holds independent cases or records and links into the cohort finder.
- Site: comparison page for up to 6 records side by side, with pooling checks: shared specimens, organism, platform, sample type, isotype, common variables and data access. Records are picked from the catalog or the cohort finder.
- Site: the cohort finder can select custom arrays without a platform family ("Other arrays").
- Site: a static page per record (`records/AAB-xxxxxx.html`) with schema.org Dataset JSON-LD for DATASET records, a crawlable record list and `sitemap.xml`. These are built by `scripts/build_site.py` and deployed by the `pages.yml` workflow with a snapshot of `metadata/` from the same commit.
- Site: the catalog is rebuilt as a faceted search, with:
  - a MONDO disease filter;
  - live-counted filters for the curated fields (design, sample type, platform, variables, overlap, curation);
  - overlap and review badges;
  - a full record view, with a link per record (`?id=`);
  - CSV, DOI and R/Python export;
  - pre-filled issue links.
- Site: cohort finder (`docs/cohorts.html`). It finds the records profiling a disease and its MONDO subtypes, and counts only an overlap-free combination of them. Subseries of one GEO superseries count as a probable overlap. It estimates the detectable effect of the pooled cohort. Everything is computed in the browser; `docs/data/mondo_terms.json` is the frozen MONDO hierarchy, checked in CI.
- 50 records (AAB-000260 to AAB-000309), 48 publications, 5 platforms (PR #1).
- CI validates `metadata/` against `schema/` on every pull request and push to `main`.
- `relations`: typed, reciprocal links between records with their evidence.
  72 links from GEO: 38 superseries, 14 `same_measurements` (confirmed by shared
  GSMs or byte-identical raw files, e.g. AAB-000042 to 046 reuse the same
  ProtoArray scans), 20 `shared_samples` (probable: shared sample labels, e.g.
  the 90 PBCS sera across AAB-000033 to 037). Re-runnable with
  `scripts/detect_overlap.py`; proposals are applied only after review.
- `conditions[].source_collection` on 29 groups in 15 records where the sources
  name the cohort, biobank or trial (PBCS, DoDSR, SHIP, ABCoN, NCT ids, ...).
- `platforms[].n_samples`: samples assayed on each platform, set on all 28
  multi-platform records (GEO: GSMs per GPL; papers: methods/abstract), and
  `null` where the source does not give the split. Example: AAB-000069 (lung
  cancer, n=196) has 16 samples on HuProt v4 and 180 on a custom array.

- `conditions[].role` (case / healthy, disease, experimental or technical
  control) on every group; `conditions[].mondo_id` on 303 human disease
  groups (exact MONDO label/synonym matches plus 14 verified mappings).
- `study_design` tags on every record (case_control 219, case_only 66,
  disease_control 61, animal_model 43, intervention 26, longitudinal 22,
  healthy_cohort 6, continuous_outcome 5, methods_or_review 5, in_vitro 3).
  Longitudinal/intervention/continuous tags come from keyword candidates
  reviewed against titles, pending curator review.

- Platforms: `family`, `version`, `technology` (now an enum, filled on all
  but one) and `measures_antibodies`.

### Changed
- **Platform ids (breaking, before the first data release):** 7 composite
  entries that listed several arrays as one are split into one platform per
  array (8 new component entries). 6 spelling duplicates are merged:
  `huprot-v-3-1` → `huprot-human-proteome-microarray-v3-1`,
  `huprot-human-proteome-microarray-v2` → `...-v2-0`,
  `invitrogen-protoarray-v4` → `...-v4-0`,
  `protoarray-human-protein-microarray-v3-0` → `invitrogen-protoarray-v3-0`,
  `nappa` and `nucleic-acid-programmable-protein-array` →
  `nucleic-acid-programmable-protein-array-nappa`. 142 → 137 platforms.
- `available_metadata`: about 40 core variables mapped onto canonical terms
  (482 → 363 distinct values). Records listing each now: sex 142, age 125,
  disease stage 22, race/ethnicity 21 (was 1 under that name), smoking 14,
  body mass index 11. Conversion artifacts (`no`, `yes`, `0`) removed and
  `sex, disease stage` split. The validator rejects known synonyms, and
  `add_candidate.py` maps them automatically.
- `sample_tissue` is a controlled vocabulary (12 terms, UBERON ids in
  `schema/README.md`). The legacy `Plasma/Serum` bucket (252 records) is split
  by each record's own text: 164 Serum, 30 Plasma, 13 both, 45
  `Serum or plasma (unspecified)`.
- 10 condition entries that listed several groups in one name are split into
  one entry per group (counts `null` where the source gives no breakdown).
- `source_ids.geo_id` is now always a GSE accession (`^GSE[0-9]+$`) and
  `source_ids.arrayexpress_id` an ArrayExpress accession (`^E-[A-Z]{4}-[0-9]+$`).
  102 records previously held the numeric GEO UID (`200xxxxxx`); non-GEO /
  non-ArrayExpress ids (PMDE, BioStudies `S-EPMC`) moved to `other_accessions`,
  which no longer repeats the primary ids.

### Fixed
- Platform `austrain-institution-of-technology-protein-array-642`: name typo fixed to "Austrian Institute of Technology Protein Array 642". The id is unchanged, since records reference it.
- AAB-000002 (SLE superseries GSE69372): `total_sample_n` 1700 → 425. Its 1700 GSMs are 425 patients measured four times (IgG, IgM, C3, C4). The group sizes, previously null, are filled from the subseries, and the sample type changes from `Serum or plasma (unspecified)` to `Serum`, as stated by both subseries.
- AAB-000003 ↔ AAB-000004: new `shared_samples` relation (confirmed). The IgM and IgG subseries are the same 425 patients. `detect_overlap.py` now compares sibling subseries with the analyte removed from sample titles; across all 111 GEO series, this pair is the only one it finds.
- AAB-000075: `geo_id` pointed to a nonexistent series; now GSE236255.
- AAB-000286: preimmune group `n` 3 → 2 (GEO lists two preimmune samples).
- `total_sample_n` no longer counts a specimen once per platform or counts
  non-antibody samples: AAB-000060 60 → 30, AAB-000061 1115 → 559,
  AAB-000062 62 → 37, AAB-000125 130 → 125, AAB-000211 469 → 461.
- Records whose composite platform was split, now counting distinct samples
  rather than GSMs: AAB-000053 385 → 145, AAB-000054 300 → 60,
  AAB-000055 450 → 90, AAB-000064 598 → 374, AAB-000065 710 → 368,
  AAB-000063 86 → null (924 GSMs on four arrays, overlap undeterminable).
- AAB-000105: `total_sample_n` 120 → 62 (abstract and conditions); NAPPA
  `n_proteins_reported` 373 → 80 and the 373-antigen bead array added.
- AAB-000185: `total_sample_n` 24 → null (128 further validation sera; overlap unknown).
- AAB-000253: 48 pre-COVID-19 donors run on the SARS-CoV-2 library added;
  `total_sample_n` 244 → 292.
- Typos in condition labels (`helthy control`, `lung cacner`, `tripe-negative`,
  `myastenia`, `eritematosus`, `pharingitis`, `sjörgen`, ...) and organism
  `Rattus novergicus` → `Rattus norvegicus`.
