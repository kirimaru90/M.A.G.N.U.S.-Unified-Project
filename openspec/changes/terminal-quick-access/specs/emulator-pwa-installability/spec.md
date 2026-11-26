## MODIFIED Requirements

### Requirement: Service worker pre-caches the application shell

A service worker file (`sw.js`) SHALL be served at the project root and SHALL be registered on page load when `'serviceWorker' in navigator` is true. On `install`, the service worker SHALL pre-cache the application shell, comprising at minimum: `index.html`, `manifest.webmanifest`, the icon set (including the favicon referenced by `index.html`), all files under `suoni/`, **every** JavaScript module under `src/`, the stylesheet, and the marked.js library URL used by the page. No module under `src/` SHALL be left out of the required shell set: a module served from the content cache instead would survive a deploy unpurged, so the first launch after a deploy could pair a new `main.js` with a stale import and fail to boot. Every asset listed in the required shell set SHALL actually be served (return HTTP 200) at its referenced path — in particular `manifest.webmanifest` SHALL exist at the project root. The service worker SHALL use a versioned cache name (e.g., `robco-v8`) so that releases can invalidate the stale shell. The pre-cache list SHALL NOT include any path under `dati/` (the legacy static-content directory has been removed).

The install step SHALL be resilient: assets designated **optional** (e.g., the cross-origin marked.js CDN URL) SHALL be cached individually so that a failure to fetch an optional asset does not reject the `install`. Only the genuinely-required shell set is fetched atomically. A missing or 404-ing optional asset SHALL NOT prevent the service worker from installing and activating.

#### Scenario: Service worker registers successfully on load

- **WHEN** the page loads in a browser that supports service workers
- **THEN** `navigator.serviceWorker.register('sw.js', ...)` SHALL be called with a scope of `./`
- **THEN** registration SHALL succeed without error

#### Scenario: Pre-cache populates the shell on install

- **WHEN** the service worker fires its `install` event for the first time
- **THEN** the cache identified by the current shell version SHALL contain `index.html`, `manifest.webmanifest`, every file in `suoni/`, and the `src/` module files
- **THEN** the install SHALL complete without rejecting

#### Scenario: Every app module is in the shell set

- **WHEN** the `.js` and `.css` files under `src/` (recursively) are compared with the required shell set in `sw.js`
- **THEN** every one of them SHALL be listed (for example `src/api/session.js`, `src/screens/options.js`, `src/state/store.js`)

#### Scenario: Required shell assets are all served

- **WHEN** each path in the required shell set is requested over the network
- **THEN** every one — including `manifest.webmanifest` — SHALL return HTTP 200
- **THEN** the `install` pre-cache SHALL complete without rejecting

#### Scenario: A missing optional asset does not fail install

- **WHEN** an optional pre-cache asset (such as the marked.js CDN URL) is unavailable at install time
- **THEN** the service worker SHALL still complete `install` and proceed to `activate`
- **THEN** only the required shell set determines install success

#### Scenario: Pre-cache contains no legacy content directory entries

- **WHEN** the service worker completes its `install` pre-cache
- **THEN** no cached entry SHALL have a path under `dati/`

#### Scenario: Marked.js is cached on first online load

- **WHEN** the page is loaded online and the service worker is active
- **AND** the page fetches `marked.min.js` from the CDN
- **THEN** the response SHALL be stored in the versioned shell cache

### Requirement: Cache versioning and activation cleanup

The service worker SHALL declare a versioned shell cache name constant and a separate content cache name constant. On its `activate` event, the service worker SHALL delete every cache whose name matches neither of these two constants. The service worker SHALL call `self.skipWaiting()` during `install` and `clients.claim()` during `activate` so that the new worker takes control immediately on next navigation. The service worker SHALL also call `self.skipWaiting()` when it receives a `{ type: "SKIP_WAITING" }` message, so the Options update check can activate a waiting worker even if the install-time call is ever removed.

#### Scenario: Stale caches are deleted on activation

- **WHEN** a new service worker version activates
- **AND** a previous version had cached entries under a cache name that is neither the current shell version nor the content cache name
- **THEN** that stale cache SHALL be deleted as part of `activate`
- **THEN** only the current shell cache and the content cache SHALL remain after activation

#### Scenario: New service worker takes control immediately

- **WHEN** a new service worker version is installed
- **THEN** `self.skipWaiting()` SHALL be called during `install`
- **THEN** `clients.claim()` SHALL be called during `activate`
- **THEN** the next page navigation SHALL be controlled by the new worker

#### Scenario: SKIP_WAITING message activates a waiting worker

- **WHEN** a waiting service worker receives the message `{ type: "SKIP_WAITING" }`
- **THEN** it SHALL call `self.skipWaiting()`
