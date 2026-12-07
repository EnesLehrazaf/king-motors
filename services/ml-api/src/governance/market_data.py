from __future__ import annotations

import csv
import csv as csv_module
import hashlib
import io
import json
import os
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from .data_quality import write_json_atomic
from .feature_engineering_v2 import PART_KEYS

PART_STATES = {"original", "localPaint", "painted", "replaced", "damaged", "unknown"}
VALIDATION_STATUS = "schema_valid_source_unverified"
LISTING_STATES = {"active", "inactive", "sold", "unknown"}
IMPORT_FIELDS = {
    "source", "listing_id", "vehicle_id_hash", "listing_date", "collected_at", "updated_at", "catalog_combination_id",
    "currency", "asking_price", "sale_price", "sale_date", "mileage", "tramer_amount", "damage", "equipment",
    "equipment_fitments", "price_history", "city", "listing_status",
}


def _parse_json_cell(value: Any, default: Any) -> Any:
    if value in (None, ""):
        return default
    if isinstance(value, (dict, list)):
        return value
    return json.loads(value)


def _date(value: Any, field: str, required: bool = False) -> str | None:
    if value in (None, ""):
        if required:
            raise ValueError(f"{field} is required")
        return None
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, date):
        parsed = datetime(value.year, value.month, value.day, tzinfo=timezone.utc)
    else:
        text = str(value).strip()
        if len(text) == 10:
            try:
                parsed = datetime.combine(date.fromisoformat(text), datetime.min.time(), tzinfo=timezone.utc)
            except ValueError as exc:
                raise ValueError(f"{field} must be ISO date/datetime") from exc
        else:
            try:
                parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
            except ValueError as exc:
                raise ValueError(f"{field} must be ISO date/datetime") from exc
    if parsed.tzinfo is None:
        raise ValueError(f"{field} datetime must include a timezone")
    return parsed.astimezone(timezone.utc).isoformat()


