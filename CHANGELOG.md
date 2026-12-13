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
- 50 records (AAB-000260 to AAB-000309), 48 publications, 5 platforms (PR #1).
- CI validates `metadata/` against `schema/` on every pull request and push to `main`.
- `platforms[].n_samples`: samples assayed on each platform. Filled for 7 GEO
  multi-platform records (GSMs per GPL) and 3 papers whose notes give the
  split; 11 multi-platform papers still pending. Example: AAB-000069 (lung
  cancer, n=196) has 16 samples on HuProt v4 and 180 on a custom array.

### Changed
- `source_ids.geo_id` is now always a GSE accession (`^GSE[0-9]+$`) and
  `source_ids.arrayexpress_id` an ArrayExpress accession (`^E-[A-Z]{4}-[0-9]+$`).
  102 records previously held the numeric GEO UID (`200xxxxxx`); non-GEO /
  non-ArrayExpress ids (PMDE, BioStudies `S-EPMC`) moved to `other_accessions`,
  which no longer repeats the primary ids.

### Fixed
- AAB-000075: `geo_id` pointed to a nonexistent series; now GSE236255.
- AAB-000286: preimmune group `n` 3 → 2 (GEO lists two preimmune samples).
- `total_sample_n` no longer counts a specimen once per platform or counts
  non-antibody samples: AAB-000060 60 → 30, AAB-000061 1115 → 559,
  AAB-000062 62 → 37.
