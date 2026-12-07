#!/usr/bin/env python3
"""Run Phase 8 read-only/regression checks and write machine/human-readable reports.

Model behavior fixtures are generated in memory from the existing canonical catalog and
are explicitly labeled as synthetic tests, never as market evidence or accuracy metrics.
"""
from __future__ import annotations

import concurrent.futures
import hashlib
import json
import math
import os
import platform
import shutil
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "ml-api" / "src"))
from app import Predictor  # noqa: E402
from features import build_features, clean_raw  # noqa: E402

REPORT_DIR = ROOT / "reports"
TARGET_BRANDS = ["Fiat", "Renault", "Volkswagen", "Toyota", "Ford", "Hyundai", "Peugeot", "Opel", "BMW", "Mercedes - Benz", "Audi", "Dacia"]
PREMIUM = {"BMW", "Mercedes - Benz", "Audi", "Porsche", "Maserati", "Jaguar", "Volvo"}


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def get_json(url: str, timeout: float = 2.5) -> tuple[int | None, Any]:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            raw = response.read(256_000)
            try:
                return response.status, json.loads(raw)
            except (json.JSONDecodeError, UnicodeDecodeError):
                return response.status, raw.decode("utf-8", "replace")[:300]
    except Exception as exc:  # health probes intentionally report failures, never hide them
        return None, f"{type(exc).__name__}: {str(exc)[:240]}"


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    position = (len(ordered) - 1) * p
    low, high = math.floor(position), math.ceil(position)
    if low == high:
        return ordered[low]
    return ordered[low] * (high - position) + ordered[high] * (position - low)


def fuel_value(value: str) -> str:
    return "LPG & Benzin" if "lpg" in value.lower() else value


def transmission_value(value: str) -> str:
    return "Düz" if value.casefold() == "manuel" else value


def body_segment(variant: dict[str, Any]) -> set[str]:
    body = f"{variant.get('bodyType', '')} {variant.get('series', '')} {variant.get('label', '')}".lower()
    fuel = variant.get("fuelType", "").lower()
    engine = (variant.get("engineSize") or "").lower()
    result = set()
    if any(tag in body for tag in ("suv", "crossover", "4x4")):
        result.add("SUV")
    if any(tag in body for tag in ("van", "pickup", "pick-up", "minibüs", "panelvan", "ticari")):
        result.add("light_commercial")
    if "elektrik" in fuel or "electric" in fuel:
        result.add("electric")
    if "hibrit" in fuel or "hybrid" in fuel:
        result.add("hybrid")
    if variant.get("brand") in PREMIUM:
        result.add("premium")
    try:
        displacement = float("".join(ch for ch in engine if ch.isdigit() or ch == "."))
        result.add("economic" if displacement <= 1.6 else "mid_segment")
    except ValueError:
        result.add("segment_unclassified")
    return result


def case_payload(predictor: Predictor, combination: dict[str, Any], *, mileage: int = 100_000,
                 tramer: float | None = 0, replaced: int = 0, painted: int = 0,
                 city: str = "İstanbul") -> dict[str, Any]:
    variant = predictor.variants[combination["variantId"]]
    return {
        "catalogRevision": predictor.catalog["catalogRevision"],
        "vehicle": {
            "catalogCombinationId": combination["id"], "brand": variant["brand"], "model": variant["series"],
            "modelYear": combination["modelYear"], "bodyType": variant["bodyType"], "fuelType": variant["fuelType"],
            "transmission": variant["transmission"], "engineSize": variant["engineSize"], "enginePower": variant["enginePower"],
            "trimPackage": variant["label"], "drivetrain": variant["drivetrain"],
        },
        "vites_tipi": transmission_value(variant["transmission"]), "yakit_tipi": fuel_value(variant["fuelType"]),
        "kilometre": mileage, "tramer": tramer, "degisen": replaced, "boyali": painted, "konum": city,
    }


def raw_predict(predictor: Predictor, payload: dict[str, Any]) -> dict[str, int]:
    """Run the same validated feature/model/range path without the O(dataset) comparable scan."""
    import numpy as np
    with predictor._inference_lock:
        row = predictor.validate(payload)
        frame = clean_raw(__import__("pandas").DataFrame([row]))
        features = build_features(frame)
        log_price = float(predictor.model.predict(features)[0])
    return {
        "prediction": int(round(float(np.exp(log_price)), -3)),
        "range_low": int(round(float(np.exp(log_price + predictor.q_lo)), -3)),
        "range_high": int(round(float(np.exp(log_price + predictor.q_hi)), -3)),
    }


