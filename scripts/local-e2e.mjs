import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { delimiter, join, resolve } from "node:path";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";

if (process.platform === "win32") throw new Error("On Windows use npm run e2e:local.");
const project = process.cwd();
const localPg = resolve(".local-services/postgres/linux-pg18/usr/bin");
const pgBin =
  process.env.PG_BIN ||
  (existsSync(join(localPg, "initdb"))
    ? localPg
    : execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim());
const localMinio = resolve(
  ".local-services/object-storage/minio-build/linux-amd64/gopath/bin/linux_amd64/minio",
);
const findExecutable = (name) =>
  (process.env.PATH ?? "")
    .split(delimiter)
    .map((path) => join(path, name))
    .find((path) => existsSync(path));
const minioBin =
  process.env.MINIO_BIN || (existsSync(localMinio) ? localMinio : findExecutable("minio"));
if (!existsSync(join(pgBin, "initdb")) || !minioBin)
  throw new Error(
    "Set PG_BIN to a PostgreSQL bin directory and MINIO_BIN to a MinIO executable. No production services are used.",
  );

await mkdir(".local-services", { recursive: true });
const root = await mkdtemp(resolve(".local-services/e2e-"));
const originalConfig = readFileSync("tsconfig.json");
const log = createWriteStream(join(root, "services.log"), { mode: 0o600 });
const minioLog = createWriteStream(join(root, "minio.log"), { mode: 0o600 });
const data = join(root, "postgres");
let postgresStarted = false,
  minio,
  succeeded = false;
