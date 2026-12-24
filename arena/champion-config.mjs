// Set to the deployed HTTPS API origin when the UI is hosted on GitHub Pages.
// null disables remote submissions on GitHub Pages; self-hosted pages use their
// own origin. Never put credentials or a user-controlled URL in this config.
export const CHAMPION_API_ORIGIN = null;

export function resolveChampionOrigin(location) {
  if (CHAMPION_API_ORIGIN !== null) return CHAMPION_API_ORIGIN;
  const hostname = location?.hostname || '';
  return !hostname || hostname.endsWith('.github.io') || hostname === 'github.io' ? null : '';
}
