#!/usr/bin/env python3
"""Refresh per-combination support counts from the preserved ML artifacts.

Vehicle facts and year bounds remain the canonical JSON source. This script only
recomputes the separately versioned training-support projection.
"""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "packages/shared/src/data/vehicle-catalog.json"
BASE_CATALOG = ROOT / "services/ml-api/models/catalog-releases/v1-1a213ef2b1c32092.json"
LISTINGS = ROOT / "services/ml-api/models/listings.pkl"
MODEL = ROOT / "services/ml-api/models/price_model.joblib"
METADATA = ROOT / "services/ml-api/models/metadata.json"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def norm(value: object) -> str:
    return str(value).strip().casefold()


def fuel_key(value: object) -> str:
    text = norm(value)
    return "lpg" if "lpg" in text else text


def transmission_key(value: object) -> str:
    text = norm(value)
    return "duz" if text in {"manuel", "düz"} else text


def model_fuel(value: str) -> str:
    return "LPG & Benzin" if fuel_key(value) == "lpg" else value


def model_transmission(value: str) -> str:
    return "Düz" if transmission_key(value) == "duz" else value


# Evidence-backed, exact model-year corrections. A model-level metadata row may
# span multiple years/generations; it is never allowed to overwrite these facts.
VERIFIED_YEAR_FACTS = {
    ("volkswagen", "passat", "1.6 tdi bluemotion comfortline", 2017): {
        "engineCc": 1598,
        "enginePowerPs": 120,
        "enginePowerHp": 120 * 0.98632,
        "engineSize": "1.6",
        "enginePower": "120 PS",
        "bodyType": "Sedan",
        "drivetrain": "Önden Çekiş",
        "source": "https://www.volkswagen.gr/idhub/content/dam/onehub_pkw/importers/gr/pricelists/2017/Pricelist_VW_PC_2017_02_20.pdf",
    },
    ("renault", "symbol", "1.5 dci joy", 2018): {
        "engineCc": 1461,
        "enginePowerPs": 90,
        "enginePowerHp": 90 * 0.98632,
        "engineSize": "1.5",
        "enginePower": "90 PS",
        "bodyType": "Sedan",
        "drivetrain": "Önden Çekiş",
        "source": "https://www.akbak.com.tr/public/upload/modelBrosur/18_symbol-4.pdf#page=33",
    },
}

VERIFIED_VARIANT_YEAR_FACTS = {
    ("var_4806a9acb311f022e43a1b3f", 2014): {
        "engineCc": 1995, "enginePowerPs": 184, "enginePowerHp": 184 * 0.98632,
        "engineSize": "2.0", "enginePower": "184 PS", "bodyType": "Coupe", "drivetrain": "Arkadan İtiş",
        "source": "https://www.adac.de/rund-ums-fahrzeug/autokatalog/marken-modelle/bmw/4er-reihe/f32-f33-f36-f82-f83/237759/",
    },
    ("var_4806a9acb311f022e43a1b3f", 2015): {
        "engineCc": 1995, "enginePowerPs": None, "enginePowerHp": None,
        "engineSize": "2.0", "enginePower": "Üretim dönemine göre doğrulanmalı", "bodyType": "Coupe", "drivetrain": "Arkadan İtiş",
        "source": "https://newsroom.bmwgroup.com/global/bmw-model-upgrade-measures-in-the-spring-of-2015/",
    },
    ("var_4806a9acb311f022e43a1b3f", 2016): {
        "engineCc": 1995, "enginePowerPs": 190, "enginePowerHp": 190 * 0.98632,
        "engineSize": "2.0", "enginePower": "190 PS", "bodyType": "Coupe", "drivetrain": "Arkadan İtiş",
        "source": "https://newsroom.bmwgroup.com/global/bmw-model-upgrade-measures-in-the-spring-of-2015/",
    },
    ("var_2192135e7b965b0299e2980d", 2014): {
        "engineCc": 1995, "enginePowerPs": 184, "enginePowerHp": 184 * 0.98632,
        "engineSize": "2.0", "enginePower": "184 PS", "bodyType": "Gran Coupe", "drivetrain": "Arkadan İtiş",
        "source": "https://www.press.bmwgroup.com/global/article/attachment/T0164706EN/271331#page=14",
    },
    ("var_2192135e7b965b0299e2980d", 2015): {
        "engineCc": 1995, "enginePowerPs": None, "enginePowerHp": None,
        "engineSize": "2.0", "enginePower": "Üretim dönemine göre doğrulanmalı", "bodyType": "Gran Coupe", "drivetrain": "Arkadan İtiş",
        "source": "https://www.press.bmwgroup.com/global/article/attachment/T0205882EN/297692#page=1",
    },
}

