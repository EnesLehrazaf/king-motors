"""Zaman ayrımlı eğitim adayı üretir; modelleri sürümlendirip mevcut modeli korur.

Girdi CSV'si açık kaynak/ilan kimliği ve listing_date içermelidir. Fiyat hedefi CLI'da açıkça seçilir.
"""
import argparse
import hashlib
import json
import sys
import tempfile
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OrdinalEncoder, TargetEncoder

sys.path.insert(0, str(Path(__file__).resolve().parent))
from features import CAT_NATIVE, CAT_TARGET, NUMERIC, build_features, clean_raw  # noqa: E402
from governance.evaluation import (  # noqa: E402
    interval_from_residuals,
    prediction_metrics,
    segment_metrics,
    temporal_train_validation_test,
)
from governance.model_registry import record_candidate_evaluation, register_artifacts  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "cars1.csv"
MODELS = ROOT / "models"

# Geçerli kabul edilen aralıklar (dışındakiler veri giriş hatası sayılır)
KM_MAX = 1_000_000
PRICE_MIN = 50_000

PARAMS = dict(
    # absolute_error: log(fiyat)'ın medyanını hedefler; aşırı ucuz/pahalı ilanlara karşı dayanıklı
    loss="absolute_error",
    learning_rate=0.05,
    max_iter=3000,
    max_leaf_nodes=63,
    min_samples_leaf=20,
    l2_regularization=1.0,
    max_bins=255,
    early_stopping=True,
    validation_fraction=0.1,
    n_iter_no_change=50,
    random_state=42,
)


def make_pipeline() -> Pipeline:
    pre = ColumnTransformer(
        [
            ("ord", OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1,
                                   encoded_missing_value=-1), CAT_NATIVE),
            ("te", TargetEncoder(target_type="continuous", random_state=42), CAT_TARGET),
            ("num", "passthrough", NUMERIC),
        ],
        verbose_feature_names_out=False,
    )
    cols = CAT_NATIVE + CAT_TARGET + NUMERIC
    cat_mask = [c in CAT_NATIVE for c in cols]
    # Şehir, diğer özelliklerle etkileşime girmeyen sabit bir yüzde etkisi olarak öğrenilir
    solo = [cols.index("konum")]
    interaction_cst = [[i for i in range(len(cols)) if i not in solo]] + [[i] for i in solo]
    model = HistGradientBoostingRegressor(categorical_features=cat_mask,
                                          interaction_cst=interaction_cst, **PARAMS)
    return Pipeline([("pre", pre), ("model", model)])


def outlier_mask(df: pd.DataFrame, threshold: float = 0.35, min_group: int = 5) -> np.ndarray:
    """Aynı paket + vites + yıl grubunda, grup medyanından log ölçeğinde `threshold`'dan
    fazla sapan ilanları işaretler. Sadece eğitimden çıkarılır."""
    g = (df["marka"] + "|" + df["seri"] + "|" + df["model"] + "|" + df["vites_tipi"] + "|"
         + df["yil"].astype(str)).values
    lp = pd.Series(np.log(df["fiyat"].values))
    med = lp.groupby(g).transform("median")
    n = lp.groupby(g).transform("size")
    return ((n >= min_group) & ((lp - med).abs() > threshold)).values


def evaluate(y_true, y_pred) -> dict:
    return prediction_metrics(y_true, y_pred)


def _mode(s: pd.Series):
    s = s.dropna()
    return None if s.empty else s.mode().iloc[0]


def build_catalog(df: pd.DataFrame) -> dict:
    """Arayüz için marka -> seri -> model(paket) kataloğu.
    Her paket için yıl aralığı ve vites/yakıt seçeneklerine göre tipik teknik özellikler."""
    catalog = {}
    for (b, s, m), g in df.groupby(["marka", "seri", "model"]):
        options = []
        for (v, y), h in g.groupby(["vites_tipi", "yakit_tipi"]):
            hp, cc = _mode(h["motor_gucu"]), _mode(h["motor_hacmi"])
            options.append({
                "vites_tipi": v, "yakit_tipi": y, "count": int(len(h)),
                "kasa_tipi": _mode(h["kasa_tipi"]), "cekis": _mode(h["cekis"]),
                "motor_hacmi": None if cc is None else int(cc),
                "motor_gucu": None if hp is None else int(hp),
            })
        options.sort(key=lambda o: -o["count"])
        catalog.setdefault(b, {}).setdefault(s, {})[m] = {
            "year_min": int(g["yil"].min()), "year_max": int(g["yil"].max()),
            "count": int(len(g)), "options": options,
        }
    return catalog


def main(dataset_path: Path, target_price: str):
    from governance.training_pipeline import run_candidate_training
    return run_candidate_training(dataset_path, target_price)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Eğitim adayı üretir; provenance, anonim araç kimliği ve bağımsız zamansal test zorunludur.")
    parser.add_argument("--dataset", type=Path, default=DATA)
    parser.add_argument("--target-price", choices=["asking", "sale"], required=True)
    options = parser.parse_args()
    main(options.dataset, options.target_price)
