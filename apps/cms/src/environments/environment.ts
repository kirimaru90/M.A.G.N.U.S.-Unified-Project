export const environment = {
  production: true,
  apiBaseUrl: 'TODO', // production API URL not yet known
  // Stamped by the Dockerfile from CARTO_BASEMAP_KEY; the placeholder means "no key".
  cartoBasemapKey: 'CARTO_KEY_TODO',
  // Terminal emulator origin for QR codes. Empty: derived from this host (`cms.` → `terminal.`).
  terminalOrigin: '',
};
