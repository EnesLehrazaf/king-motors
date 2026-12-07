from __future__ import annotations

import json
import csv
import hashlib
import os
import sys
import tempfile
import unittest
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from governance.evaluation import (  # noqa: E402
    chronological_holdout,
    interval_from_residuals,
    prediction_metrics,
    segment_metrics,
    temporal_train_validation_test,
)
from governance.feature_engineering_v2 import engineer_record  # noqa: E402
from governance.algorithm_backends import backend_status, compare_estimators, MedianPriceReference  # noqa: E402
from governance.distribution import assess_distribution, fit_distribution_profile, prediction_readiness  # noqa: E402
from governance.validation_reporting import evaluate_verified_sales  # noqa: E402
from governance.data_quality import sha256_file  # noqa: E402
from app import PredictionAdmission, make_handler  # noqa: E402
from governance.training_pipeline import _verify_training_export, run_candidate_training  # noqa: E402
from governance.market_data import export_training_view, import_market_data, review_market_record  # noqa: E402
from governance.model_registry import (  # noqa: E402
    activate_version,
    approve_candidate,
    create_approval_signature,
    create_rollback_signature,
    list_registered_candidates,
    record_candidate_evaluation,
    register_artifacts,
    resolve_active_artifact_dir,
    rollback_active,
)


class IndependentValidationReportingTests(unittest.TestCase):
    def setUp(self):
        self.model_sha = "a" * 64
        self.rows = []
        for index in range(15):
            sale_date = ["2024-04-10", "2025-02-10", "2025-08-10"][index // 5]
            self.rows.append({
                "source": "isolated-unit-fixture", "listing_id": f"listing-{index}",
                "vehicle_id_hash": f"vehicle-hash-{index}", "listing_date": sale_date,
                "realized_sale_date": sale_date, "realized_sale_price": 500_000 + index * 1000,
                "prediction_at": sale_date.replace("10", "01"), "predicted_price": 510_000 + index * 1000,
                "prediction_low": 480_000 + index * 1000, "prediction_high": 540_000 + index * 1000,
                "model_sha256": self.model_sha, "canonical_vehicle_id": f"veh_{index:024d}",
                "brand": "Fixture", "model": "Fixture-A", "model_year": 2021,
                "trim_package": "Fixture-Trim", "mileage": 100_000,
                "damage_status": "fixture-only", "price_segment": "fixture-only",
                "realized_sale_verified": True, "verification_evidence": "unit-test-fixture-only",
            })

    def test_verified_pre_sale_holdout_metrics_and_segments(self):
        report = evaluate_verified_sales(
            self.rows, train_end="2025-01-01", validation_end="2025-06-01",
            expected_model_sha256=self.model_sha,
        )
        self.assertEqual(report["status"], "independent_holdout_evaluated")
        self.assertEqual(report["partition_counts"], {"train": 5, "validation": 5, "test": 5})
        self.assertEqual(report["holdout_metrics"]["n"], 5)
        self.assertIn("interval_coverage_percent", report["holdout_metrics"])
        self.assertEqual(report["evidence"]["market_listings_not_used_as_sale_targets"], True)

    def test_rejects_unverified_sales_late_predictions_and_wrong_model(self):
        cases = []
        unverified = [dict(row) for row in self.rows]
        unverified[-1]["realized_sale_verified"] = False
        cases.append(unverified)
        late_prediction = [dict(row) for row in self.rows]
        late_prediction[-1]["prediction_at"] = "2025-09-01"
        cases.append(late_prediction)
        wrong_model = [dict(row) for row in self.rows]
        wrong_model[-1]["model_sha256"] = "b" * 64
        cases.append(wrong_model)
        for rows in cases:
            with self.subTest(rows=cases.index(rows)):
                with self.assertRaises(ValueError):
                    evaluate_verified_sales(
                        rows, train_end="2025-01-01", validation_end="2025-06-01",
                        expected_model_sha256=self.model_sha,
                    )


class PredictionAdmissionTests(unittest.TestCase):
    def test_admission_is_bounded_and_releases_for_retry(self):
        gate = PredictionAdmission(2)
        self.assertTrue(gate.try_acquire())
        self.assertTrue(gate.try_acquire())
        self.assertFalse(gate.try_acquire())
        gate.release()
        self.assertTrue(gate.try_acquire())
        gate.release()
        gate.release()

    def test_rejects_unvalidated_capacity_configuration(self):
        for limit in (0, 26):
            with self.subTest(limit=limit), self.assertRaises(ValueError):
                PredictionAdmission(limit)

    def test_http_rejects_over_capacity_without_invoking_model(self):
        import json as json_module
        import threading
        from http.server import ThreadingHTTPServer
        from urllib.error import HTTPError
        from urllib.request import Request, urlopen

        class StubPredictor:
            admission = PredictionAdmission(1)
            called = False
            def predict(self, _payload):
                self.called = True
                raise AssertionError("model must not run while admission is full")

        predictor = StubPredictor()
        self.assertTrue(predictor.admission.try_acquire())
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(predictor))
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            request = Request(f"http://127.0.0.1:{server.server_port}/api/predict",
                data=json_module.dumps({"test": True}).encode(),
                headers={"Content-Type": "application/json"}, method="POST")
            with self.assertRaises(HTTPError) as caught:
                urlopen(request, timeout=3)
            self.assertEqual(caught.exception.code, 503)
            self.assertFalse(predictor.called)
        finally:
            server.shutdown()
            server.server_close()
            worker.join(timeout=3)
            predictor.admission.release()


class MarketImportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.catalog_path = self.root / "catalog.json"
        self.catalog_path.write_text(json.dumps({
            "variants": [{"id": "variant-1", "brand": "Fiat", "series": "Egea", "label": "1.4 Fire Lounge", "transmission": "Manuel", "fuelType": "Benzin"}],
            "combinations": [{"id": "veh_0123456789abcdef01234567", "variantId": "variant-1", "modelYear": 2021,
                              "support": {"modelFeatureMappingStatus": "mapped", "modelFeatures": {
                                  "bodyType": "Sedan", "drivetrain": "Önden Çekiş", "engineCc": 1368, "enginePowerHp": 95}}}],
        }))

    def tearDown(self):
        self.temp.cleanup()

    def record(self, listing_id="listing-1", asking_price=800000):
        return {
            "source": "test-fixture-only",
            "listing_id": listing_id,
            "vehicle_id_hash": "hmac-sha256:" + "a" * 64,
            "listing_date": "2024-01-02",
            "collected_at": "2024-01-03T10:00:00Z",
            "updated_at": "2024-01-02T12:00:00Z",
            "catalog_combination_id": "veh_0123456789abcdef01234567",
            "currency": "TRY",
            "city": "Istanbul",
            "listing_status": "unknown",
            "asking_price": asking_price,
            "sale_price": None,
            "sale_date": None,
            "mileage": 100000,
            "tramer_amount": 0,
            "damage": {"heavy_damage_record": False, "parts": {"hood": "original"}},
            "equipment": ["rear_camera"],
            "price_history": [],
        }

    def import_records(self, records, suffix="json"):
        input_path = self.root / f"input.{suffix}"
        input_path.write_text(json.dumps({"records": records}, ensure_ascii=False))
        return import_market_data(input_path, self.catalog_path, self.root / "store")

    def test_import_persists_version_and_reports_invalid_records(self):
        valid = self.record()
        invalid = self.record("bad-catalog")
        invalid["catalog_combination_id"] = "unverified"
        report = self.import_records([valid, invalid])
        self.assertEqual(report["accepted_records"], 1)
        self.assertEqual(report["rejected_records"], 1)
        self.assertEqual(report["records_with_realized_sale_price"], 0)
        version_dir = self.root / "store" / "versions" / report["dataset_version"]
        self.assertTrue((version_dir / "manifest.json").is_file())
        self.assertTrue((version_dir / report["raw_source_snapshot"]).is_file())
        row = json.loads((version_dir / "records.jsonl").read_text().splitlines()[0])
        self.assertEqual(row["validation_status"], "schema_valid_source_unverified")
        self.assertIsNone(row["sale_price"])
        self.assertEqual(len(row["price_history"]), 1)

    def test_duplicate_ids_reject_every_occurrence(self):
        report = self.import_records([self.record(), self.record()])
        self.assertEqual(report["accepted_records"], 0)
        self.assertEqual(report["duplicate_identity_keys"], 1)
        self.assertEqual(report["rejected_records"], 2)
        self.assertFalse((self.root / "store" / "latest.json").exists())
        self.assertTrue((self.root / "store" / report["report_path"]).is_file())

    def test_vehicle_identity_accepts_only_keyed_hash_shape(self):
        valid = self.record()
        self.assertEqual(self.import_records([valid])["accepted_records"], 1)
        invalid = self.record("raw-identity")
        invalid["vehicle_id_hash"] = "VIN-RAW-123"
        report = self.import_records([invalid], suffix="json")
        self.assertEqual(report["accepted_records"], 0)
        self.assertEqual(report["rejected_records"], 1)

    def test_verified_equipment_requires_evidence_reference(self):
        valid = self.record()
        valid["equipment_fitments"] = {"rear_camera": {"status": "optional_verified", "verification_reference": "catalog-source:rear-camera"}}
        report = self.import_records([valid])
        self.assertEqual(report["accepted_records"], 1)
        invalid = self.record("without-fitment-evidence")
        invalid["equipment_fitments"] = {"rear_camera": {"status": "optional_verified"}}
        rejected = self.import_records([invalid])
        self.assertEqual(rejected["accepted_records"], 0)
        self.assertIn("verification_reference", rejected["rejected"][0]["reason"])

    def test_update_preserves_price_history(self):
        first = self.import_records([self.record()])
        second_row = self.record(asking_price=775000)
        second_row["collected_at"] = "2024-01-10T10:00:00Z"
        second_row["updated_at"] = "2024-01-09T10:00:00Z"
        second = self.import_records([second_row])
        self.assertEqual(second["parent_version"], first["dataset_version"])
        self.assertEqual(second["updated_records"], 1)
        version_dir = self.root / "store" / "versions" / second["dataset_version"]
        row = json.loads((version_dir / "records.jsonl").read_text().splitlines()[0])
        self.assertEqual([point["asking_price"] for point in row["price_history"]], [800000, 775000])

    def test_csv_import_and_missing_currency_rejection(self):
        row = self.record()
        columns = list(row)
        input_path = self.root / "input.csv"
        with input_path.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.DictWriter(stream, fieldnames=columns)
            writer.writeheader()
            writer.writerow({key: json.dumps(value) if isinstance(value, (dict, list)) else value for key, value in row.items()})
        report = import_market_data(input_path, self.catalog_path, self.root / "csv-store")
        self.assertEqual(report["accepted_records"], 1)
        row.pop("currency")
        report = self.import_records([row])
        self.assertEqual(report["rejected_records"], 1)

    def test_realized_sale_requires_explicit_sale_date(self):
        row = self.record()
        row["sale_price"] = 715000
        report = self.import_records([row])
        self.assertEqual(report["rejected_records"], 1)
        self.assertIn("sale_price and sale_date", report["rejected"][0]["reason"])

    def test_training_export_requires_review_and_preserves_import_snapshot(self):
        report = self.import_records([self.record()])
        store = self.root / "store"
        version_dir = store / "versions" / report["dataset_version"]
        before = (version_dir / "records.jsonl").read_bytes()
        destination = self.root / "training.csv"
        with self.assertRaisesRegex(ValueError, "No source-verified"):
            export_training_view(store, report["dataset_version"], self.catalog_path, "asking", destination)
        decision = review_market_record(store, report["dataset_version"], "test-fixture-only", "listing-1", "reviewer-test", "fixture://evidence/1")
        self.assertEqual(decision["validation_status"], "source_verified")
        exported = export_training_view(store, report["dataset_version"], self.catalog_path, "asking", destination)
        self.assertEqual(exported["eligible_rows"], 1)
        exported_frame = pd.read_csv(destination)
        self.assertEqual(_verify_training_export(destination, exported_frame, "asking", store), exported["export_sha256"])
        destination.write_text(destination.read_text(encoding="utf-8").replace("800000", "810000"), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "checksum/target"):
            _verify_training_export(destination, pd.read_csv(destination), "asking", store)
        with destination.open(encoding="utf-8", newline="") as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual(rows[0]["target_price_type"], "asking")
        self.assertEqual(rows[0]["catalog_combination_id"], "veh_0123456789abcdef01234567")
        self.assertEqual((version_dir / "records.jsonl").read_bytes(), before)
        with self.assertRaises(FileExistsError):
            review_market_record(store, report["dataset_version"], "test-fixture-only", "listing-1", "reviewer-test", "fixture://evidence/2")


