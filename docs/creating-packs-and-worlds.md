# Creating Packs for Minnex Study

Minnex Study is an open, local-first application for historical reading, lineages, and world history on Earth. Beyond the built-in official public-domain library and historical atlas, anyone can:

- Import **private local books** onto their own device (including personal copyrighted ebooks or coursework).
- Self-host a **third-party publisher catalog** (`minnex.catalog/1`) for university editions, historical presses, or curated scholarly packs.
- Build zero-excerpt **people-and-places packs** (`minnex.work-names/4`) that link historical figures, places, and journeys in Reading and on the Atlas.

All canonical Draft 2020-12 JSON Schemas and annotated examples live in [`server/contracts/schemas/`](../server/contracts/schemas/) and [`server/contracts/examples/`](../server/contracts/examples/).

---

## Trust Tiers & Licensing Matrix

Every pack in Minnex Study operates in one of three trust tiers:

| Tier | Who Uses It | Storage Location | Allowed Licenses | Reader Acceptance |
| --- | --- | --- | --- | --- |
| **`official`** | Built-in Minnex Study catalog | Shared pack store (`<packs>/<id>/<version>-<sha8>/`) | Public Domain (Norway/EU Life+70 for author + translator), `CC0-1.0`, `CC-BY-*`, `CC-BY-SA-*` (**no NC, no ND, no `LicenseRef-User-Personal`**) | `none` |
| **`publisher`** | Universities, museums, presses, communities self-hosting HTTPS feeds | Shared pack store with acceptance records | Any valid SPDX or `LicenseRef-<PublisherSlug>` (no `LicenseRef-User-Personal` or `unknown`) | `required` with pinned `LICENSE.txt` when commercial use is restricted or custom terms apply |
| **`local`** | Individual readers importing personal books or local study packs | `~/Minnex/Study/local-packs/<packId>/` (strictly isolated, never publicly exported) | `LicenseRef-User-Personal` or any valid SPDX | `none` (device-local personal use) |

---

## 1. Private Local Books (`~/Minnex/Study/local-packs/`)

Personal books (including copyrighted ebooks you purchased, course readers, or unpublished drafts) never belong in the official public catalog. Instead, Study keeps them strictly on your device inside `~/Minnex/Study/local-packs/<packId>/` under `LicenseRef-User-Personal`.

### Importing via the Library UI

1. Open **Library** and select **Add local book or pack**.
2. Choose a file in any supported format:
   - `.epub` (DRM-free EPUB)
   - `.txt` (plain text or Project Gutenberg text)
   - `.md` (Markdown split by headings)
   - `.html` / `.xhtml`
   - `.xml` (TEI XML)
   - `.usfm` (scripture USFM)
   - Pre-packaged `.minnexpack` or `.zip` archive containing `corpus.json`
3. Review the detected chapters, edit the title, author, language, shelf, and optional historical time span.
4. Click **Add to library**, then **Open in Reading**. Your book works immediately in Reading, Table of Contents, Full-Text Search, Notes, and Bookmarks, and persists across restarts.

### Anatomy of `corpus.json` (`minnex.study-corpus/1`)

A self-describing corpus pack contains a `corpus.json` manifest at its root:

```json
{
  "format": "minnex.study-corpus/1",
  "worldId": "earth",
  "workId": "my-field-journal",
  "title": "Field Notes from the North Atlantic",
  "author": "Ingrid Solberg",
  "language": "eng",
  "category": "travels-and-expeditions",
  "setting": {
    "startTick": 1893,
    "endTick": 1896,
    "region": "North Atlantic"
  },
  "editions": [
    {
      "editionId": "personal-eng",
      "label": "Personal digital edition",
      "language": "eng",
      "format": "chaptered-json",
      "entryAsset": "editions/eng/chapters.json",
      "chapters": 12,
      "units": 410,
      "words": 38200
    }
  ],
  "namesAsset": {
    "path": "names/my-field-journal.names.json",
    "format": "minnex.work-names/4"
  },
  "trustTier": "local",
  "license": {
    "spdx": "LicenseRef-User-Personal",
    "commercial": "restricted",
    "limits": ["Personal local library copy on this device only."],
    "attribution": "Personal study copy.",
    "acceptance": "none"
  }
}
```

