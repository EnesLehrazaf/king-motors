from __future__ import annotations

import hashlib
import json
import tempfile
import time
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import TransformedTargetRegressor

from .algorithm_backends import backend_status, compare_estimators, estimator_factories
from .evaluation import interval_from_residuals, prediction_metrics, segment_metrics, temporal_train_validation_test
from .market_data import _read_version_records, _review_path
from .model_registry import record_candidate_evaluation, register_artifacts


def _verify_training_export(dataset_path: Path, frame: pd.DataFrame, target_price: str, store_root: Path) -> str:
    """Tie a training CSV back to its immutable imported snapshot and review records."""
    report_path = dataset_path.with_suffix(dataset_path.suffix + ".report.json")
    if not report_path.is_file():
        raise ValueError("Training CSV needs the immutable export report created by export-training-view")
    report = json.loads(report_path.read_text(encoding="utf-8"))
    source_hash = hashlib.sha256(dataset_path.read_bytes()).hexdigest()
    if report.get("export_sha256") != source_hash or report.get("target_price_type") != target_price:
        raise ValueError("Training CSV checksum/target does not match its export report")
    version = report.get("dataset_version")
    if not isinstance(version, str) or not version:
        raise ValueError("Training export report lacks dataset_version")
    source_rows = _read_version_records(store_root, version)
    source_index = {(str(row["source"]), str(row["listing_id"])): row for row in source_rows}
    if len(source_index) != len(source_rows):
        raise ValueError("Immutable dataset snapshot contains duplicate listing identities")
    exported_ids: set[tuple[str, str]] = set()
    for row in frame.to_dict(orient="records"):
        identity = (str(row.get("source", "")).strip(), str(row.get("listing_id", "")).strip())
        if not all(identity) or identity in exported_ids:
            raise ValueError("Training export has missing or duplicate source/listing identities")
        exported_ids.add(identity)
        source_row = source_index.get(identity)
        if source_row is None:
            raise ValueError(f"Training row is absent from immutable dataset snapshot: {identity[0]}/{identity[1]}")
        review_path = _review_path(store_root, version, *identity)
        if not review_path.is_file():
            raise ValueError(f"Training row has no source review: {identity[0]}/{identity[1]}")
        review = json.loads(review_path.read_text(encoding="utf-8"))
        source_row_hash = hashlib.sha256(json.dumps(source_row, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
        if review.get("record_sha256") != source_row_hash or review.get("validation_status") != "source_verified":
            raise ValueError(f"Source review does not match imported record: {identity[0]}/{identity[1]}")
        if row.get("reviewer_id") != review.get("reviewer_id") or row.get("verification_reference") != review.get("verification_reference"):
            raise ValueError(f"Training review lineage differs from source review: {identity[0]}/{identity[1]}")
        if row.get("vehicle_id_hash") != source_row.get("vehicle_id_hash"):
            raise ValueError(f"Vehicle pseudonym differs from immutable source: {identity[0]}/{identity[1]}")
        for column in ("catalog_combination_id", "currency"):
            if str(row.get(column, "")).strip() != str(source_row.get(column, "")).strip():
                raise ValueError(f"Training row {column} differs from immutable source: {identity[0]}/{identity[1]}")
        for source_column, export_column in (("asking_price", "asking_price"), ("sale_price", "sale_price"), ("mileage", "kilometre"), ("tramer_amount", "tramer_amount")):
            source_value = source_row.get(source_column)
            export_value = row.get(export_column)
            export_missing = export_value is None or str(export_value).strip().casefold() in {"", "none", "null", "nan"}
            if source_value in (None, "") and export_missing:
                continue
            try:
                if float(source_value) != float(export_value):
                    raise ValueError(f"Training row {export_column} differs from immutable source: {identity[0]}/{identity[1]}")
            except (TypeError, ValueError) as error:
                raise ValueError(f"Training row {export_column} differs from immutable source: {identity[0]}/{identity[1]}") from error
    if len(frame) != report.get("eligible_rows"):
        raise ValueError("Training CSV row count does not match immutable export report")
    return source_hash


def run_candidate_training(dataset_path: Path, target_price: str) -> dict[str, Any]:
    """Create a non-active candidate from reviewed source data; never promote from this pipeline."""
    from train import MODELS, build_catalog, make_pipeline, outlier_mask
    from features import CAT_NATIVE, CAT_TARGET, NUMERIC, build_features, clean_raw
    from .distribution import fit_distribution_profile

    started = time.time()
    dataset_path = Path(dataset_path)
    raw = pd.read_csv(dataset_path)
    required = {
        "source", "listing_id", "vehicle_id_hash", "listing_date", "asking_price", "sale_price", "sale_date",
        "validation_status", "verification_reference", "reviewer_id",
    }
    absent = sorted(required - set(raw.columns))
    if absent:
        raise ValueError("Training CSV lacks required provenance/price-type fields: " + ", ".join(absent))
    if not raw["validation_status"].eq("source_verified").all():
        raise ValueError("Training data must contain only source_verified records")
    for column in ("vehicle_id_hash", "verification_reference", "reviewer_id"):
        if raw[column].fillna("").astype(str).str.strip().eq("").any():
            raise ValueError(f"Every training record requires {column}")
    if target_price not in {"asking", "sale"}:
        raise ValueError("Choose asking or sale as the explicit target price type")
    store_root = MODELS.parent / "data" / "governance"
    source_hash = _verify_training_export(dataset_path, raw, target_price, store_root)
    target_column = "asking_price" if target_price == "asking" else "sale_price"
    if raw[target_column].isna().any():
        raise ValueError(f"Selected target {target_column} is missing; no fallback is allowed")
    if target_price == "sale" and pd.to_datetime(raw["sale_date"], errors="coerce", utc=True).isna().any():
        raise ValueError("Realized-sale training requires an explicit sale_date for each row")
    identity = raw["source"].astype(str).str.strip() + "|" + raw["listing_id"].astype(str).str.strip()
    if identity.eq("|").any() or identity.duplicated(keep=False).any():
        raise ValueError("Training data has missing or duplicate source/listing identities")
    dates = pd.to_datetime(raw["listing_date"], errors="coerce", utc=True)
    if dates.isna().any():
        raise ValueError("Every training row needs a valid listing_date")
    raw["listing_date"] = dates.astype(str)
    raw["fiyat"] = pd.to_numeric(raw[target_column], errors="coerce")
    if raw["fiyat"].isna().any():
        raise ValueError("Training price target contains invalid numeric values")
    frame = clean_raw(raw).reset_index(drop=True)
    if (~frame["kilometre"].between(0, 1_000_000) | (frame["fiyat"] < 50_000)).any():
        raise ValueError("Training data has invalid mileage or price; correct source records before training")
    if frame["tramer"].isna().any():
        raise ValueError("The deployed-compatible candidate schema cannot distinguish unknown tramer from zero; use the explicit Phase 6 feature schema before training")

    unique_dates = sorted(pd.to_datetime(frame["listing_date"], utc=True).dt.normalize().unique())
    if len(unique_dates) < 3:
        raise ValueError("At least three distinct listing dates are required for time-based train/validation/test")
    train_cut = unique_dates[max(1, int(len(unique_dates) * 0.60))]
    validation_cut = unique_dates[max(2, int(len(unique_dates) * 0.80))]
    validation_cut = min(validation_cut, unique_dates[-1])
    records = frame[["source", "listing_id", "vehicle_id_hash", "listing_date"]].to_dict(orient="records")
    for index, row in enumerate(records):
        row["_index"] = index
    train_rows, validation_rows, test_rows = temporal_train_validation_test(records, train_cut, validation_cut)
    train_idx = np.asarray([row["_index"] for row in train_rows], dtype=int)
    validation_idx = np.asarray([row["_index"] for row in validation_rows], dtype=int)
    test_idx = np.asarray([row["_index"] for row in test_rows], dtype=int)
    X = build_features(frame)
    y = frame["fiyat"].to_numpy(dtype=float)
    keep_train = ~outlier_mask(frame.iloc[train_idx].reset_index(drop=True))

    incumbent_path = MODELS / "price_model.joblib"
    if not incumbent_path.is_file():
        raise FileNotFoundError("Current incumbent model is required for independent comparison")
    incumbent_model_hash = hashlib.sha256(incumbent_path.read_bytes()).hexdigest()
    # This is the locally deployed trusted incumbent; no candidate artifact is loaded here.
    incumbent_model = joblib.load(incumbent_path)

    class IncumbentAdapter:
        def fit(self, _X: Any, _y: Any) -> "IncumbentAdapter":
            return self

        def predict(self, values: Any) -> np.ndarray:
            return np.exp(incumbent_model.predict(values))

    factory_map = estimator_factories(
        current_model_factory=IncumbentAdapter,
        sklearn_model_factory=lambda: TransformedTargetRegressor(
            regressor=make_pipeline(), func=np.log, inverse_func=np.exp, check_inverse=False
        ),
    )
    candidates = compare_estimators(
        factory_map,
        X.iloc[train_idx].iloc[keep_train],
        y[train_idx][keep_train],
        X.iloc[validation_idx],
        y[validation_idx],
        prediction_metrics,
    )
    validation_model = candidates["scikit_learn"]["estimator"]
    validation_prediction = np.asarray(validation_model.predict(X.iloc[validation_idx]), dtype=float)
    validation_residuals = y[validation_idx] - validation_prediction
    fit_idx = train_idx
    fit_mask = keep_train
    final_model = make_pipeline()
    selected_iterations = int(validation_model.regressor_.named_steps["model"].n_iter_)
    final_model.set_params(model__early_stopping=False, model__max_iter=selected_iterations)
    final_model.fit(X.iloc[fit_idx].iloc[fit_mask], np.log(y[fit_idx][fit_mask]))
    validation_log_residuals = np.log(y[validation_idx]) - np.log(validation_prediction)
    log_interval_quantiles = np.quantile(validation_log_residuals, [0.1, 0.9]).tolist()
    test_model_prediction = np.exp(final_model.predict(X.iloc[test_idx]))
    interval_low, interval_high = interval_from_residuals(test_model_prediction, validation_residuals)
    test_metrics = prediction_metrics(y[test_idx], test_model_prediction, interval_low=interval_low, interval_high=interval_high)
    incumbent_test_prediction = np.asarray(candidates["current_model"]["estimator"].predict(X.iloc[test_idx]), dtype=float)
    median_test_prediction = np.asarray(candidates["statistical_median"]["estimator"].predict(X.iloc[test_idx]), dtype=float)
    incumbent_metrics = prediction_metrics(y[test_idx], incumbent_test_prediction)
    median_metrics = prediction_metrics(y[test_idx], median_test_prediction)
    acceptable = test_metrics["mae"] <= incumbent_metrics["mae"] and test_metrics["wape_percent"] <= incumbent_metrics["wape_percent"]

    test_frame = frame.iloc[test_idx]
    year_segment = test_frame[["marka", "seri", "model", "yil"]].astype(str).agg("|".join, axis=1).tolist()
    damage_segment = [
        "unknown" if pd.isna(row.get("degisen")) or pd.isna(row.get("boyali"))
        else "damaged" if float(row.get("degisen", 0)) > 0 or float(row.get("boyali", 0)) > 0
        else "undamaged"
        for _, row in test_frame.iterrows()
    ]
    price_segment = pd.cut(y[test_idx], bins=[0, 500_000, 1_000_000, np.inf], labels=["lt_500k", "500k_1m", "gte_1m"], right=False).astype(str).tolist()
    segment_results = {
        "brand_series_trim_year": segment_metrics(y[test_idx].tolist(), test_model_prediction.tolist(), year_segment),
        "damage_status": segment_metrics(y[test_idx].tolist(), test_model_prediction.tolist(), damage_segment),
        "actual_price_band": segment_metrics(y[test_idx].tolist(), test_model_prediction.tolist(), price_segment),
    }
    dataset_hash = source_hash
    meta = {
        "dataset": dataset_path.name,
        "source_dataset_sha256": dataset_hash,
        "source_dataset_verified": True,
        "incumbent_model_sha256": incumbent_model_hash,
        "runtime_interface": "log_price_pipeline_v1",
        "target_price_type": target_price,
        "metrics": test_metrics,
        "validation_candidate_metrics": {name: result["metrics"] for name, result in candidates.items()},
        "baseline_comparison": {"incumbent_model": "current_model", "acceptable_against_incumbent": bool(acceptable)},
        "n_dataset_rows": len(frame),
        "n_train_rows": len(train_idx),
        "n_validation_rows": len(validation_idx),
        "n_test_rows": len(test_idx),
        "n_model_fit_rows": int(fit_mask.sum()),
        "algorithm_backends": {name: status.__dict__ for name, status in backend_status().items()},
        "feature_schema_version": "legacy-runtime-compatible",
        "training_distribution_profile": fit_distribution_profile(
            X.iloc[train_idx].iloc[keep_train],
            categorical_columns=CAT_NATIVE + CAT_TARGET,
            numeric_columns=NUMERIC,
        ),
        "validation": {
            "strategy": "chronological_train_validation_test_listing_vehicle_disjoint",
            "train_end_exclusive": str(train_cut),
            "validation_end_exclusive": str(validation_cut),
            "listing_identity_overlap": 0,
            "vehicle_identity_overlap": 0,
            "validation_partition_used_for_fit": False,
            "test_partition_used_for_fit": False,
            "prediction_interval_calibrated_on": "validation",
            "segment_metrics": segment_results,
        },
        "interval_log_quantiles": [float(value) for value in log_interval_quantiles],
        "catalog": build_catalog(frame.iloc[fit_idx].iloc[fit_mask]),
    }
    MODELS.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="candidate-", dir=MODELS) as temporary:
        candidate_dir = Path(temporary)
        candidate_model = candidate_dir / "price_model.joblib"
        candidate_metadata = candidate_dir / "metadata.json"
        candidate_listings = candidate_dir / "listings.pkl"
        joblib.dump(final_model, candidate_model, compress=3)
        candidate_metadata.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        frame.iloc[fit_idx].iloc[fit_mask][["marka", "seri", "model", "yil", "kilometre", "vites_tipi", "yakit_tipi", "tramer", "degisen", "boyali", "fiyat", "source", "listing_id", "vehicle_id_hash", "listing_date"]].to_pickle(candidate_listings)
        manifest = register_artifacts(
            candidate_model,
            candidate_metadata,
            candidate_listings,
            MODELS,
            raw_dataset_path=dataset_path,
            fit_rows=int(fit_mask.sum()),
            reported_metrics_status="independent time-based test; candidate remains inactive",
        )
        record_candidate_evaluation(MODELS, manifest["model_version"], {
            "model_version": manifest["model_version"],
            "dataset_version": manifest["dataset_version"],
            "status": "passed" if acceptable else "failed",
            "source_dataset_sha256": dataset_hash,
            "data_source_verified": True,
            "test_rows": int(len(test_idx)),
            "leakage": {"listing_overlap": 0, "vehicle_overlap": 0},
            "test_metrics": test_metrics,
            "prediction_interval": {
                "coverage_percent": test_metrics["interval_coverage_percent"],
                "mean_width_tl": test_metrics["interval_mean_width_tl"],
            },
            "baseline_comparison": {
                "baseline_model": "current_model",
                "candidate_metrics": test_metrics,
                "incumbent_metrics": incumbent_metrics,
                "statistical_median_metrics": median_metrics,
                "acceptable_against_baseline": bool(acceptable),
            },
        })
    return {
        "model_version": manifest["model_version"],
        "candidate_status": "registered_inactive",
        "promotion_eligible": False,
        "accepted_against_incumbent": bool(acceptable),
        "test_metrics": test_metrics,
        "validation_candidate_metrics": {name: result["metrics"] for name, result in candidates.items()},
        "elapsed_seconds": round(time.time() - started, 2),
    }