class EvaluationTests(unittest.TestCase):
    def test_train_only_distribution_profile_flags_ood_and_unknowns(self):
        training = pd.DataFrame({"trim": ["Easy", "Lounge", "Easy"], "mileage": [50000, 100000, 150000]})
        profile = fit_distribution_profile(training, categorical_columns=["trim"], numeric_columns=["mileage"])
        self.assertEqual(assess_distribution({"trim": "Easy", "mileage": 100000}, profile)["status"], "in_distribution")
        ood = assess_distribution({"trim": "Urban", "mileage": 300000}, profile)
        self.assertEqual(ood["status"], "out_of_distribution")
        self.assertIn("unseen_category:trim", ood["reasons"])
        self.assertIn("outside_train_q01_q99:mileage", ood["reasons"])
        incomplete = assess_distribution({"trim": None, "mileage": None}, profile)
        self.assertEqual(incomplete["status"], "incomplete")
        readiness = prediction_readiness(
            distribution_status=ood["status"], support_rows=0, support_sufficient=False, interval_calibrated=False
        )
        self.assertTrue(readiness["manual_review_required"])
        self.assertIsNone(readiness["confidence_percent"])

    def test_temporal_holdout_is_ordered_and_disjoint(self):
        rows = [
            {"source": "s", "listing_id": "a", "vehicle_id_hash": "v-a", "listing_date": "2024-01-01"},
            {"source": "s", "listing_id": "b", "vehicle_id_hash": "v-b", "listing_date": "2024-02-01"},
        ]
        train, test = chronological_holdout(rows, "2024-02-01")
        self.assertEqual([row["listing_id"] for row in train], ["a"])
        self.assertEqual([row["listing_id"] for row in test], ["b"])

    def test_missing_dates_and_cross_cutoff_duplicate_rejected(self):
        with self.assertRaisesRegex(ValueError, "listing_date"):
            chronological_holdout([{"source": "s", "listing_id": "a", "vehicle_id_hash": "v-a"}], "2024-01-01")
        rows = [
            {"source": "s", "listing_id": "a-1", "vehicle_id_hash": "same-car", "listing_date": "2024-01-01"},
            {"source": "s", "listing_id": "a-2", "vehicle_id_hash": "same-car", "listing_date": "2024-02-01"},
            {"source": "s", "listing_id": "b", "vehicle_id_hash": "other-car", "listing_date": "2024-03-01"},
        ]
        with self.assertRaisesRegex(ValueError, "Vehicle identity crosses temporal cutoff"):
            chronological_holdout(rows, "2024-02-01")

    def test_three_way_split_rejects_missing_vehicle_hash_and_cross_partition_vehicle(self):
        rows = [
            {"source": "s", "listing_id": "a", "vehicle_id_hash": "v-a", "listing_date": "2024-01-01"},
            {"source": "s", "listing_id": "b", "vehicle_id_hash": "v-b", "listing_date": "2024-02-01"},
            {"source": "s", "listing_id": "c", "vehicle_id_hash": "v-c", "listing_date": "2024-03-01"},
        ]
        parts = temporal_train_validation_test(rows, "2024-02-01", "2024-03-01")
        self.assertEqual([len(part) for part in parts], [1, 1, 1])
        bad = [dict(row) for row in rows]
        bad[2]["vehicle_id_hash"] = "v-a"
        with self.assertRaisesRegex(ValueError, "crosses train/validation/test"):
            temporal_train_validation_test(bad, "2024-02-01", "2024-03-01")

    def test_full_metrics_and_validation_calibrated_interval(self):
        metrics = prediction_metrics([100, 200, 400], [110, 180, 420])
        for key in ("mae", "median_absolute_error", "rmse", "mape_percent", "wape_percent", "r2", "mean_error_tl"):
            self.assertIn(key, metrics)
        low, high = interval_from_residuals([100, 200], [-10, 0, 10, 20])
        interval_metrics = prediction_metrics([100, 250], [100, 200], interval_low=low, interval_high=high)
        self.assertIn("interval_coverage_percent", interval_metrics)
        self.assertIn("interval_mean_width_tl", interval_metrics)

    def test_model_features_preserve_unknown_damage_and_tramer(self):
        row = engineer_record({
            "catalog_combination_id": "combination-verified",
            "model_year": 2021,
            "mileage": 155000,
            "listing_date": "2024-01-01",
            "collected_at": "2024-01-04T00:00:00Z",
            "tramer_amount": None,
            "damage": {"heavy_damage_record": None, "parts": {"chassis": "unknown"}},
            "equipment_fitments": {"sunroof": "unverified"},
        }, as_of="2024-02-01")
        self.assertIsNone(row["tramer_amount"])
        self.assertFalse(row["tramer_known"])
        self.assertIsNone(row["heavy_damage_record"])
        self.assertAlmostEqual(row["annual_km"], 155000 / 3)
        self.assertFalse(row["part_assessment_known"])
        self.assertEqual(row["structural_unknown_count"], 4)
        self.assertEqual(row["equipment_unverified_count"], 1)

    def test_segment_metrics_include_sample_count_not_confidence(self):
        result = segment_metrics([100, 200, 1000], [110, 180, 900], ["A", "A", "B"])
        self.assertEqual(result["A"]["n"], 2)
        self.assertAlmostEqual(result["A"]["mae"], 15)
        self.assertNotIn("confidence", result["A"])


