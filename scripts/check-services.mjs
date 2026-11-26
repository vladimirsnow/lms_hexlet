import "dotenv/config";
import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { Pool } from "pg";

async function checkDatabase() {
  if (!process.env.DATABASE_URL) return "DATABASE_URL не задан.";
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 8_000,
    query_timeout: 8_000,
  });
  try {
    await pool.query("SELECT 1");
    return null;
  } catch (error) {
    if (error instanceof Error && /tenant\/user .* not found/i.test(error.message)) {
      return "Supabase не находит проект/пользователя. Проверьте статус проекта в Dashboard; если он приостановлен, восстановите его. Сверьте DATABASE_URL с Connect.";
    }
    return "Нет подключения к PostgreSQL. Проверьте доступность сервера, DATABASE_URL, пароль и требования SSL.";
  } finally {
    await pool.end();
  }
}

async function checkStorage() {
  const endpoint = process.env.S3_ENDPOINT ?? process.env.MINIO_ENDPOINT;
  const accessKeyId = process.env.S3_ACCESS_KEY ?? process.env.MINIO_ACCESS_KEY;
  const secretAccessKey = process.env.S3_SECRET_KEY ?? process.env.MINIO_SECRET_KEY;
  const bucket = process.env.S3_BUCKET ?? process.env.MINIO_BUCKET;
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
    return "Не заданы endpoint, ключи или bucket S3/MinIO.";
  }
  const useSsl = (process.env.S3_USE_SSL ?? process.env.MINIO_USE_SSL) === "true";
  const client = new S3Client({
    endpoint: `${useSsl ? "https" : "http"}://${endpoint}`,
    region: process.env.S3_REGION ?? "us-east-1",
    forcePathStyle: true,
    maxAttempts: 1,
    credentials: { accessKeyId, secretAccessKey },
  });
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }), {
      abortSignal: AbortSignal.timeout(8_000),
    });
    return null;
  } catch {
    return "Хранилище недоступно. Проверьте статус проекта, endpoint, регион, bucket и права S3-ключей.";
  } finally {
    client.destroy();
  }
}

const [database, storage] = await Promise.all([checkDatabase(), checkStorage()]);
for (const [name, error] of [
  ["PostgreSQL", database],
  ["S3/MinIO", storage],
]) {
  console.info(`${error ? "FAIL" : "OK"} ${name}${error ? `: ${error}` : ""}`);
}
process.exitCode = database || storage ? 1 : 0;
