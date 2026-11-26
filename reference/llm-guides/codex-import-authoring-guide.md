# Codex Import — Authoring Guide (for AI agents)

**Audience:** an AI agent asked to generate a file of codex entries for import into a
M.A.G.N.U.S. campaign from the CMS.

**Goal:** produce a file that the importer accepts with **zero skipped entries** and **zero
silent losses**: every entry lands with the type, visibility, and links you intended.

The **codex** is the campaign's in-world encyclopedia of characters, places, factions, and
creatures. Players read it on their Pip-Boy; the game master (GM) authors it in the CMS.

The rules below mirror what the importer
(`apps/api/api/src/codex/codex-import.ts`) does to every entry. It rejects only a file that
is malformed as a whole. Inside a valid file, it skips a bad entry and carries on, and it
drops some bad field values without reporting them. The author sees only a summary:

```
12 voci aggiunte, 3 saltate.
  Vault 15 (già presente)
  (senza nome) (non valida)
  Mirelurk (duplicata nel file)
```

You want **0 saltate**.

---

## 1. Output format

The file is a **bare JSON array at the root**. Nothing else.

✅ **Correct: the root is an array.**

```json
[
  { "type": "luogo", "name": "Diamond City", "isPublic": true }
]
```

❌ **Wrong: an envelope object.** The CMS rejects the whole file with `Il file deve
contenere un array di voci.`

```json
{ "entries": [ { "type": "luogo", "name": "Diamond City" } ] }
```

Other requirements:

- **Output JSON only:** no comments, no trailing commas, no Markdown fence if you are writing
  the file directly. Invalid JSON is rejected with `Il file non è un JSON valido.`
- **Encoding:** write UTF-8, with real accented characters (`città`, not `cittÃ `).
- **Size:** the import request must stay under **1 MiB**, the API's default body limit. A
  larger request fails as a whole with a generic error and adds nothing. Split a big codex
  into several files.

---

## 2. The entry object, field by field

Each array element is one entry.

### `type` (required)
Exactly one of these lowercase values. Anything else skips the entry as `invalid`.

| value         | use for                                  |
|---------------|------------------------------------------|
| `personaggio` | a person or named individual             |
| `luogo`       | a place, settlement, vault, or building  |
| `fazione`     | a faction, group, or organization        |
| `creatura`    | a creature or kind of monster            |

There is no `oggetto` type or any other type. Do not invent one.

### `name` (required)
A non-empty string. A missing or blank name skips the entry as `invalid`. Surrounding
whitespace is trimmed.

### `description` (optional)
The text players read. It is shown as **plain text with line breaks preserved**: use `\n` for
a new line, and do not use Markdown, because `#`, `**`, and lists appear literally.

### `secretDescription` (optional)
GM-only notes, in the same plain-text format. Players never receive this field. Put spoilers,
true motives, and hidden links here, never in `description`.

### `imageUrl` (optional)
An absolute `http://` or `https://` URL. Any other value is **dropped without being
reported**, and the entry still imports. Do not invent URLs: omit the field unless you were
given a real one.

### `isPublic` (optional, default `false`)
Must be the literal boolean `true` for every player to see the entry. Anything else means
the entry is hidden, unless a character is listed in `visibleToCharacterIds`. **State it
explicitly on every entry.**

### `visibleToCharacterIds` (optional, default `[]`)
An array of character ids that may see a non-public entry. An id that is not a character of
the target campaign is **dropped without being reported**. Omit this field unless you were
given the real ids; the GM can assign visibility in the CMS.

### `isEditable` (optional, default `false`)
Must be the literal boolean `true` to let players who can see the entry edit or soft-delete
it. Leave it `false` unless you are asked otherwise.

