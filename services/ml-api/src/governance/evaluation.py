from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timezone
from math import sqrt
from typing import Any, Iterable

import numpy as np


def _as_datetime(value: str | date | datetime) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, date):
        parsed = datetime(value.year, value.month, value.day)
    else:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed


def chronological_holdout(
    records: Iterable[dict[str, Any]], cutoff: str | date | datetime
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Split by time and reject listing or vehicle identities crossing the boundary."""
    cutoff_dt = _as_datetime(cutoff)
    train: list[dict[str, Any]] = []
    test: list[dict[str, Any]] = []
    listing_ids: set[tuple[str, str]] = set()
    vehicle_partitions: dict[str, str] = {}
    for row in records:
        if not row.get("listing_date"):
            raise ValueError("Temporal evaluation requires a verified listing_date for every record")
        listing = (str(row.get("source", "")).strip(), str(row.get("listing_id", "")).strip())
        if not all(listing):
            raise ValueError("Leakage control requires source and listing_id")
        if listing in listing_ids:
            raise ValueError(f"Duplicate listing identity in evaluation input: {listing[0]}/{listing[1]}")
        listing_ids.add(listing)
        partition = "train" if _as_datetime(row["listing_date"]) < cutoff_dt else "test"
        vehicle_id = str(row.get("vehicle_id_hash", "")).strip()
        if not vehicle_id:
            raise ValueError("Leakage control requires anonymized vehicle_id_hash for every record")
        previous = vehicle_partitions.get(vehicle_id)
        if previous and previous != partition:
            raise ValueError("Vehicle identity crosses temporal cutoff")
        vehicle_partitions[vehicle_id] = partition
        (train if partition == "train" else test).append(row)
    if not train or not test:
        raise ValueError("Temporal cutoff must leave non-empty train and test partitions")
    return train, test


def temporal_train_validation_test(
    records: Iterable[dict[str, Any]],
    train_end: str | date | datetime,
    validation_end: str | date | datetime,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Three chronological partitions; IDs are unique and vehicle hashes never cross them."""
    first, second = _as_datetime(train_end), _as_datetime(validation_end)
    if first >= second:
        raise ValueError("train_end must be earlier than validation_end")
    partitions: list[list[dict[str, Any]]] = [[], [], []]
    seen_listings: set[tuple[str, str]] = set()
    seen_vehicles: dict[str, int] = {}
    for row in records:
        if not row.get("listing_date"):
            raise ValueError("Temporal evaluation requires a verified listing_date for every record")
        listing = (str(row.get("source", "")).strip(), str(row.get("listing_id", "")).strip())
        vehicle = str(row.get("vehicle_id_hash", "")).strip()
        if not all(listing) or not vehicle:
            raise ValueError("Leakage control requires source, listing_id, and anonymized vehicle_id_hash")
        if listing in seen_listings:
            raise ValueError(f"Duplicate listing identity in evaluation input: {listing[0]}/{listing[1]}")
        seen_listings.add(listing)
        listing_time = _as_datetime(row["listing_date"])
        index = 0 if listing_time < first else 1 if listing_time < second else 2
        previous = seen_vehicles.get(vehicle)
        if previous is not None and previous != index:
            raise ValueError("Vehicle identity crosses train/validation/test partitions")
        seen_vehicles[vehicle] = index
        partitions[index].append(row)
    if any(not part for part in partitions):
        raise ValueError("Temporal cutoffs must leave non-empty train, validation, and test partitions")
    return partitions[0], partitions[1], partitions[2]


def prediction_metrics(
    actual: Iterable[float],
    predicted: Iterable[float],
    *,
    interval_low: Iterable[float] | None = None,
    interval_high: Iterable[float] | None = None,
) -> dict[str, Any]:
    y, p = np.asarray(list(actual), dtype=float), np.asarray(list(predicted), dtype=float)
    if not len(y) or len(y) != len(p) or not np.isfinite(y).all() or not np.isfinite(p).all() or (y <= 0).any():
        raise ValueError("Actual/predicted values must be finite, positive, and equal-length; actual prices must be positive")
    error = p - y
    absolute = np.abs(error)
    ss_total = float(((y - y.mean()) ** 2).sum())
    result: dict[str, Any] = {
        "n": int(len(y)),
        "mae": float(absolute.mean()),
        "median_absolute_error": float(np.median(absolute)),
        "rmse": float(sqrt(np.square(error).mean())),
        "mape_percent": float((absolute / y).mean() * 100),
        "wape_percent": float(absolute.sum() / y.sum() * 100),
        "r2": None if ss_total == 0 else float(1 - np.square(error).sum() / ss_total),
        "mean_error_tl": float(error.mean()),
        "mean_error_percent": float(error.sum() / y.sum() * 100),
        "overestimate_rate_percent": float((error > 0).mean() * 100),
        "underestimate_rate_percent": float((error < 0).mean() * 100),
    }
    if (interval_low is None) != (interval_high is None):
        raise ValueError("Both interval bounds are required together")
    if interval_low is not None and interval_high is not None:
        low, high = np.asarray(list(interval_low), dtype=float), np.asarray(list(interval_high), dtype=float)
        if len(low) != len(y) or len(high) != len(y) or not np.isfinite(low).all() or not np.isfinite(high).all() or (low > high).any():
            raise ValueError("Prediction interval bounds must be finite, ordered, and match target length")
        result["interval_coverage_percent"] = float(((y >= low) & (y <= high)).mean() * 100)
        result["interval_mean_width_tl"] = float((high - low).mean())
        result["interval_median_width_tl"] = float(np.median(high - low))
    return result


def segment_metrics(
    actual: list[float],
    predicted: list[float],
    segments: list[str],
    min_group_size: int = 1,
) -> dict[str, Any]:
    if len(actual) != len(predicted) or len(actual) != len(segments):
        raise ValueError("Actual, predicted, and segment lists must have equal length")
    if min_group_size < 1:
        raise ValueError("min_group_size must be >= 1")
    temporary: dict[str, tuple[list[float], list[float]]] = defaultdict(lambda: ([], []))
    for y, p, segment in zip(actual, predicted, segments):
        temporary[str(segment)][0].append(float(y))
        temporary[str(segment)][1].append(float(p))
    return {
        segment: prediction_metrics(ys, ps)
        for segment, (ys, ps) in sorted(temporary.items())
        if len(ys) >= min_group_size
    }


def interval_from_residuals(predicted: Iterable[float], validation_residuals: Iterable[float], lower_q: float = 0.1, upper_q: float = 0.9) -> tuple[np.ndarray, np.ndarray]:
    """Calibrate additive price intervals from validation residuals only."""
    if not (0 <= lower_q < upper_q <= 1):
        raise ValueError("Interval quantiles must satisfy 0 <= lower < upper <= 1")
    prediction = np.asarray(list(predicted), dtype=float)
    residuals = np.asarray(list(validation_residuals), dtype=float)
    if not len(residuals) or not np.isfinite(residuals).all() or not np.isfinite(prediction).all():
        raise ValueError("Finite predictions and non-empty validation residuals are required")
    quantiles = np.quantile(residuals, [lower_q, upper_q])
    return np.maximum(0, prediction + quantiles[0]), np.maximum(0, prediction + quantiles[1])
