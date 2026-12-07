#!/usr/bin/env python3
"""Copy the canonical shared catalog into the ML image's build context."""
from pathlib import Path
import hashlib
import shutil

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "packages/shared/src/data/vehicle-catalog.json"
TARGET = ROOT / "services/ml-api/models/canonical-vehicle-catalog.json"

shutil.copyfile(SOURCE, TARGET)
source_hash = hashlib.sha256(SOURCE.read_bytes()).hexdigest()
target_hash = hashlib.sha256(TARGET.read_bytes()).hexdigest()
if source_hash != target_hash:
    raise SystemExit("Canonical catalog sidecar hash mismatch.")
print(f"ML catalog synchronized: {source_hash[:12]}")
