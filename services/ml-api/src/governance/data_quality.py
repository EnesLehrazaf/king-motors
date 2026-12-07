from __future__ import annotations

import hashlib
import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split


LINEAGE_FIELDS = (
    "source", "listing_id", "vehicle_id_hash", "listing_date", "collected_at", "updated_at",
    "catalog_combination_id", "currency", "asking_price", "sale_price", "sale_date", "mileage",
    "tramer_amount", "damage", "equipment", "price_history", "validation_status", "city",
)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _json_default(value: Any) -> Any:
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value)
    if pd.isna(value):
        return None
    raise TypeError(f"Not JSON serializable: {type(value).__name__}")


def audit_legacy_artifacts(models_dir: Path, train_script: Path) -> dict[str, Any]:
    """Audit existing model artifacts without modifying or loading the model pickle."""
    from train import outlier_mask

    models_dir = Path(models_dir)
    train_script = Path(train_script)
    metadata_path = models_dir / "metadata.json"
    listings_path = models_dir / "listings.pkl"
    model_path = models_dir / "price_model.joblib"
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    listings = pd.read_pickle(listings_path)
    rows = len(listings)
    outliers = int(outlier_mask(listings).sum())
    fit_rows = rows - outliers
    train_source = train_script.read_text(encoding="utf-8")
    required_model_fields = {
        "marka", "seri", "model", "yil", "kilometre", "vites_tipi", "yakit_tipi",
        "tramer", "degisen", "boyali", "fiyat",
    }
    missing_columns = sorted(required_model_fields - set(listings.columns))
    missing_values = {str(key): int(value) for key, value in listings.isna().sum().items() if int(value)}
    numeric = {column: pd.to_numeric(listings[column], errors="coerce") for column in (
        "fiyat", "kilometre", "yil", "tramer", "degisen", "boyali"
    ) if column in listings}
    exact_projection_duplicates = int(listings.duplicated().sum())
    legacy_aliases = {"mileage": "kilometre", "tramer_amount": "tramer"}
    expected_lineage_missing = [
        field for field in LINEAGE_FIELDS
        if field not in listings.columns and legacy_aliases.get(field) not in listings.columns
    ]
    raw_source = models_dir.parent / "data" / str(metadata.get("dataset", "cars1.csv"))

    artifacts = []
    inventory_paths = [*models_dir.rglob("*")]
    data_dir = models_dir.parent / "data"
    if data_dir.exists():
        inventory_paths.extend(data_dir.rglob("*"))
    for path in sorted(path for path in inventory_paths if path.is_file()):
        artifacts.append({"path": str(path.relative_to(models_dir.parent.parent)), "bytes": path.stat().st_size, "sha256": sha256_file(path)})
    code_paths = [train_script, train_script.with_name("features.py"), *sorted((train_script.parent / "governance").glob("*.py"))]
    code_inventory = [
        {"path": str(path.relative_to(models_dir.parent.parent)), "bytes": path.stat().st_size, "sha256": sha256_file(path)}
        for path in code_paths if path.is_file()
    ]

    price = numeric.get("fiyat", pd.Series(dtype=float))
    mileage = numeric.get("kilometre", pd.Series(dtype=float))
    invalid = {
        "price_non_numeric_or_missing": int(price.isna().sum()),
        "price_below_50000": int((price < 50_000).sum()),
        "mileage_non_numeric_or_missing": int(mileage.isna().sum()),
        "mileage_outside_0_1000000": int((~mileage.between(0, 1_000_000)).sum()),
        "tramer_above_2000000": int((numeric.get("tramer", pd.Series(dtype=float)) > 2_000_000).sum()),
    }
    categorical_cardinality = {
        column: int(listings[column].nunique(dropna=True))
        for column in ("marka", "seri", "model", "yil", "vites_tipi", "yakit_tipi", "konum")
        if column in listings
    }
    metric_evidence = {
        "reported": metadata.get("metrics", {}),
        "status": "reported_not_independently_reproducible",
        "reason": "Validation split and intermediate validation model were not preserved; the packaged final model is refit on all retained rows.",
    }
    random_split = None
    if rows and {"marka", "seri", "model", "vites_tipi", "yil"}.issubset(listings.columns):
        train_indices, test_indices = train_test_split(list(range(rows)), test_size=0.2, random_state=42)
        train_index_set = set(map(int, train_indices))
        group_columns = ["marka", "seri", "model", "vites_tipi", "yil"]
        row_groups = listings[group_columns].astype(str).agg("|".join, axis=1)
        train_groups = set(row_groups.iloc[train_indices])
        test_groups = set(row_groups.iloc[test_indices])
        row_fingerprints = pd.util.hash_pandas_object(listings, index=False).astype("uint64").astype(str)
        fingerprints_by_split: dict[str, set[str]] = {}
        for index, fingerprint in row_fingerprints.items():
            fingerprints_by_split.setdefault(str(fingerprint), set()).add("train" if index in train_index_set else "test")
        identical_cross_split = {fingerprint for fingerprint, split_names in fingerprints_by_split.items() if len(split_names) > 1}
        random_split = {
            "train_rows": len(train_indices),
            "test_rows": len(test_indices),
            "vehicle_group_key": group_columns,
            "groups_in_both_train_and_test": len(train_groups & test_groups),
            "test_rows_in_groups_also_present_in_train": int(row_groups.iloc[test_indices].isin(train_groups).sum()),
            "identical_11_column_row_groups_crossing_split": len(identical_cross_split),
            "rows_in_identical_groups_crossing_split": int(row_fingerprints.isin(identical_cross_split).sum()),
        }

    return {
        "audit_created_at": datetime.now(timezone.utc).isoformat(),
        "inventory": artifacts,
        "processing_code_inventory": code_inventory,
        "dataset": {
            "metadata_dataset_name": metadata.get("dataset"),
            "source_file_path": str(raw_source),
            "source_file_present": raw_source.exists(),
            "processed_listing_rows": rows,
            "metadata_n_train_rows": metadata.get("n_train_rows"),
            "outlier_rows_excluded_by_current_train_rule": outliers,
            "reconstructed_final_fit_rows": fit_rows,
            "metadata_count_difference": int(metadata.get("n_train_rows", rows)) - fit_rows,
            "metadata_count_matches_processed_rows": int(metadata.get("n_train_rows", -1)) == rows,
            "metadata_count_interpretation": "The stored count equals the processed pickle rows; recomputed final-fit rows are after the legacy outlier filter.",
            "exact_duplicate_rows_in_saved_11_column_projection": exact_projection_duplicates,
            "note_on_duplicates": "The pickle is a reduced projection. Exact projected duplicates are confirmed; original raw-row duplicate status cannot be established from omitted columns or listing IDs.",
        },
        "lineage": {
            "available_fields": sorted((set(listings.columns) & set(LINEAGE_FIELDS)) | (set(listings.columns) & set(legacy_aliases.values()))),
            "legacy_field_aliases": {canonical: old for canonical, old in legacy_aliases.items() if old in listings.columns},
            "missing_fields": expected_lineage_missing,
            "source_and_capture_dates_verifiable": False,
            "asking_vs_realized_sale_price_verifiable": False,
        },
        "quality": {
            "columns": list(listings.columns),
            "missing_values": missing_values,
            "invalid_value_counts": invalid,
            "categorical_cardinality": categorical_cardinality,
            "price_quantiles_tl": {str(q): float(price.quantile(q)) for q in (0, .01, .5, .99, 1)},
            "mileage_quantiles_km": {str(q): float(mileage.quantile(q)) for q in (0, .01, .5, .99, 1)},
            "tramer_missing_rows": int(numeric.get("tramer", pd.Series(dtype=float)).isna().sum()),
            "tramer_above_2000000_rows": invalid["tramer_above_2000000"],
        },
        "training_and_metrics": {
            "training_script_uses_random_row_split": "train_test_split" in train_source,
            "training_script_uses_temporal_split": "temporal" in train_source.lower(),
            "final_model_refit_uses_all_retained_rows": "final.fit(X[keep_all], y[keep_all])" in train_source,
            "reconstructed_random_row_split": random_split,
            "reported_metrics": metric_evidence,
        },
        "model": {
            "model_file_present": model_path.exists(),
            "model_sha256": sha256_file(model_path) if model_path.exists() else None,
            "metadata_sha256": sha256_file(metadata_path),
            "processed_listings_sha256": sha256_file(listings_path),
            "model_artifact_load_performed": False,
        },
    }


def write_json_atomic(path: Path, value: Any) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, prefix=f".{path.name}.", suffix=".tmp", delete=False) as stream:
        temp = Path(stream.name)
        stream.write(json.dumps(value, ensure_ascii=False, indent=2, default=_json_default) + "\n")
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, path)

