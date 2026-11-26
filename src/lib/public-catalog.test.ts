import { describe, expect, it } from "vitest";
import { isPublicCatalogEnabled } from "./public-catalog";

describe("public catalog deployment setting", () => {
  it("preserves existing deployments unless explicitly disabled", () => {
    expect(isPublicCatalogEnabled({})).toBe(true);
    expect(isPublicCatalogEnabled({ PUBLIC_CATALOG_ENABLED: "true" })).toBe(true);
  });
  it("closes the catalog for a private college deployment", () => {
    expect(isPublicCatalogEnabled({ PUBLIC_CATALOG_ENABLED: "false" })).toBe(false);
  });
});
