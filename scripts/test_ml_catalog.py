import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "ml-api" / "src"))
from app import Predictor  # noqa: E402


class CanonicalCatalogPredictionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.predictor = Predictor()

    def payload(self, brand, series, label, year):
        variants = [v for v in self.predictor.catalog["variants"] if v["brand"] == brand
                    and v["series"] == series and v["label"] == label]
        self.assertEqual(len(variants), 1, f"expected one exact catalog variant: {brand} {series} {label}")
        variant = variants[0]
        combos = [c for c in self.predictor.catalog["combinations"]
                  if c["variantId"] == variant["id"] and c["modelYear"] == year]
        self.assertEqual(len(combos), 1, f"expected exact catalog year: {year} {label}")
        combination = combos[0]
        verified = combination.get("verifiedVehicleSpecs", {})
        payload = {
            "catalogRevision": self.predictor.catalog["catalogRevision"],
            "vehicle": {
                "catalogCombinationId": combination["id"],
                "brand": variant["brand"], "model": variant["series"], "modelYear": year,
                "bodyType": verified.get("bodyType", variant["bodyType"]), "fuelType": variant["fuelType"],
                "transmission": variant["transmission"], "engineSize": verified.get("engineSize", variant["engineSize"]),
                "enginePower": verified.get("enginePower", variant["enginePower"]), "trimPackage": variant["label"],
                "drivetrain": verified.get("drivetrain", variant["drivetrain"]),
            },
            "vites_tipi": "Düz" if variant["transmission"].casefold() == "manuel" else variant["transmission"],
            "yakit_tipi": "LPG & Benzin" if "lpg" in variant["fuelType"].casefold() else variant["fuelType"], "kilometre": 155000,
            "tramer": 0, "degisen": 0, "boyali": 0, "konum": "İstanbul",
        }
        return payload, combination

    def test_real_prediction_for_year_verified_catalog_combinations(self):
        for brand, series, label, year in (
            ("Volkswagen", "Passat", "1.6 TDi BlueMotion Comfortline", 2017),
            ("Renault", "Symbol", "1.5 dCi Joy", 2018),
        ):
            with self.subTest(vehicle=f"{brand} {series} {year}"):
                payload, combination = self.payload(brand, series, label, year)
                result = self.predictor.predict(payload)
                self.assertEqual(result["catalogCombinationId"], combination["id"])
                self.assertEqual(result["support"]["status"], combination["support"]["status"])
                self.assertGreater(result["prediction"], 0)
                self.assertGreaterEqual(result["range_high"], result["range_low"])
                self.assertIn("similar", result)

    def test_invalid_or_unknown_vehicle_never_falls_back(self):
        payload, _ = self.payload("Volkswagen", "Passat", "1.6 TDi BlueMotion Comfortline", 2017)
        invalid = dict(payload, vehicle={**payload["vehicle"], "modelYear": 2020})
        with self.assertRaisesRegex(ValueError, "modelYear"):
            self.predictor.predict(invalid)
        invalid = dict(payload, vehicle={**payload["vehicle"], "trimPackage": "1.4 Fire Lounge"})
        with self.assertRaisesRegex(ValueError, "trimPackage"):
            self.predictor.predict(invalid)
        invalid = dict(payload, vehicle={**payload["vehicle"], "catalogCombinationId": "veh_" + "0" * 24})
        with self.assertRaisesRegex(ValueError, "bulunamadı"):
            self.predictor.predict(invalid)

    def test_unverified_years_are_blocked_from_numeric_prediction(self):
        payload, _ = self.payload("Volkswagen", "Passat", "1.6 TDi BlueMotion Comfortline", 2017)
        variant = next(v for v in self.predictor.catalog["variants"] if v["id"] == "var_62a7b1f61f1201a6a062bc11")
        combination = next(c for c in self.predictor.catalog["combinations"] if c["variantId"] == variant["id"] and c["modelYear"] == 2016)
        invalid = dict(payload, vehicle={**payload["vehicle"], "catalogCombinationId": combination["id"], "modelYear": 2016,
            "bodyType": variant["bodyType"], "engineSize": variant["engineSize"], "enginePower": variant["enginePower"], "drivetrain": variant["drivetrain"]})
        with self.assertRaisesRegex(ValueError, "teknik özellik eşlemesi güvenli değil"):
            self.predictor.predict(invalid)

    def test_year_without_exact_rows_can_generalize_when_variant_features_are_consistent(self):
        payload, combination = self.payload("Opel", "Corsa", "1.2 Swing", 1998)
        self.assertEqual(combination["support"]["trainingRows"], 0)
        self.assertEqual(combination["support"]["modelFeatureMappingStatus"], "mapped")
        self.assertGreater(combination["modelFeatureMappingEvidence"]["trainingRowsInRange"], 0)
        result = self.predictor.predict(payload)
        self.assertEqual(result["catalogCombinationId"], combination["id"])
        self.assertGreater(result["prediction"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)

