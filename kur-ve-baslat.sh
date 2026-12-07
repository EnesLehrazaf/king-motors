#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

DB_PORT=5433
ML_PORT=8000
API_PORT=4000
WEB_PORT=3000
PIDS=()
SERVICE_TREE=()
ML_STARTED=false
API_STARTED=false
WEB_STARTED=false

fail() { printf '❌ HATA: %s\n' "$*" >&2; exit 1; }

port_listener() {
  lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | sort -u || true
}

process_info() {
  local output
  output="$(lsof -a -nP -p "$1" -R -FpcR 2>/dev/null | awk '/^R/ && !parent { parent=substr($0,2) } /^c/ && !command { command=substr($0,2) } END { if (command) printf "%s %s", command, parent }')"
  [[ -n "$output" ]] || return 1
  printf '%s\n' "$output"
}

process_cwd() {
  lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1
}

collect_service_tree() {
  local listener="$1" current="$1" cwd info command parent depth
  SERVICE_TREE=()
  for ((depth=0; depth<24; depth++)); do
    [[ "$current" =~ ^[0-9]+$ ]] || break
    cwd="$(process_cwd "$current")"
    if [[ -z "$cwd" ]]; then
      [[ "$current" != "$listener" ]] || return 1
      break
    fi
    case "$cwd" in
      "$ROOT_DIR"|"$ROOT_DIR"/*) ;;
      *) break ;;
    esac
    info="$(process_info "$current")" || break
    read -r command parent <<< "$info"
    if [[ "$current" == "$listener" || "$command" == "node" ]]; then
      SERVICE_TREE+=("$current")
    else
      break
    fi
    [[ "$command" == "node" && "$parent" =~ ^[0-9]+$ && "$parent" != 1 ]] || break
    current="$parent"
  done
  [[ "${#SERVICE_TREE[@]}" -gt 0 ]]
}

listener_started_by() {
  local port="$1" starter="$2" listeners listener current info command parent depth
  listeners="$(port_listener "$port")"
  [[ -n "$listeners" ]] || return 1
  while IFS= read -r listener; do
    [[ -n "$listener" ]] || continue
    current="$listener"
    for ((depth=0; depth<32; depth++)); do
      [[ "$current" == "$starter" ]] && return 0
      info="$(process_info "$current")" || break
      read -r command parent <<< "$info"
      [[ "$parent" =~ ^[0-9]+$ && "$parent" != 1 ]] || break
      current="$parent"
    done
  done <<< "$listeners"
  return 1
}

stop_owned_listener() {
  local port="$1" service="$2" listeners listener i attempt stable
  for ((attempt=1; attempt<=3; attempt++)); do
    listeners="$(port_listener "$port")"
    if [[ -z "$listeners" ]]; then
      sleep 1
      [[ -z "$(port_listener "$port")" ]] && return 0
      continue
    fi
    while IFS= read -r listener; do
      [[ -n "$listener" ]] || continue
      if ! collect_service_tree "$listener"; then
        printf '❌ %s port %s listener PID %s sahipliği doğrulanamadı; başka sürece dokunmadım.\n' "$service" "$port" "$listener" >&2
        return 1
      fi
      printf '→ Kings Auto %s süreç ağacı durduruluyor (port %s, listener %s)...\n' "$service" "$port" "$listener"
      # Önce Nest/Next watcher ve npm başlatıcılarını, sonra listener çocuklarını durdur.
      for ((i=${#SERVICE_TREE[@]}-1; i>=0; i--)); do
        kill -TERM "${SERVICE_TREE[$i]}" 2>/dev/null || true
      done
    done <<< "$listeners"
    stable=0
    for ((i=1; i<=12; i++)); do
      if [[ -z "$(port_listener "$port")" ]]; then
        stable=$((stable + 1))
        [[ "$stable" -ge 2 ]] && return 0
      else
        stable=0
      fi
      sleep 1
    done
  done
  printf '❌ %s portu %s serbest kalmadı; zorla sonlandırmadım.\n' "$service" "$port" >&2
  return 1
}

wait_http_from_pid() {
  local port="$1" starter="$2" url="$3" label="$4" attempts="${5:-45}" code
  for ((i=1; i<=attempts; i++)); do
    if listener_started_by "$port" "$starter"; then
      code="$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 2 "$url" 2>/dev/null || true)"
      if [[ "$code" =~ ^2[0-9][0-9]$ ]]; then
        printf '✅ %s yeni başlatılan süreçten hazır (%s)\n' "$label" "$url"
        return 0
      fi
    fi
    sleep 1
  done
  fail "$label sağlık kontrolünden geçmedi: $url"
}

cleanup() {
  local pid
  trap - EXIT INT TERM
  [[ "$WEB_STARTED" == true ]] && stop_owned_listener "$WEB_PORT" 'Next.js' || true
  [[ "$API_STARTED" == true ]] && stop_owned_listener "$API_PORT" 'NestJS API' || true
  [[ "$ML_STARTED" == true ]] && stop_owned_listener "$ML_PORT" 'ML API' || true
  if ((${#PIDS[@]})); then
    for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
    for pid in "${PIDS[@]}"; do wait "$pid" 2>/dev/null || true; done
  fi
  PIDS=()
}

on_signal() {
  local signal="$1"
  cleanup
  if [[ "$signal" == INT ]]; then exit 130; else exit 143; fi
}
trap cleanup EXIT
trap 'on_signal INT' INT
trap 'on_signal TERM' TERM

printf '🚗 Kings Auto yerel servis başlatıcısı\n'

command -v node >/dev/null 2>&1 || fail 'Node.js bulunamadı.'
command -v npm >/dev/null 2>&1 || fail 'npm bulunamadı.'
command -v python3 >/dev/null 2>&1 || fail 'Python 3 bulunamadı.'
command -v docker >/dev/null 2>&1 || fail 'Docker CLI bulunamadı; PostgreSQL hazır olma durumu doğrulanamıyor.'
command -v curl >/dev/null 2>&1 || fail 'curl bulunamadı; servis sağlık kontrolleri yapılamıyor.'
command -v lsof >/dev/null 2>&1 || fail 'lsof bulunamadı; port çakışmaları güvenle kontrol edilemiyor.'

node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if (major < 20) { console.error(`Node.js 20+ gerekli (bulunan ${process.version}).`); process.exit(1); }' || exit 1
python3 -c 'import sys; sys.version_info >= (3, 11) or sys.exit("Python 3.11+ gerekli; bulunan " + sys.version.split()[0])' || exit 1

[[ -f .env ]] || fail '.env bulunamadı. Önce .env.example dosyasını .env olarak yapılandırın.'
node - <<'NODE'
const fs = require('fs');
const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(line => line && !line.trim().startsWith('#')).map(line => {
  const at = line.indexOf('='); return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 1)];
}));
if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
  console.error('SESSION_SECRET .env dosyasında en az 32 karakterli bir değer olmalıdır.'); process.exit(1);
}
NODE
[[ -x services/ml-api/.venv/bin/python ]] || fail 'services/ml-api/.venv bulunamadı; mevcut modeli/ortamı silmeden Python 3.11 sanal ortamı kurun.'
services/ml-api/.venv/bin/python -c 'import sys; sys.version_info >= (3, 11) or sys.exit("ML sanal ortamı Python 3.11+ olmalı; bulunan " + sys.version.split()[0])' || exit 1
services/ml-api/.venv/bin/python -m pip check || fail 'ML Python bağımlılıkları uyumsuz.'

if [[ ! -d node_modules ]]; then
  if [[ -f package-lock.json ]]; then npm ci; else npm install; fi
fi

printf '→ Kanonik katalog ve paylaşılan DTO derleniyor...\n'
npm run build -w @kingsauto/shared || fail 'Kanonik katalog/DTO paketi derlenemedi.'

docker_available=false
if docker info >/dev/null 2>&1; then
  docker_available=true
else
  printf '⚠️ Docker soketine erişilemiyor; mevcut PostgreSQL bağlantısı doğrulanıyor...\n'
  node --input-type=module - <<'NODE' || fail 'Docker erişilemiyor ve mevcut PostgreSQL bağlantısı doğrulanamadı; servisleri durdurmadım.'
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env");
const prisma = new PrismaClient();
try { await prisma.$queryRaw`SELECT 1`; }
catch { process.exitCode = 1; }
finally { await prisma.$disconnect(); }
NODE
  printf '✅ Mevcut PostgreSQL bağlantısı hazır; Compose başlatma adımı atlanacak.\n'
fi

# PostgreSQL'in 5433 portu çalışan Kings Auto Compose container'ına ait olabilir;
# diğer projelere ait listener'lar hiçbir koşulda durdurulmaz.
stop_owned_listener "$ML_PORT" 'ML API' || fail 'Eski ML API süreci güvenle durdurulamadı.'
stop_owned_listener "$API_PORT" 'NestJS API' || fail 'Eski NestJS API süreci güvenle durdurulamadı.'
stop_owned_listener "$WEB_PORT" 'Next.js' || fail 'Eski Next.js süreci güvenle durdurulamadı.'

# Önceki eşzamanlı build/dev çalışmasından kalmış webpack chunk'ları hydration
# hatalarına yol açabiliyor. Eski Next listener'ı durduktan sonra yalnızca
# yeniden üretilebilir web derleme önbelleğini temizle.
if [[ -d apps/web/.next ]]; then
  rm -rf -- apps/web/.next
fi

if [[ "$docker_available" == true ]]; then
  printf '→ PostgreSQL konteyneri başlatılıyor (veri volume korunur)...\n'
  docker compose up -d postgres || fail 'PostgreSQL konteyneri başlatılamadı.'
  db_ready=false
  for ((i=1; i<=45; i++)); do
    if docker compose exec -T postgres pg_isready -U kingsauto -d kingsauto >/dev/null 2>&1; then db_ready=true; break; fi
    sleep 1
  done
  [[ "$db_ready" == true ]] || fail 'PostgreSQL 45 saniye içinde hazır olmadı.'
else
  printf '→ Doğrulanmış mevcut PostgreSQL bağlantısı kullanılacak; Docker kaynaklarına dokunulmayacak.\n'
fi

printf '→ Şema migration durumu uygulanıyor (mevcut veriyi silen reset kullanılmıyor)...\n'
npx prisma generate
npx prisma migrate deploy || fail 'Prisma migration deploy başarısız; HAZIR durumuna geçilmedi.'
npx prisma db seed || fail 'Prisma seed başarısız; HAZIR durumuna geçilmedi.'

printf '→ ML API başlatılıyor...\n'
ML_STARTED=true
ml_approval_secret="$(node -e 'process.loadEnvFile(".env"); process.stdout.write(process.env.MODEL_APPROVAL_SECRET ?? "")')" || fail '.env içinden model yönetişimi yapılandırması okunamadı.'
MODEL_APPROVAL_SECRET="$ml_approval_secret" ML_MAX_INFLIGHT_PREDICTIONS="${ML_MAX_INFLIGHT_PREDICTIONS:-10}" services/ml-api/.venv/bin/python services/ml-api/src/app.py --host 127.0.0.1 --port "$ML_PORT" &
unset ml_approval_secret
ml_pid="$!"
PIDS+=("$ml_pid")
wait_http_from_pid "$ML_PORT" "$ml_pid" "http://127.0.0.1:$ML_PORT/api/health" 'ML API'

printf '→ NestJS API başlatılıyor...\n'
API_STARTED=true
npm run dev:api &
api_pid="$!"
PIDS+=("$api_pid")
api_ready=false
for ((i=1; i<=45; i++)); do
  if listener_started_by "$API_PORT" "$api_pid"; then
    api_health="$(curl --silent --fail --max-time 2 "http://127.0.0.1:$API_PORT/api/health" 2>/dev/null || true)"
    if node -e 'try { const h=JSON.parse(process.argv[1]); process.exit(h.ok && h.database === "ready" && h.catalog === "ready" && typeof h.catalogRevision === "string" ? 0 : 1); } catch { process.exit(1); }' "$api_health"; then
      printf '✅ Yeni NestJS API ve PostgreSQL hazır\n'
      api_ready=true
      break
    fi
  fi
  sleep 1
done
[[ "$api_ready" == true ]] || fail 'NestJS API veya PostgreSQL sağlık kontrolünden geçmedi.'

printf '→ Gerçek model üzerinden uçtan uca araç değerleme deneniyor...\n'
valuation_payload="$(node scripts/build-valuation-smoke-payload.mjs)" || fail 'Kanonik katalogdan DTO uyumlu değerleme payloadı üretilemedi.'
valuation_response="$(curl --silent --show-error --max-time 12 \
  -H 'Content-Type: application/json' \
  --data "$valuation_payload" \
  --write-out $'\n%{http_code}' \
  "http://127.0.0.1:$API_PORT/api/pricing/estimate" 2>&1)" || fail "Gerçek araç değerleme isteği gönderilemedi: $valuation_response"
valuation_http="${valuation_response##*$'\n'}"
valuation_result="${valuation_response%$'\n'*}"
if [[ ! "$valuation_http" =~ ^2[0-9][0-9]$ ]]; then
  printf 'Değerleme API yanıt gövdesi (HTTP %s):\n%s\n' "$valuation_http" "$valuation_result" >&2
  fail 'Gerçek araç değerleme API/ML isteği başarısız.'
fi
node -e 'try { const status=process.argv[1], v=JSON.parse(process.argv[2]); const n=[v.marketLow,v.marketHigh,v.offerLow,v.offerHigh,v.quickSale]; if (!/^2[0-9][0-9]$/.test(status) || !n.every(x => Number.isFinite(x) && x > 0) || v.marketLow > v.marketHigh || !v.updatedAt || !v.modelSupport?.snapshotId || v.commercialOfferEligible !== false || v.manualReviewRequired !== true || v.audit?.damage?.tramerKnowledge !== "unknown" || !/^[a-f0-9]{64}$/.test(v.audit?.modelArtifactSha256 ?? "") || !/^[a-f0-9]{64}$/.test(v.audit?.requestFingerprint ?? "")) throw new Error(); console.log("✅ 2021 Fiat Egea 1.4 Fire Lounge gerçek ML tahmini, bilinmeyen tramer ve manuel inceleme izi doğrulandı (HTTP " + status + ")"); } catch { console.error("Değerleme yanıtı veya Faz 5 güvenlik koşulları geçersiz."); process.exit(1); }' "$valuation_http" "$valuation_result" || fail 'Gerçek ML tahmin yanıtı geçersiz.'

printf '→ Next.js arayüzü başlatılıyor...\n'
WEB_STARTED=true
WATCHPACK_POLLING=true npm run dev:web &
web_pid="$!"
PIDS+=("$web_pid")
wait_http_from_pid "$WEB_PORT" "$web_pid" "http://127.0.0.1:$WEB_PORT/arac-degerleme" 'Web arayüzü'

printf '\n✅ HAZIR — tüm servis sağlık kontrolleri başarılı.\n'
printf 'Araç değerleme: http://localhost:%s/arac-degerleme\n' "$WEB_PORT"
printf 'Durdurmak için Ctrl+C kullanın.\n'
wait
