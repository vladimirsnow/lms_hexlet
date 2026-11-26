import { describe, expect, it } from "vitest";
import { bootstrapAdmin } from "./bootstrap";

describe("production bootstrap", () => {
  it("requires an explicitly supplied administrator email", () => {
    expect(() => bootstrapAdmin({})).toThrow("--email");
  });
  it("creates only the named administrator with a normalized identity", () => {
    expect(
      bootstrapAdmin({ username: "College.Admin", email: "ADMIN@college.example" }),
    ).toMatchObject({
      username: "college.admin",
      email: "admin@college.example",
      role: "SUPER_ADMIN",
    });
  });
  it("rejects usernames the sign-in provider cannot accept", () => {
    expect(() =>
      bootstrapAdmin({ username: "admin with spaces", email: "admin@college.example" }),
    ).toThrow();
  });
});