def select_cases(predictor: Predictor, target_count: int = 100) -> list[dict[str, Any]]:
    combinations = []
    for row in predictor.catalog["combinations"]:
        support = row.get("support") or {}
        if support.get("modelFeatureMappingStatus") != "mapped" or not isinstance(support.get("modelFeatures"), dict):
            continue
        fields = support["modelFeatures"]
        if not all(fields.get(key) is not None for key in ("bodyType", "drivetrain", "engineCc", "enginePowerHp")):
            continue
        variant = predictor.variants.get(row.get("variantId"))
        if not variant:
            continue
        combinations.append(row)
    combinations.sort(key=lambda row: (predictor.variants[row["variantId"]]["brand"], predictor.variants[row["variantId"]]["series"], row["modelYear"], row["id"]))
    pools: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in combinations:
        pools[predictor.variants[row["variantId"]]["brand"]].append(row)
    selected: list[dict[str, Any]] = []
    seen: set[str] = set()
    for brand in TARGET_BRANDS:
        if pools.get(brand):
            row = pools[brand][0]
            selected.append(row)
            seen.add(row["id"])
    # Add examples from distinct technical segments before broad round-robin coverage.
    wanted = ("SUV", "light_commercial", "electric", "hybrid", "premium", "economic", "mid_segment")
    for label in wanted:
        row = next((item for item in combinations if item["id"] not in seen and label in body_segment(predictor.variants[item["variantId"]])), None)
        if row:
            selected.append(row)
            seen.add(row["id"])
    names = sorted(pools)
    cursor = {name: 0 for name in names}
    while len(selected) < target_count and len(seen) < len(combinations):
        progressed = False
        for name in names:
            pool = pools[name]
            while cursor[name] < len(pool) and pool[cursor[name]]["id"] in seen:
                cursor[name] += 1
            if cursor[name] < len(pool):
                row = pool[cursor[name]]
                cursor[name] += 1
                selected.append(row)
                seen.add(row["id"])
                progressed = True
                if len(selected) >= target_count:
                    break
        if not progressed:
            break
    if len(selected) < target_count:
        raise RuntimeError(f"Need {target_count} mapped canonical combinations; found {len(selected)}")
    return selected[:target_count]


def run_behavior(predictor: Predictor) -> dict[str, Any]:
    cases = select_cases(predictor, 100)
    outcomes = []
    brand_counts: Counter[str] = Counter()
    segment_counts: Counter[str] = Counter()
    for index, combination in enumerate(cases, 1):
        variant = predictor.variants[combination["variantId"]]
        payload = case_payload(predictor, combination, mileage=20_000 + (index * 7919) % 330_000)
        result = raw_predict(predictor, payload)
        segments = sorted(body_segment(variant))
        brand_counts[variant["brand"]] += 1
        segment_counts.update(segments)
        outcomes.append({
            "test_id": f"CATALOG-{index:03d}", "test_kind": "synthetic_catalog_behavior_only",
            "expected_invariants": ["prediction_is_positive", "interval_low_not_above_high"],
            "combination_id": combination["id"], "brand": variant["brand"], "series": variant["series"],
            "year": combination["modelYear"], "trim": variant["label"], "fuel": variant["fuelType"],
            "body": variant["bodyType"], "segments": segments, "mileage": payload["kilometre"],
            "tramer": payload["tramer"], "replaced_part_count": payload["degisen"],
            "painted_part_count": payload["boyali"], "region": payload["konum"],
            "support_status": combination["support"]["status"], "training_rows": combination["support"]["trainingRows"],
            "prediction_tl": result["prediction"], "range_low_tl": result["range_low"], "range_high_tl": result["range_high"],
            "pass": result["prediction"] > 0 and result["range_low"] <= result["range_high"],
        })

    base_combo = next((c for c in predictor.catalog["combinations"]
        if (v := predictor.variants.get(c["variantId"], {})).get("brand") == "Fiat"
        and v.get("series") == "Egea" and v.get("label") == "1.4 Fire Lounge" and c.get("modelYear") == 2021
        and c.get("support", {}).get("modelFeatureMappingStatus") == "mapped"), None)
    controlled: list[dict[str, Any]] = []
    unsupported: list[str] = [
        "structural damage state is not a direct ML feature (it is handled by damage review/backend policy)",
        "heavy damage record is not a direct ML feature (backend policy only)",
        "optional equipment is not a direct ML feature; current adjustment is zero",
    ]
    if base_combo:
        base_variant = predictor.variants[base_combo["variantId"]]
        base_payload = case_payload(predictor, base_combo, mileage=155_000, tramer=0)
        base = raw_predict(predictor, base_payload)["prediction"]

        def compare(label: str, payload: dict[str, Any], detail: Any) -> None:
            value = raw_predict(predictor, payload)["prediction"]
            controlled.append({"factor": label, "value": detail, "baseline_tl": base, "observed_tl": value,
                               "delta_tl": value - base, "delta_percent": round((value - base) / base * 100, 4) if base else None,
                               "interpretation": "behavior observation only; not a market accuracy result"})

        for km in (50_000, 100_000, 200_000):
            compare("mileage", case_payload(predictor, base_combo, mileage=km), km)
        compare("tramer_zero", case_payload(predictor, base_combo, tramer=0), 0)
        compare("tramer_unknown", case_payload(predictor, base_combo, tramer=None), None)
        compare("tramer_100k", case_payload(predictor, base_combo, tramer=100_000), 100_000)
        compare("replaced_part_count", case_payload(predictor, base_combo, replaced=1), 1)
        compare("painted_part_count", case_payload(predictor, base_combo, painted=1), 1)
        compare("region", case_payload(predictor, base_combo, city="Ankara"), "Ankara")
        variant_years = sorted((c for c in predictor.catalog["combinations"] if c["variantId"] == base_combo["variantId"]), key=lambda c: abs(c["modelYear"] - 2021))
        other_year = next((c for c in variant_years if c["modelYear"] != 2021), None)
        if other_year:
            compare("model_year", case_payload(predictor, other_year, mileage=155_000), other_year["modelYear"])
        for trim in ("1.4 Fire Easy", "1.4 Fire Urban"):
            candidate = next((c for c in predictor.catalog["combinations"] if c["modelYear"] == 2021
                and (v := predictor.variants.get(c["variantId"], {})).get("brand") == "Fiat"
                and v.get("series") == "Egea" and v.get("label") == trim
                and v.get("fuelType") == base_variant.get("fuelType")
                and v.get("transmission") == base_variant.get("transmission")
                and v.get("bodyType") == base_variant.get("bodyType")
                and c.get("support", {}).get("modelFeatureMappingStatus") == "mapped"), None)
            if candidate:
                compare("trim_package", case_payload(predictor, candidate, mileage=155_000), trim)
    else:
        unsupported.append("Fiat Egea 2021 1.4 Fire Lounge was not available as a mapped combination")
    for row in controlled:
        if row["observed_tl"] == row["baseline_tl"]:
            row["review_flag"] = "input_change_produced_same_raw_prediction"
        elif row["delta_tl"] > 0 and row["factor"] in {"tramer_100k", "replaced_part_count", "painted_part_count", "mileage"}:
            row["review_flag"] = "direction_review_required"
        else:
            row["review_flag"] = None
    return {
        "case_count": len(outcomes), "passed": sum(1 for row in outcomes if row["pass"]),
        "synthetic_only": True, "brands_covered": dict(sorted(brand_counts.items())),
        "segment_coverage": dict(sorted(segment_counts.items())), "catalog_cases": outcomes,
        "controlled_factor_cases": controlled, "coverage_gaps": unsupported,
        "accuracy_claim": None,
    }


