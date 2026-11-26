import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Pool } from "pg";

const [operation, directory, confirmation] = process.argv.slice(2);
if (!["export", "import"].includes(operation) || !directory) {
  console.info(
    "Usage: node scripts/migration-data.mjs export <new-directory> | import <directory> --into-empty",
  );
  process.exit(operation === "--help" ? 0 : 2);
}
if (operation === "import" && confirmation !== "--into-empty") {
  console.error("Import requires --into-empty and an empty destination database and bucket.");
  process.exit(2);
}

const databaseUrl =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const endpoint = process.env.S3_ENDPOINT ?? process.env.MINIO_ENDPOINT;
const bucket = process.env.S3_BUCKET ?? process.env.MINIO_BUCKET;
const accessKeyId = process.env.S3_ACCESS_KEY ?? process.env.MINIO_ACCESS_KEY;
const secretAccessKey = process.env.S3_SECRET_KEY ?? process.env.MINIO_SECRET_KEY;
if (!databaseUrl || !endpoint || !bucket || !accessKeyId || !secretAccessKey) {
  console.error(
    "Provide the database URL and S3/MinIO endpoint, bucket and credentials through the environment.",
  );
  process.exit(2);
}
const databaseAddress = new URL(databaseUrl);
if (databaseAddress.hostname.endsWith("pooler.supabase.com") && databaseAddress.port === "6543") {
  console.error(
    "Use a direct or session-pooler connection for migration, not the Supabase transaction pooler on 6543.",
  );
  process.exit(2);
}

const root = resolve(directory);
const pool = new Pool({
  connectionString: databaseUrl,
  max: 1,
  connectionTimeoutMillis: 10_000,
  query_timeout: 60_000,
});
const storage = new S3Client({
  endpoint: `${(process.env.S3_USE_SSL ?? process.env.MINIO_USE_SSL) === "true" ? "https" : "http"}://${endpoint}`,
  region: process.env.S3_REGION ?? "us-east-1",
  forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
});
const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const objectFile = (key) => createHash("sha256").update(key).digest("hex");

async function tableNames(client) {
  const result = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  return result.rows.map((row) => row.tablename);
}

async function rowCounts(client, names) {
  const counts = {};
  for (const name of names) {
    const result = await client.query(`SELECT count(*)::text AS count FROM public.${quote(name)}`);
    counts[name] = result.rows[0].count;
  }
  return counts;
}

async function digestFile(path) {
  const stat = await lstat(path);
  if (!stat.isFile()) throw new Error("Archive contains a non-regular file.");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { sha256: hash.digest("hex"), size: stat.size };
}

async function databaseTool(executable, args, captureOutput = false) {
  return new Promise((resolveTool, reject) => {
    let output = "";
    const child = spawn(executable, args, {
      env: {
        ...process.env,
        PGHOST: databaseAddress.hostname,
        PGPORT: databaseAddress.port || "5432",
        PGUSER: decodeURIComponent(databaseAddress.username),
        PGPASSWORD: decodeURIComponent(databaseAddress.password),
        PGDATABASE: decodeURIComponent(databaseAddress.pathname.slice(1)),
        ...(databaseAddress.searchParams.has("sslmode")
          ? { PGSSLMODE: databaseAddress.searchParams.get("sslmode") }
          : {}),
      },
      stdio: ["ignore", captureOutput ? "pipe" : "ignore", "ignore"],
    });
    child.stdout?.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.once("error", () =>
      reject(
        new Error(
          "PostgreSQL client tool could not start. Install pg_dump/pg_restore matching the target PostgreSQL major version.",
        ),
      ),
    );
    child.once("exit", (code) =>
      code === 0
        ? resolveTool(output)
        : reject(
            new Error(
              "PostgreSQL export/restore failed. Check connectivity, client/server versions and database privileges. The source database was not modified.",
            ),
          ),
    );
  });
}

