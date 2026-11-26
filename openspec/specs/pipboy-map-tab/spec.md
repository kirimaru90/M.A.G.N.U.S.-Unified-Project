# pipboy-map-tab Specification

## Purpose

A `MAPPA` first-level tab on the `apps/pip-boy` character sheet rendering the current campaign's map. Leaflet is vendored for offline use, the CARTO dark basemap is Fallout-filtered, attribution is presented briefly then collapses to Credits, the view is constrained by the campaign config, and level-of-detail, the zone breadcrumb, and marker bloom/collapse animation all follow the map geometry rather than authored thresholds.
## Requirements
### Requirement: MAPPA tab renders the campaign map

The character sheet SHALL provide a `MAPPA` first-level tab rendering the current campaign's map from `GET /campaigns/:id/map`.

The tab SHALL follow the per-tab lazy-fetch pattern already used by `NOTES` (`src/tabs/notes.js:14`): render synchronously, paint a skeleton, and fill in when its own fetch resolves. A failed fetch SHALL degrade to an empty map with a CRT-consistent Italian message, never a crash or a blank pane.

The tab SHALL NOT filter places by visibility. The API returns only what the caller may see; the client SHALL render what it receives.

#### Scenario: Map tab loads
- **WHEN** the user selects the `MAPPA` tab
- **THEN** a Leaflet map renders inside the content pane, centred on the campaign's configured start position and zoom

#### Scenario: Failed load degrades
- **WHEN** the map request fails
- **THEN** the tab shows an Italian offline-consistent message and the sheet remains usable

### Requirement: Leaflet is vendored, not fetched

Leaflet SHALL be committed under `apps/pip-boy/src/vendor/` and imported as a relative ES module. The app SHALL NOT load Leaflet, its stylesheet, or any part of it from a CDN, so an installed PWA has its map library available offline.

#### Scenario: No CDN dependency for the library
- **WHEN** the map tab's module graph is inspected
- **THEN** Leaflet resolves to a path under `src/vendor/` and no cross-origin script or stylesheet is required to render the map

### Requirement: Fallout-filtered CARTO basemap

The tile layer SHALL use CARTO's label-free dark basemap. Its attribution is specified separately below.

Every tile request SHALL carry the CARTO basemap key as a `key` query parameter. The key SHALL be stamped into the shipped source at image-build time from the `CARTO_BASEMAP_KEY` build argument and SHALL NOT be committed to the repository. When the source is unstamped (the build-time placeholder is still present) or the stamped value is empty, tile URLs SHALL omit the `key` parameter entirely rather than send the placeholder, so the map degrades to the provider's keyless tiles instead of failing.

The basemap SHALL be tinted in the **active phosphor theme's colour** by tinting each tile's pixels once, when the tile loads, through the shared map core's tinted tile layer. No CSS or SVG filter SHALL be applied to the tile pane or its tiles, so panning and zooming only transform already-tinted bitmaps and never re-run the tint per frame. Tile images SHALL be requested as CORS requests (`crossOrigin="anonymous"`) so their pixels can be read.

The tint SHALL map each pixel's luminance through a **tone curve per surface** rather than a single linear gain, and SHALL then tint the result with the theme's RGB colour, desaturated toward its own luminance by a fixed saturation token. The tint SHALL be built from the same RGB triplet that drives `--phosphor-rgb`, applied from the same choke point that applies the theme, so a theme added later tints the map without a separate tuning step.

Water SHALL be separated from land by its colour cast, so its level is set independently of the land's. The basemap SHALL keep this luminance order in every theme: **water below land, land below coastlines and roads, roads below markers**. Water SHALL NOT be the brightest large surface on the map. The levels and the saturation are design tokens of this capability. Each tinted pixel SHALL match the shared core's reference tint function within 2/255 per channel.

A tile SHALL first become visible already tinted: an untinted tile SHALL never be shown. A theme change SHALL re-tint the tiles of an already-mounted map in place, keeping the same tile elements, without remounting the map, without a network request for tiles already loaded, and without showing untinted tiles in between.

Because `pipboy.css:209` (`.pb-screen * { text-shadow: inherit }`) force-inherits the phosphor glow onto every descendant, the tile pane SHALL explicitly reset `text-shadow` so the glow does not smear the tiles. The CRT overlays SHALL continue to render above the map.

#### Scenario: Tiles are tinted per tile, not filtered
- **WHEN** the map tab is mounted and its tiles have loaded
- **THEN** each tile is a canvas whose sampled pixel equals the expected tinted colour for the active theme, and neither the tile pane nor any tile has a computed `filter` other than `none`

#### Scenario: Tile requests are CORS requests
- **WHEN** the map tab requests a basemap tile
- **THEN** the request is made in CORS mode without credentials

#### Scenario: Map tint follows the theme
- **GIVEN** the map tab is mounted under the `VERDE` theme with its tiles loaded
- **WHEN** the user switches the theme to `AMBRA`
- **THEN** the same tile elements are repainted with the amber tint, and the map is not remounted