def performance_worker(concurrency: int) -> dict[str, Any]:
    predictor = Predictor()
    combo = next((c for c in predictor.catalog["combinations"] if c.get("support", {}).get("modelFeatureMappingStatus") == "mapped"), None)
    if not combo:
        return {"status": "FAIL", "reason": "no mapped catalog combination for isolated inference"}
    payload = case_payload(predictor, combo)
    # Isolated harness only: one OpenMP thread per worker prevents 100×10 oversubscription.
    # This does not alter the long-running ML service process or model artifact.
    from threadpoolctl import threadpool_limits
    threadpool_limits(limits=1)
    jobs = max(concurrency, 10)
    before_cpu, before = time.process_time(), time.perf_counter()
    failures: list[str] = []
    latencies: list[float] = []
    accepted_latencies: list[float] = []
    predictions: list[int] = []
    capacity_rejections = 0
    def invoke() -> tuple[float, int | None, bool]:
        start = time.perf_counter()
        if not predictor.admission.try_acquire():
            return (time.perf_counter() - start) * 1000, None, True
        try:
            result = raw_predict(predictor, payload)
            return (time.perf_counter() - start) * 1000, int(result["prediction"]), False
        finally:
            predictor.admission.release()
    with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as pool:
        futures = [pool.submit(invoke) for _ in range(jobs)]
        for future in concurrent.futures.as_completed(futures):
            try:
                latency, prediction, rejected = future.result()
                latencies.append(latency)
                if rejected:
                    capacity_rejections += 1
                    continue
                accepted_latencies.append(latency)
                if prediction <= 0:
                    failures.append("non-positive prediction")
                else:
                    predictions.append(prediction)
            except Exception as exc:
                failures.append(f"{type(exc).__name__}: {str(exc)[:100]}")
    elapsed = time.perf_counter() - before
    cpu_seconds = time.process_time() - before_cpu
    return {
        "concurrency": concurrency, "requests": jobs, "accepted": len(accepted_latencies),
        "capacity_rejections_503": capacity_rejections, "failed": len(failures),
        "failure_rate_percent": round(len(failures) / jobs * 100, 4),
        "latency_ms": {"p50": round(percentile(latencies, .50), 3), "p95": round(percentile(latencies, .95), 3), "p99": round(percentile(latencies, .99), 3)},
        "accepted_latency_ms": {"p50": round(percentile(accepted_latencies, .50), 3), "p95": round(percentile(accepted_latencies, .95), 3), "p99": round(percentile(accepted_latencies, .99), 3)},
        "throughput_requests_per_second": round(len(latencies) / elapsed, 3) if elapsed else None,
        "elapsed_seconds": round(elapsed, 4), "process_cpu_seconds": round(cpu_seconds, 4),
        "process_cpu_cores_percent": round(cpu_seconds / elapsed * 100, 2) if elapsed else None,
        "max_rss_bytes": int(__import__("resource").getrusage(__import__("resource").RUSAGE_SELF).ru_maxrss * (1 if platform.system() == "Darwin" else 1024)),
        "scope": "isolated in-process ML inference only; excludes HTTP, API, PostgreSQL, and browser latency",
        "openmp_threads_per_worker": 1, "admission_limit": predictor.admission.maximum_inflight,
        "distinct_prediction_results": len(set(predictions)), "errors": failures[:5],
    }