def normalize_record(record: dict[str, Any], known_combination_ids: set[str]) -> dict[str, Any]:
    unknown_fields = sorted(set(record) - IMPORT_FIELDS)
    if unknown_fields:
        raise ValueError("unsupported fields (possible personal or ungoverned data): " + ", ".join(unknown_fields))
    required_fields = {
        "source", "listing_id", "listing_date", "collected_at", "updated_at", "catalog_combination_id",
        "currency", "asking_price", "sale_price", "sale_date", "mileage", "tramer_amount", "listing_status", "damage", "equipment", "price_history",
    }
    missing_fields = sorted(required_fields - set(record))
    if missing_fields:
        raise ValueError("required fields are missing: " + ", ".join(missing_fields))
    required_text = ("source", "listing_id", "catalog_combination_id", "currency")
    normalized = {key: str(record.get(key, "")).strip() for key in required_text}
    if any(not normalized[key] for key in required_text):
        raise ValueError("source, listing_id, catalog_combination_id, and currency are required")
    if normalized["catalog_combination_id"] not in known_combination_ids:
        raise ValueError("catalog_combination_id is not present in the canonical catalog")
    vehicle_id_hash = str(record.get("vehicle_id_hash") or "").strip() or None
    if vehicle_id_hash is not None and (
        not vehicle_id_hash.startswith("hmac-sha256:")
        or len(vehicle_id_hash.removeprefix("hmac-sha256:")) != 64
        or any(char not in "0123456789abcdef" for char in vehicle_id_hash.removeprefix("hmac-sha256:").lower())
    ):
        raise ValueError("vehicle_id_hash must be an HMAC-SHA-256 pseudonym; raw vehicle identifiers are not accepted")
    if len(normalized["currency"]) != 3 or not normalized["currency"].isalpha() or normalized["currency"] != normalized["currency"].upper():
        raise ValueError("currency must be an explicit uppercase 3-letter code; no currency is inferred")

    listing_date = _date(record.get("listing_date"), "listing_date")
    collected_at = _date(record.get("collected_at"), "collected_at", required=True)
    updated_at = _date(record.get("updated_at"), "updated_at")
    if listing_date and datetime.fromisoformat(listing_date) > datetime.fromisoformat(collected_at):
        raise ValueError("listing_date cannot be later than collected_at")
    if listing_date and updated_at and datetime.fromisoformat(updated_at) < datetime.fromisoformat(listing_date):
        raise ValueError("updated_at cannot precede listing_date")
    if updated_at and datetime.fromisoformat(updated_at) > datetime.fromisoformat(collected_at):
        raise ValueError("updated_at cannot be later than collected_at")

    try:
        asking_price = float(record.get("asking_price"))
        mileage = int(record.get("mileage"))
        sale_price = None if record.get("sale_price") in (None, "") else float(record["sale_price"])
        tramer = None if record.get("tramer_amount") in (None, "") else float(record["tramer_amount"])
    except (TypeError, ValueError) as exc:
        raise ValueError("asking_price, mileage, sale_price, or tramer_amount has an invalid number") from exc
    if not 0 < asking_price <= 1_000_000_000:
        raise ValueError("asking_price must be positive and within the supported numeric range")
    if sale_price is not None and not 0 < sale_price <= 1_000_000_000:
        raise ValueError("sale_price must be positive or null")
    sale_date = _date(record.get("sale_date"), "sale_date")
    if (sale_price is None) != (sale_date is None):
        raise ValueError("sale_price and sale_date must either both be present or both be null")
    if sale_date and datetime.fromisoformat(sale_date) > datetime.fromisoformat(collected_at):
        raise ValueError("sale_date cannot be later than collected_at")
    if not 0 <= mileage <= 1_500_000:
        raise ValueError("mileage is outside the allowed range")
    if tramer is not None and not 0 <= tramer <= 2_000_000:
        raise ValueError("tramer_amount is outside the allowed range")

    listing_status = str(record.get("listing_status") or "unknown").strip()
    if listing_status not in LISTING_STATES:
        raise ValueError("listing_status must be active, inactive, sold, or unknown")

    damage = _parse_json_cell(record.get("damage"), {})
    equipment = _parse_json_cell(record.get("equipment"), [])
    equipment_fitments = _parse_json_cell(record.get("equipment_fitments"), {})
    incoming_history = _parse_json_cell(record.get("price_history"), [])
    if not isinstance(damage, dict) or not isinstance(equipment, list) or not isinstance(equipment_fitments, dict) or not isinstance(incoming_history, list):
        raise ValueError("damage/equipment_fitments must be objects; equipment/price_history must be arrays")
    parts = damage.get("parts", {})
    if not isinstance(parts, dict) or set(parts) - set(PART_KEYS) or any(state not in PART_STATES for state in parts.values()):
        raise ValueError("damage.parts contains an invalid condition")
    if damage.get("heavy_damage_record") is not None and not isinstance(damage["heavy_damage_record"], bool):
        raise ValueError("damage.heavy_damage_record must be true, false, or unknown")
    if any(not isinstance(item, str) or not item.strip() for item in equipment):
        raise ValueError("equipment must contain non-empty strings")
    for key, fitment in equipment_fitments.items():
        if not isinstance(key, str) or not key.strip() or not isinstance(fitment, dict):
            raise ValueError("equipment_fitments entries must be keyed evidence objects")
        status = fitment.get("status")
        if status not in {"optional_verified", "standard_verified", "unverified", "unknown"}:
            raise ValueError("equipment_fitments contains an unsupported status")
        if status in {"optional_verified", "standard_verified"} and not str(fitment.get("verification_reference") or "").strip():
            raise ValueError("Verified equipment fitments require verification_reference")
    parsed_history = []
    for item in incoming_history:
        if not isinstance(item, dict) or not item.get("observed_at"):
            raise ValueError("price_history entries require observed_at")
        observed_at = _date(item["observed_at"], "price_history.observed_at", required=True)
        try:
            historical_asking = float(item.get("asking_price"))
            historical_sale = None if item.get("sale_price") in (None, "") else float(item["sale_price"])
        except (TypeError, ValueError) as exc:
            raise ValueError("price_history prices must be numeric") from exc
        if historical_asking <= 0 or (historical_sale is not None and historical_sale <= 0):
            raise ValueError("price_history prices must be positive")
        parsed_history.append({"observed_at": observed_at, "asking_price": historical_asking, "sale_price": historical_sale})
    parsed_history.sort(key=lambda item: item["observed_at"])
    current_snapshot = {"observed_at": collected_at, "asking_price": asking_price, "sale_price": sale_price}
    if not parsed_history or parsed_history[-1] != current_snapshot:
        parsed_history.append(current_snapshot)

    return {
        **normalized,
        "vehicle_id_hash": vehicle_id_hash,
        "listing_date": listing_date,
        "collected_at": collected_at,
        "updated_at": updated_at,
        "asking_price": asking_price,
        "sale_price": sale_price,
        "sale_date": sale_date,
        "mileage": mileage,
        "tramer_amount": tramer,
        "city": str(record.get("city") or "").strip() or None,
        "listing_status": listing_status,
        "damage": damage,
        "equipment": sorted(set(item.strip() for item in equipment)),
        "equipment_fitments": equipment_fitments,
        "price_history": parsed_history,
        "validation_status": VALIDATION_STATUS,
    }