#### Scenario: Water sits below land
- **GIVEN** any phosphor theme
- **WHEN** the tint's output for the measured water colour and the measured land colour is compared
- **THEN** the water's output luminance is lower than the land's, and both are lower than the output for a road

#### Scenario: A failed tile does not break the tab
- **GIVEN** a tile response cannot be read (network failure or missing CORS permission)
- **WHEN** the map tab loads that tile
- **THEN** the tile stays blank, the other tiles and the markers still render, and the tab does not throw

#### Scenario: Tile requests carry the stamped key
- **GIVEN** the app was built with a non-empty `CARTO_BASEMAP_KEY`
- **WHEN** the map tab requests a basemap tile
- **THEN** the tile URL's query string contains `key=` followed by that value

#### Scenario: Unstamped source sends no key
- **GIVEN** the source still contains the build-time placeholder
- **WHEN** the map tab requests a basemap tile
- **THEN** the tile URL has no `key` query parameter and the placeholder text appears nowhere in it

### Requirement: Map view is constrained by the campaign config

The map SHALL honour the campaign's `minZoom`, `maxZoom`, and `bounds`. A pan that would leave the configured bounds SHALL be resisted, and zoom SHALL be clamped to the configured range.

The **effective** minimum zoom SHALL be the greater of `config.minZoom` and the zoom at which the configured bounds fit the current viewport, so the player cannot zoom out to a view wider than the bounds. Because that zoom depends on the canvas size, the effective minimum SHALL be recomputed whenever the canvas is resized (window resize or immersive toggle), and a current zoom below the new minimum SHALL be raised to it. The effective minimum SHALL never exceed `config.maxZoom`.

Derived zooms (focus, reveal, open, separate) SHALL be clamped to the effective range, not the raw config range.

#### Scenario: Pan is bounded
- **WHEN** the user drags beyond the configured bounds
- **THEN** the view is constrained back inside them

#### Scenario: Zoom is clamped
- **WHEN** the user attempts to zoom past the configured maximum
- **THEN** the zoom does not exceed it

#### Scenario: A non-default range is honoured
- **GIVEN** a campaign whose config sets `minZoom` 8 and `maxZoom` 12
- **WHEN** the user attempts to zoom to 5 and then to 15
- **THEN** the zoom stops at 8 and at 12 respectively

#### Scenario: Zoom out stops at the bounds
- **GIVEN** bounds that fit the viewport at zoom 7 and `config.minZoom` 3
- **WHEN** the user zooms out as far as possible
- **THEN** the zoom does not go below 7

#### Scenario: Entering immersive raises the minimum with the canvas
- **GIVEN** the map is at the effective minimum zoom
- **WHEN** the canvas grows by entering immersive mode
- **THEN** the effective minimum is recomputed against the new size and the zoom is raised if it now lies below it

### Requirement: Places render by icon, resolved at render time

Each visible place SHALL render a marker bearing its icon: its own `icon` key when set, otherwise its type's default key, resolved **at render** (`place.icon ?? PLACE_TYPES[place.type].icon`) rather than copied at creation, so changing a type's default updates every place that never overrode it.

Icon keys SHALL resolve against a built-in inline-SVG set shipped with the app, following the existing inline-SVG convention. An unknown key SHALL fall back to the type's default rather than rendering nothing.

#### Scenario: Place uses its type's default icon
- **WHEN** a place has no `icon` of its own
- **THEN** its marker renders its type's default icon

#### Scenario: Place overrides its icon
- **WHEN** a place sets an `icon` key
- **THEN** its marker renders that icon instead of its type's default

### Requirement: Level of detail follows viewport containment, not an authored zoom

Visibility SHALL derive from geometry alone. Let `vr` be **half the map viewport's shorter side, expressed in metres** at the current zoom and centre, and `R(p)` the effective radius defined by `api-campaign-map`. Then:

```
APERTA(p)  =  p.hasLocalMap && p has children && vr <= R(p)
DENTRO(p)  =  p.hasLocalMap && dist(centre, p) <= R(p)

visible(p) =  every ancestor of p is APERTA  &&  p is not APERTA
```

There SHALL be no authored per-place zoom threshold. A place's children appear when the viewport fits inside its circle — so a large region opens early and a small room opens late, without either being configured.

Visibility SHALL depend on zoom only, never on the centre's position: at a zoom where a zone is open, its children SHALL render whether or not the viewport is centred on it. A place that is `APERTA` SHALL NOT render its own marker — its children render in its place.

#### Scenario: Zooming into a zone reveals its children
- **GIVEN** the map is showing top-level zone markers
- **WHEN** the user zooms in until the viewport fits within a zone's radius
- **THEN** that zone's marker is replaced by its children's markers

#### Scenario: Children stay visible when the centre moves off them
- **GIVEN** a zone is open and its children are rendered
- **WHEN** the user pans so the centre leaves that zone
- **THEN** the children remain rendered — only the breadcrumb changes

#### Scenario: The same zoom shows different tiers in different places
- **GIVEN** two zones of very different radius
- **WHEN** the user views each at the same zoom level
- **THEN** the larger zone may be open while the smaller is not, because the tier follows the area in view

