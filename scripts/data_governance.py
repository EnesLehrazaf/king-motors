#!/usr/bin/env python3
"""Audit, import, and version King Auto valuation data without training a model."""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
import sys
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ML_ROOT = ROOT / "services" / "ml-api"
sys.path.insert(0, str(ML_ROOT / "src"))

from governance.data_quality import audit_legacy_artifacts, write_json_atomic  # noqa: E402
from governance.market_data import export_training_view, import_market_data, review_market_record  # noqa: E402
from governance.model_registry import (  # noqa: E402
    activate_version,
    approve_candidate,
    create_rollback_signature,
    create_approval_signature,
    register_artifacts,
    rollback_active,
)


@contextmanager
def exclusive_import_lock(store_root: Path):
    store_root.mkdir(parents=True, exist_ok=True)
    with (store_root / ".import.lock").open("a+") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def markdown_report(report: dict) -> str:
    dataset = report["dataset"]
    quality = report["quality"]
    lineage = report["lineage"]
    missing = ", ".join(lineage["missing_fields"])
    metrics = report["training_and_metrics"]["reported_metrics"]["reported"]
    split = report["training_and_metrics"]["reconstructed_random_row_split"]
    metric_rows = "\n".join(f"| {key} | {value} |" for key, value in metrics.items())
    artifact_rows = "\n".join(
        f"| `{item['path']}` | {item['bytes']:,} | `{item['sha256']}` |"
        for item in report["inventory"]
    )
    code_rows = "\n".join(
        f"| `{item['path']}` | {item['bytes']:,} | `{item['sha256']}` |"
        for item in report["processing_code_inventory"]
    )
    return f"""# King Auto — Faz 2 veri kalitesi başlangıç denetimi

Denetim zamanı: `{report['audit_created_at']}`. Denetim salt okunur yapıldı; eğitim çalıştırılmadı ve mevcut model dosyaları değiştirilmedi.

## Envanter

| Dosya | Bayt | SHA-256 |
|---|---:|---|
{artifact_rows}

### Data-processing code

| File | Bayt | SHA-256 |
|---|---:|---|
{code_rows}

CSV kaynağı metadata'da `{dataset['metadata_dataset_name']}` olarak yazıyor; dosya mevcut: **{dataset['source_file_present']}** (`{dataset['source_file_path']}`). Bulunabilen işlenmiş kayıt dosyası `{dataset['processed_listing_rows']:,}` satır içeriyor.

## Kayıt sayısı ve aykırı değerler

- Metadata `n_train_rows`: **{dataset['metadata_n_train_rows']:,}**
- Mevcut `outlier_mask` kuralıyla dışlanan: **{dataset['outlier_rows_excluded_by_current_train_rule']:,}**
- Yeniden hesaplanan nihai model uyum satırı: **{dataset['reconstructed_final_fit_rows']:,}**
- Metadata ile nihai uyum satırı arasındaki fark: **{dataset['metadata_count_difference']:,}**
- Kaydedilmiş 11 sütunlu izdüşümde birebir mükerrer görünen satır: **{dataset['exact_duplicate_rows_in_saved_11_column_projection']}**. Kaynak CSV bulunmadığından bu sayının ham CSV'deki mükerrerlik anlamı doğrulanamıyor.
- 80/20 rastgele satır bölmesinde aynı marka/seri/paket/vites/yıl grubundan **{split['groups_in_both_train_and_test']:,}** grup train ve testte yer alıyor. Testteki **{split['test_rows_in_groups_also_present_in_train']:,}/{split['test_rows']:,}** kayıt bu ortak gruplardan geliyor. Girdi ve hedefi aynı olan **{split['identical_11_column_row_groups_crossing_split']}** grup (**{split['rows_in_identical_groups_crossing_split']} satır**) da bölmeler arasında görülüyor. İlan kimliği bulunmadığından bunların aynı gerçek ilan olup olmadığı belirlenemiyor; bu metrikler yeni segmentlere genellemeyi kanıtlamaz.

Farkın nedeni: kayıtlı metadata sayısı işlenmiş pickle'daki satır sayısıyla eşleşiyor; nihai uyum satırı eğitim kodundaki `outlier_mask` sonrasındaki `final.fit(X[keep_all], y[keep_all])` satırından yeniden hesaplanıyor. **1.140** fark filtrelenen satır sayısıyla aynıdır. Yeni eğitim kodu metadata'da veri satırı ve model-fit satırını ayrı alanlarda yazacak.

## Veri kalitesi ve kaynak sınırları

- İşlenmiş kayıtların sütunları: `{', '.join(quality['columns'])}`
- Eksik değer: `{json.dumps(quality['missing_values'], ensure_ascii=False)}`
- Tespit edilen sınır ihlalleri: `{json.dumps(quality['invalid_value_counts'], ensure_ascii=False)}`
- Kaynak, ilan kimliği, ilan tarihi, toplama/güncelleme tarihi, kanonik kombinasyon kimliği, donanım ve fiyat geçmişi alanları bulunmuyor: `{missing}`.
- Mevcut `fiyat` alanının ilan fiyatı mı gerçekleşmiş satış fiyatı mı olduğu, kaynaktan tarih bilgisi ve para tutarlarının hangi dönemi temsil ettiği doğrulanamıyor.

## Metrikler ve sızıntı değerlendirmesi

| Metadata metriği | Bildirilen değer |
|---|---:|
{metric_rows}

Bu metrikler metadata'dan raporlanmıştır; **bağımsız olarak doğrulanmış değildir**. Eğitim kodu rastgele satır bölmesi kullanıyor. Ara model ve bölme indeksleri saklanmadı; final model tüm korunan satırlara yeniden fit edildiğinden final dosyayla aynı holdout metriklerini yeniden hesaplamak veri sızıntısı olur. Tarihe dayalı performans ölçümü yapılamıyor.

## Hazırlanan kontroller

- CSV/JSON importu kaynak + ilan kimliğini, tarihleri, kanonik araç kimliğini ve fiyat/km sınırlarını denetler; hatalı satırları nedenleriyle raporlar.
- Her import değişmez bir veri sürümüne, manifest'e ve SHA-256'a yazılır; önceki sürümler tutulur. Aynı ilan güncellemesinde fiyat geçmişi korunur.
- Eğitim adayı model sürüm dizinine kaydedilir; etkin modele geçiş ayrıca ve açıkça seçilir. Eski model ve metadata silinmez.
- Zamansal holdout, aynı kaynak/ilan kimliğinin iki bölüme düşmesini reddeder; segment metrikleri örnek sayısını da raporlar.
- Katalog destek adedi ile istatistiksel güven ayrı tutulur. Bu veriyle istatistiksel güven **doğrulanmadı**; güven yüzdesi üretilmedi.
"""