LEGACY_DATA_LABELS = {
    "var_2192135e7b965b0299e2980d": "420d Gran Coupe Gran Coupe",
    "var_4806a9acb311f022e43a1b3f": "420d M Sport",
}


def source_label(variant: dict) -> str:
    return LEGACY_DATA_LABELS.get(variant["id"], variant["label"])


def complete_model_features(option: dict) -> bool:
    return (
        isinstance(option.get("kasa_tipi"), str)
        and option["kasa_tipi"].casefold() not in {"bilinmiyor", "unknown", ""}
        and isinstance(option.get("cekis"), str)
        and option["cekis"].casefold() not in {"bilinmiyor", "unknown", ""}
        and isinstance(option.get("motor_hacmi"), (int, float))
        and isinstance(option.get("motor_gucu"), (int, float))
    )


def feature_text(value: object) -> str:
    folded = unicodedata.normalize("NFKD", str(value).casefold())
    ascii_text = "".join(char for char in folded if not unicodedata.combining(char))
    return re.sub(r"[^a-z0-9]", "", ascii_text)


def body_key(value: object) -> str:
    text = feature_text(value)
    if "hatch" in text:
        return "hatchback"
    if "sedan" in text:
        return "sedan"
    if "grancoupe" in text:
        return "grancoupe"
    if "coupe" in text:
        return "coupe"
    if "stationwagon" in text or "estate" in text:
        return "stationwagon"
    if "convertible" in text or "cabriolet" in text:
        return "convertible"
    if "roadster" in text:
        return "roadster"
    if "mpv" in text or "minivan" in text:
        return "mpv"
    if "panelvan" in text:
        return "panelvan"
    return text


def drivetrain_key(value: object) -> str:
    text = feature_text(value)
    if any(token in text for token in ("frontwheel", "frontdrive", "fwd", "ondencekis")):
        return "fwd"
    if any(token in text for token in ("rearwheel", "reardrive", "rwd", "arkadanitis")):
        return "rwd"
    if any(token in text for token in ("4wd", "4x4", "awd", "dortceker", "allwheel", "xdrive", "quattro")):
        return "awd"
    return text


def displacement_cc(value: object) -> float | None:
    match = re.search(r"[0-9]+(?:[.,][0-9]+)?", str(value))
    return float(match.group().replace(",", ".")) * 1000 if match else None


def power_hp(value: object) -> float | None:
    match = re.search(r"[0-9]+(?:[.,][0-9]+)?", str(value))
    if not match:
        return None
    amount = float(match.group().replace(",", "."))
    text = str(value).casefold()
    if "kw" in text:
        return amount * 1.341022
    if "ps" in text or "ch" in text:
        return amount * 0.98632
    return amount


def metadata_matches_variant(option: dict, variant: dict) -> bool:
    if body_key(option["kasa_tipi"]) != body_key(variant["bodyType"]):
        return False
    if drivetrain_key(option["cekis"]) != drivetrain_key(variant["drivetrain"]):
        return False
    expected_cc = displacement_cc(variant["engineSize"])
    observed_cc = float(option["motor_hacmi"])
    if expected_cc is None or abs(observed_cc - expected_cc) > max(50, expected_cc * 0.03):
        return False
    expected_hp = power_hp(variant["enginePower"])
    observed_hp = float(option["motor_gucu"])
    if expected_hp is None or abs(observed_hp - expected_hp) > max(3, expected_hp * 0.03):
        return False
    return True


