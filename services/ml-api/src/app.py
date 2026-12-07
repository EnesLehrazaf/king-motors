"""Araç fiyat tahmini test ekranı (cars1.csv veri seti ile).

Ek paket gerektirmez (Python'un yerleşik http.server modülünü kullanır).

Kullanım:
    python src/app.py            # http://localhost:8000
    python src/app.py --port 8080
"""
import argparse
import json
import hashlib
import hmac
import os
import re
import sys
import threading
import time
import unicodedata
from urllib.parse import urlparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from features import build_features, clean_raw  # noqa: E402
from governance.data_quality import sha256_file  # noqa: E402
from governance.model_registry import (  # noqa: E402
    activate_version, approve_candidate, create_approval_signature, create_rollback_signature,
    list_registered_candidates, resolve_active_artifact_dir, rollback_active,
)

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "models"
MODEL_ARTIFACTS = resolve_active_artifact_dir(MODELS)
STATIC = Path(__file__).resolve().parent / "static"
MODEL_GOVERNANCE_LOCK = threading.Lock()
CATALOG_GOVERNANCE_LOCK = threading.Lock()
MODEL_ADMIN_NONCES: dict[str, float] = {}
MODEL_ADMIN_NONCES_LOCK = threading.Lock()


class PredictionAdmission:
    """Fail fast above measured concurrency rather than queue past the API timeout."""
    def __init__(self, maximum_inflight: int = 10):
        if maximum_inflight < 1 or maximum_inflight > 25:
            raise ValueError("maximum_inflight must be in the validated range 1..25")
        self.maximum_inflight = maximum_inflight
        self._slots = threading.BoundedSemaphore(maximum_inflight)

    def try_acquire(self) -> bool:
        return self._slots.acquire(blocking=False)

    def release(self) -> None:
        self._slots.release()


