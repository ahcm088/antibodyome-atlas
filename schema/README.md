# Atlas schema

Six entities, each a JSON Schema (draft 2020-12) file in this folder:

- **seed** — minimal fields a human curator fills in by hand (an id, source type, a search batch label, and an identifier or link). This is the input to LLM-assisted enrichment, not a finished atlas record.
- **dataset** — the canonical enriched record (one per dataset or paper). Produced from a seed entry by research (LLM-assisted or manual), then validated against this schema before merge.
- **publication** — a paper, normalized out of `dataset` so the same citation isn't repeated across every dataset row that cites it.
- **platform** — an assay platform (protein/antigen array), normalized out of `dataset` for the same reason.
- **link_status** — one append-only log entry per automated reachability check of a dataset's link. Never overwritten, so availability history over time lives directly in git.
- **reported_antigens** — the antigens one publication reports as findings, read from its abstract (`metadata/reported_antigens.json`).

## Design decisions worth knowing

- **Reported antigens are per publication, and each finding carries its sentence.** A paper reports its findings once, however many atlas records it has, so `reported_antigens.json` is keyed by `publication_id`. A finding is one statement of the source: the antigens it names (as written, plus HGNC symbols), the comparison, its MONDO id, the direction and whether the source says it was validated (independent cohort or another assay). Its `quote` is the sentence verbatim, so anyone can check it; `scripts/reported_antigens.py check` fails if a quote is not in the downloaded abstract or a symbol is not a current HGNC symbol.
  - `status` separates "the abstract names no specific antigen" (`none_named`: only counts, panels or a classifier) from "no abstract could be retrieved" (`no_source_text`), so an empty list is never ambiguous.
  - Only abstracts so far (`source: "abstract"`). They name the headline findings, not every hit; full texts and supplementary tables are a later source.
  - Antigens that are not one human protein (dsDNA, histone families, viral proteins) keep their name with an empty symbol list. Protein families get their members where the source makes them clear (Argonaute → AGO1–4); "type I interferons" maps to IFNA2 and IFNW1, the two measured in practice.
  - This is what the authors claim, not a re-analysis. Whether the antigen was on the array at all comes from the GEO platform tables (`docs/data/antigens.json`), a separate and independent question.

- **`atlas_id` is separate from external accessions.** GEO IDs, DOIs, etc. are recorded under `source_ids` / `publication.doi`, but the atlas's own id (`AAB-000123`) is what's stable and what `related_atlas_ids` and `publication_id` reference. External accessions can be missing, wrong, or shared across sub-series; the atlas id never changes once assigned.
- **`conditions` is an array of `{name, n}` objects, not two semicolon-joined strings.** The source spreadsheet stored condition names and sample counts as parallel `;`-separated strings (e.g. `"RA; healthy control"` / `"279;280"`). That's fragile — nothing enforces the two stay aligned, and in at least one source row the counts didn't cleanly add up to the stated total (multi-cohort papers). Pairing them explicitly removes that failure mode.
- **`curated_availability` and `link_status` are deliberately separate.** `curated_availability` is what a curator/LLM determined *when the record was written* (does this data exist at all, in what form). `link_status` is what an automated job observes *now* (is the URL still reachable). Conflating them would silently overwrite curation judgment with a bot's HTTP status, and lose history of when something went offline.
- **Controlled vocabulary for `data_status` / `data_content`** replaces the 29 distinct free-text values found in the source spreadsheet's `Available data` column (e.g. `"raw; normalized"`, `"Available upon request"`, `"processed (Z-score); significant"`). `data_status` answers "can I get data beyond metadata, and how", `data_content` (only meaningful when `data_status: available`) tags its form.
- **`platforms[].platform_id` and `publication_id` are references, not embedded objects**, so editing a citation is a one-line diff in `publications.json` instead of a repeated edit across every dataset that cites it.
- **Protein/feature count lives on `dataset.platforms[].n_proteins_reported`, not on the shared `platform` entity.** Converting the legacy spreadsheet surfaced ~65 cases where the same named platform (e.g. "HuProt Human Proteome Microarray") reported a different protein count per paper (17000 to 23059 for nominally the same array) — it reflects what that study analyzed/QC'd, not a fixed spec of the platform. Storing it per-dataset avoids fabricating a single "correct" number.
- **Sample counts are per platform as well as per record.** The legacy GEO records set `total_sample_n` to the number of GSMs, which summed every platform in the series. The same 30 sera on two arrays became 60, and sequencing or cytokine samples were counted as antibody profiles. A record with a small HuProt discovery phase and a large custom-array validation phase therefore looked like a large HuProt study. `platforms[].n_samples` gives the count per platform. `total_sample_n` counts distinct antibody-profiled samples, and the validator checks that it lies between the largest platform count and their sum.
- **A platform is one physical array, grouped by `family` and `version`.** The legacy data mixed three problems:
  - Composite entries listed several arrays as one, e.g. the 5 NAPPA tag arrays, each its own GEO GPL.
  - The same array appeared under different spellings, e.g. `huprot-v-3-1` and `huprot-human-proteome-microarray-v3-1`.
  - `technology` was empty.

  Composites are split, and spelling duplicates are merged into one id. `family` (e.g. `huprot`) makes "any HuProt version" a single filter. `technology` is an enum. `measures_antibodies: false` marks cytokine panels and sequencing deposited alongside antibody data; the validator leaves them out when checking `total_sample_n` against `platforms[].n_samples`.