### `mapPlaceSlug` (optional, default `null`)
The `slug` of a campaign map place, which adds a link from this entry to the map. It is kept
as written and never checked. A slug that matches no place, or a place the player cannot see,
simply shows no link. Use only slugs you were given or that you authored in a matching places
file (see [§5](#5-linking-to-the-map)).

### `id` (optional)
Omit it, and the importer generates one. Provide your own only when a places file must point
at this entry through `codexEntryId` (see [§5](#5-linking-to-the-map)). If you do, use a short,
stable, unique string such as `cdx-diamond-city`.

### Fields to leave out

- `createdByCharacterId`, `isDeleted`, `deletedAt`, `deletedByCharacterId`: these exist so that
  an export can be re-imported. A new entry should not set them. An entry with
  `isDeleted: true` is imported directly into the deleted entries.
- `createdAt`, `updatedAt`, `campaignId`, `_id`: ignored. Any other unknown field is ignored too.

---

## 3. Collisions and duplicates

Import is **append-only**: it never changes or deletes an existing entry. So it cannot be used
to update an entry, and importing the same file twice adds nothing the second time.

Each entry is decided on its own, in file order:

```
type or name not valid?                          → skipped: invalid           (non valida)
id or type+name already in the campaign?         → skipped: collision         (già presente)
id or type+name matches an earlier accepted item → skipped: duplicate_in_file (duplicata nel file)
otherwise                                        → added
```

The type+name comparison ignores case, accents, and extra spaces. All of these are the same
`luogo`:

```
Città Vecchia   ·   citta vecchia   ·   CITTÀ  VECCHIA
```

Consequences for authoring:

- The same name under **different types** is allowed: `Vault 15` can be both a `luogo` and a
  `fazione`.
- Entries the GM has soft-deleted **still collide**, even though they are not visible in the
  main list.
- If you were given the list of existing entries, do not repeat them.
- A skipped collision is never merged, so new text for an existing entry is lost. Report it to
  the author instead of including it in the file.

---

## 4. Writing the content

- **Language:** everything is in **Italian**.
- **Voice:** `description` is written in-world, in a dry post-nuclear Fallout tone, as what a
  wasteland survivor could know. Keep it to a few short paragraphs, because it is read on a
  phone at the table.
- **No leaks:** apply this test to every `description` and every public `name`: would it be
  fine if every player read it right now? If not, move the text to `secretDescription`, or set
  `isPublic` to `false`.
- **Hidden entries:** a non-public entry's name is hidden too, but a public entry's name is not.
  Do not reveal a secret in a public entry's name.
- **Invented facts:** if the brief does not specify a fact the entry depends on, ask for it or
  flag your assumption to the author. Do not present invention as established campaign lore.

---

## 5. Linking to the map

The two links are independent, and each is optional:

```
codex entry ── mapPlaceSlug ──▶ map place
map place   ── codexEntryId ──▶ codex entry
```

- **Codex to map:** set `mapPlaceSlug` on the entry to the place's `slug`.
- **Map to codex:** set `codexEntryId` on the place to the entry's `id`. This field belongs to
  the places file (see [location-import-authoring-guide.md](./location-import-authoring-guide.md)),
  and the entry needs an authored `id` for the place to reference.

Neither side is validated, and nothing fails on a dangling link: the button just does not
appear. For a two-way link, set both, and check that the strings match exactly.

---

## 6. Worked example (all rules satisfied)

```json
[
  {
    "id": "cdx-diamond-city",
    "type": "luogo",
    "name": "Diamond City",
    "description": "La Grande Gemma Verde. Dentro le mura si dorme tranquilli, se paghi.\n\nFuori dal cancello nessuno risponde delle tue tasche.",
    "secretDescription": "Il sindaco sostituisce di nascosto i residenti scomodi.",
    "isPublic": true,
    "isEditable": false,
    "mapPlaceSlug": "diamond-city"
  },
  {
    "type": "fazione",
    "name": "Figli dell'Atomo",
    "description": "Pregano davanti ai crateri e chiamano benedizione ciò che ti fa cadere i denti.",
    "isPublic": true,
    "isEditable": false
  },
  {
    "type": "creatura",
    "name": "Mirelurk",
    "description": "Sembra una roccia sulla riva, finché la roccia non si alza.\n\nIl guscio regge i proiettili. Mira alla faccia.",
    "isPublic": true,
    "isEditable": true
  },
  {
    "type": "personaggio",
    "name": "Il Contabile",
    "description": "Nessuno ricorda di averlo incontrato, ma tutti gli devono qualcosa.",
    "secretDescription": "È un sintetico al servizio dell'Istituto. Rivelarlo solo nell'atto finale.",
    "isPublic": false,
    "isEditable": false
  }
]
```

Notes on the example:

- Only `Diamond City` has an `id`, because a place file points at it through `codexEntryId`.
- `Il Contabile` is hidden from players until the GM reveals it in the CMS.
- `Mirelurk` is public and player-editable, so players can add their own field notes.
- All the descriptions are plain text; `\n\n` separates paragraphs.

---

## 7. Authoring checklist

Run this before handing over the file. Every item must pass.

**Format**
- [ ] The root of the JSON is an **array**, not an object with an `entries` key.
- [ ] The file is valid JSON, with no comments or trailing commas.
- [ ] It is saved as **UTF-8**, and accented characters are correct.
- [ ] It is smaller than 1 MiB; otherwise, split it.

**Per entry**
- [ ] `type` is exactly `personaggio`, `luogo`, `fazione`, or `creatura`.
- [ ] `name` is a non-empty string.
- [ ] `isPublic` is stated explicitly as `true` or `false`.
- [ ] `description` is plain text, with no Markdown.
- [ ] Spoilers are only in `secretDescription`.
- [ ] `imageUrl`, if present, is a real absolute `http(s)` URL.
- [ ] `visibleToCharacterIds`, if present, holds only ids you were given for this campaign.
- [ ] `createdByCharacterId` and the deletion fields are absent.

**Whole file**
- [ ] No two entries share the same type and name, ignoring case, accents, and extra spaces.
- [ ] No `id` is used twice.
- [ ] No entry repeats one you were told already exists.
- [ ] Every `mapPlaceSlug` is a slug you were given or authored.
- [ ] Expected result after import: `N voci aggiunte, 0 saltate.`