def audit_command(args: argparse.Namespace) -> None:
    report = audit_legacy_artifacts(ML_ROOT / "models", ML_ROOT / "src" / "train.py")
    output = Path(args.output) if args.output else ROOT / "reports" / "faz2-data-quality-audit.json"
    write_json_atomic(output, report)
    md_path = output.with_suffix(".md")
    md_path.parent.mkdir(parents=True, exist_ok=True)
    md_path.write_text(markdown_report(report), encoding="utf-8")
    print(json.dumps({"json_report": str(output), "markdown_report": str(md_path), "dataset": report["dataset"], "lineage": report["lineage"]}, ensure_ascii=False, indent=2))


def register_current_command(_: argparse.Namespace) -> None:
    report = audit_legacy_artifacts(ML_ROOT / "models", ML_ROOT / "src" / "train.py")
    manifest = register_artifacts(
        ML_ROOT / "models" / "price_model.joblib",
        ML_ROOT / "models" / "metadata.json",
        ML_ROOT / "models" / "listings.pkl",
        ML_ROOT / "models",
        raw_dataset_path=ML_ROOT / "data" / "cars1.csv",
        fit_rows=report["dataset"]["reconstructed_final_fit_rows"],
        reported_metrics_status="reported_not_independently_reproducible",
        activate=False,
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


def import_command(args: argparse.Namespace) -> None:
    store_root = ML_ROOT / "data" / "governance"
    with exclusive_import_lock(store_root):
        report = import_market_data(
            Path(args.input),
            ML_ROOT / "models" / "canonical-vehicle-catalog.json",
            store_root,
        )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if report["rejected_records"]:
        raise SystemExit(2)


def review_command(args: argparse.Namespace) -> None:
    decision = review_market_record(
        ML_ROOT / "data" / "governance", args.dataset_version, args.source,
        args.listing_id, args.reviewer, args.evidence,
    )
    print(json.dumps(decision, ensure_ascii=False, indent=2))


def export_command(args: argparse.Namespace) -> None:
    report = export_training_view(
        ML_ROOT / "data" / "governance", args.dataset_version,
        ML_ROOT / "models" / "canonical-vehicle-catalog.json", args.target_price, Path(args.output),
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))


def approve_model_command(args: argparse.Namespace) -> None:
    approval = approve_candidate(
        ML_ROOT / "models", args.model_version,
        approver_id=args.approver,
        approval_reference=args.approval_reference,
        approval_signature=args.signature,
    )
    print(json.dumps(approval, ensure_ascii=False, indent=2))