def group_key(brand: object, series: object, label: object, year: object,
              fuel: object, transmission: object) -> tuple[str, ...]:
    return (norm(brand), norm(series), norm(label), str(int(year)),
            fuel_key(fuel), transmission_key(transmission))


def main() -> None:
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    base_catalog = json.loads(BASE_CATALOG.read_text(encoding="utf-8"))
    base_combinations = {item["id"]: item for item in base_catalog["combinations"]}
    listings = pd.read_pickle(LISTINGS)
    metadata = json.loads(METADATA.read_text(encoding="utf-8"))
    metadata_sha256 = sha256(METADATA)

    outlier_group = (
        listings["marka"].astype(str) + "|" + listings["seri"].astype(str) + "|"
        + listings["model"].astype(str) + "|" + listings["vites_tipi"].astype(str) + "|"
        + listings["yil"].astype(str)
    )
    log_price = listings["fiyat"].astype(float).map(__import__("math").log)
    group_median = log_price.groupby(outlier_group).transform("median")
    group_size = log_price.groupby(outlier_group).transform("size")
    is_outlier = (group_size >= 5) & ((log_price - group_median).abs() > 0.35)
    kept = ~is_outlier

    train_counts: dict[tuple[str, ...], int] = {}
    for index, row in enumerate(listings.itertuples(index=False)):
        if kept.iloc[index]:
            key = group_key(row.marka, row.seri, row.model, row.yil, row.yakit_tipi, row.vites_tipi)
            train_counts[key] = train_counts.get(key, 0) + 1

    variant_by_key: dict[tuple[str, ...], set[str]] = {}
    variant_map = {variant["id"]: variant for variant in catalog["variants"]}
    for combination in catalog["combinations"]:
        variant = variant_map[combination["variantId"]]
        key = group_key(variant["brand"], variant["series"], source_label(variant),
                        combination["modelYear"], variant["fuelType"], variant["transmission"])
        variant_by_key.setdefault(key, set()).add(variant["id"])

    for combination in catalog["combinations"]:
        year = int(combination["modelYear"])
        variant = variant_map[combination["variantId"]]
        base_support = base_combinations.get(combination["id"], {}).get("support")
        if not base_support:
            raise ValueError(f"Missing active baseline support row for {combination['id']}")
        # Keep exact-year support counts/status immutable. Feature mapping is
        # evaluated independently below and must never rewrite those metrics.
        support = {"status": base_support["status"], "datasetRows": base_support["datasetRows"],
                   "trainingRows": base_support["trainingRows"]}
        model_variant = metadata.get("catalog", {}).get(variant["brand"], {}).get(variant["series"], {}).get(source_label(variant))
        options = [] if not model_variant else [option for option in model_variant.get("options", [])
            if option.get("vites_tipi") == model_transmission(variant["transmission"])
            and option.get("yakit_tipi") == model_fuel(variant["fuelType"])]
        verified_facts = VERIFIED_VARIANT_YEAR_FACTS.get((variant["id"], year)) or VERIFIED_YEAR_FACTS.get((norm(variant["brand"]), norm(variant["series"]), norm(source_label(variant)), year))
        metadata_range = None
        range_training_rows = 0
        if (model_variant and isinstance(model_variant.get("year_min"), int)
                and isinstance(model_variant.get("year_max"), int)
                and model_variant["year_min"] <= year <= model_variant["year_max"]):
            metadata_range = (model_variant["year_min"], model_variant["year_max"])
            scope_from = max(int(variant["yearFrom"]), metadata_range[0])
            scope_to = min(int(variant["yearTo"] or metadata_range[1]), metadata_range[1])
            if scope_from <= scope_to:
                range_training_rows = sum(
                    train_counts.get(group_key(variant["brand"], variant["series"], source_label(variant),
                                               scoped_year, variant["fuelType"], variant["transmission"]), 0)
                    for scoped_year in range(scope_from, scope_to + 1)
                )
        # Exact-year listing counts describe support density, not whether a
        # numeric year feature can generalize. Map features only when one
        # complete metadata option covers this year and has same-variant training
        # rows somewhere inside both the metadata and catalog year intervals.
        if verified_facts:
            has_complete_verified_features = all(verified_facts.get(key) is not None for key in ("engineCc", "enginePowerHp", "bodyType", "drivetrain")) and verified_facts["bodyType"] != "Gran Coupe"
            support["modelFeatureMappingStatus"] = "mapped" if has_complete_verified_features else "not-modeled"
            support["modelFeatures"] = ({
                "bodyType": verified_facts["bodyType"],
                "drivetrain": verified_facts["drivetrain"],
                "engineCc": verified_facts["engineCc"],
                "enginePowerHp": verified_facts["enginePowerHp"],
            } if has_complete_verified_features else None)
            combination["verifiedVehicleSpecs"] = {**verified_facts, "verifiedAt": "2026-12-03"}
        if verified_facts:
            combination.pop("modelFeatureMappingEvidence", None)
        else:
            is_mapped = (metadata_range is not None and len(options) == 1 and complete_model_features(options[0])
                         and metadata_matches_variant(options[0], variant)
                         and len(variant_by_key[key]) == 1 and range_training_rows > 0)
            support["modelFeatureMappingStatus"] = "mapped" if is_mapped else "ambiguous" if len(options) > 1 or len(variant_by_key[key]) > 1 else "not-modeled"
            support["modelFeatures"] = ({
                "bodyType": options[0]["kasa_tipi"],
                "drivetrain": options[0]["cekis"],
                "engineCc": options[0]["motor_hacmi"],
                "enginePowerHp": options[0]["motor_gucu"],
            } if is_mapped else None)
            if is_mapped:
                combination["modelFeatureMappingEvidence"] = {
                    "kind": "unique-training-feature-range-v1",
                    "source": "training-metadata",
                    "sourceSha256": metadata_sha256,
                    "metadataLabel": source_label(variant),
                    "metadataYearFrom": metadata_range[0],
                    "metadataYearTo": metadata_range[1],
                    "catalogYearFrom": max(int(variant["yearFrom"]), metadata_range[0]),
                    "catalogYearTo": min(int(variant["yearTo"] or metadata_range[1]), metadata_range[1]),
                    "optionCount": 1,
                    "trainingRowsInRange": range_training_rows,
                }
            else:
                combination.pop("modelFeatureMappingEvidence", None)
            combination.pop("verifiedVehicleSpecs", None)
        combination["support"] = support

    files = {"listings": sha256(LISTINGS), "model": sha256(MODEL), "metadata": sha256(METADATA)}
    snapshot = hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()
    # Correct an obvious duplicated Gran Coupe display label while preserving its ID.
    for variant in catalog["variants"]:
        if variant["id"] == "var_2192135e7b965b0299e2980d":
            variant["label"] = "420d Gran Coupe"
            variant["equipmentPackage"] = "Gran Coupe"
            variant["bodyType"] = "Gran Coupe"
        elif variant["id"] == "var_4806a9acb311f022e43a1b3f":
            variant["label"] = "420d Coupé M Sport"
            variant["bodyType"] = "Coupe"

    catalog["supportSnapshot"] = {
        "id": snapshot,
        "datasetName": "listings.pkl",
        "sourceCaptureDate": None,
        "datasetRows": int(len(listings)),
        "modelTrainingRows": int(kept.sum()),
        "filesSha256": files,
        "countDefinition": "datasetRows/trainingRows preserve the active catalog's exact-year counts. Technical feature mapping is separate: verified year facts take precedence; otherwise one complete, catalog-consistent training-metadata option must cover the model year and catalog variant interval, with retained training rows in that interval.",
        "mappingPolicy": "unique-training-feature-range-v1",
        "warningThresholds": {"sparseBelow": 5, "limitedBelow": 20},
    }
    revision_seed = {**catalog, "catalogRevision": None}
    revision = hashlib.sha256(json.dumps(revision_seed, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]
    catalog["catalogRevision"] = f"v1-{revision}"
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Catalog support refreshed: {len(catalog['combinations'])} year combinations; "
          f"{int(is_outlier.sum())} rows excluded by training outlier rule; snapshot {snapshot[:12]}.")


if __name__ == "__main__":
    main()
