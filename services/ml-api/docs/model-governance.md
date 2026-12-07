# Phase 6 model governance

## Protection and current state

The deployed legacy artifacts remain at `models/price_model.joblib`, `models/metadata.json`, and `models/listings.pkl`. Before this phase their observed SHA-256 values were:

| Artifact | SHA-256 |
| --- | --- |
| `price_model.joblib` | `609071901fa4de13e55b53adac355f275dd865c544b37a067d674c996923702b` |
| `metadata.json` | `cac80db0a5252e4e1346bc0ea4cb6e95c393b631dea370ba8ab71a50be175824` |
| `listings.pkl` | `c777f37d50c7723e0d7ddf16ac3064adeca1017523d46053aca6376f96bdf4d1` |

No training was run in this phase. `train.py` only registers a content-addressed, inactive candidate. Candidate artifacts are written to a temporary directory and copied into a new immutable version; the source and current active files are never overwritten. A separate, checksum-protected `active.json` selects a version at the next service startup. `previous.json` allows an explicitly approved rollback, including back to the legacy root artifacts.

## Candidate process

`services/ml-api/src/governance/training_pipeline.py` requires source-reviewed records, the selected asking or realized-sale target, valid listing dates, unique source/listing identities, and a stable anonymized `vehicle_id_hash` formatted as `hmac-sha256:<64 hex characters>`. Providers must compute it from vehicle identity with a protected secret and must never import raw VIN/plate values. It makes chronological train, validation, and test partitions and rejects listing/vehicle identity leakage. Validation is used for iteration selection and interval calibration; the final candidate is fit only on the training partition. The independent test partition is never used to fit the candidate. The candidate is compared with the current model and a training-only median reference.

Model reports contain MAE, median absolute error, RMSE, MAPE, WAPE, R², signed price bias, over/under-estimation rates, interval coverage and width, and performance by vehicle, damage, and price segments. These are test metrics; they do not become confidence percentages. No report is produced from synthetic market data.

`feature_engineering_v2.py` prepares a future feature schema with canonical combination ID, age and annual mileage, technical variant fields, all 17 part conditions with structural class, heavy-damage/tramer knownness, evidence-backed optional equipment, region and market freshness. Missing facts remain `None`/unknown. This schema is not connected to the active prediction path; the candidate trainer currently keeps the deployed log-price pipeline contract to preserve service compatibility.

## Algorithm adapters and dependencies

The adapter registry can compare the current incumbent, the existing scikit-learn pipeline, and a median reference. CatBoost, LightGBM, and XGBoost are optional and disabled unless a separate security review and explicit estimator adapter are supplied. They are not installed by this phase. The local Python 3.11 environment was checked for import availability; no new model package was added.

Official installation docs indicate platform-specific constraints: CatBoost requires 64-bit CPython and may fall back to a source build where wheels do not match; LightGBM has native build/runtime requirements; XGBoost's full pip package includes additional GPU capability. Compatibility and current advisory review must be rerun against exact proposed versions and the deployment host before installation. genui{"citation":{"refs":["turn467475368search1","turn467475368search0","turn467475368search25","turn467475368search6"]}}

## Promotion gate and rollback

The promotion API requires a passed independent report tied to the exact dataset and candidate hashes, source verification, non-empty test partition, zero listing/vehicle overlap, all metrics and interval coverage, and a passing comparison against the incumbent. A manager approval is stored separately and must carry an HMAC-SHA256 signature using `MODEL_APPROVAL_SECRET` (minimum 32 bytes). The key must be provisioned only to the authorized release operator; it is not checked into the repository. The `sign-model-approval` command refuses reports that did not pass, `approve-model` verifies the signature, and `activate-model` checks the approval reference and every artifact/evaluation/approval checksum. The runtime interface must be `log_price_pipeline_v1` or activation is rejected. `sign-model-rollback` signs the current and previous pointers; `rollback-model` verifies that signature before switching.

Legacy artifacts have no recorded source lineage or independently reproducible historical test report. They can be preserved and used as the incumbent/rollback target, but are not eligible for re-promotion as a new candidate without new evidence.
