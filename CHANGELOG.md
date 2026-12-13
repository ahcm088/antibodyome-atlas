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

### Changed
- `source_ids.geo_id` is now always a GSE accession (`^GSE[0-9]+$`) and
  `source_ids.arrayexpress_id` an ArrayExpress accession (`^E-[A-Z]{4}-[0-9]+$`).
  102 records previously held the numeric GEO UID (`200xxxxxx`); non-GEO /
  non-ArrayExpress ids (PMDE, BioStudies `S-EPMC`) moved to `other_accessions`,
  which no longer repeats the primary ids.

### Fixed
- AAB-000075: `geo_id` pointed to a nonexistent series; now GSE236255.
- AAB-000286: preimmune group `n` 3 → 2 (GEO lists two preimmune samples).
