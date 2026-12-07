"""Independent, leakage-aware evaluation for predictions made before verified sales."""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Iterable

from .evaluation import prediction_metrics, temporal_train_validation_test

REQUIRED = {
    "source", "listing_id", "vehicle_id_hash", "listing_date", "realized_sale_date",
    "realized_sale_price", "prediction_at", "predicted_price", "model_sha256",
    "canonical_vehicle_id", "brand", "model", "model_year", "trim_package",
    "mileage", "damage_status", "price_segment", "realized_sale_verified",
    "verification_evidence",
}


def evaluate_verified_sales(
    rows: Iterable[dict[str, Any]],
    *,
    train_end: str,
    validation_end: str,
    expected_model_sha256: str,
) -> dict[str, Any]:
    """Compute holdout metrics only from verified realized sales and pre-sale predictions.

    Inputs are never interpreted as listings alone. No test score is produced if provenance,
    chronology, model identity, or the leakage-safe temporal partitions are incomplete.
    """
    items = [dict(row) for row in rows]
    if not items:
        raise ValueError("Verified realized-sale benchmark is empty")
    if len(expected_model_sha256) != 64 or any(c not in "0123456789abcdef" for c in expected_model_sha256):
        raise ValueError("Expected model SHA-256 is invalid")
    for index, row in enumerate(items, 1):
        missing = sorted(REQUIRED - row.keys())
        if missing:
            raise ValueError(f"Row {index} misses required provenance/segment fields: {', '.join(missing)}")
        if row["realized_sale_verified"] not in (True, "true", "TRUE", 1, "1"):
            raise ValueError(f"Row {index} is not verified as a realized sale")
        if not str(row["verification_evidence"]).strip():
            raise ValueError(f"Row {index} has no verification evidence reference")
        if row["model_sha256"] != expected_model_sha256:
            raise ValueError(f"Row {index} belongs to a different model artifact")
        sale_time = _parse(row["realized_sale_date"], "realized_sale_date", index)
        prediction_time = _parse(row["prediction_at"], "prediction_at", index)
        if prediction_time >= sale_time:
            raise ValueError(f"Row {index} prediction was not recorded before the realized sale")
        for key in ("realized_sale_price", "predicted_price"):
            value = _finite_positive(row[key], key, index)
            row[key] = value
        row["listing_date"] = row["realized_sale_date"]
        if not str(row["canonical_vehicle_id"]).strip():
            raise ValueError(f"Row {index} has no canonical vehicle identity")

    train, validation, test = temporal_train_validation_test(items, train_end, validation_end)
    interval_flags = [("prediction_low" in row, "prediction_high" in row) for row in test]
    if any(low != high for low, high in interval_flags) or (any(low for low, _ in interval_flags) and not all(low and high for low, high in interval_flags)):
        raise ValueError("Prediction intervals must include both bounds for every holdout row or be absent")
    have_intervals = bool(interval_flags) and all(low and high for low, high in interval_flags)
    metrics = prediction_metrics(
        [row["realized_sale_price"] for row in test],
        [row["predicted_price"] for row in test],
        interval_low=[_finite_nonnegative(row["prediction_low"], "prediction_low", i) for i, row in enumerate(test, 1)] if have_intervals else None,
        interval_high=[_finite_nonnegative(row["prediction_high"], "prediction_high", i) for i, row in enumerate(test, 1)] if have_intervals else None,
    )

    segmented: dict[str, dict[str, Any]] = {}
    for key in ("brand", "model", "model_year", "trim_package", "damage_status", "price_segment"):
        groups: dict[str, tuple[list[float], list[float]]] = defaultdict(lambda: ([], []))
        for row in test:
            label = str(row[key]).strip()
            if not label:
                raise ValueError(f"Holdout row has an empty segment: {key}")
            groups[label][0].append(row["realized_sale_price"])
            groups[label][1].append(row["predicted_price"])
        segmented[key] = {
            label: prediction_metrics(actual, predicted)
            for label, (actual, predicted) in sorted(groups.items())
        }
    return {
        "status": "independent_holdout_evaluated",
        "model_sha256": expected_model_sha256,
        "partition_counts": {"train": len(train), "validation": len(validation), "test": len(test)},
        "holdout_metrics": metrics,
        "segments": segmented,
        "evidence": {
            "realized_sale_rows": len(items),
            "verified_sale_only": True,
            "predictions_precede_sale": True,
            "listing_and_vehicle_leakage_checked": True,
            "market_listings_not_used_as_sale_targets": True,
        },
    }


def _parse(value: Any, field: str, index: int) -> datetime:
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Row {index} has invalid {field}") from exc
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed


def _finite_positive(value: Any, field: str, index: int) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Row {index} has invalid {field}") from exc
    if not (number > 0 and number < float("inf")):
        raise ValueError(f"Row {index} has non-positive or non-finite {field}")
    return number


def _finite_nonnegative(value: Any, field: str, index: int) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Row {index} has invalid {field}") from exc
    if not (number >= 0 and number < float("inf")):
        raise ValueError(f"Row {index} has negative or non-finite {field}")
    return number