#### Scenario: A place without a local map never opens
- **WHEN** the user zooms fully in over a place with `hasLocalMap: false`
- **THEN** its marker remains and no children appear

### Requirement: Zone indicator shows the entered chain as a breadcrumb

The tab SHALL display a zone indicator naming the chain of places the viewport is currently inside: the deepest place that is both `APERTA` and `DENTRO`, preceded by its ancestors, separated by `›`. The indicator SHALL be presented as a floating overlay over the top of the map canvas rather than a reserved layout row, so it is available in both normal and immersive modes without reserving vertical space, and SHALL NOT intercept map gestures beneath it.

A place SHALL NOT appear in the breadcrumb unless it is `APERTA`, so the indicator never names a tier that is not being rendered. When the centre is inside no open place, the indicator SHALL show the map's root label, which SHALL be **`Terre contaminate`**. The root label SHALL be shown **only** in that case: it SHALL NOT appear alongside any named level.

The indicator SHALL show at most the **last three** levels of the chain — the three deepest. When the chain is deeper than three, the indicator SHALL lead with an elision marker (`…`) to signal the omitted ancestry.

When two candidate places both contain the centre, the one with the **smallest effective radius** SHALL win. The deepest entry SHALL be emphasised.

The chain SHALL be truncated from the **left** when it exceeds the available width, keeping the deepest entries — where you are matters more than distant ancestry.

#### Scenario: Root label when inside nothing
- **GIVEN** the viewport centre is inside no open place
- **WHEN** the indicator renders
- **THEN** it shows `Terre contaminate` and no other level

#### Scenario: Breadcrumb names the entered chain
- **GIVEN** the viewport is inside a region, inside a vault within it
- **WHEN** the indicator renders
- **THEN** it reads `REGION › VAULT`, with the deepest entry emphasised, and does not include `Terre contaminate`

#### Scenario: Chain deeper than three is elided from the left
- **GIVEN** the viewport is inside four nested open places `A › B › C › D`
- **WHEN** the indicator renders
- **THEN** it shows `… › B › C › D` — the last three levels, led by an elision marker, with `D` emphasised

#### Scenario: Breadcrumb never names an unopened tier
- **GIVEN** the viewport is centred over a room deep inside a vault, but zoomed far out so only zone markers render
- **WHEN** the indicator renders
- **THEN** it shows `Terre contaminate`, not the room's chain

#### Scenario: Breadcrumb follows the centre
- **GIVEN** a zone is open and the viewport is centred inside a vault within it
- **WHEN** the user pans out of the vault but stays within the zone
- **THEN** the breadcrumb drops the vault and names the zone alone

#### Scenario: Overlapping zones resolve to the tighter one
- **GIVEN** the centre lies inside two zones whose circles overlap
- **WHEN** the indicator renders
- **THEN** it names the zone with the smaller effective radius

#### Scenario: Breadcrumb is available in immersive mode
- **GIVEN** the map tab is in immersive mode with the sheet chrome hidden
- **WHEN** the indicator renders
- **THEN** the breadcrumb overlay is visible over the map canvas and still names the entered chain, and a pan or zoom beneath it reaches the map

### Requirement: Places bloom out of and collapse into their zone

When a place becomes `APERTA`, its children's markers SHALL animate **from the on-screen position of the nearest ancestor that was visible before the transition** to their own positions, while that ancestor's own marker dissolves. When a place stops being `APERTA`, its children SHALL animate into the nearest ancestor that will be visible after the transition, while that ancestor's marker re-forms.

Both directions SHALL run for **800 ms** and SHALL use the **same** easing curve — `cubic-bezier(.16, 1, .3, 1)` — and NOT mirrored curves. A time-reversed ease-out is an ease-in, which relocates the curve's imperceptible tail to the start of the exit where it reads as several hundred milliseconds of lag; the two directions must therefore share one curve to feel like one gesture.

Animation SHALL be driven by zoom transitions only; panning SHALL NOT animate. State SHALL be computed against the **destination** zoom so the animation runs alongside the map's own zoom rather than after it, and animation offsets SHALL be projected at that destination zoom.

Markers SHALL persist across redraws and be reconciled by difference; a redraw that destroys and rebuilds the marker set cannot animate.

#### Scenario: Children bloom out of their zone
- **WHEN** the user zooms in far enough to open a zone
- **THEN** its children's icons animate outward from that zone's icon position as the zone's own icon dissolves

#### Scenario: Children collapse back in
- **WHEN** the user zooms out far enough to close an open zone
- **THEN** its children's icons animate inward to that zone's position as the zone's icon re-forms

#### Scenario: A multi-tier jump animates from what was actually on screen
- **GIVEN** a single zoom step opens both a region and a vault inside it, so the vault's icon was never rendered
- **WHEN** the vault's rooms appear
- **THEN** they animate from the region's icon — the deepest ancestor that was actually visible — not from the vault's never-rendered position

#### Scenario: Panning does not animate
- **WHEN** the user pans without changing zoom
- **THEN** no markers bloom or collapse

### Requirement: The map tab has an immersive full-screen mode

