from __future__ import annotations

from datetime import date, datetime
from typing import Any, Iterable

import pandas as pd

FEATURE_SCHEMA_VERSION = "vehicle-governance-features-v1"
PART_KEYS = (
    "frontBumper", "rearBumper", "hood", "trunkLid", "roof", "rightFrontFender", "leftFrontFender",
    "rightRearFender", "leftRearFender", "rightFrontDoor", "leftFrontDoor", "rightRearDoor", "leftRearDoor",
    "rightRockerPanel", "leftRockerPanel", "pillars", "chassis",
)
PART_STATES = ("original", "localPaint", "painted", "replaced", "damaged", "unknown")
STRUCTURAL_PARTS = frozenset(("rightRockerPanel", "leftRockerPanel", "pillars", "chassis"))
STRUCTURAL_ADJACENT_PARTS = frozenset(("roof", "rightRearFender", "leftRearFender"))


def _date(value: Any, field: str) -> date | None:
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()
    except ValueError as error:
        raise ValueError(f"Invalid {field} date") from error


def _nonnegative_number(value: Any, field: str) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{field} must be numeric or unknown") from error
    if number < 0:
        raise ValueError(f"{field} cannot be negative")
    return number


def engineer_record(record: dict[str, Any], *, as_of: date | str) -> dict[str, Any]:
    """Build a future model row without silently filling unknown facts with zero/false."""
    as_of_date = _date(as_of, "as_of")
    assert as_of_date is not None
    canonical_id = record.get("catalog_combination_id") or record.get("canonical_vehicle_id")
    if not isinstance(canonical_id, str) or not canonical_id.strip():
        raise ValueError("A verified canonical vehicle combination ID is required")

    model_year = record.get("model_year", record.get("yil"))
    model_year = None if model_year is None else int(model_year)
    listing_date = _date(record.get("listing_date"), "listing_date")
    collected_at = _date(record.get("collected_at"), "collected_at")
    if listing_date and listing_date > as_of_date:
        raise ValueError("listing_date cannot be later than the evaluation as_of date")
    if collected_at and collected_at > as_of_date:
        raise ValueError("collected_at cannot be later than the evaluation as_of date")
    age = None if model_year is None or listing_date is None else max(0, listing_date.year - model_year)
    mileage = _nonnegative_number(record.get("mileage", record.get("kilometre")), "mileage")
    annual_km = mileage / age if mileage is not None and age is not None and age > 0 else None

    damage = record.get("damage") if isinstance(record.get("damage"), dict) else None
    parts = damage.get("parts", {}) if damage else {}
    if not isinstance(parts, dict):
        raise ValueError("damage.parts must be an object when supplied")
    counts = {state: 0 for state in PART_STATES}
    structural_affected = structural_adjacent_affected = 0
    structural_unknown = 0
    per_part: dict[str, dict[str, Any]] = {}
    part_assessment_known = damage is not None and len(parts) == len(PART_KEYS) and all(parts.get(key) not in (None, "unknown") for key in PART_KEYS)
    for key in PART_KEYS:
        state = parts.get(key, "unknown")
        if state not in PART_STATES:
            raise ValueError(f"Unknown body-part condition for {key}: {state}")
        counts[state] += 1
        category = "structural" if key in STRUCTURAL_PARTS else "structural-adjacent" if key in STRUCTURAL_ADJACENT_PARTS else "cosmetic"
        per_part[key] = {"condition": state, "category": category, "known": state != "unknown"}
        if key in STRUCTURAL_PARTS:
            structural_affected += state in {"localPaint", "painted", "replaced", "damaged"}
            structural_unknown += state == "unknown"
        elif key in STRUCTURAL_ADJACENT_PARTS:
            structural_adjacent_affected += state in {"localPaint", "painted", "replaced", "damaged"}

    tramer = record.get("tramer_amount")
    tramer = _nonnegative_number(tramer, "tramer_amount")
    heavy_value = None if damage is None else damage.get("heavy_damage_record")
    if heavy_value is not None and not isinstance(heavy_value, bool):
        raise ValueError("heavy_damage_record must be true, false, or unknown")
    heavy_damage = heavy_value

    fits = record.get("equipment_fitments")
    if fits is not None and not isinstance(fits, dict):
        raise ValueError("equipment_fitments must map equipment IDs to verified fitment states")
    fits = fits or {}
    allowed_fitments = {"optional_verified", "standard_verified", "unverified", "unknown"}
    fitment_states: dict[str, str] = {}
    for equipment_id, value in fits.items():
        if isinstance(value, str):
            state, evidence = value, None
        elif isinstance(value, dict):
            state, evidence = value.get("status"), value.get("verification_reference")
        else:
            raise ValueError("Equipment fitment must be a state or verified evidence object")
        if state not in allowed_fitments:
            raise ValueError(f"Unsupported equipment fitment state: {equipment_id}")
        if state in {"optional_verified", "standard_verified"} and not (isinstance(evidence, str) and evidence.strip()):
            raise ValueError(f"Verified equipment {equipment_id} requires a source evidence reference")
        fitment_states[equipment_id] = state
    optional_verified = sum(value == "optional_verified" for value in fitment_states.values())
    standard_verified = sum(value == "standard_verified" for value in fitment_states.values())
    equipment_unverified = sum(value in {"unverified", "unknown"} for value in fitment_states.values())

    market_age = None if collected_at is None else (as_of_date - collected_at).days
    listing_capture_delay = None if listing_date is None or collected_at is None else (collected_at - listing_date).days
    return {
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "catalog_combination_id": canonical_id.strip(),
        "brand": record.get("brand"),
        "series": record.get("series"),
        "trim": record.get("trim"),
        "model_year": model_year,
        "vehicle_age_years": age,
        "mileage_km": mileage,
        "annual_km": annual_km,
        "engine": record.get("engine"),
        "fuel": record.get("fuel"),
        "transmission": record.get("transmission"),
        "body": record.get("body"),
        "engine_power_hp": _nonnegative_number(record.get("engine_power_hp"), "engine_power_hp"),
        "tramer_amount": tramer,
        "tramer_known": tramer is not None,
        "heavy_damage_record": heavy_damage,
        "part_assessment_known": part_assessment_known,
        "part_counts": counts,
        "part_features": per_part,
        "structural_affected_count": int(structural_affected),
        "structural_adjacent_affected_count": int(structural_adjacent_affected),
        "structural_unknown_count": int(structural_unknown),
        "optional_equipment_verified_count": optional_verified,
        "optional_equipment_verified": sorted(key for key, value in fitment_states.items() if value == "optional_verified"),
        "standard_equipment_verified_count": standard_verified,
        "standard_equipment_verified": sorted(key for key, value in fitment_states.items() if value == "standard_verified"),
        "equipment_unverified_count": equipment_unverified,
        "region": record.get("city"),
        "listing_date": listing_date.isoformat() if listing_date else None,
        "collected_at": collected_at.isoformat() if collected_at else None,
        "market_age_days": market_age,
        "listing_to_capture_days": listing_capture_delay,
        "validation_status": record.get("validation_status"),
        "target_price_type": record.get("target_price_type"),
    }


def engineer_records(records: Iterable[dict[str, Any]], *, as_of: date | str) -> pd.DataFrame:
    rows = [engineer_record(record, as_of=as_of) for record in records]
    if not rows:
        raise ValueError("At least one source record is required")
    return pd.DataFrame(rows)