All relative file paths (`entryAsset`, `namesAsset`, `assets[].path`) must obey Minnex's cross-OS pack path rules (forward slashes `/`, no leading `/`, no `.` or `..`, no Windows reserved device names or illegal characters).

---

## 2. Third-Party Publisher Feeds (`minnex.catalog/1`)

Universities, museums, and independent presses can publish their own books, historical datasets, and map packs over HTTPS without transferring rights to Minnex.

Readers add your feed URL in **Library -> Catalog sources**. Minnex Study fetches the HTTPS JSON feed, validates its schema and SHA-256 asset pins, presents your `LICENSE.txt` for one-time acceptance when `acceptance: "required"`, and verifies every downloaded file byte-for-byte.

Key fields of `minnex.catalog/1` (see [`catalog-publisher.example.json`](../server/contracts/examples/catalog-publisher.example.json)):

- **`id`, `title`, `version`, `revision`, `updatedAt`**: stable feed identity and monotonic revision.
- **`trustTier`**: `"publisher"` for third-party HTTPS feeds.
- **`publisher`**: `{ name, homepage, licensePolicyUrl? }` (all `https://`).
- **`packs[]`**: each entry specifies:
  - `id`, `version`, `title`, `summary`
  - `worldId` (`"earth"`)
  - `packKind`: `"corpus" | "map" | "lineage" | "work-names" | "terrain" | "data"`
  - `tierGroup` & `tier` (`"compact" | "low" | "default" | "high" | "full"`): pairs compact vs. full downloads cleanly (for example, low-zoom vs. full-zoom terrain relief).
  - `license`: `{ spdx, url, file?, commercial, limits, attribution, acceptance }`: set `acceptance: "required"` and `file: "LICENSE.txt"` (listed in `assets[]`) for restricted or proprietary publisher terms.
  - `assets[]`: every file pinned with `id`, `name`, OS-safe `path`, immutable `https://` `url` (never a mutable branch URL), 64-hex lowercase `sha256`, and positive integer `bytes`.
- **`withdrawn[]`**: optional list of `{ id, reason }` to retire an offered pack cleanly without deleting already-installed copies on a reader's device.

---

## 3. Linking People, Places & Relations (`minnex.work-names/4`)

To make historical figures, places, and journeys light up in Reading and on the Atlas, attach a `minnex.work-names/4` pack (`namesAsset` in `corpus.json`).

Key v4 capabilities (backward-compatible with `minnex.work-names/3`):

- **Canonical `<authority>:<id>` identities** alongside legacy Wikidata `qid`:
  - `wikidata:Q1405` (with optional legacy `qid: "Q1405"`)
  - `work:<workId>:person:<key>` (work-local figure)
- **Earth coordinates** on `point`:
  - `{ "lon": 12.4964, "lat": 41.9028, "worldId": "earth", "featureId": "wikidata:Q220", "source": "wikidata" }`
- **Person-place relations** (`relations[]`): `{ person, place, unit, role, frame?, seq?, sentence?, confidence? }` where `sentence` is strictly a 0-based integer index.
- **Strict zero-excerpt copyright rule:** names packs must **never** contain prose sentences, quotes, snippets, passages, or excerpt fields. The validator rejects both forbidden excerpt keys and prose-sentence values automatically.

---

## 4. Validating Artifacts Before Packaging or Publishing

Every open format (including core `minnex.pack/1` manifests aligned with `minnex.core/contracts/packs.md`) can be validated deterministically using the built-in validator oracle:

```bash
node -e '
import { readFileSync } from "node:fs"
import { validateStudyArtifact } from "./server/contracts/validate-study-artifact.mjs"

const data = JSON.parse(readFileSync("./corpus.json", "utf8"))
const result = validateStudyArtifact({ data })
if (!result.valid) {
  console.error(JSON.stringify(result.errors, null, 2))
  process.exit(1)
}
console.log("Valid", result.format, "with", result.warnings.length, "warnings")
'
```

`validateStudyArtifact()` auto-detects the `format` field, enforces both schema structure and cross-reference invariants (cross-OS pack paths, trust-tier licensing rules, and zero-excerpt copyright enforcement), and returns actionable `{ path, code, message, hint }` diagnostics for every issue.
