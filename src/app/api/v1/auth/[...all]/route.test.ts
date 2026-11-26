import { beforeEach, describe, expect, it, vi } from "vitest";

const { handle, logError } = vi.hoisted(() => ({ handle: vi.fn(), logError: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: {} }));
vi.mock("@/lib/logger", () => ({ logger: { error: logError } }));
vi.mock("better-auth/next-js", () => ({
  toNextJsHandler: () => ({ GET: handle, POST: handle }),
}));

import { GET, POST } from "./route";

describe("authentication service boundary", () => {
  beforeEach(() => vi.resetAllMocks());

  it("returns a safe, traceable 503 when database access throws", async () => {
    handle.mockRejectedValue(new Error("Database password=must-never-reach-the-client"));
    const response = await POST(
      new Request("https://lms.example/api/v1/auth/sign-in/username", {
        method: "POST",
        headers: { "X-Request-ID": "auth-outage-test" },
      }),
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("X-Request-ID")).toBe("auth-outage-test");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(await response.json()).toEqual({
      code: "AUTH_SERVICE_UNAVAILABLE",
      message: "Сервис входа временно недоступен. Попробуйте ещё раз.",
    });
    expect(JSON.stringify(logError.mock.calls)).not.toContain("must-never-reach-the-client");
  });

  it("normalizes server errors returned by the auth library", async () => {
    handle.mockResolvedValue(new Response("Internal database details", { status: 500 }));
    const response = await GET(new Request("https://lms.example/api/v1/auth/get-session"));
    expect(response.status).toBe(503);
    expect(response.headers.get("X-Request-ID")).toBeTruthy();
    expect(await response.text()).not.toContain("Internal database details");
  });

  it.each([200, 401, 403, 429])("preserves auth responses with status %s", async (status) => {
    const original = Response.json(
      status === 200 ? { user: { id: "test-user" } } : { code: "AUTH_ERROR" },
      {
        status,
        headers: status === 200 ? { "Set-Cookie": "session=test; HttpOnly; Path=/" } : {},
      },
    );
    handle.mockResolvedValue(original);

    const response = await POST(
      new Request("https://lms.example/api/v1/auth/sign-in/email", { method: "POST" }),
    );
    expect(response).toBe(original);
    expect(logError).not.toHaveBeenCalled();
  });
});
