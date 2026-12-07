#!/usr/bin/env python3
"""Evaluate a supplied verified realized-sale benchmark without importing it to market DB."""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "ml-api" / "src"))
from governance.validation_reporting import evaluate_verified_sales  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path, help="Verified benchmark CSV or JSON array")
    parser.add_argument("--model-sha256", required=True, help="Exact model artifact SHA-256 used for each pre-sale prediction")
    parser.add_argument("--train-end", required=True, help="UTC/date cutoff before validation partition")
    parser.add_argument("--validation-end", required=True, help="UTC/date cutoff before final holdout")
    parser.add_argument("--output", required=True, type=Path, help="Output JSON report path")
    args = parser.parse_args()
    raw = args.input.read_bytes()
    if args.input.suffix.lower() == ".csv":
        rows = list(csv.DictReader(raw.decode("utf-8-sig").splitlines()))
    elif args.input.suffix.lower() == ".json":
        rows = json.loads(raw)
        if not isinstance(rows, list):
            raise SystemExit("JSON benchmark must be an array of record objects")
    else:
        raise SystemExit("Input must be CSV or JSON")
    result = evaluate_verified_sales(rows, train_end=args.train_end, validation_end=args.validation_end,
                                     expected_model_sha256=args.model_sha256)
    output = {
        "report_version": "phase8-independent-benchmark-v1",
        "test_id": "KA-BENCHMARK-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "benchmark_input_sha256": hashlib.sha256(raw).hexdigest(),
        "source_file_name": args.input.name,
        "report_scope": "verified realized-sale holdout only; listing prices are not used as targets",
        **result,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": result["status"], "model_sha256": args.model_sha256,
                      "partition_counts": result["partition_counts"], "holdout_metrics": result["holdout_metrics"],
                      "report": str(args.output)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