- **Every condition group has a role and, where one exists, a MONDO id.** `conditions[].role` separates cases from healthy, disease, experimental and technical controls. Without it, nobody could filter for "studies with a disease-control arm", and assay controls such as `negative control` looked like study groups. `mondo_id` is set only on an exact label/synonym match in MONDO, or a mapping a curator verified. Subgroups and phenotypes without an exact term stay `null` rather than being forced onto a broader disease.
- **`study_design` is derived, not free text.** The group-structure tags (`case_control`, `disease_control`, `case_only`, `healthy_cohort`) follow from `conditions[].role`. `longitudinal`, `intervention` and `continuous_outcome` need reading the study, so they are set by a curator. They answer the question a validation search starts with: is there a paired, longitudinal or disease-controlled cohort for this condition?
- **`sample_tissue` is a controlled vocabulary.** The legacy spreadsheet used `Plasma/Serum` for 252 records. Serum and plasma behave differently in antibody assays, so the bucket was split by what each source states. `Serum or plasma (unspecified)` is kept only where the source does not say. UBERON ids:

  | Term | UBERON |
  |---|---|
  | Serum | UBERON:0001977 |
  | Plasma | UBERON:0001969 |
  | Cerebrospinal fluid | UBERON:0001359 |
  | Tear fluid | UBERON:0001827 |
  | Saliva | UBERON:0001836 |
  | Umbilical cord blood | UBERON:0012168 |
  | Peritoneal fluid | UBERON:0001268 |
  | Brain tissue | UBERON:0000955 |
  | Liver tissue | UBERON:0002107 |
  | Bronchoalveolar lavage fluid, Cell culture supernatant, Serum or plasma (unspecified) | — |
- **`available_metadata` has canonical terms for the variables people filter on.** About 40 core variables (age, sex, race/ethnicity, body mass index, smoking, disease stage, treatment, time point, subject identifier, ...) were spread across 5 to 12 spellings each. Their canonical names and known synonyms live in `scripts/atlas_common.METADATA_SYNONYMS`. `add_candidate.py` normalizes new records automatically, and `validate_metadata.py` rejects a listed synonym. Study-specific variables (`Brain pH`, `PD-L1 status`) keep the source's wording.
- **Overlap between records is typed and carries its evidence.** Separate atlas records are not necessarily independent cohorts. For example, the same ProtoArray scans are deposited byte-for-byte in five GEO series (AAB-000042 to 046), and the same 90 PBCS sera were run in five series, one per NAPPA tag array. `relations` records each link as `superseries_of`/`subseries_of`, `same_measurements` or `shared_samples`. Evidence is `confirmed` (shared GSM accessions or identical raw files) or `probable` (shared internal sample labels only). Every link is reciprocal, and the validator enforces that. `scripts/detect_overlap.py` re-runs the detection over GEO deposits and writes proposals for review; nothing is applied without a curator. A missing relation means "not detected", not "independent".
- **`conditions[].source_collection` is curated, not mined.** No GEO series in the atlas names its cohort or biobank in structured fields, so the field is filled only where the record's sources name it: a biobank, cohort, repository or trial NCT id. Groups that share a collection across records are the next place to look for donor overlap.
- **Everything nullable is explicit** (`["string", "null"]` etc.) rather than just omitting the property, so a JSON Schema validator can still catch typos in optional field names (`additionalProperties: false` throughout).
- **`link_status.likely_bot_blocked` is separate from `reachable`.** The first real run of the scheduled checker flagged 76 links as unreachable; 70 turned out to be ACS/Wiley/ScienceDirect/etc. returning 403 to a non-browser User-Agent, not dead links. `reachable` still reflects the raw HTTP signal (kept simple and unambiguous); `likely_bot_blocked` (true when `http_status` is 403 or 429) lets consumers filter those out of "links that might actually need attention" without losing the raw data. It's optional and absent on entries logged before this field existed — a missing value must not be read as "confirmed not blocked".

`datasets.json` / `publications.json` / `platforms.json` / `seeds.json` / `link_status.json` live in `metadata/` at the repo root. `atlas_id` is assigned sequentially (`scripts/atlas_common.next_atlas_id`); `platform_id` and `publication_id` are slugs/derived ids (`scripts/atlas_common.make_platform_id` / `make_publication_id`).
