"""Özellik mühendisliği: eğitimde ve tahminde aynı dönüşümler kullanılır.

Veri seti: data/cars1.csv
"""
import numpy as np
import pandas as pd

REFERENCE_YEAR = 2026  # veri setindeki en yeni model yılı

# Kullanıcının girdiği / katalogdan gelen ham alanlar
RAW_CAT = ["marka", "seri", "model", "vites_tipi", "yakit_tipi", "kasa_tipi", "cekis", "konum"]
RAW_NUM = ["yil", "kilometre", "motor_hacmi", "motor_gucu", "tramer", "degisen", "boyali"]

CAT_NATIVE = ["marka", "vites_tipi", "yakit_tipi", "kasa_tipi", "cekis", "konum"]  # HGB yerel kategorik (<255)
CAT_TARGET = ["ms", "msm", "msmy"]  # çok sınıflı -> target encoding
NUMERIC = ["yil", "kilometre", "age", "km_per_year", "log_km", "motor_hacmi", "motor_gucu",
           "log_tramer", "tramer_var", "degisen", "boyali", "hasar_skoru"]
FEATURES = CAT_NATIVE + CAT_TARGET + NUMERIC


def clean_raw(df: pd.DataFrame) -> pd.DataFrame:
    """Metin alanlarındaki boşlukları temizler, '-' değerlerini 'Bilinmiyor' yapar,
    imkânsız tramer değerlerini eksik (NaN) kabul eder. Satır silmez."""
    out = df.copy()
    out.columns = out.columns.str.strip()
    for c in RAW_CAT:
        out[c] = out[c].astype(str).str.strip().replace({"-": "Bilinmiyor", "": "Bilinmiyor", "nan": "Bilinmiyor"})
    for c in RAW_NUM:
        out[c] = pd.to_numeric(out[c], errors="coerce")
    out.loc[out["tramer"] > 2_000_000, "tramer"] = np.nan
    return out


def build_features(df: pd.DataFrame) -> pd.DataFrame:
    out = pd.DataFrame(index=df.index)
    out["marka"] = df["marka"]
    out["ms"] = df["marka"] + "|" + df["seri"]
    out["msm"] = out["ms"] + "|" + df["model"]
    out["msmy"] = out["msm"] + "|" + df["yil"].astype(int).astype(str)
    for c in ["vites_tipi", "yakit_tipi", "kasa_tipi", "cekis", "konum"]:
        out[c] = df[c]
    out["yil"] = df["yil"].astype(int)
    out["kilometre"] = df["kilometre"].astype(float)
    out["age"] = (REFERENCE_YEAR - out["yil"]).clip(lower=0)
    out["km_per_year"] = out["kilometre"] / (out["age"] + 1)
    out["log_km"] = np.log1p(out["kilometre"])
    out["motor_hacmi"] = df["motor_hacmi"].astype(float)
    out["motor_gucu"] = df["motor_gucu"].astype(float)
    out["log_tramer"] = np.log1p(df["tramer"].astype(float))
    out["tramer_var"] = (df["tramer"].astype(float) > 0).astype(float)
    out["degisen"] = df["degisen"].astype(float)
    out["boyali"] = df["boyali"].astype(float)
    out["hasar_skoru"] = out["degisen"] * 2 + out["boyali"]
    return out[FEATURES]