The `MAPPA` tab SHALL provide an **immersive mode** that expands the Leaflet canvas to fill the entire CRT screen. While immersive, the sheet's surrounding chrome SHALL be hidden: the PA header, the first-level tab bar, the subtab row, the resource band, the footer, and the reserved breadcrumb row. The physical bezel and the CRT overlays (scanline, vignette, sweep) SHALL remain — the map fills the Pip-Boy screen and does not escape the device.

Immersive mode SHALL be **ephemeral view state**: it SHALL default to off whenever the sheet is opened or the tab is re-mounted, and SHALL NOT be persisted.

Ownership of the mode SHALL rest with the sheet shell, which owns the chrome being hidden; the map tab SHALL request entering and leaving immersive mode rather than reaching outside its own container to hide sibling chrome directly.

#### Scenario: Entering immersive expands the map
- **WHEN** the user activates the immersive toggle on the `MAPPA` tab
- **THEN** the PA header, first-level tab bar, subtab row, resource band, footer, and breadcrumb row are hidden and the map canvas fills the CRT screen, with the bezel and CRT overlays still rendered

#### Scenario: Immersive resets on re-mount
- **GIVEN** the map tab is in immersive mode
- **WHEN** the sheet is re-opened or the `MAPPA` tab is re-mounted
- **THEN** the tab renders in normal (non-immersive) mode

### Requirement: Immersive mode is exitable without the tab bar

Because immersive mode hides the first-level tab bar, the `MAPPA` tab SHALL provide its own exit affordances so the user is never trapped: a visible toggle control in the canvas's corner control cluster (alongside the search lens), **and** the `Escape` key. Activating either SHALL leave immersive mode and restore the sheet's normal chrome.

This is a deliberate, scoped exception to the invariant that the first-level tab bar is always visible: the invariant holds in normal mode, and immersive mode substitutes an explicit exit for it.

#### Scenario: Exit via the toggle control
- **GIVEN** the map tab is in immersive mode
- **WHEN** the user activates the immersive toggle control
- **THEN** immersive mode ends and the sheet's normal chrome — including the first-level tab bar — is restored

#### Scenario: Exit via Escape
- **GIVEN** the map tab is in immersive mode
- **WHEN** the user presses `Escape`
- **THEN** immersive mode ends and the sheet's normal chrome is restored

### Requirement: Level of detail is revalidated when the canvas is resized by a mode toggle