class Predictor:
    def __init__(self):
        # HGB inference oversubscribes under concurrent HTTP requests on small local hosts.
        # Keep predictions deterministic and bound native worker usage; model artifacts stay read-only.
        from threadpoolctl import threadpool_limits
        self._threadpool_limits = threadpool_limits(limits=1)
        self._inference_lock = threading.Lock()
        configured_limit = int(os.environ.get("ML_MAX_INFLIGHT_PREDICTIONS", "10"))
        self.admission = PredictionAdmission(configured_limit)
        self.model = joblib.load(MODEL_ARTIFACTS / "price_model.joblib")
        self.model_artifact_sha256 = hashlib.sha256((MODEL_ARTIFACTS / "price_model.joblib").read_bytes()).hexdigest()
        self.model_version = MODEL_ARTIFACTS.name if MODEL_ARTIFACTS.parent.name == "versions" else "legacy-root"
        with open(MODEL_ARTIFACTS / "metadata.json", encoding="utf-8") as f:
            self.meta = json.load(f)
        manifest_path = MODEL_ARTIFACTS / "manifest.json"
        self.manifest = {}
        if manifest_path.is_file():
            with open(manifest_path, encoding="utf-8") as f:
                self.manifest = json.load(f)
        self.listings = pd.read_pickle(MODEL_ARTIFACTS / "listings.pkl")
        with open(MODELS / "metadata.json", encoding="utf-8") as f:
            self.catalog_feature_metadata = json.load(f).get("catalog", {})
        self.catalog_feature_metadata_sha256 = sha256_file(MODELS / "metadata.json")
        self.training_rows_by_catalog_key = self._build_training_rows_by_catalog_key(self.listings)
        with open(MODELS / "canonical-vehicle-catalog.json", encoding="utf-8") as f:
            self.catalog = json.load(f)
        self.catalogs = {self.catalog["catalogRevision"]: self.catalog}
        self.catalog_releases_dir = MODELS / "catalog-releases"
        self.catalog_releases_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.catalog_lock = threading.Lock()
        self.active_catalog_revision = self.catalog["catalogRevision"]
        for release_path in self.catalog_releases_dir.glob("*.json"):
            cached = json.loads(release_path.read_text(encoding="utf-8"))
            try:
                self._validate_catalog_package(cached, self.catalog)
            except ValueError as exc:
                # Keep incompatible immutable releases on disk, but never load
                # them as rollback targets after support-count or mapping drift.
                sys.stderr.write(f"[app] archived catalog skipped ({release_path.name}): {type(exc).__name__}\n")
                continue
            self.catalogs[cached["catalogRevision"]] = cached
        self.combinations = {item["id"]: item for item in self.catalog["combinations"]}
        self.variants = {item["id"]: item for item in self.catalog["variants"]}
        self.q_lo, self.q_hi = self.meta["interval_log_quantiles"]

    def public_meta(self) -> dict:
        active_catalog = self.catalogs[self.active_catalog_revision]
        return {
            "catalogRevision": self.active_catalog_revision,
            "availableCatalogRevisions": sorted(self.catalogs.keys()),
            "variants": len(active_catalog["variants"]),
            "combinations": len(active_catalog["combinations"]),
            "supportSnapshot": active_catalog["supportSnapshot"],
            "cities": self.meta["cities"],
            "metrics": self.meta["metrics"],
            "n_train_rows": self.meta["n_train_rows"],
            "processedTrainingRows": self.manifest.get("processed_training_rows"),
            "modelFitRows": self.manifest.get("model_fit_rows", self.meta["n_train_rows"]),
            "historicalMetricsStatus": self.manifest.get("historical_metrics_status", "reported_not_independently_verified"),
            "modelArtifactSha256": self.model_artifact_sha256,
            "modelVersion": self.model_version,
            "metricsVerification": "historical_not_independently_verified",
            "maxConcurrentPredictions": self.admission.maximum_inflight,
        }

    def reload_active(self) -> None:
        """Load and validate the active pointer into temporary objects, then swap atomically."""
        artifact_dir = resolve_active_artifact_dir(MODELS)
        model = joblib.load(artifact_dir / "price_model.joblib")
        metadata = json.loads((artifact_dir / "metadata.json").read_text(encoding="utf-8"))
        listings = pd.read_pickle(artifact_dir / "listings.pkl")
        manifest_path = artifact_dir / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.is_file() else {}
        digest = sha256_file(artifact_dir / "price_model.joblib")
        q_lo, q_hi = metadata["interval_log_quantiles"]
        with self._inference_lock:
            self.model = model
            self.meta = metadata
            self.listings = listings
            self.manifest = manifest
            self.model_artifact_sha256 = digest
            self.model_version = artifact_dir.name if artifact_dir.parent.name == "versions" else "legacy-root"
            self.q_lo, self.q_hi = q_lo, q_hi

    @staticmethod
    def _canonical_json(value: dict) -> bytes:
        return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")

    @staticmethod
    def _catalog_fuel_key(value: object) -> str:
        text = str(value).strip().casefold()
        return "lpg" if "lpg" in text else text

    @staticmethod
    def _catalog_transmission_key(value: object) -> str:
        text = str(value).strip().casefold()
        return "duz" if text in {"manuel", "düz"} else text

    @staticmethod
    def _feature_text(value: object) -> str:
        folded = unicodedata.normalize("NFKD", str(value).casefold())
        ascii_text = "".join(char for char in folded if not unicodedata.combining(char))
        return re.sub(r"[^a-z0-9]", "", ascii_text)

    @classmethod
    def _body_feature_key(cls, value: object) -> str:
        text = cls._feature_text(value)
        if "hatch" in text: return "hatchback"
        if "sedan" in text: return "sedan"
        if "grancoupe" in text: return "grancoupe"
        if "coupe" in text: return "coupe"
        if "stationwagon" in text or "estate" in text: return "stationwagon"
        if "convertible" in text or "cabriolet" in text: return "convertible"
        if "roadster" in text: return "roadster"
        if "mpv" in text or "minivan" in text: return "mpv"
        if "panelvan" in text: return "panelvan"
        return text

    @classmethod
    def _drivetrain_feature_key(cls, value: object) -> str:
        text = cls._feature_text(value)
        if any(token in text for token in ("frontwheel", "frontdrive", "fwd", "ondencekis")): return "fwd"
        if any(token in text for token in ("rearwheel", "reardrive", "rwd", "arkadanitis")): return "rwd"
        if any(token in text for token in ("4wd", "4x4", "awd", "dortceker", "allwheel", "xdrive", "quattro")): return "awd"
        return text

    @staticmethod
    def _numeric_feature(value: object) -> float | None:
        match = re.search(r"[0-9]+(?:[.,][0-9]+)?", str(value))
        return float(match.group().replace(",", ".")) if match else None

    @classmethod
    def _variant_feature_values_match(cls, option: dict, variant: dict) -> bool:
        if cls._body_feature_key(option.get("kasa_tipi")) != cls._body_feature_key(variant.get("bodyType")):
            return False
        if cls._drivetrain_feature_key(option.get("cekis")) != cls._drivetrain_feature_key(variant.get("drivetrain")):
            return False
        expected_cc = cls._numeric_feature(variant.get("engineSize"))
        observed_cc = cls._numeric_feature(option.get("motor_hacmi"))
        if expected_cc is None or observed_cc is None:
            return False
        expected_cc *= 1000
        if abs(observed_cc - expected_cc) > max(50, expected_cc * 0.03):
            return False
        expected_power = cls._numeric_feature(variant.get("enginePower"))
        observed_power = cls._numeric_feature(option.get("motor_gucu"))
        if expected_power is None or observed_power is None:
            return False
        power_label = str(variant.get("enginePower", "")).casefold()
        if "kw" in power_label:
            expected_power *= 1.341022
        elif "ps" in power_label or "ch" in power_label:
            expected_power *= 0.98632
        return abs(observed_power - expected_power) <= max(3, expected_power * 0.03)

    @classmethod
    def _build_training_rows_by_catalog_key(cls, listings: pd.DataFrame) -> dict[tuple[str, ...], int]:
        group = (listings["marka"].astype(str) + "|" + listings["seri"].astype(str) + "|"
                 + listings["model"].astype(str) + "|" + listings["vites_tipi"].astype(str) + "|"
                 + listings["yil"].astype(str))
        log_price = listings["fiyat"].astype(float).map(np.log)
        median = log_price.groupby(group).transform("median")
        size = log_price.groupby(group).transform("size")
        kept = ~((size >= 5) & ((log_price - median).abs() > 0.35))
        counts: dict[tuple[str, ...], int] = {}
        for row in listings.loc[kept].itertuples(index=False):
            key = (str(row.marka).strip().casefold(), str(row.seri).strip().casefold(), str(row.model).strip().casefold(),
                   int(row.yil), cls._catalog_fuel_key(row.yakit_tipi), cls._catalog_transmission_key(row.vites_tipi))
            counts[key] = counts.get(key, 0) + 1
        return counts

    def _validate_training_feature_evidence(self, package: dict, combination: dict, variant: dict) -> bool:
        evidence = combination.get("modelFeatureMappingEvidence")
        if not isinstance(evidence, dict):
            return False
        snapshot = package.get("supportSnapshot", {})
        files = snapshot.get("filesSha256", {}) if isinstance(snapshot, dict) else {}
        year = combination.get("modelYear")
        required_ints = ("metadataYearFrom", "metadataYearTo", "catalogYearFrom", "catalogYearTo", "optionCount", "trainingRowsInRange")
        if (snapshot.get("mappingPolicy") != "unique-training-feature-range-v1"
                or evidence.get("kind") != "unique-training-feature-range-v1" or evidence.get("source") != "training-metadata"
                or evidence.get("sourceSha256") != self.catalog_feature_metadata_sha256
                or files.get("metadata") != self.catalog_feature_metadata_sha256
                or not isinstance(evidence.get("metadataLabel"), str)
                or any(not isinstance(evidence.get(key), int) for key in required_ints)
                or evidence.get("optionCount") != 1 or evidence.get("trainingRowsInRange", 0) < 1
                or not (evidence["metadataYearFrom"] <= year <= evidence["metadataYearTo"])
                or not (evidence["catalogYearFrom"] <= year <= evidence["catalogYearTo"])):
            return False
        metadata_variant = self.catalog_feature_metadata.get(variant["brand"], {}).get(variant["series"], {}).get(evidence["metadataLabel"])
        if not isinstance(metadata_variant, dict):
            return False
        if (metadata_variant.get("year_min") != evidence["metadataYearFrom"]
                or metadata_variant.get("year_max") != evidence["metadataYearTo"]):
            return False
        expected_from = max(variant["yearFrom"], metadata_variant["year_min"])
        expected_to = min(variant["yearTo"] if variant.get("yearTo") is not None else metadata_variant["year_max"], metadata_variant["year_max"])
        if evidence["catalogYearFrom"] != expected_from or evidence["catalogYearTo"] != expected_to:
            return False
        expected_rows = sum(self.training_rows_by_catalog_key.get((
            str(variant["brand"]).strip().casefold(), str(variant["series"]).strip().casefold(),
            evidence["metadataLabel"].strip().casefold(), model_year,
            self._catalog_fuel_key(variant["fuelType"]), self._catalog_transmission_key(variant["transmission"])), 0)
            for model_year in range(expected_from, expected_to + 1))
        if evidence["trainingRowsInRange"] != expected_rows or expected_rows < 1:
            return False
        fuel = "LPG & Benzin" if self._catalog_fuel_key(variant["fuelType"]) == "lpg" else variant["fuelType"]
        transmission = "Düz" if self._catalog_transmission_key(variant["transmission"]) == "duz" else variant["transmission"]
        options = [option for option in metadata_variant.get("options", [])
                   if option.get("vites_tipi") == transmission and option.get("yakit_tipi") == fuel]
        if len(options) != 1:
            return False
        option = options[0]
        expected_features = {"bodyType": option.get("kasa_tipi"), "drivetrain": option.get("cekis"),
                             "engineCc": option.get("motor_hacmi"), "enginePowerHp": option.get("motor_gucu")}
        features = combination.get("support", {}).get("modelFeatures") or {}
        return (self._variant_feature_values_match(option, variant)
                and all(value is not None and not (isinstance(value, str) and value.strip().casefold() in {"bilinmiyor", "unknown", ""})
                        and features.get(key) == value for key, value in expected_features.items()))

    def _validate_catalog_package(self, package: dict, base: dict | None = None) -> str:
        revision = str(package.get("catalogRevision", "")) if isinstance(package, dict) else ""
        if not isinstance(package, dict) or package.get("schemaVersion") != 1 or not re.fullmatch(r"v1-[a-f0-9]{16}", revision):
            raise ValueError("Catalog schema or revision is invalid.")
        variants, combinations = package.get("variants"), package.get("combinations")
        if not isinstance(variants, list) or not isinstance(combinations, list) or not variants or not combinations:
            raise ValueError("Catalog variants and combinations are required.")
        variant_ids = [item.get("id") for item in variants if isinstance(item, dict)]
        combination_ids = [item.get("id") for item in combinations if isinstance(item, dict)]
        if len(variant_ids) != len(variants) or len(set(variant_ids)) != len(variant_ids) or len(combination_ids) != len(combinations) or len(set(combination_ids)) != len(combination_ids):
            raise ValueError("Catalog identifiers must be unique.")
        variants_by_id = {item["id"]: item for item in variants}
        combinations_by_id = {item["id"]: item for item in combinations}
        variant_fields = ("brand", "series", "label", "yearFrom", "yearTo", "bodyType", "fuelType", "transmission", "engineSize", "enginePower", "drivetrain", "equipmentPackage")
        if any(any(key not in item for key in variant_fields) or not all(isinstance(item.get(key), str) and item[key].strip() for key in variant_fields if key not in {"yearFrom", "yearTo"})
               or not isinstance(item.get("yearFrom"), int) or (item.get("yearTo") is not None and (not isinstance(item.get("yearTo"), int) or item["yearTo"] < item["yearFrom"])) for item in variants):
            raise ValueError("Catalog variant technical fields are incomplete or invalid.")
        for combo in combinations:
            variant = variants_by_id.get(combo.get("variantId"))
            year = combo.get("modelYear")
            support = combo.get("support")
            if not variant or not isinstance(year, int) or year < variant.get("yearFrom", 1886) or (variant.get("yearTo") is not None and year > variant["yearTo"]):
                raise ValueError("Catalog combination has an invalid variant/year reference.")
            if not isinstance(support, dict) or support.get("status") not in {"supported", "limited", "sparse", "unavailable", "ambiguous", "not-modeled"}:
                raise ValueError("Catalog support status is invalid.")
            if support.get("modelFeatureMappingStatus") not in {"mapped", "ambiguous", "not-modeled"}:
                raise ValueError("Catalog model mapping status is invalid.")
            if support.get("modelFeatureMappingStatus") == "mapped":
                features = support.get("modelFeatures")
                if not isinstance(features, dict) or any(
                    not isinstance(value, (str, int, float, type(None))) for value in features.values()
                ):
                    raise ValueError("Mapped model support schema is invalid.")
                strict_mapping = package.get("supportSnapshot", {}).get("mappingPolicy") in {"exact-year-evidence-v1", "unique-training-feature-range-v1"}
                if strict_mapping and not all(features.get(field) is not None and not (isinstance(features.get(field), str) and features[field].strip().casefold() in {"bilinmiyor", "unknown", ""}) for field in ("bodyType", "drivetrain", "engineCc", "enginePowerHp")):
                    raise ValueError("Mapped model support has incomplete technical facts.")
            verified = combo.get("verifiedVehicleSpecs")
            mapping_evidence = combo.get("modelFeatureMappingEvidence")
            if mapping_evidence is not None and (support.get("modelFeatureMappingStatus") != "mapped"
                    or not self._validate_training_feature_evidence(package, combo, variant)):
                raise ValueError("Training metadata feature mapping evidence is invalid.")
            if verified is not None:
                if (not isinstance(verified, dict) or not isinstance(verified.get("source"), str) or not verified["source"].startswith("https://")
                        or not isinstance(verified.get("verifiedAt"), str) or not isinstance(verified.get("engineCc"), (int, float))
                        or not isinstance(verified.get("engineSize"), str) or not isinstance(verified.get("enginePower"), str)
                        or not isinstance(verified.get("bodyType"), str) or not isinstance(verified.get("drivetrain"), str)
                        or (verified.get("enginePowerPs") is not None and not isinstance(verified.get("enginePowerPs"), (int, float)))
                        or (verified.get("enginePowerHp") is not None and not isinstance(verified.get("enginePowerHp"), (int, float)))):
                    raise ValueError("Verified year-specific vehicle facts are invalid.")
                if support.get("modelFeatureMappingStatus") == "mapped":
                    expected = {"bodyType": verified["bodyType"], "drivetrain": verified["drivetrain"], "engineCc": verified["engineCc"], "enginePowerHp": verified["enginePowerHp"]}
                    if any(support["modelFeatures"].get(key) != value for key, value in expected.items()):
                        raise ValueError("Mapped model features do not match verified year-specific facts.")
        fitments = package.get("equipmentFitments", [])
        if not isinstance(fitments, list):
            raise ValueError("Catalog equipment evidence is invalid.")
        seen_fitments = set()
        for row in fitments:
            if not isinstance(row, dict) or row.get("combinationId") not in combinations_by_id or not row.get("evidenceReference"):
                raise ValueError("Catalog equipment evidence does not match a combination.")
            key = (row["combinationId"], row.get("equipmentKey"))
            if key in seen_fitments or row.get("kind") not in {"standard", "optional", "unavailable"}:
                raise ValueError("Catalog equipment evidence is duplicated or invalid.")
            seen_fitments.add(key)
        if base:
            old_variants = {item["id"]: item for item in base["variants"]}
            old_combinations = {item["id"]: item for item in base["combinations"]}
            append_only = (package.get("source", {}).get("catalogOperation") == "append-only-import-v1"
                           if isinstance(package.get("source"), dict) else False)
            if append_only:
                if not set(old_variants).issubset(variant_ids) or not set(old_combinations).issubset(combination_ids):
                    raise ValueError("Append-only release cannot delete existing canonical IDs.")
                if package.get("supportSnapshot") != base.get("supportSnapshot"):
                    raise ValueError("Append-only release cannot change the active support snapshot.")
                if any(variants_by_id[item_id] != old for item_id, old in old_variants.items()):
                    raise ValueError("Append-only release cannot alter existing variant content.")
                if any(combinations_by_id[item_id] != old for item_id, old in old_combinations.items()):
                    raise ValueError("Append-only release cannot alter existing combination content.")
                candidate_fitments = {(row.get("combinationId"), row.get("equipmentKey"), self._canonical_json(row)) for row in fitments}
                for old_fitment in base.get("equipmentFitments", []):
                    if (old_fitment.get("combinationId"), old_fitment.get("equipmentKey"), self._canonical_json(old_fitment)) not in candidate_fitments:
                        raise ValueError("Append-only release cannot alter or delete existing equipment fitments.")
                provenance = package.get("source", {}).get("importRecords", {})
                if not isinstance(provenance, dict):
                    raise ValueError("Append-only release provenance is invalid.")
                old_natural = set()
                for old_combo in base["combinations"]:
                    old_variant = old_variants[old_combo["variantId"]]
                    old_natural.add(tuple(re.sub(r"[^a-z0-9]+", "", unicodedata.normalize("NFKD", str(value)).casefold().replace("ı", "i")) for value in
                                          (old_variant["brand"], old_variant["series"], old_variant["label"], str(old_combo["modelYear"]))))
                added_natural = set()
                new_combinations = [item for item in combinations if item["id"] not in old_combinations]
                new_variant_ids = {item["variantId"] for item in new_combinations}
                def permission_evidence(record_id):
                    proof = provenance.get(record_id)
                    source_url = urlparse(proof.get("sourceUrl", "")) if isinstance(proof, dict) and isinstance(proof.get("sourceUrl"), str) else None
                    technical_url = urlparse(proof.get("technicalEvidence", "")) if isinstance(proof, dict) and isinstance(proof.get("technicalEvidence"), str) else None
                    return (isinstance(proof, dict) and proof.get("permissionStatus") == "verified"
                            and isinstance(proof.get("permissionEvidence"), str) and len(proof["permissionEvidence"].strip()) >= 3
                            and source_url is not None and source_url.scheme == "https" and bool(source_url.hostname)
                            and technical_url is not None and technical_url.scheme == "https" and bool(technical_url.hostname))
                for item in variants:
                    if item["id"] not in old_variants and (item["id"] not in new_variant_ids or not permission_evidence(item["id"])):
                        raise ValueError("New variants require a referenced year combination and verified source/use permission.")
                for item in new_combinations:
                    variant = variants_by_id[item["variantId"]]
                    natural = tuple(re.sub(r"[^a-z0-9]+", "", unicodedata.normalize("NFKD", str(value)).casefold().replace("ı", "i")) for value in
                                    (variant["brand"], variant["series"], variant["label"], str(item["modelYear"])))
                    if natural in old_natural or natural in added_natural:
                        raise ValueError("Append-only release contains a semantic duplicate.")
                    added_natural.add(natural)
                    if not permission_evidence(item["id"]):
                        raise ValueError("New combinations require verified source/use permission.")
                    support = item["support"]
                    if (support.get("status") != "unavailable" or support.get("modelFeatureMappingStatus") != "not-modeled"
                            or support.get("datasetRows") is not None or support.get("trainingRows") is not None or support.get("modelFeatures") is not None):
                        raise ValueError("New combinations without verified ML mapping must remain not-modeled.")
            elif set(variant_ids) != set(old_variants) or set(combination_ids) != set(old_combinations):
                raise ValueError("Catalog release must preserve existing canonical IDs.")
            for item in combinations:
                if append_only and item["id"] not in old_combinations:
                    continue
                old_combo = old_combinations[item["id"]]
                old_support, new_support = old_combo["support"], item["support"]
                if old_support.get("datasetRows") != new_support.get("datasetRows") or old_support.get("trainingRows") != new_support.get("trainingRows"):
                    raise ValueError("Catalog release cannot alter training support counts.")
                strict_mapping = package.get("supportSnapshot", {}).get("mappingPolicy") in {"exact-year-evidence-v1", "unique-training-feature-range-v1"}
                mapping_changed = (old_support.get("modelFeatureMappingStatus") != new_support.get("modelFeatureMappingStatus")
                                   or old_support.get("modelFeatures") != new_support.get("modelFeatures"))
                evidence = item.get("verifiedVehicleSpecs")
                has_evidence = isinstance(evidence, dict) and str(evidence.get("source", "")).startswith("https://") and evidence.get("verifiedAt")
                has_training_evidence = self._validate_training_feature_evidence(package, item, variants_by_id[item["variantId"]])
                if strict_mapping and mapping_changed and new_support.get("modelFeatureMappingStatus") == "mapped" and not has_evidence and not has_training_evidence:
                    raise ValueError("New mapped features require combination-level verified evidence.")
                if item["modelYear"] != old_combo["modelYear"] and (old_combo["support"].get("modelFeatureMappingStatus") == "mapped" or (old_combo["support"].get("trainingRows") or 0) > 0 or (old_combo["support"].get("datasetRows") or 0) > 0):
                    raise ValueError("Catalog release cannot reassign a supported model year.")
            if any(any(key not in old_variants[item["id"]] for key in variant_fields) for item in variants if item["id"] in old_variants):
                raise ValueError("Catalog variant technical schema is incomplete.")
            model_fields = ("brand", "series", "label", "bodyType", "fuelType", "transmission", "engineSize", "enginePower", "drivetrain")
            for item in variants:
                if append_only and item["id"] not in old_variants:
                    continue
                old = old_variants[item["id"]]
                changed = any(old.get(key) != item.get(key) for key in model_fields)
                supported = any(combo["variantId"] == item["id"] and (combo["support"].get("modelFeatureMappingStatus") == "mapped" or (combo["support"].get("trainingRows") or 0) > 0 or (combo["support"].get("datasetRows") or 0) > 0) for combo in base["combinations"])
                if strict_mapping and changed and supported:
                    affected = [combo for combo in combinations if combo["variantId"] == item["id"]]
                    if not affected or any(not isinstance(combo.get("verifiedVehicleSpecs"), dict) or not str(combo["verifiedVehicleSpecs"].get("source", "")).startswith("https://") for combo in affected):
                        raise ValueError("Changing a supported variant requires verified source evidence for every year combination.")
        return hashlib.sha256(self._canonical_json(package)).hexdigest()

    def stage_catalog(self, package: dict, expected_sha256: str) -> dict:
        digest = self._validate_catalog_package(package, self.catalog)
        if not hmac.compare_digest(digest, str(expected_sha256)):
            raise ValueError("Catalog SHA-256 verification failed.")
        revision = package["catalogRevision"]
        target = self.catalog_releases_dir / f"{revision}.json"
        serialized = self._canonical_json(package)
        with self.catalog_lock:
            if target.exists():
                try:
                    archived = json.loads(target.read_text(encoding="utf-8"))
                    archived_digest = hashlib.sha256(self._canonical_json(archived)).hexdigest()
                except (OSError, UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError):
                    archived_digest = ""
                if archived_digest != digest:
                    raise ValueError("Immutable catalog release already exists with different content.")
            else:
                temporary = self.catalog_releases_dir / f".{revision}.{os.getpid()}.{threading.get_ident()}.tmp"
                fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                try:
                    with os.fdopen(fd, "wb") as stream:
                        stream.write(serialized)
                        stream.flush()
                        os.fsync(stream.fileno())
                    os.replace(temporary, target)
                finally:
                    if temporary.exists(): temporary.unlink()
            self.catalogs[revision] = package
        return {"status": "staged", "catalogRevision": revision, "sha256": digest}

    def activate_catalog(self, revision: str, expected_sha256: str) -> dict:
        with self.catalog_lock:
            package = self.catalogs.get(revision)
            if not package or not hmac.compare_digest(self._validate_catalog_package(package, self.catalog), expected_sha256):
                raise ValueError("Catalog release is not staged or its checksum is invalid.")
            self.active_catalog_revision = revision
        return {"status": "active", "catalogRevision": revision}

    def validate(self, p: dict) -> dict:
        vehicle = p.get("vehicle")
        if not isinstance(vehicle, dict):
            raise ValueError("Doğrulanmış katalog araç seçimi gereklidir.")
        revision = p.get("catalogRevision")
        package = self.catalogs.get(revision) if isinstance(revision, str) else None
        if package is None:
            raise ValueError("Katalog sürümü ML servisinde hazır değil.")
        combinations = {item["id"]: item for item in package["combinations"]}
        variants = {item["id"]: item for item in package["variants"]}
        combination_id = vehicle.get("catalogCombinationId")
        if not isinstance(combination_id, str):
            raise ValueError("Katalog kombinasyonu kimliği bulunamadı.")
        combination = combinations.get(combination_id)
        if not combination:
            raise ValueError("Araç kombinasyonu ML kataloğunda bulunamadı.")
        variant = variants.get(combination["variantId"])
        if not variant:
            raise ValueError("Katalog kombinasyonu geçersiz varyant kimliği içeriyor.")

        verified = combination.get("verifiedVehicleSpecs") if isinstance(combination.get("verifiedVehicleSpecs"), dict) else {}
        exact_fields = {
            "brand": variant["brand"],
            "model": variant["series"],
            "modelYear": combination["modelYear"],
            "bodyType": verified.get("bodyType", variant["bodyType"]),
            "fuelType": variant["fuelType"],
            "transmission": variant["transmission"],
            "engineSize": verified.get("engineSize", variant["engineSize"]),
            "enginePower": verified.get("enginePower", variant["enginePower"]),
            "trimPackage": variant["label"],
            "drivetrain": verified.get("drivetrain", variant["drivetrain"]),
        }
        for field, expected in exact_fields.items():
            if vehicle.get(field) != expected:
                raise ValueError(f"Katalog seçimi ile '{field}' alanı uyuşmuyor.")

        support = combination["support"]
        if support.get("modelFeatureMappingStatus") != "mapped" or not isinstance(support.get("modelFeatures"), dict):
            raise ValueError("Bu katalog kombinasyonu için ML teknik özellik eşlemesi güvenli değil.")
        features = support["modelFeatures"]
        if not all(features.get(field) is not None for field in ("bodyType", "drivetrain", "engineCc", "enginePowerHp")):
            raise ValueError("ML teknik özellik eşlemesi eksik.")
        if any(isinstance(features.get(field), str) and features[field].strip().casefold() in {"bilinmiyor", "unknown", ""} for field in ("bodyType", "drivetrain")):
            raise ValueError("ML teknik özellik eşlemesi belirsiz.")

        vites = "Düz" if variant["transmission"].casefold() == "manuel" else variant["transmission"]
        yakit = "LPG & Benzin" if "lpg" in variant["fuelType"].casefold() else variant["fuelType"]
        if p.get("vites_tipi") != vites or p.get("yakit_tipi") != yakit:
            raise ValueError("ML yakıt veya vites alanı seçilen katalog kombinasyonuyla uyuşmuyor.")

        try:
            year = int(vehicle["modelYear"])
            km = float(p.get("kilometre"))
            tramer_value = p.get("tramer")
            tramer = None if tramer_value is None else float(tramer_value)
            degisen = int(p.get("degisen") or 0)
            boyali = int(p.get("boyali") or 0)
            hacim = float(features["engineCc"])
            guc = float(features["enginePowerHp"])
        except (TypeError, ValueError, KeyError) as exc:
            raise ValueError("Yıl, kilometre, hasar veya model özellikleri geçersiz.") from exc
        if year != combination["modelYear"] or not np.isfinite(km) or not 0 <= km <= 1_500_000:
            raise ValueError("Model yılı veya kilometre geçersiz.")
        if tramer is not None and (not np.isfinite(tramer) or not 0 <= tramer <= 2_000_000):
            raise ValueError("Tramer tutarı geçersiz.")
        if not 0 <= degisen <= 20 or not 0 <= boyali <= 20:
            raise ValueError("Değişen/boyalı parça sayısı geçersiz.")
        konum = p.get("konum") or "İstanbul"
        if not isinstance(konum, str) or not konum.strip():
            raise ValueError("Konum geçersiz.")

        return {
            "catalogCombinationId": combination_id,
            "catalogRevision": revision,
            "support": {
                "snapshotId": package["supportSnapshot"]["id"],
                "status": support["status"],
                "datasetRows": support["datasetRows"],
                "trainingRows": support["trainingRows"],
            },
            "marka": variant["brand"],
            "seri": variant["series"],
            "model": variant["label"],
            "yil": year,
            "kilometre": km,
            "vites_tipi": vites,
            "yakit_tipi": yakit,
            "kasa_tipi": features["bodyType"],
            "cekis": features["drivetrain"],
            "motor_hacmi": hacim,
            "motor_gucu": guc,
            "konum": konum,
            "tramer": tramer,
            "degisen": degisen,
            "boyali": boyali,
        }

    def similar(self, r: dict) -> dict:
        L = self.listings
        base = L[(L.marka == r["marka"]) & (L.seri == r["seri"]) & (L.model == r["model"])]
        if base.empty:
            base = L[(L.marka == r["marka"]) & (L.seri == r["seri"])]

        same_vites = base.vites_tipi == r["vites_tipi"]
        dy = (base.yil - r["yil"]).abs()
        dkm = (base.kilometre - r["kilometre"]).abs()

        steps = [
            ("Aynı model, aynı vites, aynı yıl, ±25 bin km", same_vites & (dy == 0) & (dkm <= 25000)),
            ("Aynı model, aynı vites, ±1 yıl, ±35 bin km", same_vites & (dy <= 1) & (dkm <= 35000)),
            ("Aynı model, ±1 yıl", dy <= 1),
            ("Aynı seri, ±1 yıl", dy <= 1),
        ]
        for label, mask in steps:
            s = base[mask]
            if len(s) >= 4:
                pr = s.fiyat
                return {
                    "criteria": label,
                    "count": int(len(s)),
                    "mean": float(pr.mean()),
                    "median": float(pr.median()),
                    "p25": float(pr.quantile(0.25)),
                    "p75": float(pr.quantile(0.75)),
                }
        return {"criteria": "Yeterli benzer ilan bulunamadı", "count": 0}

    def predict(self, payload: dict) -> dict:
        # Bound the full feature/model path, not just model.predict; concurrent pandas/sklearn
        # transforms otherwise multiply CPU use before requests reach the native thread limit.
        with self._inference_lock:
            r = self.validate(payload)
            df_row = clean_raw(pd.DataFrame([r]))
            X = build_features(df_row)
            log_p = float(self.model.predict(X)[0])
            return {
                "catalogCombinationId": r["catalogCombinationId"],
                "catalogRevision": r["catalogRevision"],
                "support": r["support"],
                "modelArtifactSha256": self.model_artifact_sha256,
                "input": r,
                "prediction": int(round(float(np.exp(log_p)), -3)),
                "range_low": int(round(float(np.exp(log_p + self.q_lo)), -3)),
                "range_high": int(round(float(np.exp(log_p + self.q_hi)), -3)),
                "similar": self.similar(r),
            }


