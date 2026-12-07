# Data lineage, imports, and model versions

## Existing artifacts

Run the read-only baseline report:

```bash
npm run data:governance -- audit
```

Register a checksum-protected copy of the current model without changing the active model:

```bash
npm run data:governance -- register-current-model
```

An explicitly selected registered model becomes active on the next ML API process start:

```bash
npm run data:governance -- activate-model model-<version>
```

The original `price_model.joblib`, `metadata.json`, and `listings.pkl` are retained. Version directories are immutable and each artifact is SHA-256 checked when selected. `training_created_at` remains null where the original training date is unknown.

## Market data import

The import schema is [data-governance-schema.json](../data-governance-schema.json). CSV and JSON records use the same snake_case field names. JSON may be a list or an object with a `records` list. CSV `damage`, `equipment`, and `price_history` cells contain JSON text.

Required provenance includes source, listing identity, collection date/time with timezone, currency, and a valid canonical catalog combination ID. Unknown listing/update dates and realized sale prices must be explicit nulls. Asking and realized sale price are separate fields; currency is never inferred. Structurally valid data is stored as `schema_valid_source_unverified` until an authorized source review confirms it.

```bash
npm run data:governance -- import /absolute/path/to/supplied-market-data.csv
npm run data:governance -- import /absolute/path/to/supplied-market-data.json
```

Every successful import creates a new immutable dataset snapshot that retains the original input file plus normalized records, input/content SHA-256 values, parent version, accepted/rejected counts, and per-row rejection reasons. Repeated `(source, listing_id)` keys in one input reject every occurrence. An ID seen in a previous version is treated as an update; the prior version remains unchanged and price history is retained. No incoming data is scraped or inferred by this tool.

After a person checks a record against its cited source, record that decision using the dataset version and exact listing key. The evidence reference and reviewer are mandatory; one review cannot silently overwrite another:

```bash
npm run data:governance -- review <dataset-version> --source <source> --listing-id <id> --reviewer <reviewer-id> --evidence <source-url-or-case-reference>
npm run data:governance -- export-training-view <dataset-version> --target-price asking --output /absolute/path/to/reviewed-training.csv
```

Exports contain only checksum-matched `source_verified` records, an explicit asking/sale target, and the reviewer/evidence fields. The importer snapshot is never edited, and existing export files are not overwritten. `train.py` rejects rows without source verification, review evidence, dates, unique listing identities, and an explicit target price.

## Temporal evaluation

`governance.evaluation.temporal_train_validation_test()` requires real `listing_date`, source/listing ID, and a keyed anonymized `vehicle_id_hash`. It rejects duplicate listing identities and vehicles crossing train/validation/test cutoffs. `segment_metrics()` reports sample count and multiple error/bias metrics by caller-provided segment. It does not emit confidence percentages.

The legacy `cars1.csv` source is absent and the saved listing projection has no source/date/listing ID. Therefore a temporal holdout and an independent reproduction of the historical metrics cannot be run until provenance-rich data and the original split/model checkpoint are supplied.

New training candidates use chronological train, validation, and test partitions, with validation-only interval calibration and an untouched test partition. Training creates an immutable candidate and evaluation report only. It cannot activate a model. Promotion requires verified dataset lineage, complete independent metrics, baseline comparison, an authorized signed manager approval, compatible runtime contract, and artifact checksums. Rollback to the prior pointer also requires an explicit approval reference.

## Training support versus statistical confidence

Kanonik katalog başına kayıt sayısı yalnızca veri desteğidir. Bir güven yüzdesi veya derecesi değildir. Mevcut historical holdout split/model dosyası korunmadığı için API istatistiksel güveni `unavailable` bildirir; modelin mevcut aralık çıktısı değiştirilmez.