def run_performance() -> dict[str, Any]:
    stages = []
    for concurrency in (1, 10, 25, 50, 100):
        command = [str(ROOT / "services/ml-api/.venv/bin/python"), str(Path(__file__).resolve()), "--perf-worker", str(concurrency)]
        start = time.perf_counter()
        try:
            proc = subprocess.run(command, cwd=ROOT, text=True, capture_output=True, timeout=35)
            if proc.returncode:
                stages.append({"concurrency": concurrency, "status": "FAIL", "error": (proc.stderr or proc.stdout)[-1200:]})
                continue
            row = json.loads(proc.stdout.strip().splitlines()[-1])
            row["status"] = "PASS" if row["failed"] == 0 and row["accepted"] + row["capacity_rejections_503"] == row["requests"] else "FAIL"
            stages.append(row)
        except subprocess.TimeoutExpired:
            stages.append({"concurrency": concurrency, "status": "NOT_TESTED", "elapsed_seconds": round(time.perf_counter() - start, 2),
                           "error": "Isolated stage exceeded 35 s and was terminated; this stage is outside the measured safe limit."})
    statuses = [row.get("status") for row in stages]
    tested = [row for row in stages if row.get("status") == "PASS"]
    safe = [row["concurrency"] for row in tested if row.get("capacity_rejections_503", 0) == 0
            and row.get("accepted_latency_ms", {}).get("p95", float("inf")) < 7000]
    return {"status": "PASS" if all(status == "PASS" for status in statuses) else "BLOCKED" if "NOT_TESTED" in statuses else "FAIL",
            "largest_tested_no_rejection_concurrency_below_7s_p95": max(safe, default=None),
            "configured_admission_limit": 10,
            "stages": stages, "resource_safety": "Each stage runs in a disposable subprocess, capped to one OpenMP thread per worker; no API/DB traffic generated."}


def query_readiness_counts() -> dict[str, Any]:
    source = "import {PrismaClient} from '@prisma/client'; const p=new PrismaClient(); try { const [sales,policies,equipment]=await Promise.all([p.marketListing.count({where:{listingState:'sold',realizedSalePrice:{not:null},realizedSaleAt:{not:null},validationState:'source_verified',validationEvidence:{not:null},verifiedAt:{not:null}}}),p.commercialPolicy.count({where:{status:'active',calibrationStatus:'verified'}}),p.vehicleEquipmentFitment.count()]); console.log(JSON.stringify({verifiedRealizedSales:sales,activeCalibratedPolicies:policies,verifiedEquipmentFitmentRecords:equipment})); } finally { await p.$disconnect(); }"
    try:
        result = subprocess.run(["node", "--input-type=module", "-e", source], cwd=ROOT, text=True, capture_output=True, timeout=15)
        if result.returncode:
            return {"status": "NOT_TESTED", "reason": (result.stderr or result.stdout)[-500:]}
        return json.loads(result.stdout.strip().splitlines()[-1])
    except Exception as exc:
        return {"status": "NOT_TESTED", "reason": f"{type(exc).__name__}: {exc}"}


def latest_benchmark_status(model_sha256: str) -> str:
    path = REPORT_DIR / "phase8-independent-benchmark-latest.json"
    try:
        row = json.loads(path.read_text(encoding="utf-8"))
        return "PASS" if (row.get("status") == "independent_holdout_evaluated"
            and row.get("model_sha256") == model_sha256
            and row.get("evidence", {}).get("verified_sale_only") is True
            and row.get("evidence", {}).get("predictions_precede_sale") is True
            and row.get("evidence", {}).get("listing_and_vehicle_leakage_checked") is True
            and row.get("holdout_metrics", {}).get("n", 0) > 0) else "BLOCKED"
    except (OSError, ValueError, TypeError):
        return "BLOCKED"


