import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

afterEach(() => vi.unstubAllEnvs());

describe("storage content security policy", () => {
  it("uses the browser endpoint instead of the internal Docker hostname", () => {
    vi.stubEnv("S3_PUBLIC_URL", "https://files.college.example");
    vi.stubEnv("MINIO_ENDPOINT", "minio:9000");
    const response = proxy(new NextRequest("https://lms.college.example/courses/test"));
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "connect-src 'self' https://files.college.example",
    );
    expect(response.headers.get("Content-Security-Policy")).not.toContain("minio:9000");
  });

  it("allows the configured Supabase S3 origin over HTTPS", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MINIO_ENDPOINT", "minio:9000");
    vi.stubEnv("MINIO_USE_SSL", "false");
    vi.stubEnv("S3_ENDPOINT", "example.storage.supabase.co/storage/v1/s3");
    vi.stubEnv("S3_USE_SSL", "true");

    const response = proxy(new NextRequest("https://lms.example/courses/test"));
    const csp = response.headers.get("Content-Security-Policy");

    expect(csp).toContain("connect-src 'self' https://example.storage.supabase.co;");
    expect(csp).toContain("img-src 'self' blob: data: https://example.storage.supabase.co;");
    expect(csp).not.toContain("minio:9000");
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
  });

  it("keeps local MinIO uploads available when S3 aliases are absent", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("S3_ENDPOINT", undefined);
    vi.stubEnv("S3_USE_SSL", undefined);
    vi.stubEnv("MINIO_ENDPOINT", "127.0.0.1:9000");
    vi.stubEnv("MINIO_USE_SSL", "false");

    const response = proxy(new NextRequest("http://127.0.0.1:3000/courses/test"));
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "connect-src 'self' http://127.0.0.1:9000 ws: wss:;",
    );
  });
});
