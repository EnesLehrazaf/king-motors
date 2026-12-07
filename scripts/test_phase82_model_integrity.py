import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "ml-api" / "src"))
from governance.data_quality import sha256_file  # noqa: E402
from governance.model_registry import register_artifacts, resolve_active_artifact_dir  # noqa: E402


class Phase82ModelIntegrityTests(unittest.TestCase):
    def test_temporary_manifest_and_model_corruption_are_rejected(self):
        with tempfile.TemporaryDirectory(prefix="phase82-model-integrity-") as directory:
            root = Path(directory)
            model = root / "candidate.joblib"
            metadata = root / "candidate.json"
            listings = root / "candidate.pkl"
            dataset = root / "verified-source.csv"
            model.write_bytes(b"isolated-candidate-model")
            metadata.write_text(json.dumps({"runtime_interface": "log_price_pipeline_v1", "source_dataset_verified": True}), encoding="utf-8")
            listings.write_bytes(b"isolated-candidate-projection")
            dataset.write_bytes(b"isolated-source-lineage")
            registry = root / "registry"
            manifest = register_artifacts(model, metadata, listings, registry, raw_dataset_path=dataset, fit_rows=1)
            version = manifest["model_version"]
            manifest_path = registry / "versions" / version / "manifest.json"
            evaluation = registry / "evaluations" / f"{version}.json"
            approval = registry / "approvals" / f"{version}.json"
            evaluation.parent.mkdir(parents=True)
            approval.parent.mkdir(parents=True)
            evaluation.write_text("{}", encoding="utf-8")
            approval.write_text("{}", encoding="utf-8")
            pointer = {
                "model_version": version,
                "manifest_sha256": sha256_file(manifest_path),
                "evaluation_sha256": sha256_file(evaluation),
                "approval_sha256": sha256_file(approval),
            }
            active = registry / "active.json"
            active.write_text(json.dumps(pointer), encoding="utf-8")
            self.assertEqual(resolve_active_artifact_dir(registry), manifest_path.parent)

            original_manifest = manifest_path.read_bytes()
            manifest_path.write_bytes(original_manifest + b" \n")
            with self.assertRaisesRegex(RuntimeError, "manifest checksum mismatch"):
                resolve_active_artifact_dir(registry)
            manifest_path.write_bytes(original_manifest)

            artifact = manifest_path.parent / "price_model.joblib"
            original_model = artifact.read_bytes()
            artifact.write_bytes(original_model + b"corrupt")
            with self.assertRaisesRegex(RuntimeError, "artifact checksum mismatch"):
                resolve_active_artifact_dir(registry)
            artifact.write_bytes(original_model)
            self.assertEqual(resolve_active_artifact_dir(registry), manifest_path.parent)


if __name__ == "__main__":
    unittest.main(verbosity=2)
