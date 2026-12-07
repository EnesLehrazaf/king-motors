import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const envPath = join(root, ".env");
const credentialPath = join(root, ".admin-credentials.json");
const previousEnv = readFileSync(envPath, "utf8");
const pairs = previousEnv.split(/\r?\n/).filter((line) => line && !line.trim().startsWith("#")).map((line) => {
  const at = line.indexOf("=");
  return [line.slice(0, at), line.slice(at + 1)];
});
const current = new Map(pairs);
const databaseUrl = new URL(current.get("DATABASE_URL") ?? "");
if (databaseUrl.hostname !== "localhost" || databaseUrl.port !== "5433" || databaseUrl.pathname !== "/kingsauto" || databaseUrl.username !== "kingsauto") {
  throw new Error("Güvenlik doğrulaması başarısız; yalnız yerel Kings Auto veritabanı kabul edilir.");
}
const email = (current.get("ADMIN_SEED_EMAIL") ?? "").trim().toLowerCase();
const password = randomBytes(32).toString("base64url");
const sessionSecret = randomBytes(48).toString("base64url");
const next = new Map(current);
next.set("ADMIN_SEED_PASSWORD", password);
next.set("SESSION_SECRET", sessionSecret);
const replaced = new Set();
const nextEnv = previousEnv.split(/\r?\n/).map((line) => {
  const at = line.indexOf("=");
  if (at < 1 || !next.has(line.slice(0, at))) return line;
  const key = line.slice(0, at);
  replaced.add(key);
  return key + "=" + next.get(key);
});
for (const [key, value] of next) if (!replaced.has(key)) nextEnv.push(key + "=" + value);
const envStage = join(root, ".env.admin-rotate.tmp");
const credentialStage = credentialPath + ".tmp";
writeFileSync(envStage, nextEnv.join("\n"), { mode: 0o600, flag: "wx" });
chmodSync(envStage, 0o600);
writeFileSync(credentialStage, JSON.stringify({ email, password, createdAt: new Date().toISOString() }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
chmodSync(credentialStage, 0o600);

const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl.toString() } } });
let account;
let passwordChanged = false;
let envCommitted = false;
let credentialsCommitted = false;
try {
  const identity = await prisma.$queryRaw`SELECT current_database() AS db, current_user AS role, inet_server_port() AS port`;
  if (identity[0]?.db !== "kingsauto" || identity[0]?.role !== "kingsauto" || Number(identity[0]?.port) !== 5432) throw new Error("Bağlantı hedefi Kings Auto değil.");
  account = await prisma.user.findFirst({
    where: { email, isActive: true, roles: { some: { role: { name: "OWNER" } } } },
    select: { id: true, passwordHash: true }
  });
  const owners = await prisma.user.count({ where: { isActive: true, roles: { some: { role: { name: "OWNER" } } } } });
  if (!account || owners !== 1) throw new Error("Tek etkin OWNER doğrulanamadı; parola değiştirilmedi.");
  const hash = await bcrypt.hash(password, 12);
  await prisma.user.update({ where: { id: account.id }, data: { passwordHash: hash } });
  passwordChanged = true;
  renameSync(credentialStage, credentialPath);
  chmodSync(credentialPath, 0o600);
  credentialsCommitted = true;
  renameSync(envStage, envPath);
  chmodSync(envPath, 0o600);
  envCommitted = true;
  await prisma.$disconnect();

  console.log("✅ Yönetici parolası ve SESSION_SECRET yenilendi; eski oturumlar servis yeniden başlatılınca geçersiz olur.");
  console.log("Yeni OWNER parolası yalnızca kullanıcıya özel 0600 izinli yerel kimlik dosyasına kaydedildi.");
  const startup = spawnSync("bash", ["kur-ve-baslat.sh"], { cwd: root, stdio: "inherit", env: { ...process.env, ADMIN_SEED_PASSWORD: password, SESSION_SECRET: sessionSecret } });
  if (startup.error || startup.status !== 0) throw new Error("Gizli değerler yenilendi; servis başlatma başarısız. Yeni parola yerel kimlik dosyasında korunuyor.");
} catch (error) {
  await prisma.$disconnect().catch(() => undefined);
  let rollbackFailed = false;
  if (!envCommitted && passwordChanged && account) {
    try { await prisma.user.update({ where: { id: account.id }, data: { passwordHash: account.passwordHash } }); }
    catch { rollbackFailed = true; }
  }
  rmSync(envStage, { force: true });
  rmSync(credentialStage, { force: true });
  if (credentialsCommitted && !envCommitted && rollbackFailed) console.error("Parola geri alınamadı; yeni parola yerel kimlik dosyasında korunuyor.");
  else if (credentialsCommitted && !envCommitted) rmSync(credentialPath, { force: true });
  console.error(error instanceof Error ? error.message : "Yönetici parola yenilemesi başarısız oldu.");
  process.exitCode = 1;
}