Because visibility is a function of viewport size — `vr` (half the viewport's shorter side, in metres) derives from `map.getSize()` — entering or leaving immersive mode changes the visible-place set. On each toggle the tab SHALL call `map.invalidateSize()` so Leaflet re-measures its container, then re-sync the marker set and the breadcrumb to the new viewport radius. When the resize animates, `invalidateSize()` SHALL run against the canvas's **final** size, not an intermediate one.

#### Scenario: Toggling immersive re-syncs the visible markers
- **GIVEN** the map is showing a set of markers at the current zoom
- **WHEN** the user enters immersive mode, enlarging the canvas
- **THEN** Leaflet re-measures the container and the visible marker set and breadcrumb are recomputed for the enlarged viewport, so no stale tiles or off-centre view remain and the level of detail matches the new size

### Requirement: The map surface owns horizontal gestures

Over the map, a horizontal drag SHALL pan the map and SHALL NOT trigger the sheet's swipe navigation. The map container SHALL be exempt from the swipe handler described by `pipboy-sheet-navigation`.

In **normal** mode, leaving the `MAPPA` tab SHALL remain possible via the first-level tab bar, which is visible. In **immersive** mode the first-level tab bar is hidden; leaving immersive mode (via the tab's own exit affordances — the immersive toggle or `Escape`) SHALL restore the tab bar, which then navigates away as usual. The map tab SHALL therefore never leave the user without a way out, in either mode.

#### Scenario: Horizontal drag pans instead of navigating
- **GIVEN** the `MAPPA` tab is active
- **WHEN** the user drags horizontally across the map past the swipe distance threshold
- **THEN** the map pans and the active tab is unchanged

#### Scenario: The tab bar still navigates away
- **GIVEN** the `MAPPA` tab is active in normal mode
- **WHEN** the user taps another first-level tab
- **THEN** that tab becomes active

#### Scenario: Immersive leaves an explicit way out
- **GIVEN** the `MAPPA` tab is in immersive mode, with the first-level tab bar hidden and the map owning horizontal gestures
- **WHEN** the user activates the immersive toggle or presses `Escape`
- **THEN** immersive mode ends, the first-level tab bar is restored, and normal tab navigation is available again

### Requirement: Selecting a marker centres it and opens a description popup

Selecting a rendered place marker — by pointer or keyboard — SHALL centre the map on that place and open a popup naming the place and showing its `desc`. The popup SHALL use the map's existing phosphor popup styling.

The popup SHALL persist only while its place's marker is rendered. When the place becomes `APERTA`, or is panned out of the visible set, its marker is removed and the popup SHALL close with it. Selecting a different marker SHALL move the popup to the new place.

#### Scenario: Tapping a marker opens its description
- **WHEN** the user selects a visible place marker
- **THEN** the map centres on that place and a popup shows the place's name and description

#### Scenario: Popup closes when its place opens
- **GIVEN** a place's popup is open
- **WHEN** the view zooms until that place becomes `APERTA` and its marker is removed
- **THEN** the popup closes

#### Scenario: Popup closes when panned off
- **GIVEN** a place's popup is open
- **WHEN** the user pans until that place leaves the visible set
- **THEN** the popup closes

### Requirement: The popup offers "Vedi mappa" for a place with a local map

The description popup SHALL present a **Vedi mappa** action if and only if the place has a local map — `hasLocalMap` is true and the place has at least one child. A place that cannot open SHALL NOT present the action.

Activating **Vedi mappa** SHALL centre the place and zoom to the **least** zoom at which the place is `APERTA` — the framing at which the place's whole circle just fits the viewport, so its interior is shown in full. The target zoom SHALL be derived from the place's effective radius, not authored, and SHALL be clamped to the campaign's `[minZoom, maxZoom]`.

#### Scenario: A place with an interior offers the action
- **WHEN** the popup opens for a place with `hasLocalMap` and children
- **THEN** it presents a **Vedi mappa** action

#### Scenario: A leaf place does not offer the action
- **WHEN** the popup opens for a place with no local map or no children
- **THEN** it presents no **Vedi mappa** action

#### Scenario: Vedi mappa opens the interior
- **GIVEN** the popup for a place with a local map is open
- **WHEN** the user activates **Vedi mappa**
- **THEN** the map centres on the place and zooms until the place is `APERTA` and its children render, framing its whole interior

### Requirement: A place can be focused, revealing it when hidden

The tab SHALL provide a single focus operation that centres a place and opens its description popup. When the place's marker is **not** currently rendered — because an ancestor is not yet `APERTA` — the operation SHALL first move the view into the zoom window at which the place's marker renders (every ancestor `APERTA`, the place itself not `APERTA`), and open the popup once the marker exists.

Both selecting a marker and selecting a search result SHALL be expressed through this operation, so the two paths reach the same end state.

#### Scenario: Focusing a hidden place reveals it
- **GIVEN** a place whose marker is not currently rendered because its zone is closed
- **WHEN** the place is focused
- **THEN** the view moves until the place's marker renders and its popup opens

#### Scenario: Focus and tap reach the same state
- **GIVEN** a place whose marker is currently rendered
- **WHEN** the place is focused
- **THEN** the resulting centre and open popup match what selecting that marker produces

### Requirement: The map provides name search that focuses the selection

The tab SHALL present a lens control in a corner over the map that toggles a search field with autocomplete. The field SHALL match the typed text against place **names** across the whole set of places the client received, case-insensitively and accent-insensitively. Selecting a result SHALL focus that place.

The search index SHALL be the received set only. Because the API strips non-public places and their subtrees server-side, the search SHALL NOT be able to name a place the client was not sent.

The control SHALL sit within the map's no-swipe region so interacting with it does not leave the tab, and SHALL be dismissible.

#### Scenario: Lens toggles the search field
- **WHEN** the user activates the lens control
- **THEN** a search field with autocomplete appears over the map

#### Scenario: Search matches names accent-insensitively
- **GIVEN** a place named `Città Vecchia`
- **WHEN** the user types `citta`
- **THEN** that place appears in the autocomplete results

#### Scenario: Selecting a result focuses the place
- **GIVEN** the search lists a place whose marker is not currently rendered
- **WHEN** the user selects it
- **THEN** the view reveals the place's marker and opens its popup — the same end state as tapping the marker

#### Scenario: Search cannot surface a non-public place
- **GIVEN** a non-admin session whose map response omitted a non-public place
- **WHEN** the user searches for that place's name
- **THEN** it does not appear in the results

### Requirement: Focus and open zooms are derived, pure, and unit-testable

The zoom for **Vedi mappa** (the least zoom at which a place is `APERTA`) and the zoom for revealing a hidden place's marker (a zoom within the window where every ancestor is `APERTA` and the place is not) SHALL be computed as pure functions of the place's effective radius, the viewport, and the campaign zoom range — with no DOM and no Leaflet instance — matching the existing `isOpen`/`isInside`/`effectiveRadius` predicates so both agree at the boundary they share.

#### Scenario: Contain zoom agrees with the open predicate
- **GIVEN** a place and the zoom returned by the contain-zoom helper
- **WHEN** `isOpen` is evaluated at that zoom
- **THEN** the place is `APERTA`, and at one integer zoom step further out it is not

#### Scenario: A larger zone contains at a lower zoom than a smaller one
- **GIVEN** two places of very different effective radius
- **WHEN** their contain zooms are computed
- **THEN** the larger place's contain zoom is the lower number

### Requirement: Basemap attribution is linked, permanent by default, and can be switched to a timed collapse

Leaflet's built-in attribution control SHALL remain disabled (`attributionControl: false`); its "Leaflet" prefix is not required on screen, since Leaflet's BSD-2 notice is retained in the vendored source.

Instead the map SHALL render its own attribution line, in the map's phosphor styling, in a corner of the map canvas, reading `© OpenStreetMap contributors, © CARTO`. "OpenStreetMap contributors" SHALL be a link to `https://www.openstreetmap.org/copyright` and "CARTO" a link to `https://carto.com/attribution`; both SHALL open outside the app (new browsing context, `rel="noopener"`). The line SHALL be legible against the filtered tiles.

The line's lifetime SHALL be governed by a single exported configuration constant, `ATTRIBUTION_COLLAPSE_MS`, in the Pip-Boy basemap module — the one place an operator changes to switch modes:

- **`null` (the shipped default) — permanent mode.** The line SHALL be present for the entire time the map is displayed: it SHALL NOT collapse on a timer, fade out, or be hidden by pan, zoom, or immersive mode. This is the mode that meets the CARTO Basemaps Terms.
- **A positive number of milliseconds — collapse mode.** On entering the `MAPPA` tab the line SHALL be shown and SHALL be removed automatically after that many milliseconds; it SHALL NOT reappear on pan or zoom within the same visit, and SHALL be presented again on each new visit to the tab. `5000` reproduces the previous behaviour, which follows the OSM Foundation's Attribution Guidelines ("automatically after five seconds") but **not** the CARTO Basemaps Terms; the constant's comment SHALL say so.

The mode is an operator/deploy decision, not a player preference: it SHALL NOT appear in the settings popup and SHALL NOT be persisted per user. A test-only global override (as the previous `__PB_MAP_ATTRIBUTION_MS__`) MAY replace the constant so both modes are testable in one build.

In both modes the full attribution SHALL remain reachable at any time from the `CREDITI` entry of the settings popup.

The line SHALL NOT block map interaction outside its links: a pan or zoom gesture beginning on the line's non-link area SHALL reach the map.

#### Scenario: Attribution is present on entering the tab
- **WHEN** the user selects the `MAPPA` tab
- **THEN** a line containing "OpenStreetMap contributors" and "CARTO" is visible over the map

#### Scenario: Default mode does not collapse
- **GIVEN** `ATTRIBUTION_COLLAPSE_MS` is `null`
- **WHEN** more than five seconds pass and the user pans and zooms
- **THEN** the attribution line is still visible

#### Scenario: Default mode survives immersive mode
- **GIVEN** `ATTRIBUTION_COLLAPSE_MS` is `null`
- **WHEN** the user enters the map's immersive full-screen mode
- **THEN** the attribution line is visible over the enlarged map

#### Scenario: Collapse mode removes the line after the configured delay
- **GIVEN** `ATTRIBUTION_COLLAPSE_MS` is a positive delay
- **WHEN** that delay elapses after entering the tab
- **THEN** the attribution line is no longer displayed, and it does not reappear on pan or zoom

#### Scenario: Collapse mode presents the line again on re-entry
- **GIVEN** `ATTRIBUTION_COLLAPSE_MS` is a positive delay and the line has collapsed
- **WHEN** the user leaves and re-enters the `MAPPA` tab
- **THEN** the attribution line is visible again

#### Scenario: Credits stay reachable in either mode
- **WHEN** the user opens the settings popup and selects `CREDITI`
- **THEN** the OpenStreetMap and CARTO attribution is shown in full

#### Scenario: Both names are linked
- **WHEN** the attribution line is inspected
- **THEN** "OpenStreetMap contributors" links to `https://www.openstreetmap.org/copyright` and "CARTO" links to `https://carto.com/attribution`, each with `target="_blank"` and `rel` containing `noopener`

#### Scenario: Leaflet's own control is never rendered
- **WHEN** the map is open, before and after a zoom
- **THEN** no `.leaflet-control-attribution` element exists

#### Scenario: Attribution does not obstruct the map
- **WHEN** the user starts a pan on the attribution line outside its links
- **THEN** the gesture reaches the map and the view moves

### Requirement: The popup offers CODEX for a linked visible entry

The description popup SHALL present a `CODEX` action if and only if the place carries a `codexEntryId` **and** that id is among the entries returned by the character's codex read (`GET /campaigns/:cid/characters/:id/codex`). The tab SHALL fetch the codex once per mount, alongside the map, for this purpose. A failed codex fetch SHALL simply leave the action out and SHALL NOT affect the map.

Activating `CODEX` SHALL switch the sheet to `INFO › Codex` opened on that entry's detail, per `pipboy-codex`.

#### Scenario: Linked visible entry offers CODEX
- **GIVEN** a place whose `codexEntryId` names an entry the character can see
- **WHEN** its popup opens
- **THEN** a `CODEX` action is shown, and activating it opens that entry's detail under `INFO › Codex`

#### Scenario: Link to a hidden entry offers nothing
- **GIVEN** a place whose `codexEntryId` names a private entry the character is not listed on
- **WHEN** its popup opens
- **THEN** no `CODEX` action is shown

#### Scenario: Unlinked place offers nothing
- **WHEN** the popup opens for a place with no `codexEntryId`
- **THEN** no `CODEX` action is shown

### Requirement: The map tab can be opened focused on a place

The tab SHALL accept a one-shot intent naming a place `slug`, passed by the sheet when another tab requests it per `pipboy-sheet-navigation`. Once the map and its places have loaded, if the slug names a place in the projected map, the tab SHALL apply the focus operation to it (*A place can be focused, revealing it when hidden*). This centres the place, reveals it if its zone is closed, and opens its popup. If the slug matches no place, the tab SHALL open as it does on an ordinary visit. The intent SHALL be consumed once and SHALL NOT re-apply on later visits to the tab.

#### Scenario: Opening focused from the codex
- **GIVEN** a codex entry linked to `Vault 111`, a place inside a closed zone
- **WHEN** the user activates the entry's `MAPPA` button
- **THEN** the `MAPPA` tab opens with the view moved until `Vault 111` renders, centred, with its popup open

#### Scenario: Intent is one-shot
- **GIVEN** the map was opened focused on a place
- **WHEN** the user leaves the tab and returns to it by tapping `MAPPA`
- **THEN** the map opens as it would on any ordinary visit, and the focus operation is not applied again

### Requirement: The map view is retained within a sheet

The map's view (centre and zoom) SHALL be remembered for the life of the mounted character sheet. The first mount of the `MAPPA` tab in a sheet SHALL start from the campaign's configured start position and zoom; every later mount in the same sheet SHALL start from the last view the player left it at, instead of the start position. This covers returning to `MAPPA` from another tab, returning after following a popup's CODEX action, and any redraw of the tab caused by another part of the sheet (for example a PA change in the header).

A mount opened focused on a place (a codex entry's `MAPPA` action) SHALL focus that place as before, overriding the remembered view; the view it settles on then becomes the remembered view.

The remembered view SHALL still obey the campaign's zoom range and bounds: a remembered zoom outside the effective range SHALL be clamped to it.

The remembered view SHALL belong to the sheet: opening a sheet — including opening another character's sheet, or reopening the same one from the dossier — SHALL start the map from the campaign's configured start position again.

#### Scenario: Returning to the map keeps the view
- **GIVEN** the user has panned and zoomed the map away from the start view
- **WHEN** the user switches to another tab and back to `MAPPA`
- **THEN** the map shows the same centre and zoom the user left it at

#### Scenario: A header change does not reset the map
- **GIVEN** the map is panned and zoomed away from the start view and immersive mode is off
- **WHEN** the user changes the PA count with the header's +/- control
- **THEN** the map shows the same centre and zoom as before

#### Scenario: A focused open overrides the remembered view
- **GIVEN** the map was left at a remembered view
- **WHEN** the user opens a place on the map from a codex entry's `MAPPA` action
- **THEN** the map focuses that place, and a later return to `MAPPA` from another tab resumes from that focused view

#### Scenario: A new sheet starts from the configured view
- **GIVEN** the map was panned away from the start view in one character's sheet
- **WHEN** the user opens another character's sheet and selects `MAPPA`
- **THEN** the map is centred on the campaign's configured start position and zoom

### Requirement: Colliding markers are decluttered by type priority

After the level-of-detail rule selects the visible places, markers whose on-screen icon boxes (each 26 px square, plus a fixed padding) would intersect at the current zoom SHALL be resolved so that no two rendered markers overlap.

Resolution SHALL be greedy over the visible places in priority order. The type priority, highest first, SHALL be:

```
1  region
2  settlement = vault
3  landmark   = poi
4  building
5  room
```

Ties within a rank SHALL be broken by larger effective radius, then by name, then by slug, so the outcome is deterministic. Each place in order SHALL be **placed** if its box intersects no already-placed box; otherwise it SHALL be **absorbed** by the highest-priority placed marker it intersects. An absorbed place SHALL NOT render a marker.

A place targeted by focus (marker tap, search, or the codex's MAPPA) SHALL be placed first, ahead of priority, for as long as its popup is open, so a focused place is never hidden by the declutter.

Collision SHALL be computed in projected pixel space at the zoom being shown. It therefore depends on zoom and canvas size only, never on the centre: panning SHALL NOT change which markers are absorbed. The declutter SHALL be recomputed on the same events that recompute level of detail: against the destination zoom at the start of a zoom transition, at its end, and after a canvas resize.

The declutter SHALL be a pure function of the visible places, their projected positions, priority, and the focused slug, with no DOM or Leaflet dependency, so it is unit-testable.

#### Scenario: Overlapping top-level places collapse into the higher-priority one
- **GIVEN** a settlement and a poi, both top-level, whose icons overlap at the current zoom
- **WHEN** the map renders
- **THEN** only the settlement's marker renders and the poi is absorbed by it

#### Scenario: Ties are deterministic
- **GIVEN** two overlapping landmarks of equal effective radius
- **WHEN** the map renders repeatedly
- **THEN** the same one, the first by name, is placed every time

#### Scenario: Zooming in releases absorbed places
- **GIVEN** a poi absorbed by a settlement
- **WHEN** the user zooms in until their icons no longer overlap
- **THEN** the poi's marker renders again

#### Scenario: Panning does not change absorption
- **WHEN** the user pans without changing zoom
- **THEN** the set of placed and absorbed markers is unchanged

#### Scenario: A searched place is never hidden by the declutter
- **GIVEN** a poi that would be absorbed by a nearby settlement at its reveal zoom
- **WHEN** the user selects the poi from search
- **THEN** the poi's marker renders with its popup open, and the settlement is the one treated as colliding

### Requirement: An absorbing marker shows a count and leads to the hidden places

A placed marker that has absorbed one or more places SHALL display a badge reading `+N`, where N is the number of places it absorbed. The badge SHALL be part of the marker and SHALL move with it.

The absorbing marker's popup SHALL include, below its description, a line **"Nelle vicinanze:"** followed by the absorbed places' names in priority order.

Activating the badge SHALL centre the map on the absorbed group (the absorbing place and its absorbed places) and zoom to the **least integer zoom greater than the current one at which no two members of the group collide**. This is derived from the group's closest pair of members: each zoom step doubles projected distances, so the target is `current + ceil(log2(threshold / closest pair distance))`. The target SHALL be clamped to the effective zoom range. A group that cannot be separated within the range, such as places at identical coordinates, SHALL zoom to the effective maximum. Activating the badge SHALL NOT open the popup.

When the absorption set changes during a zoom transition, an absorbed place SHALL collapse into its absorbing marker, and a released place SHALL bloom out of it. Both SHALL use the existing bloom/collapse animation, duration and curve.

#### Scenario: Badge counts the absorbed places
- **GIVEN** a settlement that absorbs two pois
- **WHEN** the map renders
- **THEN** the settlement's marker shows a `+2` badge

#### Scenario: Popup lists the nearby hidden places
- **WHEN** the user taps a marker that shows a `+2` badge
- **THEN** its popup shows "Nelle vicinanze:" followed by the two absorbed names

#### Scenario: Tapping the badge separates the group
- **WHEN** the user taps a marker's `+N` badge
- **THEN** the map zooms in to the least zoom at which the group's markers no longer overlap, and every member renders its own marker

#### Scenario: An inseparable group stops at the maximum zoom
- **GIVEN** two places at identical coordinates
- **WHEN** the user taps the badge
- **THEN** the map zooms to the effective maximum zoom and does not exceed it

#### Scenario: Absorption animates like a zone collapse
- **WHEN** a zoom-out causes a poi to be absorbed by a settlement
- **THEN** the poi's icon animates into the settlement's icon over 800 ms with the shared easing curve

### Requirement: Colliding labels are hidden, icons are kept

After markers are placed, a second pass SHALL resolve label collisions. Each placed marker's label box (its rendered name beneath the icon) SHALL be tested in the same priority order against every placed icon box and every already-shown label box. A label that would intersect any of them SHALL be hidden, while its icon remains rendered and interactive.

The label pass SHALL be recomputed whenever the marker declutter is. A hidden label's name SHALL remain reachable through the marker's popup and through search.

#### Scenario: A lower-priority label yields
- **GIVEN** two placed markers whose icons do not overlap but whose labels do
- **WHEN** the map renders
- **THEN** the higher-priority marker's label shows, the lower-priority marker's label is hidden, and both icons render

#### Scenario: A label overlapping another icon yields
- **GIVEN** a marker whose label would cover a neighbouring icon
- **WHEN** the map renders
- **THEN** that label is hidden

### Requirement: Markers stand out from the map by luminance

Map markers SHALL stay within the active phosphor theme's own colours. No colour from another theme SHALL be introduced. Markers SHALL stand out from the basemap by **luminance**, not by hue:

- **Icons** SHALL be drawn in the theme's bright phosphor colour (`--phosphor-bright`). They SHALL be cut out of the map by a dark halo in the screen background colour, then given a glow in the phosphor colour.
- **`+N` badges** SHALL be drawn in the bright phosphor colour on the screen background.
- **Labels** SHALL be a quieter tier: the phosphor colour, dimmed with element opacity, over a dark halo.

In every theme, the marker icon SHALL reach a WCAG contrast of at least 4.5:1 against the filtered output of land, water and roads.

Popup, breadcrumb, search and the immersive toggle SHALL remain in the theme's phosphor colour. A theme change SHALL recolour already-rendered markers without remounting the map.

#### Scenario: Markers use the theme's bright phosphor colour
- **GIVEN** any of the `VERDE`, `AMBRA` or `BIANCO` themes
- **WHEN** a marker's computed icon stroke colour is inspected
- **THEN** it is that theme's bright phosphor triplet

#### Scenario: A theme change recolours markers in place
- **GIVEN** the map tab is mounted under `VERDE` with markers rendered
- **WHEN** the user switches the theme to `AMBRA`
- **THEN** the same marker elements are stroked in the amber bright phosphor colour, without remounting

#### Scenario: Labels are dimmer than icons
- **WHEN** a marker's label is inspected
- **THEN** its colour is the phosphor colour and its opacity is below 1, while the icon is drawn in the bright phosphor colour

#### Scenario: Popup keeps the theme colour
- **GIVEN** the `VERDE` theme
- **WHEN** a marker's popup is open
- **THEN** the popup text is in the green phosphor colour
