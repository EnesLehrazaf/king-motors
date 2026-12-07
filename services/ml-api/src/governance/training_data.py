from __future__ import annotations

from typing import Any

from .feature_engineering_v2 import PART_KEYS


def _fuel_for_model(value: str) -> str:
    normalized = value.strip().casefold()
    if "lpg" in normalized:
        return "LPG & Benzin"
    if "dizel" in normalized:
        return "Dizel"
    if "hibrit" in normalized or "hybrid" in normalized:
        return "Hibrit"
    if "elektrik" in normalized or "electric" in normalized:
        return "Elektrik"
    if "benzin" in normalized or "petrol" in normalized:
        return "Benzin"
    raise ValueError(f"Unknown catalog fuel type cannot be mapped safely: {value}")


def _transmission_for_model(value: str) -> str:
    normalized = value.strip().casefold()
    if normalized == "manuel":
        return "Düz"
    if "yarı" in normalized:
        return "Yarı Otomatik"
    if any(token in normalized for token in ("otomatik", "auto", "dsg", "edc")):
        return "Otomatik"
    return value


def materialize_training_rows(
    records: list[dict[str, Any]],
    catalog: dict[str, Any],
    target_price: str,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Build explicit asking- or sale-price rows only from source-verified records."""
    if target_price not in {"asking", "sale"}:
        raise ValueError("target_price must be explicitly asking or sale")
    variants = {item["id"]: item for item in catalog["variants"]}
    combinations = {item["id"]: item for item in catalog["combinations"]}
    excluded = {"not_source_verified": 0}
    rows: list[dict[str, Any]] = []

    for record in records:
        if record.get("validation_status") != "source_verified":
            excluded["not_source_verified"] += 1
            continue
        combination_id = record.get("catalog_combination_id")
        combination = combinations.get(combination_id)
        if not combination:
            raise ValueError(f"Verified record has unknown catalog combination: {combination_id}")
        variant = variants.get(combination["variantId"])
        support = combination["support"]
        features = support.get("modelFeatures")
        if not variant or support.get("modelFeatureMappingStatus") != "mapped" or not features:
            raise ValueError(f"Verified record lacks a safe model feature mapping: {combination_id}")
        if not record.get("city"):
            raise ValueError(f"Verified record lacks explicit city/location: {record.get('source')}/{record.get('listing_id')}")

        price = record.get("asking_price") if target_price == "asking" else record.get("sale_price")
        if price is None:
            raise ValueError(f"Target price {target_price} is missing for {record.get('source')}/{record.get('listing_id')}; no fallback is applied")
        damage = record.get("damage") or {}
        parts = damage.get("parts", {})
        complete_parts = set(parts) == set(PART_KEYS) and all(parts.get(key) != "unknown" for key in PART_KEYS)
        replaced = sum(parts[key] in {"replaced", "damaged"} for key in PART_KEYS) if complete_parts else None
        painted = sum(parts[key] in {"painted", "localPaint"} for key in PART_KEYS) if complete_parts else None
        rows.append({
            "marka": variant["brand"],
            "seri": variant["series"],
            "model": variant["label"],
            "brand": variant["brand"],
            "series": variant["series"],
            "trim": variant["label"],
            "model_year": combination["modelYear"],
            "yil": combination["modelYear"],
            "kilometre": record["mileage"],
            "vites_tipi": _transmission_for_model(variant["transmission"]),
            "yakit_tipi": _fuel_for_model(variant["fuelType"]),
            "kasa_tipi": features["bodyType"],
            "cekis": features["drivetrain"],
            "konum": record["city"],
            "city": record["city"],
            "motor_hacmi": features["engineCc"],
            "motor_gucu": features["enginePowerHp"],
            "engine": variant.get("engineSize"),
            "engine_power_hp": features["enginePowerHp"],
            "fuel": variant["fuelType"],
            "transmission": variant["transmission"],
            "body": features["bodyType"],
            "tramer": record.get("tramer_amount"),
            "tramer_amount": record.get("tramer_amount"),
            "degisen": replaced,
            "boyali": painted,
            "damage": damage,
            "damage_counts_known": complete_parts,
            "equipment_fitments": record.get("equipment_fitments", {}),
            "fiyat": price,
            "source": record["source"],
            "listing_id": record["listing_id"],
            "vehicle_id_hash": record.get("vehicle_id_hash"),
            "listing_date": record["listing_date"],
            "collected_at": record["collected_at"],
            "updated_at": record.get("updated_at"),
            "catalog_combination_id": combination_id,
            "currency": record["currency"],
            "asking_price": record["asking_price"],
            "sale_price": record["sale_price"],
            "sale_date": record["sale_date"],
            "target_price_type": target_price,
            "validation_status": record["validation_status"],
            "listing_status": record.get("listing_status"),
            "verification_reference": record["verification_reference"],
            "reviewer_id": record["reviewer_id"],
        })
    if not rows:
        raise ValueError("No source-verified records are eligible for training")
    return rows, excluded
