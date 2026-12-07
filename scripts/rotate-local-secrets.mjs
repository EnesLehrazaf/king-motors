import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const envPath = join(root, ".env");
const credentialsPath = join(root, ".admin-credentials.json");
const originalEnvText = readFileSync(envPath, "utf8");
const envEntries = originalEnvText.split(/\r?\n/).filter((line) => line && !line.trim().startsWith("#")).map((line) => {
  const at = line.indexOf("=");
  return [line.slice(0, at), line.slice(at + 1)];
});
const env = new Map(envEntries);
const oldUrl = new URL(env.get("DATABASE_URL") ?? "");
if (oldUrl.hostname !== "localhost" || oldUrl.port !== "5433" || oldUrl.username !== "kingsauto" || oldUrl.pathname !== "/kingsauto") {
  throw new Error("Güvenlik kontrolü başarısız: yalnız localhost:5433/kingsauto veritabanı kabul edilir.");
}
const email = (env.get("ADMIN_SEED_EMAIL") ?? "").trim().toLowerCase();
if (!email || !env.get("SESSION_SECRET")) throw new Error(".env yönetici e-postası veya oturum anahtarı içermiyor.");

// Fail closed before touching secrets if Docker is unavailable or this exact DB is unhealthy.
execFileSync("docker", ["info"], { stdio: "ignore" });
if (execFileSync("docker", ["inspect", "--format", "{{.State.Status}}", "kingsauto-postgres"], { encoding: "utf8" }).trim() !== "running"
  || execFileSync("docker", ["inspect", "--format", "{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}", "kingsauto-postgres"], { encoding: "utf8" }).trim() !== "healthy") {
  throw new Error("kingsauto-postgres sağlıklı değil; hiçbir parola değiştirilmedi.");
}

