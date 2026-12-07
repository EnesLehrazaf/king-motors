#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

readonly DB_CONTAINER="kingsauto-postgres"
readonly EXPECTED_CATALOG="v1-1a213ef2b1c32092"
readonly EXPECTED_MODEL_SHA="609071901fa4de13e55b53adac355f275dd865c544b37a067d674c996923702b"
readonly API_PORT=4000
readonly WEB_PORT=3000
readonly LOG_DIR="$ROOT_DIR/.kingmotors-service-restart-logs"
API_PID=""
WEB_PID=""
API_READY=false
WEB_READY=false
SUCCESS=false

fail() { printf 'DURDU: %s\n' "$1" >&2; exit 1; }

for binary in docker node npm npx lsof curl shasum; do command -v "$binary" >/dev/null 2>&1 || fail "Gerekli komut yok: $binary"; done
[[ -f .env ]] || fail '.env bulunamadı.'
[[ -x services/ml-api/.venv/bin/python ]] || fail 'Aktif ML artifact SHA doğrulanamadı; mevcut Python ortamı bulunamadı.'

port_listener() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | sort -u || true; }
process_info() {
  lsof -a -nP -p "$1" -R -FpcR 2>/dev/null | awk '/^R/ && !parent { parent=substr($0,2) } /^c/ && !command { command=substr($0,2) } END { if (command) printf "%s %s", command, parent }'
}
process_cwd() { lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1; }
SERVICE_TREE=()
collect_service_tree() {
  local listener="$1" current="$1" cwd info command parent depth
  SERVICE_TREE=()
  for ((depth=0; depth<24; depth++)); do
    [[ "$current" =~ ^[0-9]+$ ]] || break
    cwd="$(process_cwd "$current")"
    if [[ -z "$cwd" ]]; then [[ "$current" != "$listener" ]] || return 1; break; fi
    case "$cwd" in "$ROOT_DIR"|"$ROOT_DIR"/*) ;; *) break ;; esac
    info="$(process_info "$current")" || break
    read -r command parent <<< "$info"
    if [[ "$current" == "$listener" || "$command" == "node" ]]; then SERVICE_TREE+=("$current"); else break; fi
    [[ "$command" == "node" && "$parent" =~ ^[0-9]+$ && "$parent" != 1 ]] || break
    current="$parent"
  done
  [[ "${#SERVICE_TREE[@]}" -gt 0 ]]
}
check_port_ownership() {
  local port="$1" listeners listener
  listeners="$(port_listener "$port")"
  while IFS= read -r listener; do
    [[ -n "$listener" ]] || continue
    collect_service_tree "$listener" || fail "Port $port başka bir sürece ait veya Kings Motors süreç sahipliği doğrulanamadı; hiçbir süreç durdurulmadı."
  done <<< "$listeners"
}
stop_owned_listener() {
  local port="$1" service="$2" listeners listener i stable
  listeners="$(port_listener "$port")"
  while IFS= read -r listener; do
    [[ -n "$listener" ]] || continue
    collect_service_tree "$listener" || fail "$service port $port için sahiplik yeniden doğrulanamadı; işlem durduruldu."
    for ((i=${#SERVICE_TREE[@]}-1; i>=0; i--)); do kill -TERM "${SERVICE_TREE[$i]}" 2>/dev/null || true; done
  done <<< "$listeners"
  stable=0
  for ((i=1; i<=15; i++)); do
    if [[ -z "$(port_listener "$port")" ]]; then stable=$((stable+1)); [[ "$stable" -ge 2 ]] && return 0; else stable=0; fi
    sleep 1
  done
  fail "$service port $port kontrollü biçimde kapanmadı; zorla sonlandırma yapılmadı."
}
cleanup_new_services() {
  [[ "$SUCCESS" == true ]] && return 0
  [[ -n "$WEB_PID" && "$WEB_READY" != true ]] && stop_owned_listener "$WEB_PORT" 'Başlatılamayan King Motors web' || true
  [[ -n "$API_PID" && "$API_READY" != true ]] && stop_owned_listener "$API_PORT" 'Başlatılamayan King Motors API' || true
  printf 'GÜVENLİ GERİ DÖNÜŞ: Migration additive olarak kalır; katalog/model/müşteri satırları geri alınmaz. Sağlıklı başlatılmış servis açık bırakılır; başarısız servis logu: %s\n' "$LOG_DIR"
}
trap cleanup_new_services EXIT INT TERM

db_snapshot() {
  local check_pending="$1"
  CHECK_EXPECTED_PENDING="$check_pending" node --input-type=module - <<'NODE'
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
try { process.loadEnvFile('.env'); } catch {}
const expectedMigrations = ['20261203120000_application_manual_catalog_review', '20261203160000_catalog_package_proposals'];
const expectedCatalog = 'v1-1a213ef2b1c32092';
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== '5433' || url.pathname !== '/kingsauto') process.exit(21);
const prisma = new PrismaClient();
try {
  const migrations = fs.readdirSync('prisma/migrations', { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const rows = await prisma.$queryRaw`SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations"`;
  const failed = rows.some((row) => !row.finished_at && !row.rolled_back_at);
  if (failed) process.exit(22);
  const applied = rows.filter((row) => row.finished_at && !row.rolled_back_at);
  for (const row of applied) {
    const path = `prisma/migrations/${row.migration_name}/migration.sql`;
    if (!fs.existsSync(path) || createHash('sha256').update(fs.readFileSync(path)).digest('hex') !== row.checksum) process.exit(23);
  }
  const appliedNames = new Set(applied.map((row) => row.migration_name));
  const pending = migrations.filter((name) => !appliedNames.has(name));
  if (process.env.CHECK_EXPECTED_PENDING === '1' && JSON.stringify(pending) !== JSON.stringify(expectedMigrations)) process.exit(24);
  const [{ applications, valuations, missingValuations }] = await prisma.$queryRaw`SELECT
    (SELECT COUNT(*) FROM "CustomerApplication")::int AS applications,
    (SELECT COUNT(*) FROM "ValuationResult")::int AS valuations,
    (SELECT COUNT(*) FROM "CustomerApplication" a LEFT JOIN "ValuationResult" v ON v."applicationId" = a."id" WHERE v."id" IS NULL)::int AS "missingValuations"`;
  const pointer = await prisma.catalogActivePointer.findUnique({ where: { id: 'active' }, select: { revision: true } });
  if (Number(applications) !== 8 || Number(valuations) !== 8 || Number(missingValuations) !== 0 || pointer?.revision !== expectedCatalog) process.exit(25);
  process.stdout.write(JSON.stringify({ applications: Number(applications), valuations: Number(valuations), missingValuations: Number(missingValuations), revision: pointer.revision }));
} catch { process.exitCode = 26; }
finally { await prisma.$disconnect(); }
NODE
}

active_model_sha() {
  PYTHONPATH="$ROOT_DIR/services/ml-api/src" "$ROOT_DIR/services/ml-api/.venv/bin/python" - <<'PY'
from pathlib import Path
from governance.data_quality import sha256_file
from governance.model_registry import resolve_active_artifact_dir
root = Path("services/ml-api/models")
print(sha256_file(resolve_active_artifact_dir(root) / "price_model.joblib"))
PY
}

printf 'KING MOTORS güvenli migration işlemi başlıyor.\n'
[[ "$(docker inspect -f '{{.Config.Image}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$DB_CONTAINER" 2>/dev/null || true)" == 'postgres:16-alpine|running|healthy' ]] || fail 'kingsauto-postgres beklenen sağlıklı KING MOTORS konteyneri değil.'
docker port "$DB_CONTAINER" 5432/tcp 2>/dev/null | grep -Fxq '127.0.0.1:5433' || fail 'PostgreSQL 127.0.0.1:5433 eşlemesi doğrulanamadı.'
BEFORE="$(db_snapshot 1)" || fail 'Canlı DB ön kontrolü başarısız: migration durumu, 8 kayıt veya eski aktif katalog beklenen durumda değil.'
MODEL_BEFORE="$(active_model_sha)" || fail 'Aktif ML modeli SHA-256 olarak çözümlenemedi.'
[[ "$MODEL_BEFORE" == "$EXPECTED_MODEL_SHA" ]] || fail 'Aktif ML model SHA-256 beklenen kayıtla eşleşmiyor; işlem durduruldu.'

# Yalnızca doğrulanan kingsauto-postgres konteynerinden yedek al.
BACKUP_DIR="$ROOT_DIR/.kingmotors-private-backups"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
BACKUP_FILE="$BACKUP_DIR/kingsauto-$(date +%Y%m%d-%H%M%S).dump"
docker exec "$DB_CONTAINER" pg_dump -U kingsauto -d kingsauto -Fc > "$BACKUP_FILE" || fail 'Canlı veritabanı yedeği alınamadı; migration uygulanmadı.'
chmod 600 "$BACKUP_FILE"
[[ -s "$BACKUP_FILE" ]] || fail 'Veritabanı yedeği boş; migration uygulanmadı.'
docker exec -i "$DB_CONTAINER" pg_restore --list < "$BACKUP_FILE" >/dev/null 2>&1 || fail 'Yedek arşivi doğrulanamadı; migration uygulanmadı.'
printf 'Yedek doğrulandı: %s\n' "$BACKUP_FILE"

npx prisma generate || fail 'Prisma Client üretilemedi; migration uygulanmadı.'
npx prisma migrate deploy || fail 'Migration başarısız; servis yeniden başlatılmadı.'
AFTER_MIGRATION="$(db_snapshot 0)" || fail 'Migration sonrası DB kontrolü başarısız; servisler yeniden başlatılmadı.'
[[ "$AFTER_MIGRATION" == "$BEFORE" ]] || fail 'Müşteri kayıt sayısı veya aktif katalog değişti; servisler yeniden başlatılmadı.'
MODEL_AFTER_MIGRATION="$(active_model_sha)" || fail 'Migration sonrası aktif ML modeli doğrulanamadı.'
[[ "$MODEL_AFTER_MIGRATION" == "$MODEL_BEFORE" ]] || fail 'Aktif ML model SHA-256 değişti; servisler yeniden başlatılmadı.'

# İki portu da önce doğrula; başka projeye ait listener varsa hiçbirini durdurma.
check_port_ownership "$API_PORT"
check_port_ownership "$WEB_PORT"
mkdir -p "$LOG_DIR"
chmod 700 "$LOG_DIR"
stop_owned_listener "$API_PORT" 'NestJS API'

nohup npm run dev:api >> "$LOG_DIR/api.log" 2>&1 < /dev/null & API_PID=$!
api_ready=false
for ((attempt=1; attempt<=60; attempt++)); do
  kill -0 "$API_PID" 2>/dev/null || break
  response="$(curl --silent --max-time 2 http://127.0.0.1:4000/api/health 2>/dev/null || true)"
  if node -e 'try { const h=JSON.parse(process.argv[1]); process.exit(h.ok && h.database === "ready" && h.catalog === "ready" && h.catalogRevision === "v1-1a213ef2b1c32092" ? 0 : 1); } catch { process.exit(1); }' "$response"; then api_ready=true; break; fi
  sleep 1
done
[[ "$api_ready" == true ]] || fail "Yeni API sağlık kontrolünden geçmedi; eski web açık bırakıldı. Güvenli log: $LOG_DIR/api.log"
API_READY=true

stop_owned_listener "$WEB_PORT" 'Next.js web'
nohup env WATCHPACK_POLLING=true npm run dev:web >> "$LOG_DIR/web.log" 2>&1 < /dev/null & WEB_PID=$!
web_ready=false
for ((attempt=1; attempt<=60; attempt++)); do
  kill -0 "$WEB_PID" 2>/dev/null || break
  code="$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 2 http://127.0.0.1:3000/arac-degerleme 2>/dev/null || true)"
  if [[ "$code" == '200' ]]; then web_ready=true; break; fi
  sleep 1
done
[[ "$web_ready" == true ]] || fail "Yeni web sağlık kontrolünden geçmedi; güvenli log: $LOG_DIR/web.log"
WEB_READY=true

FINAL_SNAPSHOT="$(db_snapshot 0)" || fail 'Servis açılışı sonrası DB koruma kontrolü başarısız.'
[[ "$FINAL_SNAPSHOT" == "$BEFORE" ]] || fail 'Servis açılışı sonrası müşteri kayıtları veya aktif katalog beklenmedik biçimde değişti.'
MODEL_FINAL="$(active_model_sha)" || fail 'Servis açılışı sonrası aktif ML modeli doğrulanamadı.'
[[ "$MODEL_FINAL" == "$EXPECTED_MODEL_SHA" ]] || fail 'Aktif ML model SHA-256 değişti.'

SUCCESS=true
printf 'PASS: yedek alındı ve doğrulandı; yalnız bekleyen toplu paket migration uygulandı; API/web sağlıklı.\n'
printf 'Korunan durum: %s\n' "$FINAL_SNAPSHOT"
printf 'ML SHA-256: %s\n' "$MODEL_FINAL"
printf 'Katalog paketi yayınlanmadı. Geri alma yedeği: %s\n' "$BACKUP_FILE"