def run_command(command: list[str], timeout: int = 240) -> dict[str, Any]:
    start = time.perf_counter()
    try:
        proc = subprocess.run(command, cwd=ROOT, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)
        out = proc.stdout[-5000:]
        return {"status": "PASS" if proc.returncode == 0 else "FAIL", "returncode": proc.returncode,
                "duration_seconds": round(time.perf_counter() - start, 3), "output_tail": out}
    except subprocess.TimeoutExpired as exc:
        return {"status": "FAIL", "returncode": None, "duration_seconds": round(time.perf_counter() - start, 3),
                "output_tail": str(exc)[-1000:], "reason": "timeout"}
    except Exception as exc:
        return {"status": "NOT_TESTED", "returncode": None, "duration_seconds": round(time.perf_counter() - start, 3),
                "output_tail": f"{type(exc).__name__}: {exc}"}


def run_real_valuation_smoke() -> dict[str, Any]:
    """Small read-only, one-factor API→ML checks; no application/market record is created."""
    built = run_command(["node", "scripts/build-valuation-smoke-payload.mjs"], timeout=15)
    if built["status"] != "PASS":
        return {"status": built["status"], "reason": built["output_tail"]}
    try:
        started = time.perf_counter()
        payload = json.loads(built["output_tail"])
        cases: list[tuple[str, dict[str, Any], Any]] = [("baseline_unknown_tramer", payload, "builder fixture")]
        import copy
        for km in (50_000, 200_000):
            changed = copy.deepcopy(payload); changed["vehicle"]["mileage"] = km
            cases.append((f"mileage_{km}", changed, km))
        changed = copy.deepcopy(payload); changed["damage"]["tramerAmount"] = 0
        cases.append(("tramer_known_zero", changed, 0))
        changed = copy.deepcopy(payload); changed["damage"]["tramerAmount"] = 100_000
        cases.append(("tramer_100000", changed, 100_000))
        changed = copy.deepcopy(payload); changed["vehicle"]["city"] = "Ankara"
        cases.append(("region_ankara", changed, "Ankara"))
        for key, condition in (("leftFrontDoor", "localPaint"), ("leftFrontDoor", "painted"), ("leftFrontDoor", "replaced"), ("pillars", "damaged")):
            changed = copy.deepcopy(payload); changed["parts"][key] = condition
            cases.append((f"part_{key}_{condition}", changed, condition))
        changed = copy.deepcopy(payload); changed["damage"]["heavyDamageRecord"] = True
        cases.append(("heavy_damage", changed, True))

        # Only use another exact mapped canonical combination for year/trim changes.
        from app import Predictor
        predictor = Predictor()
        base_variant = next((v for v in predictor.variants.values() if v["brand"] == payload["vehicle"]["brand"]
            and v["series"] == payload["vehicle"]["model"] and v["label"] == payload["vehicle"]["trimPackage"]), None)
        if base_variant:
            available_years = [c for c in predictor.catalog["combinations"] if c["variantId"] == base_variant["id"]
                and c.get("support", {}).get("modelFeatureMappingStatus") == "mapped"]
            alternative_year = next((c for c in available_years if c["modelYear"] == 2020), None) or next((c for c in available_years
                if c["modelYear"] != payload["vehicle"]["modelYear"]), None)
            if alternative_year:
                v = base_variant
                changed = copy.deepcopy(payload)
                changed["vehicle"].update({"catalogCombinationId": alternative_year["id"], "modelYear": alternative_year["modelYear"]})
                cases.append(("model_year_exact_catalog_combination", changed, alternative_year["modelYear"]))
            for trim in ("1.4 Fire Easy", "1.4 Fire Urban"):
                match = next(((variant, combination) for variant in predictor.variants.values()
                    if variant.get("brand") == base_variant["brand"] and variant.get("series") == base_variant["series"]
                    and variant.get("label") == trim and variant.get("fuelType") == base_variant["fuelType"]
                    and variant.get("transmission") == base_variant["transmission"] and variant.get("bodyType") == base_variant["bodyType"]
                    for combination in predictor.catalog["combinations"] if combination["variantId"] == variant["id"]
                    and combination["modelYear"] == payload["vehicle"]["modelYear"]
                    and combination.get("support", {}).get("modelFeatureMappingStatus") == "mapped"), None)
                if match:
                    variant, combination = match
                    changed = copy.deepcopy(payload)
                    changed["vehicle"].update({"catalogCombinationId": combination["id"], "model": variant["series"],
                        "trimPackage": variant["label"], "brand": variant["brand"], "modelYear": combination["modelYear"],
                        "bodyType": variant["bodyType"], "fuelType": variant["fuelType"], "transmission": variant["transmission"],
                        "engineSize": variant["engineSize"], "enginePower": variant["enginePower"], "drivetrain": variant["drivetrain"]})
                    cases.append((f"trim_{trim.replace(' ', '_')}", changed, trim))

        run_started = time.perf_counter()
        outcomes = []
        baseline = None
        for case_id, request_body, case_input in cases:
            request = urllib.request.Request("http://127.0.0.1:4000/api/pricing/estimate", data=json.dumps(request_body).encode(),
                                             headers={"Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(request, timeout=15) as response:
                body = json.loads(response.read(1_000_000))
                valid = (200 <= response.status < 300 and body.get("commercialOfferEligible") is False
                         and isinstance(body.get("audit", {}).get("modelArtifactSha256"), str)
                         and len(body["audit"]["modelArtifactSha256"]) == 64
                         and all(isinstance(body.get(key), (int, float)) and body[key] > 0 for key in ("marketLow", "marketHigh", "offerLow", "offerHigh", "quickSale")))
                if case_id == "baseline_unknown_tramer":
                    baseline = body
                base_value = baseline.get("audit", {}).get("rawMl", {}).get("prediction") if baseline else None
                current_value = body.get("audit", {}).get("rawMl", {}).get("prediction")
                outcomes.append({"test_id": case_id, "input_value": case_input, "http_status": response.status,
                    "pass": valid, "raw_ml_prediction": current_value,
                    "delta_from_baseline_tl": current_value - base_value if isinstance(current_value, (int, float)) and isinstance(base_value, (int, float)) else None,
                    "final_market_range": {"low": body.get("marketLow"), "high": body.get("marketHigh")},
                    "damage_policy_multiplier": body.get("audit", {}).get("policies", {}).get("damage", {}).get("multiplierApplied"),
                    "manual_review_reasons": body.get("manualReviewReasons", []),
                    "manual_review_required": body.get("manualReviewRequired"),
                    "commercial_offer_eligible": body.get("commercialOfferEligible"),
                    "request_fingerprint": body.get("audit", {}).get("requestFingerprint"),
                    "model_sha256": body.get("audit", {}).get("modelArtifactSha256")})
        return {"status": "PASS" if all(row["pass"] for row in outcomes) else "FAIL", "test_id": "API-ML-E2E-ONE-FACTOR",
                "case_count": len(outcomes), "passed": sum(1 for row in outcomes if row["pass"]),
                "latency_ms_total": round((time.perf_counter() - run_started) * 1000, 3),
                "test_duration_since_payload_ms": round((time.perf_counter() - started) * 1000, 3),
                "model_sha256": outcomes[0]["model_sha256"] if outcomes else None,
                "commercial_offer_eligible": False, "synthetic_behavior_only": True,
                "no_database_writes": True,
                "coverage_gaps": ["Optional equipment uses no additional value unless an exact verified fitment is selected; no optional fitment was inferred.",
                    "Structural/heavy damage are exercised at API/backend layer; raw ML does not receive separate structure feature."],
                "cases": outcomes}
    except urllib.error.HTTPError as exc:
        return {"status": "FAIL", "http_status": exc.code, "reason": exc.read(2000).decode("utf-8", "replace")}
    except Exception as exc:
        return {"status": "FAIL", "reason": f"{type(exc).__name__}: {str(exc)[:300]}"}


def run_checks() -> dict[str, Any]:
    commands = {
        "typescript": ["npm", "run", "typecheck"], "eslint": ["npm", "run", "lint"],
        "production_build": ["npm", "run", "build"], "npm_audit": ["npm", "audit", "--audit-level=low"],
        "npm_audit_production": ["npm", "audit", "--omit=dev", "--audit-level=low"],
        "prisma_validate": ["npx", "prisma", "validate"], "prisma_migration_status": ["npx", "prisma", "migrate", "status"],
        "catalog_regression": ["npm", "run", "catalog:test"], "ml_catalog_regression": ["npm", "run", "ml:catalog:test"],
        "data_governance": ["npm", "run", "data:governance:test"], "market_provider": ["npm", "run", "market:data:test"],
        "market_database_readonly": ["npm", "run", "market:data:db:test"], "comparables": ["npm", "run", "market:data:comparables:test"],
        "market_auth": ["npm", "run", "market:data:auth:test"], "damage_equipment": ["npm", "run", "phase5:valuation:test"],
        "commercial_engine": ["npm", "run", "commercial:engine:test"], "commercial_auth": ["npm", "run", "commercial:auth:test"],
        "startup_script_syntax": ["bash", "-n", "kur-ve-baslat.sh"],
    }
    results = {}
    for key, command in commands.items():
        results[key] = run_command(command, timeout=360 if key == "production_build" else 240)
    audit_tool = shutil.which("pip-audit")
    results["python_dependency_audit"] = run_command([audit_tool, "--path", str(ROOT / "services/ml-api/.venv/lib/python3.11/site-packages")], timeout=120) if audit_tool else {
        "status": "NOT_TESTED", "returncode": None, "duration_seconds": 0,
        "output_tail": "pip-audit CLI is not installed; project dependencies were not altered to install a scanner.",
    }
    results["python_dependency_consistency"] = run_command([str(ROOT / "services/ml-api/.venv/bin/python"), "-m", "pip", "check"], timeout=60)
    results["startup_regression"] = {"status": "NOT_TESTED", "returncode": None, "duration_seconds": 0,
        "output_tail": "Service health and shell syntax are tested; the full restart cannot signal the existing owned PID in this workspace, so no forceful stop was attempted."}
    return results


def main() -> int:
    started = datetime.now(timezone.utc)
    predictor = Predictor()
    model_path = predictor.model_artifact_sha256
    behavior = run_behavior(predictor)
    performance = run_performance()
    health = {}
    for key, url in (("api_database", "http://127.0.0.1:4000/api/health"), ("ml", "http://127.0.0.1:8000/api/health"), ("web", "http://127.0.0.1:3000/arac-degerleme")):
        code, body = get_json(url)
        status = "PASS" if code and 200 <= code < 300 else "FAIL"
        if key == "ml" and status == "PASS" and (not isinstance(body, dict) or body.get("maxConcurrentPredictions") != 10):
            status = "NOT_TESTED"  # healthy listener is still the pre-Faz-8 process
        health[key] = {"status": status, "http_status": code, "body": body}
    counts = query_readiness_counts()
    checks = run_checks()
    checks["real_api_ml_valuation"] = run_real_valuation_smoke()
    checks["real_api_ml_valuation"]["current_ml_process_admission_limit_active"] = health["ml"]["status"] == "PASS"
    e2e_cases = checks["real_api_ml_valuation"].get("cases", [])
    e2e_by_id = {row.get("test_id"): row for row in e2e_cases}
    behavior_observations = []
    if (e2e_by_id.get("part_leftFrontDoor_localPaint", {}).get("raw_ml_prediction")
        == e2e_by_id.get("part_leftFrontDoor_painted", {}).get("raw_ml_prediction")):
        behavior_observations.append({"observation": "local_paint_and_painted_produced_same_raw_prediction_in_this_case",
            "classification": "ML input feature mapping / learned tree resolution; damage state still appears in review trace",
            "action": "check only against independent verified-sale holdout; no coefficient was changed"})
    if e2e_by_id.get("tramer_known_zero", {}).get("delta_from_baseline_tl", 0) > 0:
        behavior_observations.append({"observation": "known_zero_tramer_prediction_exceeded_unknown_tramer_prediction_in_this_case",
            "classification": "model missing-value branch / training data response; unknown remained explicitly unknown and required review",
            "action": "requires segment-level verified-sale validation before any policy change"})
    now = datetime.now(timezone.utc)
    report = {
        "report_version": "phase8-validation-v1", "test_id": f"KA-PHASE8-{now.strftime('%Y%m%dT%H%M%SZ')}",
        "generated_at": now.isoformat(), "started_at": started.isoformat(), "environment": "authorized local Kings Auto workspace",
        "test_data_classification": "synthetic controlled fixtures are in-memory only; no market or application records are written",
        "model": {"sha256": model_path, "unchanged_artifact_read_from_active_model_directory": True,
                  "registered_metrics": predictor.meta.get("metrics"),
                  "independent_metrics": "NOT_TESTED: verified realized-sale benchmark with pre-sale predictions is not yet supplied",
                  "latest_benchmark_status": latest_benchmark_status(model_path)},
        "policy": {"active_calibrated_policy_version": None, "commercial_offer_eligible": False},
        "catalog": {"revision": predictor.catalog.get("catalogRevision"), "support_snapshot_id": predictor.catalog.get("supportSnapshot", {}).get("id"),
                    "mapped_combinations_available": sum(1 for c in predictor.catalog["combinations"] if c.get("support", {}).get("modelFeatureMappingStatus") == "mapped")},
        "market_data": {"verified_realized_sale_rows": counts.get("verifiedRealizedSales"), "active_calibrated_policies": counts.get("activeCalibratedPolicies"),
                        "verified_equipment_fitment_records": counts.get("verifiedEquipmentFitmentRecords"),
                        "counts_status": counts.get("status", "PASS" if "verifiedRealizedSales" in counts else "NOT_TESTED")},
        "behavior_suite": behavior, "performance": performance, "service_health": health, "checks": checks,
        "review_observations": behavior_observations,
        "readiness": {},
        "not_tested_or_blocked": [
            "Load test stages exercised in-process ML inference with capacity shedding; HTTP/PostgreSQL multi-user load was not run against live services.",
            "Database-down, model-file-corruption, API-timeout, simultaneous database writes, and browser-console fault injection were not run against live services.",
            "Full start/stop/restart execution was not confirmed in this workspace; existing services were left running and health-checked.",
            "Independent accuracy, calibration, and prediction-interval coverage cannot be scored without verified sales and pre-sale predictions.",
        ],
    }
    security_tests = ("npm_audit", "npm_audit_production", "commercial_auth", "market_auth", "python_dependency_audit")
    security_failures = any(checks[k]["status"] == "FAIL" for k in security_tests)
    security_complete = all(checks[k]["status"] == "PASS" for k in security_tests)
    infra_keys = ("typescript", "eslint", "production_build", "prisma_validate", "prisma_migration_status")
    infra_failed = any(item["status"] == "FAIL" for item in health.values()) or any(checks[k]["status"] == "FAIL" for k in infra_keys) or performance["status"] == "FAIL"
    infra_complete = all(item["status"] == "PASS" for item in health.values()) and all(checks[k]["status"] == "PASS" for k in infra_keys) and performance["status"] == "PASS"
    report["readiness"] = {
        "technical_infrastructure": "FAIL" if infra_failed else "PASS" if infra_complete else "BLOCKED",
        "security": "FAIL" if security_failures else "PASS" if security_complete else "NOT_TESTED",
        "independent_model_validation": report["model"]["latest_benchmark_status"],
        "market_data_sufficiency": "BLOCKED" if not counts.get("verifiedRealizedSales") else "NOT_TESTED",
        "damage_equipment_calibration": "BLOCKED",
        "commercial_policy_validation": "PASS" if counts.get("activeCalibratedPolicies") else "BLOCKED",
        "manager_approval": "PASS" if counts.get("activeCalibratedPolicies") else "BLOCKED",
        "commercial_use": "BLOCKED",
    }
    report["readiness"]["commercial_use"] = "PASS" if all(report["readiness"][k] == "PASS" for k in (
        "technical_infrastructure", "security", "independent_model_validation", "market_data_sufficiency",
        "damage_equipment_calibration", "commercial_policy_validation", "manager_approval")) else "BLOCKED"
    REPORT_DIR.mkdir(exist_ok=True)
    stem = f"phase8-validation-{now.strftime('%Y%m%dT%H%M%SZ')}"
    json_path, md_path = REPORT_DIR / f"{stem}.json", REPORT_DIR / f"{stem}.md"
    json_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    lines = [f"# King Auto Faz 8 doğrulama raporu — {report['test_id']}", "",
             f"- Tarih (UTC): {report['generated_at']}", f"- Model SHA-256: `{model_path}`",
             f"- Katalog revizyonu: `{report['catalog']['revision']}`", f"- Kontrollü kombinasyon: {behavior['case_count']}, geçti: {behavior['passed']}",
             "- Kontrollü test girdileri sentetiktir; piyasa doğruluğu kanıtı değildir ve veritabanına yazılmamıştır.",
             "- Bağımsız doğruluk metrikleri: NOT_TESTED; doğrulanmış satış ve satış öncesi tahmin benchmark’ı yok.", "", "## Hazırlık kapısı", "",
             "| Kriter | Durum |", "|---|---|"]
    lines.extend(f"| {key} | **{value}** |" for key, value in report["readiness"].items())
    lines += ["", "## Test sonuçları", "", "| Test | Durum | Süre (sn) |", "|---|---:|---:|"]
    lines.extend(f"| {key} | {val['status']} | {val.get('duration_seconds', 0)} |" for key, val in checks.items())
    lines += ["", "## İzole ML gecikme ölçümü", "", "Bu ölçüm model inference süresini kapsar; API, PostgreSQL ve tarayıcı gecikmesini kapsamaz.", "",
              "| Eşzamanlılık | İstek | Kabul | 503 kapasite | Kabul P95 ms | İstek/sn | Hata | RAM tepe MB |", "|---:|---:|---:|---:|---:|---:|---:|---:|"]
    lines.extend(f"| {s['concurrency']} | {s['requests']} | {s.get('accepted', 0)} | {s.get('capacity_rejections_503', 0)} | {s.get('accepted_latency_ms', {}).get('p95', '—')} | {s.get('throughput_requests_per_second', '—')} | {s.get('failed', '—')} | {round(s.get('max_rss_bytes', 0) / 1024 / 1024, 1)} |" for s in performance.get("stages", []))
    lines += ["", "## Kontroller ve engeller", ""]
    lines.extend(f"- {item}" for item in report["not_tested_or_blocked"])
    lines += ["", "Kontrollü senaryolar, her katalog kombinasyonu ve faktör etkisiyle birlikte JSON raporundadır. Faz 9’a geçilmedi.", ""]
    md_path.write_text("\n".join(lines), encoding="utf-8")
    print(json.dumps({"report_json": str(json_path), "report_markdown": str(md_path), "test_id": report["test_id"],
                      "controlled_cases": behavior["case_count"], "readiness": report["readiness"],
                      "failed_checks": [k for k, v in checks.items() if v["status"] == "FAIL"],
                      "not_tested_checks": [k for k, v in checks.items() if v["status"] == "NOT_TESTED"]}, ensure_ascii=False, indent=2))
    return 0 if not any(v["status"] == "FAIL" for v in checks.values()) and behavior["passed"] == behavior["case_count"] and performance["status"] == "PASS" else 1


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--perf-worker":
        try:
            print(json.dumps(performance_worker(int(sys.argv[2])), separators=(",", ":")))
            raise SystemExit(0)
        except Exception as exc:
            print(json.dumps({"worker_error": f"{type(exc).__name__}: {str(exc)[:300]}"}))
            raise SystemExit(1)
    raise SystemExit(main())