const newAdminPassword = randomBytes(32).toString("base64url");
const newSessionSecret = randomBytes(48).toString("base64url");
const newDatabasePassword = randomBytes(32).toString("hex");
const newUrl = new URL(oldUrl);
newUrl.password = newDatabasePassword;
const next = new Map(env);
next.set("ADMIN_SEED_PASSWORD", newAdminPassword);
next.set("SESSION_SECRET", newSessionSecret);
next.set("DATABASE_URL", newUrl.toString());
next.set("POSTGRES_PASSWORD", newDatabasePassword);
const seen = new Set();
const nextEnvText = originalEnvText.split(/\r?\n/).map((line) => {
  const at = line.indexOf("=");
  if (at < 1 || !next.has(line.slice(0, at))) return line;
  const key = line.slice(0, at);
  seen.add(key);
  return key + "=" + next.get(key);
});
for (const [key, value] of next) if (!seen.has(key)) nextEnvText.push(key + "=" + value);
const stagedEnv = join(root, ".env.rotate.tmp");
writeFileSync(stagedEnv, nextEnvText.join("\n"), { mode: 0o600, flag: "wx" });
chmodSync(stagedEnv, 0o600);
const stagedCredentials = credentialsPath + ".tmp";
writeFileSync(stagedCredentials, JSON.stringify({ email, password: newAdminPassword, createdAt: new Date().toISOString() }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
chmodSync(stagedCredentials, 0o600);

const prisma = new PrismaClient({ datasources: { db: { url: oldUrl.toString() } } });
let ownerId;
let ownerHash;
let pgChanged = false;
let ownerChanged = false;
let envCommitted = false;
let credentialsCommitted = false;
function psql(sql) {
  const result = spawnSync("docker", ["compose", "exec", "-T", "postgres", "psql", "-U", "kingsauto", "-d", "kingsauto", "-v", "ON_ERROR_STOP=1"], {
    cwd: root, input: sql, encoding: "utf8", stdio: ["pipe", "ignore", "pipe"]
  });
  if (result.error || result.status !== 0) throw new Error("PostgreSQL parola değişikliği başarısız.");
}

try {
  const identity = await prisma.$queryRaw`SELECT current_database() AS db, current_user AS role, inet_server_port() AS port`;
  if (identity[0]?.db !== "kingsauto" || identity[0]?.role !== "kingsauto" || Number(identity[0]?.port) !== 5432) throw new Error("Bağlantı beklenen Kings Auto veritabanı değil.");
  const owner = await prisma.user.findFirst({
    where: { email, isActive: true, roles: { some: { role: { name: "OWNER" } } } },
    select: { id: true, passwordHash: true }
  });
  const ownerCount = await prisma.user.count({ where: { isActive: true, roles: { some: { role: { name: "OWNER" } } } } });
  if (!owner || ownerCount !== 1) throw new Error("Tek etkin OWNER doğrulanamadı; hiçbir parola değiştirilmedi.");
  ownerId = owner.id;
  ownerHash = owner.passwordHash;

  psql(`ALTER ROLE "kingsauto" WITH PASSWORD '${newDatabasePassword}';\n`);
  pgChanged = true;
  await prisma.user.update({ where: { id: ownerId }, data: { passwordHash: await bcrypt.hash(newAdminPassword, 12) } });
  ownerChanged = true;
  await prisma.$disconnect();

  renameSync(stagedCredentials, credentialsPath);
  chmodSync(credentialsPath, 0o600);
  credentialsCommitted = true;
  renameSync(stagedEnv, envPath);
  chmodSync(envPath, 0o600);
  envCommitted = true;

  execFileSync("docker", ["compose", "up", "-d", "postgres"], { cwd: root, stdio: "ignore" });
  let healthy = false;
  for (let attempt = 0; attempt < 45; attempt += 1) {
    try {
      execFileSync("docker", ["compose", "exec", "-T", "postgres", "pg_isready", "-U", "kingsauto", "-d", "kingsauto"], { cwd: root, stdio: "ignore" });
      healthy = true;
      break;
    } catch { await new Promise((resolve) => setTimeout(resolve, 1000)); }
  }
  if (!healthy) throw new Error("Sırlar yenilendi; PostgreSQL henüz hazır değil. Yeni kimlik bilgileri yerel dosyalarda korundu.");
  const verifier = new PrismaClient({ datasources: { db: { url: newUrl.toString() } } });
  try {
    await verifier.$queryRaw`SELECT 1`;
    const verified = await verifier.user.findUnique({ where: { id: ownerId }, select: { isActive: true, passwordHash: true, roles: { select: { role: { select: { name: true } } } } } });
    if (!verified?.isActive || !verified.roles.some((link) => link.role.name === "OWNER") || !(await bcrypt.compare(newAdminPassword, verified.passwordHash))) {
      throw new Error("Yeni PostgreSQL/OWNER kimlik bilgisi doğrulanamadı.");
    }
  } finally { await verifier.$disconnect(); }

  process.env.DATABASE_URL = newUrl.toString();
  process.env.ADMIN_SEED_PASSWORD = newAdminPassword;
  process.env.SESSION_SECRET = newSessionSecret;
  process.env.POSTGRES_PASSWORD = newDatabasePassword;
  console.log("✅ Yönetici, oturum ve PostgreSQL parolaları yenilendi; parola değerleri gösterilmedi.");
  console.log("Yeni OWNER parolası 0600 izinli kullanıcıya özel kimlik dosyasında saklandı.");
  console.log("→ Eski oturumları geçersiz kılmak için Kings Auto servisleri yeniden başlatılıyor.");
  const startup = spawnSync("bash", ["kur-ve-baslat.sh"], { cwd: root, stdio: "inherit", env: process.env });
  if (startup.error || startup.status !== 0) throw new Error("Parolalar yenilendi; servis başlatma başarısız. Terminal'de kur-ve-baslat.sh yeniden çalıştırılmalı.");
} catch (error) {
  await prisma.$disconnect().catch(() => undefined);
  let rollbackFailed = false;
  if (!envCommitted && pgChanged) {
    try {
      psql("ALTER ROLE \"kingsauto\" WITH PASSWORD '" + decodeURIComponent(oldUrl.password).replaceAll("'", "''") + "';\n");
      if (ownerChanged && ownerHash) {
        const rollback = new PrismaClient({ datasources: { db: { url: oldUrl.toString() } } });
        try { await rollback.user.update({ where: { id: ownerId }, data: { passwordHash: ownerHash } }); }
        finally { await rollback.$disconnect(); }
      }
    } catch { rollbackFailed = true; }
  }
  if (rollbackFailed) {
    try {
      if (stagedEnv) { renameSync(stagedEnv, envPath); chmodSync(envPath, 0o600); }
      if (stagedCredentials) { renameSync(stagedCredentials, credentialsPath); chmodSync(credentialsPath, 0o600); }
      console.error("Geri alma doğrulanamadı; yeni kimlik bilgileri yerel .env ve kullanıcıya özel kimlik dosyasında korundu.");
    } catch { console.error("Geri alma ve kimlik dosyası kurtarması başarısız; geçici dosyaları silmeden önce Terminal çıktısını kontrol edin."); }
  }
  rmSync(stagedEnv, { force: true });
  rmSync(stagedCredentials, { force: true });
  if (credentialsCommitted && !envCommitted) rmSync(credentialsPath, { force: true });
  console.error(error instanceof Error ? error.message : "Güvenli parola yenileme başarısız.");
  process.exitCode = 1;
}
