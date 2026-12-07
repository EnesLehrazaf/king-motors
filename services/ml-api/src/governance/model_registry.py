from __future__ import annotations

import hashlib
import hmac
import json
import os
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .data_quality import sha256_file, write_json_atomic

ARTIFACT_NAMES = ("price_model.joblib", "metadata.json", "listings.pkl")
METRIC_NAMES = ("mae", "median_absolute_error", "rmse", "mape_percent", "wape_percent", "r2", "mean_error_tl")


def _version_id(model_sha256: str) -> str:
    return f"model-{model_sha256[:16]}"


def _version_dir(registry_root: Path, version: str) -> Path:
    # Treat version IDs as opaque single path components, never caller paths.
    if not version or Path(version).name != version or version in {".", ".."}:
        raise ValueError("Invalid model version identifier")
    return Path(registry_root) / "versions" / version


def _read_manifest(registry_root: Path, version: str) -> tuple[Path, dict[str, Any]]:
    directory = _version_dir(registry_root, version)
    path = directory / "manifest.json"
    if not path.is_file():
        raise FileNotFoundError(f"Model version not registered: {version}")
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if manifest.get("model_version") != version:
        raise RuntimeError("Model manifest version mismatch")
    for name in ARTIFACT_NAMES:
        artifact = manifest.get("artifacts", {}).get(name, {})
        file_path = directory / name
        if not file_path.is_file() or sha256_file(file_path) != artifact.get("sha256"):
            raise RuntimeError(f"Model artifact checksum mismatch: {version}/{name}")
    return path, manifest


def list_registered_candidates(registry_root: Path) -> list[dict[str, Any]]:
    """Return candidate manifests with file integrity and bounded evaluation metadata."""
    registry_root = Path(registry_root)
    active_path = registry_root / "active.json"
    active = json.loads(active_path.read_text(encoding="utf-8")) if active_path.is_file() else {"model_version": "legacy-root"}
    versions = registry_root / "versions"
    if not versions.is_dir():
        return []
    result: list[dict[str, Any]] = []
    for directory in sorted((path for path in versions.iterdir() if path.is_dir()), key=lambda item: item.name)[:200]:
        version = directory.name
        try:
            manifest_path, manifest = _read_manifest(registry_root, version)
            evaluation_path = registry_root / "evaluations" / f"{version}.json"
            approval_path = registry_root / "approvals" / f"{version}.json"
            evaluation = json.loads(evaluation_path.read_text(encoding="utf-8")) if evaluation_path.is_file() else None
            approval = json.loads(approval_path.read_text(encoding="utf-8")) if approval_path.is_file() else None
            signature_valid = False
            secret = os.environ.get("MODEL_APPROVAL_SECRET", "")
            if isinstance(approval, dict) and isinstance(evaluation, dict) and len(secret.encode("utf-8")) >= 32:
                evaluation_hash = sha256_file(evaluation_path)
                expected_signature = create_approval_signature(
                    version, evaluation_hash, str(approval.get("approver_id", "")),
                    str(approval.get("approval_reference", "")), secret=secret,
                )
                signature_valid = (
                    approval.get("model_version") == version
                    and approval.get("decision") == "approved"
                    and approval.get("evaluation_sha256") == evaluation_hash
                    and hmac.compare_digest(hashlib.sha256(expected_signature.encode("ascii")).hexdigest(), str(approval.get("approval_signature_sha256", "")))
                )
            result.append({
                "version": version,
                "manifest": manifest,
                "manifest_sha256": sha256_file(manifest_path),
                "integrity": "PASS",
                "evaluation": {
                    "status": evaluation.get("status"),
                    "matches_manifest": evaluation.get("candidate_manifest_sha256") == sha256_file(manifest_path),
                    "test_metrics": evaluation.get("test_metrics"),
                    "baseline_comparison": evaluation.get("baseline_comparison"),
                    "prediction_interval": evaluation.get("prediction_interval"),
                    "recorded_at": evaluation.get("recorded_at"),
                } if isinstance(evaluation, dict) else None,
                "approval": {
                    "decision": approval.get("decision"),
                    "approver_id": approval.get("approver_id"),
                    "approval_reference": approval.get("approval_reference"),
                    "approved_at": approval.get("approved_at"),
                    "evaluation_matches": bool(evaluation_path.is_file()) and approval.get("evaluation_sha256") == sha256_file(evaluation_path),
                    "signature_valid": signature_valid,
                } if isinstance(approval, dict) else None,
                "active": active.get("model_version") == version,
            })
        except Exception as error:
            result.append({"version": version, "integrity": "FAIL", "error": type(error).__name__, "active": active.get("model_version") == version})
    return result


