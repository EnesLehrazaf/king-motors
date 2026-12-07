import { randomBytes } from "node:crypto";
import { open, readFile, rename, chmod, lstat, unlink } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = resolve(root, ".env");
const gitignorePath = resolve(root, ".gitignore");
const temporaryPath = resolve(root, ".env.model-approval-secret.tmp");

function isEnvIgnored(contents) {
  return contents.split(/\r?\n/).some((line) => {
    const rule = line.trim();
    return rule === ".env" || rule === "/.env" || rule === ".env*" || rule === "*.env";
  });
}

async function main() {
  const [fileInfo, contents, ignore] = await Promise.all([lstat(envPath), readFile(envPath, "utf8"), readFile(gitignorePath, "utf8")]);
  if (fileInfo.isSymbolicLink() || !fileInfo.isFile()) throw new Error(".env normal bir yerel dosya olmalı.");
  if ((fileInfo.mode & 0o077) !== 0) throw new Error(".env erişim izinleri güvenli değil; önce dosyayı yalnız sahibi okuyacak şekilde koruyun.");
  if (!isEnvIgnored(ignore)) throw new Error(".env .gitignore içinde korunmuyor; anahtar oluşturulmadı.");
  if (/^\s*(?:export\s+)?MODEL_APPROVAL_SECRET\s*=/m.test(contents)) throw new Error("MODEL_APPROVAL_SECRET satırı zaten var; mevcut değerin üzerine yazılmadı.");

  const terminal = createInterface({ input: stdin, output: stdout });
  let confirmation;
  try {
    confirmation = await terminal.question("Yalnız yerel model imza anahtarı üretip .env dosyasına eklemek için CREATE yazarak onaylayın: ");
  } finally {
    terminal.close();
  }
  if (confirmation !== "CREATE") throw new Error("İşlem iptal edildi; dosya değiştirilmedi.");

  const secret = randomBytes(48).toString("base64url");
  const updated = `${contents}${contents.endsWith("\n") || contents.length === 0 ? "" : "\n"}MODEL_APPROVAL_SECRET=${secret}\n`;
  const handle = await open(temporaryPath, "wx", 0o600);
  try {
    await handle.writeFile(updated, "utf8");
    await handle.sync();
  } catch (error) {
    await handle.close();
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
  await handle.close();
  await chmod(temporaryPath, 0o600);
  await rename(temporaryPath, envPath);
  stdout.write("Model imza anahtarı .env dosyasına güvenli biçimde eklendi. Değeri ekrana yazdırılmadı; servislerin mevcut güvenli başlatma akışıyla yeniden yüklenmesi gerekir.\n");
}

main().catch((error) => {
  stdout.write(`${error instanceof Error ? error.message : "Yerel anahtar kurulumu başarısız."}\n`);
  process.exitCode = 1;
});