from urllib.parse import parse_qs, urlparse


def make_handler(predictor: Predictor):
    class Handler(BaseHTTPRequestHandler):
        def _send(self, code, body, ctype="application/json; charset=utf-8"):
            data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-store")
            origin = self.headers.get("Origin")
            allowed_origins = {
                "http://localhost:8000",
                "http://127.0.0.1:8000",
            }
            if origin in allowed_origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            origin = self.headers.get("Origin")
            if origin not in {"http://localhost:8000", "http://127.0.0.1:8000"}:
                return self._send(403, {"error": "Origin engellendi."})
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Vary", "Origin")
            self.end_headers()

        def _admin_authorized(self, body: bytes) -> bool:
            if self.client_address[0] not in {"127.0.0.1", "::1"}:
                return False
            secret = os.environ.get("MODEL_APPROVAL_SECRET", "")
            timestamp = self.headers.get("X-KA-Timestamp", "")
            nonce = self.headers.get("X-KA-Nonce", "")
            signature = self.headers.get("X-KA-Signature", "")
            if len(secret.encode("utf-8")) < 32 or not timestamp.isdigit() or not re.fullmatch(r"[A-Za-z0-9_-]{16,128}", nonce):
                return False
            if abs(int(time.time()) - int(timestamp)) > 60:
                return False
            body_hash = hashlib.sha256(body).hexdigest()
            canonical = f"{self.command}\n{self.path}\n{timestamp}\n{nonce}\n{body_hash}".encode("utf-8")
            expected = hmac.new(secret.encode("utf-8"), canonical, hashlib.sha256).hexdigest()
            if not hmac.compare_digest(expected, signature):
                return False
            now = time.time()
            with MODEL_ADMIN_NONCES_LOCK:
                for key, deadline in list(MODEL_ADMIN_NONCES.items()):
                    if deadline < now:
                        MODEL_ADMIN_NONCES.pop(key, None)
                if nonce in MODEL_ADMIN_NONCES:
                    return False
                MODEL_ADMIN_NONCES[nonce] = now + 120
            return True

        def _read_admin_body(self) -> bytes | None:
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return None
            maximum = 8 * 1024 * 1024 if self.path.startswith("/api/admin/catalog/") else 32768
            if length > maximum or length < 0:
                return None
            return self.rfile.read(length) if length else b""

        def do_GET(self):
            parsed = urlparse(self.path)
            path = parsed.path
            params = parse_qs(parsed.query)

            if path == "/api/admin/models" or path.startswith("/api/admin/models/"):
                body = b""
                if not self._admin_authorized(body):
                    return self._send(401, {"error": "Yönetim erişimi doğrulanamadı."})
                match = re.fullmatch(r"/api/admin/models/([A-Za-z0-9._-]{1,160})", path)
                versions = list_registered_candidates(MODELS)
                if path == "/api/admin/models":
                    return self._send(200, {"activeVersion": predictor.model_version, "rollbackAvailable": (MODELS / "active.json").is_file() and (MODELS / "previous.json").is_file(), "candidates": versions})
                if not match:
                    return self._send(404, {"error": "Model kaydı bulunamadı."})
                candidate = next((item for item in versions if item["version"] == match.group(1)), None)
                return self._send(200, candidate) if candidate else self._send(404, {"error": "Model adayı bulunamadı."})
            if path in ("/", "/index.html"):
                self._send(200, (STATIC / "index.html").read_bytes(), "text/html; charset=utf-8")
            elif path == "/api/health":
                self._send(200, {"status": "ok", "message": "Araç Değerleme API aktif",
                                 "maxConcurrentPredictions": predictor.admission.maximum_inflight,
                                 "catalogRevision": predictor.active_catalog_revision,
                                 "availableCatalogRevisions": sorted(predictor.catalogs.keys())})
            elif path == "/api/meta":
                self._send(200, predictor.public_meta())
            elif path == "/api/brands":
                catalog = predictor.catalogs[predictor.active_catalog_revision]
                brands = sorted({v["brand"] for v in catalog["variants"]}, key=lambda x: x.lower())
                self._send(200, {"brands": brands})
            elif path == "/api/series":
                catalog = predictor.catalogs[predictor.active_catalog_revision]
                brand = params.get("brand", [None])[0]
                series = sorted({v["series"] for v in catalog["variants"] if v["brand"] == brand}, key=lambda x: x.lower())
                if not brand or not series:
                    return self._send(400, {"error": "Geçerli bir 'brand' parametresi belirtin."})
                self._send(200, {"brand": brand, "series": series})
            elif path == "/api/models":
                catalog = predictor.catalogs[predictor.active_catalog_revision]
                brand = params.get("brand", [None])[0]
                seri = params.get("seri", [None])[0]
                variants = [v for v in catalog["variants"] if v["brand"] == brand and v["series"] == seri]
                if not variants:
                    return self._send(400, {"error": "Geçerli 'brand' ve 'seri' parametreleri belirtin."})
                self._send(200, {"brand": brand, "seri": seri, "variants": variants})
            elif path == "/api/details":
                catalog = predictor.catalogs[predictor.active_catalog_revision]
                combination_id = params.get("combinationId", [None])[0]
                combination = next((item for item in catalog["combinations"] if item["id"] == combination_id), None)
                if not combination:
                    return self._send(400, {"error": "Geçerli bir 'combinationId' belirtin."})
                variant = next(item for item in catalog["variants"] if item["id"] == combination["variantId"])
                self._send(200, {"combination": combination, "variant": variant})
            else:
                self._send(404, {"error": "Bulunamadı"})

        def do_POST(self):
            parsed = urlparse(self.path)
            if parsed.path in {"/api/admin/catalog/stage", "/api/admin/catalog/activate"}:
                body = self._read_admin_body()
                if body is None or not self._admin_authorized(body):
                    return self._send(401, {"error": "Yönetim erişimi doğrulanamadı."})
                if not CATALOG_GOVERNANCE_LOCK.acquire(blocking=False):
                    return self._send(409, {"error": "Başka bir katalog yayın işlemi devam ediyor."})
                try:
                    payload = json.loads(body or b"{}")
                    if not isinstance(payload, dict):
                        return self._send(400, {"error": "JSON nesnesi bekleniyor."})
                    if parsed.path.endswith("/stage"):
                        package = payload.get("catalogPackage")
                        checksum = payload.get("sha256")
                        if not isinstance(package, dict) or not isinstance(checksum, str):
                            return self._send(400, {"error": "Katalog paketi ve SHA-256 gereklidir."})
                        return self._send(200, predictor.stage_catalog(package, checksum))
                    revision, checksum = payload.get("catalogRevision"), payload.get("sha256")
                    if not isinstance(revision, str) or not isinstance(checksum, str):
                        return self._send(400, {"error": "Katalog sürümü ve SHA-256 gereklidir."})
                    return self._send(200, predictor.activate_catalog(revision, checksum))
                except (ValueError, TypeError, json.JSONDecodeError) as error:
                    return self._send(409, {"error": str(error)[:300]})
                except Exception as error:
                    sys.stderr.write(f"[app] catalog governance failed: {type(error).__name__}\n")
                    return self._send(503, {"error": "Katalog işlemi tamamlanamadı; aktif sürüm değişmedi."})
                finally:
                    CATALOG_GOVERNANCE_LOCK.release()
            if parsed.path.startswith("/api/admin/models/"):
                body = self._read_admin_body()
                if body is None or not self._admin_authorized(body):
                    return self._send(401, {"error": "Yönetim erişimi doğrulanamadı."})
                if not MODEL_GOVERNANCE_LOCK.acquire(blocking=False):
                    return self._send(409, {"error": "Başka bir model işlemi devam ediyor."})
                try:
                    payload = json.loads(body or b"{}")
                    if not isinstance(payload, dict):
                        return self._send(400, {"error": "JSON nesnesi bekleniyor."})
                    secret = os.environ.get("MODEL_APPROVAL_SECRET", "")
                    if parsed.path == "/api/admin/models/rollback":
                        approver = payload.get("approverId")
                        reference = payload.get("approvalReference")
                        active_path, previous_path = MODELS / "active.json", MODELS / "previous.json"
                        if not isinstance(approver, str) or not isinstance(reference, str) or not active_path.is_file() or not previous_path.is_file():
                            return self._send(409, {"error": "Rollback onay bilgisi veya geri dönüş sürümü eksik."})
                        signature = create_rollback_signature(sha256_file(active_path), sha256_file(previous_path), approver, reference, secret=secret)
                        version = rollback_active(MODELS, approver_id=approver, approval_reference=reference, approval_signature=signature)
                        predictor.reload_active()
                        return self._send(200, {"status": "rolled_back", "activeVersion": version, "modelArtifactSha256": predictor.model_artifact_sha256})
                    match = re.fullmatch(r"/api/admin/models/([A-Za-z0-9._-]{1,160})/(approve|activate)", parsed.path)
                    if not match:
                        return self._send(404, {"error": "Model işlemi bulunamadı."})
                    version, action = match.groups()
                    if action == "approve":
                        approver = payload.get("approverId")
                        reference = payload.get("approvalReference")
                        evaluation_path = MODELS / "evaluations" / f"{version}.json"
                        if not isinstance(approver, str) or not isinstance(reference, str) or not evaluation_path.is_file():
                            return self._send(409, {"error": "Bağımsız değerlendirme veya yönetici onay bilgisi eksik."})
                        signature = create_approval_signature(version, sha256_file(evaluation_path), approver, reference, secret=secret)
                        approval = approve_candidate(MODELS, version, approver_id=approver, approval_reference=reference, approval_signature=signature)
                        return self._send(200, {"status": "approved", "modelVersion": version, "approval": approval})
                    reference = payload.get("approvalReference")
                    if not isinstance(reference, str) or not reference.strip():
                        return self._send(400, {"error": "Onay referansı gereklidir."})
                    activate_version(MODELS, version, approval_reference=reference)
                    try:
                        predictor.reload_active()
                    except Exception:
                        active_path, previous_path = MODELS / "active.json", MODELS / "previous.json"
                        rollback_signature = create_rollback_signature(sha256_file(active_path), sha256_file(previous_path), "runtime-rollback", f"reload-failure:{reference}", secret=secret)
                        rollback_active(MODELS, approver_id="runtime-rollback", approval_reference=f"reload-failure:{reference}", approval_signature=rollback_signature)
                        predictor.reload_active()
                        return self._send(503, {"error": "Aday model çalışma ortamına yüklenemedi; önceki model geri yüklendi."})
                    return self._send(200, {"status": "activated", "modelVersion": version, "modelArtifactSha256": predictor.model_artifact_sha256})
                except (ValueError, FileNotFoundError, RuntimeError, json.JSONDecodeError) as error:
                    return self._send(409, {"error": str(error)[:300]})
                except Exception as error:
                    sys.stderr.write(f"[app] model governance failed: {type(error).__name__}\n")
                    return self._send(503, {"error": "Model işlemi tamamlanamadı; yönetici işlem geçmişini kontrol etsin."})
                finally:
                    MODEL_GOVERNANCE_LOCK.release()
            if parsed.path != "/api/predict":
                return self._send(404, {"error": "Bulunamadı"})
            if not predictor.admission.try_acquire():
                return self._send(503, {"error": "ML tahmin kapasitesi dolu; isteği daha sonra tekrar deneyin."})
            try:
                n = int(self.headers.get("Content-Length", 0))
                if n <= 0 or n > 65536:
                    return self._send(413, {"error": "İstek boyutu geçersiz."})
                if "application/json" not in self.headers.get("Content-Type", "").lower():
                    return self._send(415, {"error": "Content-Type application/json olmalıdır."})
                payload = json.loads(self.rfile.read(n))
                if not isinstance(payload, dict):
                    return self._send(400, {"error": "JSON nesnesi bekleniyor."})
                self._send(200, predictor.predict(payload))
            except (ValueError, KeyError, TypeError, OverflowError) as e:
                self._send(400, {"error": str(e)})
            except Exception as e:
                sys.stderr.write(f"[app] prediction failed: {type(e).__name__}\n")
                self._send(503, {"error": "ML tahmini şu anda tamamlanamıyor."})
            finally:
                predictor.admission.release()

        def log_message(self, fmt, *args):
            sys.stderr.write("[app] " + fmt % args + "\n")

    return Handler


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    a = ap.parse_args()
    print("Model yükleniyor...")
    predictor = Predictor()
    srv = ThreadingHTTPServer((a.host, a.port), make_handler(predictor))
    print(f"Test ekranı hazır: http://{a.host}:{a.port}  (durdurmak için Ctrl+C)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