def register_artifacts(
    model_path: Path,
    metadata_path: Path,
    listings_path: Path,
    registry_root: Path,
    *,
    raw_dataset_path: Path | None = None,
    fit_rows: int | None = None,
    reported_metrics_status: str = "not_independently_verified",
    activate: bool = False,
) -> dict[str, Any]:
    """Copy artifacts as an immutable candidate. Activation is separately gated."""
    model_path, metadata_path, listings_path, registry_root = map(Path, (model_path, metadata_path, listings_path, registry_root))
    sources = {"price_model.joblib": model_path, "metadata.json": metadata_path, "listings.pkl": listings_path}
    for path in sources.values():
        if not path.is_file():
            raise FileNotFoundError(f"Required model artifact missing: {path}")
    hashes = {name: sha256_file(path) for name, path in sources.items()}
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    dataset_hash = sha256_file(raw_dataset_path) if raw_dataset_path and Path(raw_dataset_path).is_file() else None
    version = f"{_version_id(hashes['price_model.joblib'])}-{hashes['metadata.json'][:8]}-{hashes['listings.pkl'][:8]}"
    versions_dir = registry_root / "versions"
    versions_dir.mkdir(parents=True, exist_ok=True)
    destination = _version_dir(registry_root, version)
    if destination.exists():
        manifest_path, existing = _read_manifest(registry_root, version)
        for name, expected in hashes.items():
            if existing["artifacts"][name]["sha256"] != expected:
                raise RuntimeError(f"Model version is immutable and does not match source: {version}")
    else:
        with tempfile.TemporaryDirectory(prefix=".model-register-", dir=versions_dir) as temporary:
            stage = Path(temporary) / version
            stage.mkdir()
            for name, source in sources.items():
                shutil.copyfile(source, stage / name)
            manifest = {
                "model_version": version,
                "candidate_status": "registered_inactive",
                "runtime_interface": metadata.get("runtime_interface"),
                "registered_at": datetime.now(timezone.utc).isoformat(),
                "training_created_at": metadata.get("training_created_at"),
                "dataset_version": f"sha256-{dataset_hash[:16]}" if dataset_hash else f"legacy-processed-{hashes['listings.pkl'][:16]}",
                "dataset_source_name": metadata.get("dataset"),
                "source_dataset_sha256": dataset_hash,
                "source_dataset_available": dataset_hash is not None,
                "source_dataset_verified": metadata.get("source_dataset_verified") is True,
                "processed_training_rows": int(metadata.get("n_dataset_rows", metadata.get("n_train_rows", 0))),
                "model_fit_rows": fit_rows,
                "historical_metrics_status": reported_metrics_status,
                "reported_metrics": metadata.get("metrics", {}),
                "artifacts": {
                    name: {"path": name, "bytes": (stage / name).stat().st_size, "sha256": hashes[name]}
                    for name in sources
                },
                "preservation": "immutable_content_addressed_candidate; source and active artifacts retained",
            }
            (stage / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(stage, destination)
    if activate:
        # Compatibility guard: old callers cannot bypass the new promotion gate.
        activate_version(registry_root, version)
    return json.loads((destination / "manifest.json").read_text(encoding="utf-8"))


def record_candidate_evaluation(registry_root: Path, version: str, report: dict[str, Any]) -> dict[str, Any]:
    """Persist an immutable, independent evaluation report bound to candidate+dataset hashes."""
    manifest_path, manifest = _read_manifest(registry_root, version)
    metrics = report.get("test_metrics")
    if report.get("model_version") != version:
        raise ValueError("Evaluation report must name the exact candidate model_version")
    if report.get("dataset_version") != manifest.get("dataset_version"):
        raise ValueError("Evaluation report dataset_version does not match the candidate manifest")
    if report.get("status") not in {"passed", "failed"}:
        raise ValueError("Evaluation status must be explicitly passed or failed")
    if report.get("source_dataset_sha256") != manifest.get("source_dataset_sha256") or not report.get("source_dataset_sha256"):
        raise ValueError("Evaluation dataset hash does not match the registered source dataset")
    if report.get("data_source_verified") is not True or manifest.get("source_dataset_verified") is not True:
        raise ValueError("Evaluation requires verified source lineage")
    if not isinstance(report.get("test_rows"), int) or report["test_rows"] <= 0:
        raise ValueError("Independent evaluation requires a non-empty test partition")
    leakage = report.get("leakage") or {}
    if leakage.get("listing_overlap") != 0 or leakage.get("vehicle_overlap") != 0:
        raise ValueError("Evaluation has unresolved listing or vehicle leakage")
    if not isinstance(metrics, dict) or any(name not in metrics or not isinstance(metrics[name], (int, float)) for name in METRIC_NAMES):
        raise ValueError("Independent evaluation is missing required model metrics")
    interval = report.get("prediction_interval") or {}
    if not isinstance(interval.get("coverage_percent"), (int, float)) or not isinstance(interval.get("mean_width_tl"), (int, float)):
        raise ValueError("Calibrated test interval coverage and width are required")
    comparison = report.get("baseline_comparison") or {}
    if not comparison.get("baseline_model") or comparison.get("acceptable_against_baseline") is not True:
        raise ValueError("Candidate has not passed comparison against an explicit baseline/incumbent")
    if comparison.get("candidate_metrics") != metrics or not isinstance(comparison.get("incumbent_metrics"), dict):
        raise ValueError("Baseline comparison must preserve candidate and incumbent test metrics")
    incumbent_metrics = comparison["incumbent_metrics"]
    if any(name not in incumbent_metrics or not isinstance(incumbent_metrics[name], (int, float)) for name in ("mae", "wape_percent", "rmse")):
        raise ValueError("Baseline comparison is missing incumbent MAE/WAPE/RMSE")
    payload = {
        **report,
        "candidate_manifest_sha256": sha256_file(manifest_path),
        "recorded_at": datetime.now(timezone.utc).isoformat(),
    }
    directory = Path(registry_root) / "evaluations"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{version}.json"
    encoded = json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    if path.exists() and path.read_text(encoding="utf-8") != encoded:
        raise FileExistsError("Candidate evaluation is immutable; use a new candidate version")
    if not path.exists():
        write_json_atomic(path, payload)
    return payload


def approve_candidate(
    registry_root: Path,
    version: str,
    *,
    approver_id: str,
    approval_reference: str,
    approval_signature: str,
    approved_at: str | None = None,
) -> dict[str, Any]:
    """Verify a manager-signed HMAC decision and store it immutably."""
    if not approver_id.strip() or not approval_reference.strip():
        raise ValueError("A named manager approver and approval reference are required")
    evaluation_path = Path(registry_root) / "evaluations" / f"{version}.json"
    if not evaluation_path.is_file():
        raise FileNotFoundError("Candidate has no independent evaluation report")
    evaluation = json.loads(evaluation_path.read_text(encoding="utf-8"))
    if evaluation.get("status") != "passed":
        raise RuntimeError("Failed or unvalidated candidates cannot be approved")
    manifest_path, _ = _read_manifest(registry_root, version)
    if evaluation.get("candidate_manifest_sha256") != sha256_file(manifest_path):
        raise RuntimeError("Candidate evaluation does not match its immutable manifest")
    secret = os.environ.get("MODEL_APPROVAL_SECRET", "")
    if len(secret.encode("utf-8")) < 32:
        raise RuntimeError("MODEL_APPROVAL_SECRET must be provisioned with at least 32 bytes before model approval")
    evaluation_hash = sha256_file(evaluation_path)
    expected_signature = create_approval_signature(
        version, evaluation_hash, approver_id, approval_reference, secret=secret
    )
    if not hmac.compare_digest(expected_signature, approval_signature.strip().lower()):
        raise RuntimeError("Manager approval signature verification failed")
    approval = {
        "model_version": version,
        "decision": "approved",
        "approver_id": approver_id.strip(),
        "approval_reference": approval_reference.strip(),
        "approved_at": approved_at or datetime.now(timezone.utc).isoformat(),
        "evaluation_sha256": evaluation_hash,
        "approval_signature_sha256": hashlib.sha256(approval_signature.strip().lower().encode("ascii")).hexdigest(),
    }
    path = Path(registry_root) / "approvals" / f"{version}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(approval, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    if path.exists() and path.read_text(encoding="utf-8") != encoded:
        raise FileExistsError("Candidate approval is immutable; create a new candidate version")
    if not path.exists():
        write_json_atomic(path, approval)
    return approval


def create_approval_signature(
    version: str,
    evaluation_sha256: str,
    approver_id: str,
    approval_reference: str,
    *,
    secret: str,
) -> str:
    """Create the signed approval payload for an authorized operator workflow."""
    if len(secret.encode("utf-8")) < 32:
        raise ValueError("Signing secret must contain at least 32 bytes")
    fields = f"{version}\n{evaluation_sha256}\n{approver_id.strip()}\n{approval_reference.strip()}\napproved"
    return hmac.new(secret.encode("utf-8"), fields.encode("utf-8"), hashlib.sha256).hexdigest()


def _legacy_pointer(models_dir: Path) -> dict[str, Any]:
    hashes = {name: sha256_file(models_dir / name) for name in ARTIFACT_NAMES}
    return {"model_version": "legacy-root", "legacy_artifacts": hashes}


def activate_version(registry_root: Path, version: str, *, approval_reference: str | None = None) -> None:
    """Atomically promote only an evaluated, human-approved candidate; preserve rollback pointer."""
    registry_root = Path(registry_root)
    manifest_path, manifest = _read_manifest(registry_root, version)
    if manifest.get("runtime_interface") != "log_price_pipeline_v1":
        raise RuntimeError("Candidate runtime interface is incompatible with the deployed ML API")
    evaluation_path = registry_root / "evaluations" / f"{version}.json"
    approval_path = registry_root / "approvals" / f"{version}.json"
    if not evaluation_path.is_file() or not approval_path.is_file():
        raise RuntimeError("Candidate promotion requires independent evaluation and manager approval")
    evaluation = json.loads(evaluation_path.read_text(encoding="utf-8"))
    approval = json.loads(approval_path.read_text(encoding="utf-8"))
    if evaluation.get("status") != "passed" or approval.get("decision") != "approved":
        raise RuntimeError("Candidate promotion gate rejected failed or unapproved candidate")
    if evaluation.get("candidate_manifest_sha256") != sha256_file(manifest_path):
        raise RuntimeError("Candidate evaluation does not match its immutable manifest")
    if approval.get("model_version") != version or approval.get("evaluation_sha256") != sha256_file(evaluation_path):
        raise RuntimeError("Candidate approval does not match its immutable evaluation report")
    if approval_reference is not None and approval_reference != approval.get("approval_reference"):
        raise RuntimeError("Supplied approval reference does not match the recorded decision")
    _read_manifest(registry_root, version)
    models_dir = registry_root
    active_path = models_dir / "active.json"
    current = json.loads(active_path.read_text(encoding="utf-8")) if active_path.exists() else _legacy_pointer(models_dir)
    write_json_atomic(models_dir / "previous.json", current)
    pointer = {
        "model_version": version,
        "manifest_sha256": sha256_file(manifest_path),
        "evaluation_sha256": sha256_file(evaluation_path),
        "approval_sha256": sha256_file(approval_path),
        "approval_reference": approval["approval_reference"],
        "activated_at": datetime.now(timezone.utc).isoformat(),
    }
    write_json_atomic(active_path, pointer)


def create_rollback_signature(
    active_pointer_sha256: str,
    previous_pointer_sha256: str,
    approver_id: str,
    approval_reference: str,
    *,
    secret: str,
) -> str:
    if len(secret.encode("utf-8")) < 32:
        raise ValueError("Signing secret must contain at least 32 bytes")
    fields = f"rollback\n{active_pointer_sha256}\n{previous_pointer_sha256}\n{approver_id.strip()}\n{approval_reference.strip()}"
    return hmac.new(secret.encode("utf-8"), fields.encode("utf-8"), hashlib.sha256).hexdigest()


def rollback_active(
    registry_root: Path,
    *,
    approver_id: str,
    approval_reference: str,
    approval_signature: str,
) -> str:
    """Switch back to the last verified pointer; requires an explicit human reason/reference."""
    registry_root = Path(registry_root)
    if not approver_id.strip() or not approval_reference.strip():
        raise ValueError("Rollback requires an approver identity and approval reference")
    active_path, previous_path = registry_root / "active.json", registry_root / "previous.json"
    if not active_path.is_file() or not previous_path.is_file():
        raise FileNotFoundError("No previous model pointer is available for rollback")
    current = json.loads(active_path.read_text(encoding="utf-8"))
    previous = json.loads(previous_path.read_text(encoding="utf-8"))
    _verify_pointer(registry_root, previous)
    _verify_pointer(registry_root, current)
    secret = os.environ.get("MODEL_APPROVAL_SECRET", "")
    if len(secret.encode("utf-8")) < 32:
        raise RuntimeError("MODEL_APPROVAL_SECRET must be provisioned with at least 32 bytes before rollback")
    expected_signature = create_rollback_signature(
        sha256_file(active_path), sha256_file(previous_path), approver_id, approval_reference, secret=secret
    )
    if not hmac.compare_digest(expected_signature, approval_signature.strip().lower()):
        raise RuntimeError("Manager rollback signature verification failed")
    write_json_atomic(previous_path, current)
    write_json_atomic(active_path, {
        **previous,
        "rollback_at": datetime.now(timezone.utc).isoformat(),
        "rollback_approver_id": approver_id.strip(),
        "rollback_approval_reference": approval_reference.strip(),
        "rollback_approval_signature_sha256": hashlib.sha256(approval_signature.strip().lower().encode("ascii")).hexdigest(),
    })
    return str(previous["model_version"])


def _verify_pointer(models_dir: Path, pointer: dict[str, Any]) -> Path:
    version = pointer.get("model_version")
    if version == "legacy-root":
        expected = pointer.get("legacy_artifacts") or {}
        for name in ARTIFACT_NAMES:
            path = models_dir / name
            if not path.is_file() or sha256_file(path) != expected.get(name):
                raise RuntimeError(f"Legacy rollback artifact checksum mismatch: {name}")
        return models_dir
    manifest_path, _ = _read_manifest(models_dir, str(version))
    if sha256_file(manifest_path) != pointer.get("manifest_sha256"):
        raise RuntimeError("Model registry manifest checksum mismatch")
    evaluation_path = models_dir / "evaluations" / f"{version}.json"
    approval_path = models_dir / "approvals" / f"{version}.json"
    if not evaluation_path.is_file() or sha256_file(evaluation_path) != pointer.get("evaluation_sha256"):
        raise RuntimeError("Active model evaluation checksum mismatch")
    if not approval_path.is_file() or sha256_file(approval_path) != pointer.get("approval_sha256"):
        raise RuntimeError("Active model approval checksum mismatch")
    return manifest_path.parent


def resolve_active_artifact_dir(models_dir: Path) -> Path:
    """Resolve and checksum active artifacts; legacy files remain the safe fallback."""
    models_dir = Path(models_dir)
    pointer_path = models_dir / "active.json"
    if not pointer_path.exists():
        return models_dir
    pointer = json.loads(pointer_path.read_text(encoding="utf-8"))
    return _verify_pointer(models_dir, pointer)
