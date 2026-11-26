export const environment = {
  production: false,
  apiBaseUrl: '/api',
  // No key in dev: CARTO serves its keyless (watermarked) tiles.
  cartoBasemapKey: '',
  // Terminal emulator origin for QR codes. Empty: derived from this host (`cms.` → `terminal.`).
  terminalOrigin: '',
};
