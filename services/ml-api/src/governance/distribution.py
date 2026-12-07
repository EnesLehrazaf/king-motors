from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd


def fit_distribution_profile(
    training_features: pd.DataFrame,
    *,
    categorical_columns: list[str],
    numeric_columns: list[str],
) -> dict[str, Any]:
    """Record train-only feature ranges/categories for later OOD checks."""
    if training_features.empty:
        raise ValueError("A non-empty training partition is required for a distribution profile")
    if set(categorical_columns) & set(numeric_columns):
        raise ValueError("A feature cannot be both categorical and numeric")
    absent = (set(categorical_columns) | set(numeric_columns)) - set(training_features.columns)
    if absent:
        raise ValueError("Distribution profile references missing training columns: " + ", ".join(sorted(absent)))
    profile: dict[str, Any] = {
        "schema_version": "training-distribution-v1",
        "training_rows": int(len(training_features)),
        "categorical": {},
        "numeric": {},
    }
    for column in categorical_columns:
        values = training_features[column]
        known = sorted({str(value) for value in values.dropna().tolist()})
        profile["categorical"][column] = {"known_values": known, "missing_rows": int(values.isna().sum())}
    for column in numeric_columns:
        values = pd.to_numeric(training_features[column], errors="coerce")
        finite = values[np.isfinite(values)]
        profile["numeric"][column] = {
            "q01": None if finite.empty else float(finite.quantile(0.01)),
            "q99": None if finite.empty else float(finite.quantile(0.99)),
            "minimum": None if finite.empty else float(finite.min()),
            "maximum": None if finite.empty else float(finite.max()),
            "known_rows": int(len(finite)),
            "missing_rows": int(values.isna().sum()),
        }
    return profile


def assess_distribution(features: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any]:
    """Flag unknown categories, missing inputs, and train-derived numeric tail values."""
    reasons: list[str] = []
    missing: list[str] = []
    for column, spec in profile.get("categorical", {}).items():
        value = features.get(column)
        if value is None or pd.isna(value):
            missing.append(column)
        elif str(value) not in spec.get("known_values", []):
            reasons.append(f"unseen_category:{column}")
    for column, spec in profile.get("numeric", {}).items():
        value = features.get(column)
        if value is None or pd.isna(value):
            missing.append(column)
            continue
        try:
            number = float(value)
        except (TypeError, ValueError):
            reasons.append(f"invalid_numeric:{column}")
            continue
        if not np.isfinite(number):
            reasons.append(f"invalid_numeric:{column}")
        elif spec.get("q01") is None or spec.get("q99") is None:
            reasons.append(f"no_training_distribution:{column}")
        elif number < spec["q01"] or number > spec["q99"]:
            reasons.append(f"outside_train_q01_q99:{column}")
    status = "out_of_distribution" if reasons else "incomplete" if missing else "in_distribution"
    return {"status": status, "reasons": sorted(set(reasons)), "missing_features": sorted(set(missing))}


def prediction_readiness(
    *,
    distribution_status: str,
    support_rows: int | None,
    support_sufficient: bool,
    interval_calibrated: bool,
) -> dict[str, Any]:
    """Return review readiness only; never generate a confidence percentage."""
    reasons = []
    if support_rows is None or support_rows <= 0:
        reasons.append("no_model_training_support")
    elif not support_sufficient:
        reasons.append("model_training_support_insufficient")
    if distribution_status != "in_distribution":
        reasons.append(f"distribution_{distribution_status}")
    if not interval_calibrated:
        reasons.append("prediction_interval_uncalibrated")
    return {
        "manual_review_required": bool(reasons),
        "reasons": reasons,
        "support_rows": support_rows,
        "distribution_status": distribution_status,
        "interval_calibrated": interval_calibrated,
        "confidence_percent": None,
    }
