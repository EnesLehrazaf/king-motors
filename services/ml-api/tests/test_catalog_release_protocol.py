import copy
import hashlib
import hmac
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from app import Predictor, make_handler  # noqa: E402


class CatalogReleaseProtocolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_secret = os.environ.get("MODEL_APPROVAL_SECRET")
        os.environ["MODEL_APPROVAL_SECRET"] = "isolated-catalog-test-key-" + ("x" * 40)
        cls.predictor = Predictor()
        cls.temp = tempfile.TemporaryDirectory(prefix="ka-catalog-release-")
        cls.predictor.catalog_releases_dir = Path(cls.temp.name)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(cls.predictor))
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_port}"
        cls.original_revision = cls.predictor.active_catalog_revision

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=3)
        cls.temp.cleanup()
        if cls.original_secret is None:
            os.environ.pop("MODEL_APPROVAL_SECRET", None)
        else:
            os.environ["MODEL_APPROVAL_SECRET"] = cls.original_secret

    def signed_request(self, path, body=b"", nonce=None, valid=True):
        nonce = nonce or ("nonce_test_" + str(time.time_ns()))
        timestamp = str(int(time.time()))
        body_hash = hashlib.sha256(body).hexdigest()
        canonical = f"POST\n{path}\n{timestamp}\n{nonce}\n{body_hash}".encode()
        signature = hmac.new(os.environ["MODEL_APPROVAL_SECRET"].encode(), canonical, hashlib.sha256).hexdigest()
        if not valid:
            signature = "0" * 64
        request = urllib.request.Request(self.base_url + path, data=body, method="POST", headers={
            "Content-Type": "application/json", "X-KA-Timestamp": timestamp,
            "X-KA-Nonce": nonce, "X-KA-Signature": signature,
        })
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_append_only_not_modeled_catalog_preserves_base_and_requires_rights(self):
        candidate = copy.deepcopy(self.predictor.catalog)
        candidate["catalogRevision"] = "v1-aabbccddeeff0011"
        candidate["source"] = {**candidate.get("source", {}), "catalogOperation": "append-only-import-v1",
                               "importRecords": {}}
        variant_id = "var_" + ("a" * 24)
        combination_id = "veh_" + ("b" * 24)
        variant = {"id": variant_id, "brand": "King Test", "series": "Model A", "label": "1.5 Test", "yearFrom": 2024,
                   "yearTo": 2024, "bodyType": "Sedan", "fuelType": "Benzin", "transmission": "Otomatik", "engineSize": "1.5",
                   "enginePower": "150 hp", "drivetrain": "Önden çekiş", "equipmentPackage": "Test"}
        candidate["variants"].append(variant)
        candidate["combinations"].append({"id": combination_id, "variantId": variant_id, "modelYear": 2024,
            "support": {"status": "unavailable", "datasetRows": None, "trainingRows": None,
                        "modelFeatureMappingStatus": "not-modeled", "modelFeatures": None}})
        proof = {"sourceUrl": "https://example.invalid/catalog", "technicalEvidence": "https://example.invalid/specs",
                 "permissionStatus": "verified", "permissionEvidence": "Explicit reuse permission"}
        candidate["source"]["importRecords"] = {variant_id: proof, combination_id: proof}
        self.predictor._validate_catalog_package(candidate, self.predictor.catalog)

        altered = copy.deepcopy(candidate)
        altered["variants"][0]["brand"] = "Changed existing record"
        with self.assertRaises(ValueError):
            self.predictor._validate_catalog_package(altered, self.predictor.catalog)
        no_rights = copy.deepcopy(candidate)
        del no_rights["source"]["importRecords"][combination_id]
        with self.assertRaises(ValueError):
            self.predictor._validate_catalog_package(no_rights, self.predictor.catalog)
        deleted = copy.deepcopy(candidate)
        deleted["combinations"].pop(0)
        with self.assertRaises(ValueError):
            self.predictor._validate_catalog_package(deleted, self.predictor.catalog)

    def test_invalid_signature_and_replay_are_rejected(self):
        path = "/api/admin/catalog/activate"
        body = json.dumps({"catalogRevision": self.original_revision, "sha256": "0" * 64}).encode()
        self.assertEqual(self.signed_request(path, body, valid=False)[0], 401)
        nonce = "nonce_replay_" + str(time.time_ns())
        self.assertEqual(self.signed_request(path, body, nonce=nonce)[0], 409)
        self.assertEqual(self.signed_request(path, body, nonce=nonce)[0], 401)
        self.assertEqual(self.predictor.active_catalog_revision, self.original_revision)

    def test_staging_activation_failure_recovery_and_rollback(self):
        candidate = copy.deepcopy(self.predictor.catalog)
        candidate["catalogRevision"] = "v1-0123456789abcdef"
        serialized = Predictor._canonical_json(candidate)
        checksum = hashlib.sha256(serialized).hexdigest()
        stage_path = "/api/admin/catalog/stage"
        stage_body = json.dumps({"catalogPackage": candidate, "sha256": checksum}, ensure_ascii=False, separators=(",", ":")).encode()

        # A lock conflict is rejected without changing the staged or active version.
        import app
        self.assertTrue(app.CATALOG_GOVERNANCE_LOCK.acquire(blocking=False))
        try:
            self.assertEqual(self.signed_request(stage_path, stage_body)[0], 409)
        finally:
            app.CATALOG_GOVERNANCE_LOCK.release()

        self.assertEqual(self.signed_request(stage_path, stage_body)[0], 200)
        activate_path = "/api/admin/catalog/activate"
        activate_body = json.dumps({"catalogRevision": candidate["catalogRevision"], "sha256": checksum}, separators=(",", ":")).encode()
        original_activate = self.predictor.activate_catalog
        self.predictor.activate_catalog = lambda *_: (_ for _ in ()).throw(RuntimeError("isolated activation fault"))
        self.assertEqual(self.signed_request(activate_path, activate_body)[0], 503)
        self.assertEqual(self.predictor.active_catalog_revision, self.original_revision)
        self.predictor.activate_catalog = original_activate

        self.assertEqual(self.signed_request(activate_path, activate_body)[0], 200)
        self.assertEqual(self.predictor.active_catalog_revision, candidate["catalogRevision"])
        rollback_body = json.dumps({"catalogRevision": self.original_revision,
                                    "sha256": hashlib.sha256(Predictor._canonical_json(self.predictor.catalog)).hexdigest()}, separators=(",", ":")).encode()
        self.assertEqual(self.signed_request(activate_path, rollback_body)[0], 200)
        self.assertEqual(self.predictor.active_catalog_revision, self.original_revision)

    def test_revision_mismatch_and_tampered_candidate_are_rejected(self):
        candidate = copy.deepcopy(self.predictor.catalog)
        candidate["catalogRevision"] = "v1-fedcba9876543210"
        candidate["variants"][0]["brand"] = "invalid test mutation"
        body = json.dumps({"catalogPackage": candidate, "sha256": "0" * 64}, ensure_ascii=False).encode()
        status, _ = self.signed_request("/api/admin/catalog/stage", body)
        self.assertIn(status, (409, 503))
        self.assertEqual(self.predictor.active_catalog_revision, self.original_revision)

    def test_staging_reuses_semantically_identical_immutable_archive(self):
        candidate = copy.deepcopy(self.predictor.catalog)
        candidate["catalogRevision"] = "v1-13579bdf2468ace0"
        canonical = self.predictor._canonical_json(candidate)
        checksum = hashlib.sha256(canonical).hexdigest()
        target = self.predictor.catalog_releases_dir / f"{candidate['catalogRevision']}.json"
        original_bytes = json.dumps(candidate, ensure_ascii=False, indent=2).encode("utf-8")
        target.write_bytes(original_bytes)

        staged = self.predictor.stage_catalog(candidate, checksum)
        self.assertEqual(staged["status"], "staged")
        self.assertEqual(target.read_bytes(), original_bytes, "Existing release archive must not be rewritten.")

        tampered = copy.deepcopy(candidate)
        tampered["source"] = {**tampered.get("source", {}), "tampered": True}
        tampered_checksum = hashlib.sha256(self.predictor._canonical_json(tampered)).hexdigest()
        with self.assertRaisesRegex(ValueError, "Immutable catalog release already exists"):
            self.predictor.stage_catalog(tampered, tampered_checksum)
        self.assertEqual(target.read_bytes(), original_bytes)


if __name__ == "__main__":
    unittest.main(verbosity=2)
