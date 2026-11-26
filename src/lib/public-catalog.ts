/** A deployment setting, shared by routes and metadata without loading database secrets. */
export function isPublicCatalogEnabled(
  environment: Record<string, string | undefined> = process.env,
) {
  return environment.PUBLIC_CATALOG_ENABLED !== "false";
}