const library = resolve(pgBin, "..", "lib");
const env = {
  ...process.env,
  ...(resolve(pgBin) === localPg
    ? { LD_LIBRARY_PATH: [library, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") }
    : {}),
};
for (const key of [
  "S3_ENDPOINT",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "S3_BUCKET",
  "S3_USE_SSL",
  "S3_PUBLIC_URL",
  "WORKER_DATABASE_URL",
])
  delete env[key];

async function freePort() {
  const server = createServer();
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  const port = server.address().port;
  await new Promise((ok) => server.close(ok));
  return port;
}

async function run(command, args, label) {
  console.info(label);
  await new Promise((ok, fail) => {
    const child = spawn(command, args, { cwd: project, env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      log.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
      log.write(chunk);
    });
    child.once("error", fail);
    child.once("exit", (code) =>
      code === 0 ? ok() : fail(new Error(`${label} failed (${code}).`)),
    );
  });
}

try {
  const ports = new Set();
  while (ports.size < 4) ports.add(await freePort());
  const [pgPort, storagePort, consolePort, appPort] = [...ports];
  const password = `E2e-${randomBytes(24).toString("base64url")}!9Z`;
  Object.assign(env, {
    NODE_ENV: "development",
    E2E_MODE: "true",
    E2E_PASSWORD: password,
    E2E_BASE_URL: `http://127.0.0.1:${appPort}`,
    APP_URL: `http://127.0.0.1:${appPort}`,
    DATABASE_URL: `postgresql://lms_e2e@127.0.0.1:${pgPort}/lms_e2e`,
    DIRECT_URL: `postgresql://lms_e2e@127.0.0.1:${pgPort}/lms_e2e`,
    AUTH_SECRET: randomBytes(48).toString("base64url"),
    PUBLIC_CATALOG_ENABLED: "true",
    SEO_INDEXING_ENABLED: "false",
    NEXT_DIST_DIR: ".next-e2e",
    FILE_SCAN_REQUIRED: "false",
    MINIO_ENDPOINT: `127.0.0.1:${storagePort}`,
    MINIO_BUCKET: "lms-e2e",
    MINIO_USE_SSL: "false",
    MINIO_ROOT_USER: "lms_e2e_root",
    MINIO_ROOT_PASSWORD: randomBytes(32).toString("hex"),
    S3_REGION: "us-east-1",
    STORAGE_UPLOAD_MODE: "post",
    SMTP_HOST: "",
    SMTP_FROM: "",
    SMTP_USER: "",
    SMTP_PASSWORD: "",
  });
  env.MINIO_ACCESS_KEY = env.MINIO_ROOT_USER;
  env.MINIO_SECRET_KEY = env.MINIO_ROOT_PASSWORD;
  Object.assign(env, {
    S3_ENDPOINT: env.MINIO_ENDPOINT,
    S3_ACCESS_KEY: env.MINIO_ACCESS_KEY,
    S3_SECRET_KEY: env.MINIO_SECRET_KEY,
    S3_BUCKET: env.MINIO_BUCKET,
    S3_USE_SSL: "false",
    S3_PUBLIC_URL: `http://${env.MINIO_ENDPOINT}`,
    WORKER_DATABASE_URL: env.DATABASE_URL,
    DOTENV_CONFIG_PATH: join(root, "no-dotenv-file"),
  });
  env.MINIO_API_CORS_ALLOW_ORIGIN = env.APP_URL;
  await run(
    join(pgBin, "initdb"),
    ["-D", data, "-U", "lms_e2e", "--auth=trust", "--no-locale", "--encoding=UTF8"],
    "Initialize disposable PostgreSQL",
  );
  await run(
    join(pgBin, "pg_ctl"),
    [
      "-D",
      data,
      "-l",
      join(root, "postgres.log"),
      "-o",
      `-h 127.0.0.1 -p ${pgPort} -k /tmp -c timezone=UTC`,
      "-w",
      "start",
    ],
    "Start disposable PostgreSQL",
  );
  postgresStarted = true;
  await run(
    join(pgBin, "createdb"),
    ["-h", "127.0.0.1", "-p", String(pgPort), "-U", "lms_e2e", "lms_e2e"],
    "Create isolated lms_e2e database",
  );
  minio = spawn(
    minioBin,
    [
      "server",
      join(root, "minio"),
      "--address",
      `127.0.0.1:${storagePort}`,
      "--console-address",
      `127.0.0.1:${consolePort}`,
    ],
    { env, stdio: ["ignore", minioLog, minioLog] },
  );
  let minioError;
  minio.once("error", (error) => {
    minioError = error;
  });
  let storageReady = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (minioError || minio.exitCode !== null)
      throw new Error("Disposable MinIO exited before becoming ready.");
    try {
      storageReady = (
        await fetch(`http://${env.MINIO_ENDPOINT}/minio/health/live`, {
          signal: AbortSignal.timeout(1000),
        })
      ).ok;
    } catch {
      /* starting */
    }
    if (storageReady) break;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  if (!storageReady) throw new Error("Disposable MinIO did not become ready.");
  const storage = new S3Client({
    endpoint: `http://${env.MINIO_ENDPOINT}`,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: env.MINIO_ACCESS_KEY, secretAccessKey: env.MINIO_SECRET_KEY },
  });
  try {
    await storage.send(new CreateBucketCommand({ Bucket: env.MINIO_BUCKET }));
  } finally {
    storage.destroy();
  }
  for (const args of [
    ["node_modules/prisma/build/index.js", "generate"],
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    ["node_modules/tsx/dist/cli.mjs", "prisma/seed.ts"],
    ["node_modules/tsx/dist/cli.mjs", "scripts/seed-e2e-users.ts"],
    ["node_modules/tsx/dist/cli.mjs", "scripts/seed-academic-demo.ts"],
  ]) {
    await run(process.execPath, args, `Prepare ${args.at(-1)}`);
  }
  if (process.env.E2E_BROWSER === "true") {
    env.NODE_ENV = "production";
    await run(
      process.execPath,
      ["node_modules/next/dist/bin/next", "build", "--webpack"],
      "Build production browser fixture",
    );
    await run(
      process.execPath,
      ["node_modules/tsx/dist/cli.mjs", "scripts/browser-e2e.mjs"],
      "Browser daily-workflow checks",
    );
    env.NODE_ENV = "development";
  }
  await run(
    process.execPath,
    ["node_modules/tsx/dist/cli.mjs", "scripts/local-e2e-smoke.mjs"],
    "Full API and access-control checks",
  );
  succeeded = true;
} finally {
  writeFileSync("tsconfig.json", originalConfig);
  if (minio?.exitCode === null) {
    minio.kill("SIGTERM");
    await Promise.race([once(minio, "exit"), new Promise((ok) => setTimeout(ok, 5000))]);
    if (minio.exitCode === null) {
      minio.kill("SIGKILL");
      succeeded = false;
      process.exitCode = 1;
    }
  }
  if (postgresStarted) {
    try {
      await run(
        join(pgBin, "pg_ctl"),
        ["-D", data, "-m", "fast", "-w", "stop"],
        "Stop disposable PostgreSQL",
      );
    } catch {
      succeeded = false;
      process.exitCode = 1;
    }
  }
  await Promise.all([new Promise((ok) => log.end(ok)), new Promise((ok) => minioLog.end(ok))]);
  if (succeeded && process.env.E2E_KEEP_FIXTURES !== "true")
    await rm(root, { recursive: true, force: true });
  else console.info(`Disposable verification files retained: ${root}`);
}