def _read_input(path: Path) -> tuple[list[dict[str, Any]], str]:
    raw = path.read_bytes()
    suffix = path.suffix.lower()
    if suffix == ".csv":
        records = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))
    elif suffix == ".json":
        value = json.loads(raw)
        records = value.get("records") if isinstance(value, dict) else value
        if not isinstance(records, list):
            raise ValueError("JSON must be an array of records or an object with a records array")
    else:
        raise ValueError("Only .csv and .json imports are supported")
    if any(not isinstance(record, dict) for record in records):
        raise ValueError("Every input record must be an object")
    return records, hashlib.sha256(raw).hexdigest()


def import_market_data(input_path: Path, catalog_path: Path, store_root: Path) -> dict[str, Any]:
    input_path, catalog_path, store_root = Path(input_path), Path(catalog_path), Path(store_root)
    records, source_file_hash = _read_input(input_path)
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    known_ids = {row["id"] for row in catalog["combinations"]}

    normalized: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    seen: dict[tuple[str, str], int] = {}
    duplicate_keys: set[tuple[str, str]] = set()
    for index, record in enumerate(records, start=1):
        key = (str(record.get("source", "")).strip(), str(record.get("listing_id", "")).strip())
        if all(key) and key in seen:
            duplicate_keys.add(key)
            rejected.append({"row": index, "reason": f"duplicate source/listing_id also present at row {seen[key]}"})
            continue
        if all(key):
            seen[key] = index
        try:
            normalized.append(normalize_record(record, known_ids))
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            rejected.append({"row": index, "reason": str(exc)})

    # Reject both rows when a key is repeated, avoiding arbitrary winner selection.
    if duplicate_keys:
        normalized = [row for row in normalized if (row["source"], row["listing_id"]) not in duplicate_keys]
        repeated_rows = {index for key in duplicate_keys for index in range(1, len(records) + 1)
                         if (str(records[index - 1].get("source", "")).strip(), str(records[index - 1].get("listing_id", "")).strip()) == key}
        already = {item["row"] for item in rejected}
        for index in sorted(repeated_rows - already):
            rejected.append({"row": index, "reason": "duplicate source/listing_id; all occurrences rejected"})

    latest_path = store_root / "latest.json"
    previous_version = None
    existing: dict[tuple[str, str], dict[str, Any]] = {}
    if latest_path.exists():
        latest = json.loads(latest_path.read_text(encoding="utf-8"))
        previous_version = latest["dataset_version"]
        previous_file = store_root / "versions" / previous_version / "records.jsonl"
        if previous_file.exists():
            for line in previous_file.read_text(encoding="utf-8").splitlines():
                row = json.loads(line)
                existing[(row["source"], row["listing_id"])] = row

    inserted = updated = unchanged = 0
    cumulative = dict(existing)
    for row in normalized:
        key = (row["source"], row["listing_id"])
        old = existing.get(key)
        if old is None:
            row["price_history"] = row["price_history"] or [{"observed_at": row["collected_at"], "asking_price": row["asking_price"], "sale_price": row["sale_price"]}]
            inserted += 1
        else:
            history = list(old.get("price_history", []))
            for snapshot in row["price_history"]:
                if snapshot not in history:
                    history.append(snapshot)
            changed = old.get("asking_price") != row["asking_price"] or old.get("sale_price") != row["sale_price"]
            if changed:
                old_snapshot = {"observed_at": old["collected_at"], "asking_price": old["asking_price"], "sale_price": old.get("sale_price")}
                new_snapshot = {"observed_at": row["collected_at"], "asking_price": row["asking_price"], "sale_price": row["sale_price"]}
                if old_snapshot not in history:
                    history.append(old_snapshot)
                if new_snapshot not in history:
                    history.append(new_snapshot)
                updated += 1
            else:
                unchanged += 1
            history.sort(key=lambda item: item["observed_at"])
            row["price_history"] = history or [{"observed_at": row["collected_at"], "asking_price": row["asking_price"], "sale_price": row["sale_price"]}]
        cumulative[key] = row

    canonical_bytes = b"".join((json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8") for row in sorted(cumulative.values(), key=lambda item: (item["source"], item["listing_id"])))
    canonical_hash = hashlib.sha256(canonical_bytes).hexdigest()
    created_at = datetime.now(timezone.utc).isoformat()
    version = f"dataset-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')}-{canonical_hash[:12]}"
    report = {
        "dataset_version": version,
        "parent_version": previous_version,
        "created_at": created_at,
        "input_file": input_path.name,
        "input_sha256": source_file_hash,
        "raw_source_snapshot": f"source-input{input_path.suffix.lower()}",
        "canonical_records_sha256": canonical_hash,
        "input_records": len(records),
        "accepted_records": len(normalized),
        "rejected_records": len(rejected),
        "inserted_records": inserted,
        "updated_records": updated,
        "unchanged_records": unchanged,
        "duplicate_identity_keys": len(duplicate_keys),
        "cumulative_records": len(cumulative),
        "validation_status": VALIDATION_STATUS,
        "records_missing_listing_date": sum(not row.get("listing_date") for row in normalized),
        "records_missing_updated_at": sum(not row.get("updated_at") for row in normalized),
        "records_with_realized_sale_price": sum(row.get("sale_price") is not None for row in normalized),
        "rejected": rejected,
    }
    if not normalized:
        rejected_dir = store_root / "rejected"
        report_path = rejected_dir / f"import-{source_file_hash[:16]}.json"
        report["report_path"] = str(report_path.relative_to(store_root))
        write_json_atomic(report_path, report)
        return report

    store_root.mkdir(parents=True, exist_ok=True)
    versions_dir = store_root / "versions"
    versions_dir.mkdir(parents=True, exist_ok=True)
    final_dir = versions_dir / version
    report["report_path"] = f"versions/{version}/report.json"
    with tempfile.TemporaryDirectory(prefix=".import-", dir=versions_dir) as temp:
        stage = Path(temp)
        (stage / report["raw_source_snapshot"]).write_bytes(input_path.read_bytes())
        (stage / "records.jsonl").write_bytes(canonical_bytes)
        (stage / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        manifest = {key: value for key, value in report.items() if key != "rejected"}
        (stage / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(stage, final_dir)
    write_json_atomic(latest_path, {"dataset_version": version, "manifest_sha256": hashlib.sha256((final_dir / "manifest.json").read_bytes()).hexdigest()})
    return report


def _read_version_records(store_root: Path, dataset_version: str) -> list[dict[str, Any]]:
    version_dir = Path(store_root) / "versions" / dataset_version
    manifest_path = version_dir / "manifest.json"
    records_path = version_dir / "records.jsonl"
    if not manifest_path.is_file() or not records_path.is_file():
        raise FileNotFoundError(f"Dataset version not found or incomplete: {dataset_version}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    expected = manifest.get("canonical_records_sha256")
    actual = hashlib.sha256(records_path.read_bytes()).hexdigest()
    if expected != actual:
        raise RuntimeError(f"Dataset version checksum mismatch: {dataset_version}")
    return [json.loads(line) for line in records_path.read_text(encoding="utf-8").splitlines() if line]


def _review_path(store_root: Path, dataset_version: str, source: str, listing_id: str) -> Path:
    identity_hash = hashlib.sha256(f"{source}\0{listing_id}".encode("utf-8")).hexdigest()
    return Path(store_root) / "reviews" / dataset_version / f"{identity_hash}.json"


def review_market_record(
    store_root: Path,
    dataset_version: str,
    source: str,
    listing_id: str,
    reviewer_id: str,
    verification_reference: str,
) -> dict[str, Any]:
    """Record a human provenance review without modifying an imported dataset snapshot."""
    store_root = Path(store_root)
    for name, value in (("source", source), ("listing_id", listing_id), ("reviewer_id", reviewer_id),
                        ("verification_reference", verification_reference)):
        if not value or not value.strip():
            raise ValueError(f"{name} is required for source verification")
    records = _read_version_records(store_root, dataset_version)
    matches = [row for row in records if row["source"] == source and row["listing_id"] == listing_id]
    if len(matches) != 1:
        raise ValueError("Source/listing_id must match exactly one record in the selected dataset version")
    path = _review_path(store_root, dataset_version, source, listing_id)
    if path.exists():
        raise FileExistsError("A review already exists for this listing in this dataset version")
    decision = {
        "dataset_version": dataset_version,
        "source": source,
        "listing_id": listing_id,
        "record_sha256": hashlib.sha256(json.dumps(matches[0], ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest(),
        "reviewer_id": reviewer_id.strip(),
        "verification_reference": verification_reference.strip(),
        "reviewed_at": datetime.now(timezone.utc).isoformat(),
        "validation_status": "source_verified",
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    # Exclusive creation prevents a concurrent review from replacing the first decision.
    with path.open("x", encoding="utf-8") as stream:
        json.dump(decision, stream, ensure_ascii=False, indent=2)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())
    return decision


def export_training_view(
    store_root: Path,
    dataset_version: str,
    catalog_path: Path,
    target_price: str,
    output_path: Path,
) -> dict[str, Any]:
    """Export only reviewed rows to a new CSV; never overwrite an existing export."""
    from .training_data import materialize_training_rows

    store_root, output_path = Path(store_root), Path(output_path)
    rows = _read_version_records(store_root, dataset_version)
    verified_rows = []
    for row in rows:
        review_path = _review_path(store_root, dataset_version, row["source"], row["listing_id"])
        if not review_path.is_file():
            continue
        decision = json.loads(review_path.read_text(encoding="utf-8"))
        record_hash = hashlib.sha256(json.dumps(row, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
        if decision.get("record_sha256") != record_hash or decision.get("validation_status") != "source_verified":
            raise RuntimeError(f"Review does not match imported listing: {row['source']}/{row['listing_id']}")
        verified_rows.append({
            **row,
            "validation_status": "source_verified",
            "city": row.get("city"),
            "verification_reference": decision["verification_reference"],
            "reviewer_id": decision["reviewer_id"],
        })
    catalog = json.loads(Path(catalog_path).read_text(encoding="utf-8"))
    model_rows, excluded = materialize_training_rows(verified_rows, catalog, target_price)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    fields = list(model_rows[0])
    with output_path.open("x", encoding="utf-8", newline="") as stream:
        writer = csv_module.DictWriter(stream, fieldnames=fields, extrasaction="raise")
        writer.writeheader()
        writer.writerows(model_rows)
        stream.flush()
        os.fsync(stream.fileno())
    output_hash = hashlib.sha256(output_path.read_bytes()).hexdigest()
    report = {
        "dataset_version": dataset_version,
        "target_price_type": target_price,
        "export_path": str(output_path),
        "export_sha256": output_hash,
        "eligible_rows": len(model_rows),
        "excluded_rows": excluded,
        "source_verified_rows_in_dataset": len(verified_rows),
    }
    write_json_atomic(output_path.with_suffix(output_path.suffix + ".report.json"), report)
    return report