def sign_model_approval_command(args: argparse.Namespace) -> None:
    evaluation_path = ML_ROOT / "models" / "evaluations" / f"{args.model_version}.json"
    if not evaluation_path.is_file():
        raise FileNotFoundError("Candidate has no independent evaluation report")
    evaluation = json.loads(evaluation_path.read_text(encoding="utf-8"))
    if evaluation.get("status") != "passed":
        raise ValueError("Only a passed candidate can be approved")
    signature = create_approval_signature(
        args.model_version,
        hashlib.sha256(evaluation_path.read_bytes()).hexdigest(),
        args.approver,
        args.approval_reference,
        secret=os.environ.get("MODEL_APPROVAL_SECRET", ""),
    )
    print(signature)


def rollback_model_command(args: argparse.Namespace) -> None:
    previous = rollback_active(
        ML_ROOT / "models", approver_id=args.approver,
        approval_reference=args.approval_reference, approval_signature=args.signature,
    )
    print(json.dumps({"rolled_back_to": previous}, ensure_ascii=False, indent=2))


def sign_model_rollback_command(args: argparse.Namespace) -> None:
    active = ML_ROOT / "models" / "active.json"
    previous = ML_ROOT / "models" / "previous.json"
    if not active.is_file() or not previous.is_file():
        raise FileNotFoundError("No active/previous model pointer exists")
    signature = create_rollback_signature(
        hashlib.sha256(active.read_bytes()).hexdigest(),
        hashlib.sha256(previous.read_bytes()).hexdigest(),
        args.approver,
        args.approval_reference,
        secret=os.environ.get("MODEL_APPROVAL_SECRET", ""),
    )
    print(signature)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    audit = commands.add_parser("audit", help="Read-only audit existing model/data artifacts")
    audit.add_argument("--output")
    audit.set_defaults(func=audit_command)
    importer = commands.add_parser("import", help="Validate and version an external CSV/JSON snapshot")
    importer.add_argument("input")
    importer.set_defaults(func=import_command)
    reviewer = commands.add_parser("review", help="Record a human provenance decision for one imported listing")
    reviewer.add_argument("dataset_version")
    reviewer.add_argument("--source", required=True)
    reviewer.add_argument("--listing-id", required=True)
    reviewer.add_argument("--reviewer", required=True)
    reviewer.add_argument("--evidence", required=True, help="Source URL or internal evidence reference; never inferred")
    reviewer.set_defaults(func=review_command)
    exporter = commands.add_parser("export-training-view", help="Export source-reviewed rows to a new immutable CSV")
    exporter.add_argument("dataset_version")
    exporter.add_argument("--target-price", choices=("asking", "sale"), required=True)
    exporter.add_argument("--output", required=True)
    exporter.set_defaults(func=export_command)
    register = commands.add_parser("register-current-model", help="Archive active legacy model artifacts by SHA-256 without activation")
    register.set_defaults(func=register_current_command)
    approve = commands.add_parser("approve-model", help="Record a signed manager decision for a passed candidate")
    approve.add_argument("model_version")
    approve.add_argument("--approver", required=True)
    approve.add_argument("--approval-reference", required=True)
    approve.add_argument("--signature", required=True, help="HMAC-SHA256 approval from the authorized manager workflow")
    approve.set_defaults(func=approve_model_command)
    signer = commands.add_parser("sign-model-approval", help="Sign a passed candidate using the protected manager key")
    signer.add_argument("model_version")
    signer.add_argument("--approver", required=True)
    signer.add_argument("--approval-reference", required=True)
    signer.set_defaults(func=sign_model_approval_command)
    activate = commands.add_parser("activate-model", help="Promote a passed and manager-approved compatible version")
    activate.add_argument("model_version")
    activate.add_argument("--approval-reference", required=True)
    activate.set_defaults(func=lambda args: activate_version(ML_ROOT / "models", args.model_version, approval_reference=args.approval_reference))
    rollback = commands.add_parser("rollback-model", help="Restore the previously active model after explicit approval")
    rollback.add_argument("--approver", required=True)
    rollback.add_argument("--approval-reference", required=True)
    rollback.add_argument("--signature", required=True)
    rollback.set_defaults(func=rollback_model_command)
    sign_rollback = commands.add_parser("sign-model-rollback", help="Sign a rollback decision using the protected manager key")
    sign_rollback.add_argument("--approver", required=True)
    sign_rollback.add_argument("--approval-reference", required=True)
    sign_rollback.set_defaults(func=sign_model_rollback_command)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
