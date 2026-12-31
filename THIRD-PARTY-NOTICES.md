# Third-party notices

Minnex Study renders its maps and historical layers from external open-data sources. The
machine-readable records (exact pinned versions, download URLs, SHA-256 hashes, byte
sizes, license identifiers, and validation rules) live in the source catalogs and remain
authoritative:

- `server/resource-catalog.mjs`: installable resources (corpora, map packs, gazetteers)
- `server/atlas/background-map-sources.mjs`: background raster and terrain tile services
- `server/atlas/world/world-atlas-sources.mjs`: world history index sources, map style, lettering
- `third-party.json`: machine-readable third-party software, data, and service inventory (`minnex.third-party/1`)

This file is the human-readable summary of the map ground's data rights.

## World map ground

| Source | Use | License |
| --- | --- | --- |
| [Natural Earth](https://www.naturalearthdata.com/) 5.1.2 (50m physical: land, ocean, coastline, lakes, rivers, elevation points) | Country shapes, coastlines, lakes, and rivers drawn by the parchment, midnight, and daylight map grounds | Public domain ([terms](https://www.naturalearthdata.com/about/terms-of-use/)) |
| [Mapterhorn](https://mapterhorn.com/) terrain tiles (Terrarium encoding) | Optional hillshade relief and 3D terrain, cached locally for offline use | Mixed open data; retain the source credits listed at [mapterhorn.com/attribution](https://mapterhorn.com/attribution/) |
| [OpenHistoricalMap](https://www.openhistoricalmap.org/) style snapshot and map-lettering glyph ranges | Map label typography (served locally) and the optional live historical overlay | Style package CC0 1.0; OpenHistorical map lettering OFL 1.1 (Open Sans and GNU Unifont); live tile contents mixed (OHM data generally CC0, OSM-derived layers ODbL) |
| NASA [GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api) composites (Blue Marble, VIIRS, and related) | Optional satellite and imagery backgrounds, off by default | NASA open data; retain the GIBS acknowledgement |
| [Pleiades](https://pleiades.stoa.org/) 4.1 gazetteer | Ancient places on the world map (same installed resource as the Natural Earth layers) | CC BY; attribute Pleiades contributors |

## People and places in books

Each book's names pack (`reviewed-sources/work-names/`, downloaded with the book) lists the people,
places, events and groups its text names. The names are the forms the public-domain text prints; a
pack holds no text of the book. Where a pack locates a place or identifies a person, it records the
source, version, rights and credit of that data, and the Library shows them with the book.

| Source | Use | License |
| --- | --- | --- |
| Reba, M., Reitsma, F. and Seto, K. C. (2016), [Spatializing 6,000 years of global urbanization from 3700 BC to AD 2000](https://doi.org/10.1038/sdata.2016.34), Scientific Data 3, 160034 (Chandler v3, Modelski Ancient v2, Modelski Modern v3) | City coordinates selected and matched to the names a book prints | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); changed: cities selected and matched to names |
| [Natural Earth](https://www.naturalearthdata.com/) admin 0 countries 1:110m and populated places 5.1.2 | The middle point of a country a book names, and present-day towns | Public domain |
| [Wikidata](https://www.wikidata.org/) | Identities of historical people and the locations of some places | CC0 1.0 |
| [Pleiades](https://pleiades.stoa.org/) | Ancient places, where a pack uses them | CC BY 3.0; attribute Pleiades contributors |

## Standard formats of the names packs

Each names pack is also released as a TEI P5 file and a Linked Places Format file, made by
`scripts/data/export-work-names-standards.mjs` and validated against official schemas stored in
`scripts/data/standards/`. The schemas are used to check the files and are not shipped with the app.
Their source addresses, versions, commits, sizes and SHA-256 hashes are in `scripts/data/standards/pins.json`.

| Source | Use | License |
| --- | --- | --- |
| [TEI P5](https://tei-c.org/) 4.12.0, `tei_all.rng` (RELAX NG), TEI Consortium | Validation of the TEI file of each names pack | CC BY 3.0 or BSD 2-Clause, at the user's choice ([terms](scripts/data/standards/LICENSE-TEI.md)) |
| [World Historical Gazetteer](https://whgazetteer.org/) LPF schema `lpf_v2.0.jsonld` and `csl-citation.json`, repository whg3 at commit `cd05cf16ee0052ead18dfa12c59dc1f53565de61`, University of Pittsburgh | Validation of the Linked Places Format file of each names pack | BSD 3-Clause ([licence](scripts/data/standards/LICENSE-whg3.txt)) |

The Linked Places Format JSON-LD context of the LinkedPasts project (version 1.1, commit
`3f0f00460fc783cb3da9cbb3aedf68918cf62dd4`) is named by its address in each LPF file and is not stored here.

The parchment paper texture is generated procedurally inside the application at runtime
(`src/components/atlas/world/WorldMap.tsx`); it is not a downloaded or bundled third-party
asset and carries no external license.

## Iconography

The category icon system (shipped as `src/components/icons/`) uses
[Lucide](https://lucide.dev) line icons (the fetched SVG sources live in
`assets/icons/lucide/`). The custom domain icons in `assets/icons/custom/` are first-party
artwork drawn on the same grid and carry no third-party license.

Lucide is licensed under the ISC License:

> ISC License
>
> Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather
> (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.
>
> Permission to use, copy, modify, and/or distribute this software for any purpose with or
> without fee is hereby granted, provided that the above copyright notice and this
> permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO
> THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO
> EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL
> DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER
> IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN
> CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

Historical index sources (Cliopatria territories, p3k14c radiocarbon samples, Wikidata
landmarks) and every installable corpus record their own rights,
attribution, and coordinate-privacy terms in the catalogs above and present them in the
application's resource details.

## Character references

`server/corpus/html-entities.mjs`, the table Study decodes named character references in
edition files with (such as `&eacute;`), is generated from the
[named character references](https://html.spec.whatwg.org/entities.json) of the WHATWG HTML
Living Standard. Copyright © WHATWG (Apple, Google, Mozilla, Microsoft), licensed under the
[Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/).

## Software libraries

The CLI, HTTP API and MCP server of Study use these libraries (exact versions in `pnpm-lock.yaml`):

| Library | License |
| --- | --- |
| @tjalve/minnex-storage 1.0.0, @tjalve/minnex-surfaces 0.1.0, @tjalve/minnex-packs 0.1.0, @tjalve/minnex-node-client 0.1.0, and @tjalve/minnex-desktop 0.1.0 (minnex.core) | MIT |
| @modelcontextprotocol/sdk 1.32.2 | MIT |
| zod 4.6.7 | MIT |
| The dependencies of the MCP SDK (among them express 5, hono 4, ajv 8, jose 6, cors, raw-body) | MIT, with ISC (setprototypeof, zod-to-json-schema), BSD-2-Clause (json-schema-typed) and BSD-3-Clause (qs, fast-uri) |