async function exportData(client) {
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, "objects"), { mode: 0o700 });
  await storage.send(new HeadBucketCommand({ Bucket: bucket }));
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const names = await tableNames(client);
  if (!names.includes("users") || !names.includes("_prisma_migrations")) {
    throw new Error("The source public schema is not an initialized LMS database.");
  }
  const tables = await rowCounts(client, names);
  const snapshot = await client.query("SELECT pg_export_snapshot() AS snapshot");
  await databaseTool(process.env.PG_DUMP_BIN ?? "pg_dump", [
    "--format=custom",
    "--no-owner",
    "--no-acl",
    "--schema=public",
    `--snapshot=${snapshot.rows[0].snapshot}`,
    `--file=${join(root, "database.dump")}`,
  ]);
  await client.query("COMMIT");
  const database = await digestFile(join(root, "database.dump"));
  console.info(`Exported ${names.length} application/migration tables from one database snapshot.`);

  const objects = [];
  let continuationToken;
  do {
    const page = await storage.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: continuationToken }),
    );
    for (const entry of page.Contents ?? []) {
      if (typeof entry.Key !== "string")
        throw new Error("Storage returned an object without a key.");
      const object = await storage.send(new GetObjectCommand({ Bucket: bucket, Key: entry.Key }));
      if (!object.Body || (entry.ETag && object.ETag !== entry.ETag)) {
        throw new Error("An object changed during export. Stop writes and create a new export.");
      }
      const file = objectFile(entry.Key);
      const hash = createHash("sha256");
      const hashingStream = new Transform({
        transform(chunk, encoding, callback) {
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(
        object.Body,
        hashingStream,
        createWriteStream(join(root, "objects", file), { mode: 0o600, flags: "wx" }),
      );
      const stat = await lstat(join(root, "objects", file));
      objects.push({
        key: entry.Key,
        file,
        size: stat.size,
        sha256: hash.digest("hex"),
        contentType: object.ContentType,
        contentDisposition: object.ContentDisposition,
        contentEncoding: object.ContentEncoding,
        cacheControl: object.CacheControl,
        metadata: object.Metadata,
      });
    }
    continuationToken = page.NextContinuationToken;
    if (page.IsTruncated && !continuationToken)
      throw new Error("Storage pagination did not return a continuation token.");
  } while (continuationToken);
  await writeFile(
    join(root, "manifest.json"),
    JSON.stringify(
      {
        format: "kzhexly-transfer-v1",
        createdAt: new Date().toISOString(),
        bucket,
        database,
        tables,
        objects,
      },
      null,
      2,
    ),
    { mode: 0o600, flag: "wx" },
  );
  console.info(
    `Export complete: ${objects.length} objects. Encrypt the archive before moving it off this machine.`,
  );
}

async function importData(client) {
  const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  if (
    manifest.format !== "kzhexly-transfer-v1" ||
    manifest.bucket !== bucket ||
    !Array.isArray(manifest.objects) ||
    !manifest.tables?.users ||
    !manifest.tables?._prisma_migrations
  ) {
    throw new Error(
      "Invalid migration manifest or a destination bucket name different from the source. Keep the original bucket name to preserve file references.",
    );
  }
  const objectsDirectory = await lstat(join(root, "objects"));
  if (!objectsDirectory.isDirectory() || objectsDirectory.isSymbolicLink())
    throw new Error("Invalid archive object directory.");
  const database = await digestFile(join(root, "database.dump"));
  if (database.sha256 !== manifest.database?.sha256 || database.size !== manifest.database?.size) {
    throw new Error("Database archive checksum mismatch. No destination data was changed.");
  }
  const seen = new Set();
  for (const object of manifest.objects) {
    if (
      typeof object.key !== "string" ||
      object.file !== objectFile(object.key) ||
      seen.has(object.key)
    )
      throw new Error("Invalid or duplicate object in the manifest.");
    seen.add(object.key);
    const file = await digestFile(join(root, "objects", object.file));
    if (file.sha256 !== object.sha256 || file.size !== object.size)
      throw new Error("Object archive checksum mismatch. No destination data was changed.");
  }

  await client.query("SELECT pg_advisory_lock(2026112601::bigint)");
  if ((await tableNames(client)).length !== 0) {
    throw new Error(
      "Import refused: the destination public schema contains tables. Use a new empty database; never reset the source database.",
    );
  }
  const existing = await storage.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }));
  if (existing.Contents?.length)
    throw new Error("Import refused: the destination bucket is not empty.");

  for (const object of manifest.objects) {
    await storage.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: object.key,
        Body: createReadStream(join(root, "objects", object.file)),
        ContentLength: object.size,
        ContentType: object.contentType,
        ContentDisposition: object.contentDisposition,
        ContentEncoding: object.contentEncoding,
        CacheControl: object.cacheControl,
        Metadata: object.metadata,
      }),
    );
    const restored = await storage.send(new GetObjectCommand({ Bucket: bucket, Key: object.key }));
    if (!restored.Body) throw new Error("Restored object has no body.");
    const hash = createHash("sha256");
    for await (const chunk of restored.Body) hash.update(chunk);
    if (hash.digest("hex") !== object.sha256)
      throw new Error(
        "Restored object checksum mismatch. Keep the application stopped and inspect the new destination.",
      );
  }
  const restoreBinary = process.env.PG_RESTORE_BIN ?? "pg_restore";
  const archivePath = join(root, "database.dump");
  const contents = await databaseTool(restoreBinary, ["--list", archivePath], true);
  // Fresh PostgreSQL databases already contain public. Retain it and restore its contents.
  const restoreList = contents
    .split("\n")
    .filter((line) => !/^\d+; \d+ \d+ SCHEMA - public /.test(line))
    .join("\n");
  const restoreListPath = join(root, "restore.list");
  await writeFile(restoreListPath, restoreList, { mode: 0o600 });
  await databaseTool(restoreBinary, [
    "--exit-on-error",
    "--single-transaction",
    "--no-owner",
    "--no-acl",
    "--use-list",
    restoreListPath,
    "--dbname",
    decodeURIComponent(databaseAddress.pathname.slice(1)),
    join(root, "database.dump"),
  ]);
  const names = await tableNames(client);
  const counts = await rowCounts(client, names);
  if (JSON.stringify(counts) !== JSON.stringify(manifest.tables)) {
    throw new Error(
      "Restored row counts differ from the source snapshot. Keep the application stopped and inspect the new destination.",
    );
  }
  console.info(
    `Import verified: ${names.length} tables and ${manifest.objects.length} objects. Source data was not modified.`,
  );
}

let client;
try {
  client = await pool.connect();
  await (operation === "export" ? exportData(client) : importData(client));
} catch (error) {
  // Do not print connection strings, driver messages or storage credentials.
  console.error(
    error instanceof Error && error.constructor === Error
      ? error.message
      : "Migration failed. Check the database/storage configuration and archive permissions.",
  );
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
  storage.destroy();
}
