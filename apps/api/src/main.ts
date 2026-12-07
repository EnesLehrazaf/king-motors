import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { json, urlencoded } from "express";
import { AppModule } from "./modules/app.module";

async function bootstrap() {
  // Market data uploads are JSON-wrapped and capped at 2.5 MiB in the admin UI.
  // Keep a small explicit ceiling instead of Express's default 100 KiB parser limit.
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error("SESSION_SECRET yapılandırılmalı ve en az 32 karakter olmalıdır.");
  }
  if (
    process.env.NODE_ENV === "production" &&
    [process.env.SMS_PROVIDER, process.env.EMAIL_PROVIDER].some((provider) => !provider || provider === "mock")
  ) {
    throw new Error("Üretim ortamında SMS_PROVIDER ve EMAIL_PROVIDER için gerçek sağlayıcılar yapılandırılmalıdır.");
  }
  app.getHttpAdapter().getInstance().set("trust proxy", 1);
  app.use(json({ limit: "8mb", strict: true }));
  app.use(urlencoded({ limit: "3mb", extended: false, parameterLimit: 1000 }));
  app.use(helmet());
  app.use(cookieParser());
  const allowedOrigins = Array.from(
    new Set(
      [
        process.env.APP_URL,
        "http://localhost:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:3001"
      ].filter((v): v is string => Boolean(v))
    )
  );
  app.enableCors({
    origin: allowedOrigins,
    credentials: true
  });
  app.setGlobalPrefix("api");
  await app.listen(process.env.PORT ? Number(process.env.PORT) : 4000, process.env.HOST ?? "127.0.0.1");
}

bootstrap();