class ModelRegistryTests(unittest.TestCase):
    def test_training_entrypoint_refuses_unverified_input_before_candidate_creation(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            dataset = root / "unverified.csv"
            dataset.write_text("source,listing_id\nfixture,listing-1\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "lacks required provenance"):
                run_candidate_training(dataset, "asking")

    def test_candidate_requires_independent_eval_and_approval_then_rolls_back(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            model = root / "model.joblib"
            metadata = root / "metadata.json"
            listings = root / "listings.pkl"
            dataset = root / "verified.csv"
            model.write_bytes(b"fixture-model-bytes")
            metadata.write_text(json.dumps({"dataset": "test-only", "n_train_rows": 1, "metrics": {}, "source_dataset_verified": True, "runtime_interface": "log_price_pipeline_v1"}))
            listings.write_bytes(b"fixture-dataset-bytes")
            dataset.write_bytes(b"isolated verification fixture")
            models = root / "models"
            for artifact in ("price_model.joblib", "metadata.json", "listings.pkl"):
                (models / artifact).parent.mkdir(parents=True, exist_ok=True)
            (models / "price_model.joblib").write_bytes(b"preserved incumbent model")
            (models / "metadata.json").write_bytes(b"preserved incumbent metadata")
            (models / "listings.pkl").write_bytes(b"preserved incumbent training projection")
            manifest = register_artifacts(model, metadata, listings, models, raw_dataset_path=dataset, fit_rows=1)
            version = manifest["model_version"]
            candidate_view = list_registered_candidates(models)
            self.assertEqual(candidate_view[0]["integrity"], "PASS")
            self.assertFalse(candidate_view[0]["active"])
            self.assertEqual(resolve_active_artifact_dir(models), models)
            with self.assertRaisesRegex(RuntimeError, "requires independent evaluation"):
                activate_version(models, version)
            report = {
                "model_version": version,
                "dataset_version": manifest["dataset_version"],
                "status": "passed",
                "source_dataset_sha256": manifest["source_dataset_sha256"],
                "data_source_verified": True,
                "test_rows": 1,
                "leakage": {"listing_overlap": 0, "vehicle_overlap": 0},
                "test_metrics": {"mae": 1, "median_absolute_error": 1, "rmse": 1, "mape_percent": 1, "wape_percent": 1, "r2": 0.5, "mean_error_tl": 0},
                "prediction_interval": {"coverage_percent": 90, "mean_width_tl": 100},
                "baseline_comparison": {
                    "baseline_model": "current_model",
                    "candidate_metrics": {"mae": 1, "median_absolute_error": 1, "rmse": 1, "mape_percent": 1, "wape_percent": 1, "r2": 0.5, "mean_error_tl": 0},
                    "incumbent_metrics": {"mae": 2, "wape_percent": 2, "rmse": 2},
                    "acceptable_against_baseline": True,
                },
            }
            record_candidate_evaluation(models, version, report)
            with self.assertRaisesRegex(FileNotFoundError, "no independent evaluation"):
                approve_candidate(models, "missing-candidate", approver_id="manager-1", approval_reference="approval-1", approval_signature="")
            previous_secret = os.environ.get("MODEL_APPROVAL_SECRET")
            os.environ["MODEL_APPROVAL_SECRET"] = "isolated-test-approval-secret-0123456789"
            evaluation_hash = hashlib.sha256((models / "evaluations" / f"{version}.json").read_bytes()).hexdigest()
            signature = create_approval_signature(version, evaluation_hash, "manager-1", "approval-1", secret=os.environ["MODEL_APPROVAL_SECRET"])
            try:
                with self.assertRaisesRegex(RuntimeError, "signature verification failed"):
                    approve_candidate(models, version, approver_id="manager-1", approval_reference="approval-1", approval_signature="bad")
                manifest_path = models / "versions" / version / "manifest.json"
                original_manifest = manifest_path.read_bytes()
                manifest_path.write_bytes(original_manifest + b"\n")
                with self.assertRaisesRegex(RuntimeError, "does not match its immutable manifest"):
                    approve_candidate(models, version, approver_id="manager-1", approval_reference="approval-1", approval_signature=signature)
                manifest_path.write_bytes(original_manifest)
                approve_candidate(models, version, approver_id="manager-1", approval_reference="approval-1", approval_signature=signature)
                self.assertTrue(list_registered_candidates(models)[0]["approval"]["signature_valid"])
            finally:
                if previous_secret is None:
                    os.environ.pop("MODEL_APPROVAL_SECRET", None)
                else:
                    os.environ["MODEL_APPROVAL_SECRET"] = previous_secret
            with self.assertRaisesRegex(RuntimeError, "approval reference"):
                activate_version(models, version, approval_reference="wrong-ref")
            manifest_path = models / "versions" / version / "manifest.json"
            original_manifest = manifest_path.read_bytes()
            manifest_path.write_bytes(original_manifest + b"\n")
            with self.assertRaisesRegex(RuntimeError, "does not match its immutable manifest"):
                activate_version(models, version, approval_reference="approval-1")
            manifest_path.write_bytes(original_manifest)
            activate_version(models, version, approval_reference="approval-1")
            self.assertTrue(list_registered_candidates(models)[0]["active"])
            self.assertEqual(resolve_active_artifact_dir(models), models / "versions" / version)
            rollback_secret = "isolated-test-rollback-secret-0123456789"
            active_hash = hashlib.sha256((models / "active.json").read_bytes()).hexdigest()
            previous_hash = hashlib.sha256((models / "previous.json").read_bytes()).hexdigest()
            rollback_signature = create_rollback_signature(active_hash, previous_hash, "manager-1", "rollback-1", secret=rollback_secret)
            previous_secret = os.environ.get("MODEL_APPROVAL_SECRET")
            os.environ["MODEL_APPROVAL_SECRET"] = rollback_secret
            try:
                with self.assertRaisesRegex(RuntimeError, "rollback signature verification failed"):
                    rollback_active(models, approver_id="manager-1", approval_reference="rollback-1", approval_signature="bad")
                self.assertEqual(rollback_active(models, approver_id="manager-1", approval_reference="rollback-1", approval_signature=rollback_signature), "legacy-root")
            finally:
                if previous_secret is None:
                    os.environ.pop("MODEL_APPROVAL_SECRET", None)
                else:
                    os.environ["MODEL_APPROVAL_SECRET"] = previous_secret
            self.assertEqual(resolve_active_artifact_dir(models), models)
            self.assertFalse(list_registered_candidates(models)[0]["active"])
            model.write_bytes(b"changed")
            next_manifest = register_artifacts(model, metadata, listings, models, raw_dataset_path=dataset, fit_rows=1)
            self.assertNotEqual(next_manifest["model_version"], version)
            self.assertEqual((models / "versions" / version / "price_model.joblib").read_bytes(), b"fixture-model-bytes")
            self.assertEqual(resolve_active_artifact_dir(models), models)

    def test_signed_admin_http_publication_and_rollback_are_isolated_and_replay_safe(self):
        import http.client
        import hmac
        import secrets
        import threading
        import time
        from http.server import ThreadingHTTPServer
        import app as app_module

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            models = root / "models"
            source_model, source_metadata, source_listings, dataset = (root / name for name in ("candidate.joblib", "metadata.json", "listings.pkl", "verified.csv"))
            source_model.write_bytes(b"phase93-isolated-model")
            source_metadata.write_text(json.dumps({"dataset": "isolated", "n_train_rows": 5, "source_dataset_verified": True, "runtime_interface": "log_price_pipeline_v1"}), encoding="utf-8")
            source_listings.write_bytes(b"phase93-isolated-training-projection")
            dataset.write_bytes(b"phase93-isolated-verified-dataset")
            models.mkdir()
            for filename, contents in (("price_model.joblib", b"legacy-model"), ("metadata.json", b"legacy-metadata"), ("listings.pkl", b"legacy-listings")):
                (models / filename).write_bytes(contents)
            manifest = register_artifacts(source_model, source_metadata, source_listings, models, raw_dataset_path=dataset, fit_rows=5)
            version = manifest["model_version"]
            metrics = {"mae": 1, "median_absolute_error": 1, "rmse": 1, "mape_percent": 1, "wape_percent": 1, "r2": 0.5, "mean_error_tl": 0}
            record_candidate_evaluation(models, version, {
                "model_version": version, "dataset_version": manifest["dataset_version"], "status": "passed",
                "source_dataset_sha256": manifest["source_dataset_sha256"], "data_source_verified": True,
                "test_rows": 2, "leakage": {"listing_overlap": 0, "vehicle_overlap": 0}, "test_metrics": metrics,
                "prediction_interval": {"coverage_percent": 90, "mean_width_tl": 100},
                "baseline_comparison": {"baseline_model": "incumbent", "candidate_metrics": metrics, "incumbent_metrics": {"mae": 2, "wape_percent": 2, "rmse": 2}, "acceptable_against_baseline": True}
            })
            secret_name = "MODEL_APPROVAL_SECRET"; previous_secret = os.environ.get(secret_name)
            os.environ[secret_name] = "phase93-isolated-approval-secret-0123456789"
            previous_models = app_module.MODELS; app_module.MODELS = models

            class IsolatedPredictor:
                model_version = "legacy-root"
                model_artifact_sha256 = "legacy-hash"
                def reload_active(self):
                    self.model_version = resolve_active_artifact_dir(app_module.MODELS).name if resolve_active_artifact_dir(app_module.MODELS).parent.name == "versions" else "legacy-root"
                    self.model_artifact_sha256 = sha256_file(resolve_active_artifact_dir(app_module.MODELS) / "price_model.joblib")

            predictor = IsolatedPredictor()
            server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(predictor))
            worker = threading.Thread(target=server.serve_forever, daemon=True); worker.start()

            def request(method, path, payload=None, nonce=None, signed=True):
                body = json.dumps(payload, separators=(",", ":")).encode() if payload is not None else b""
                timestamp = str(int(time.time())); nonce_value = nonce or secrets.token_urlsafe(18)
                headers = {"Content-Type": "application/json"}
                if signed:
                    digest = hashlib.sha256(body).hexdigest()
                    canonical = f"{method}\n{path}\n{timestamp}\n{nonce_value}\n{digest}".encode()
                    headers.update({"X-KA-Timestamp": timestamp, "X-KA-Nonce": nonce_value, "X-KA-Signature": hmac.new(os.environ[secret_name].encode(), canonical, hashlib.sha256).hexdigest()})
                connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
                connection.request(method, path, body=body, headers=headers)
                response = connection.getresponse(); data = response.read(); status = response.status; connection.close()
                return status, json.loads(data) if data else {}

            try:
                self.assertEqual(request("GET", "/api/admin/models", signed=False)[0], 401)
                status, listing = request("GET", "/api/admin/models")
                self.assertEqual(status, 200); self.assertEqual(listing["candidates"][0]["integrity"], "PASS")
                nonce = secrets.token_urlsafe(18)
                first = request("GET", "/api/admin/models", nonce=nonce)
                replay = request("GET", "/api/admin/models", nonce=nonce)
                self.assertEqual(first[0], 200); self.assertEqual(replay[0], 401)
                status, _ = request("POST", f"/api/admin/models/{version}/approve", {"approverId": "owner-fixture", "approvalReference": "phase93-approval"})
                self.assertEqual(status, 200)
                status, _ = request("POST", f"/api/admin/models/{version}/activate", {"approvalReference": "phase93-approval"})
                self.assertEqual(status, 200); self.assertEqual(predictor.model_version, version)
                app_module.MODEL_GOVERNANCE_LOCK.acquire()
                try:
                    status, _ = request("POST", "/api/admin/models/rollback", {"approverId": "owner-fixture", "approvalReference": "phase93-rollback"})
                    self.assertEqual(status, 409)
                finally: app_module.MODEL_GOVERNANCE_LOCK.release()
                status, _ = request("POST", "/api/admin/models/rollback", {"approverId": "owner-fixture", "approvalReference": "phase93-rollback"})
                self.assertEqual(status, 200); self.assertEqual(predictor.model_version, "legacy-root")
                self.assertEqual((models / "price_model.joblib").read_bytes(), b"legacy-model")
                self.assertEqual(resolve_active_artifact_dir(models), models)
                self.assertEqual(list_registered_candidates(models)[0]["approval"]["signature_valid"], True)
            finally:
                server.shutdown(); server.server_close(); worker.join(timeout=3); app_module.MODELS = previous_models
                if previous_secret is None: os.environ.pop(secret_name, None)
                else: os.environ[secret_name] = previous_secret

    def test_optional_ml_backends_are_not_enabled_without_security_review(self):
        status = backend_status(security_review_approved=False)
        for name in ("catboost", "lightgbm", "xgboost"):
            self.assertFalse(status[name].enabled)
        baseline = MedianPriceReference().fit([1, 2], [100, 300])
        self.assertEqual(baseline.predict([1, 2]).tolist(), [200.0, 200.0])
        comparisons = compare_estimators(
            {"median": MedianPriceReference}, [0, 1], [100, 300], [0, 1], [100, 200],
            lambda actual, predicted: {"mae": float(abs(actual[0] - predicted[0]))},
        )
        self.assertIn("median", comparisons)
        self.assertEqual(comparisons["median"]["predictions"].tolist(), [200.0, 200.0])


if __name__ == "__main__":
    unittest.main(verbosity=2)
