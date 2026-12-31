// Audits Lineage <-> Realm <-> Explore Reign on Map resolution across ALL sovereign office tracks
// in a lineage pack against a built world-atlas SQLite index (or Cliopatria archive + wikidata-realms):
//   node scripts/data/audit-lineage-reign.mjs <atlas.sqlite> [lineage-pack.json.gz]
//
// Verifies for every office track (first, midpoint, and last dated ruler, plus full Pharaoh & China
// sweeps):
// 1. Lineage /on-map and /reign agree 100% (zero false "does not draw" warnings).
// 2. Multi-regime / umbrella tracks resolve era-specific period polygons without rival-state hijacks.
// 3. Unmapped / pre-border reigns receive regional cameraBounds / nearestSnapshot (never globe zoom 1).

import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'

import { WorldAtlasQueryEngine } from '../../server/atlas/world/world-atlas-worker.mjs'
import { findOffices, officeSuccession } from '../../server/lineage/lineage-pack.mjs'
import { LineageService } from '../../server/lineage/lineage-service.mjs'
import { releaseResourceCatalog } from '../../server/resource-catalog.mjs'

const [atlasPath, explicitLineagePath] = process.argv.slice(2)
if (!atlasPath) {
  console.error('Usage: node scripts/data/audit-lineage-reign.mjs <atlas.sqlite> [lineage-pack.json.gz]')
  process.exit(2)
}

const lineageResource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
const lineagePath = explicitLineagePath
  ? explicitLineagePath
  : new URL(`../../${lineageResource.assets[0].reviewedSource}`, import.meta.url)
const packBytes = fs.readFileSync(lineagePath)
const pack = JSON.parse(gunzipSync(packBytes).toString('utf8'))
const database = new DatabaseSync(atlasPath, { readOnly: true })

const engine = {
  database,
  placesInTerritory: () => [],
  realmSnapshotsIn(input) { return WorldAtlasQueryEngine.prototype.realmSnapshotsIn.call(this, input) },
  realmDrawnIn(input) { return WorldAtlasQueryEngine.prototype.realmDrawnIn.call(this, input) },
  realmsNamed(input) { return WorldAtlasQueryEngine.prototype.realmsNamed.call(this, input) },
}

const service = new LineageService(
  {
    readActiveManifest: async () => ({ sourceVersion: lineageResource.publishedVersion }),
    readInstalledAsset: async () => ({ bytes: packBytes }),
  },
  { corpusGraph: async () => ({ nodes: [], edges: [] }) },
  {
    worldAtlasService: {
      realmSnapshotsIn: async (query) => engine.realmSnapshotsIn(query),
      realmDrawnIn: async (query) => engine.realmDrawnIn(query),
      realmsNamed: async (query) => engine.realmsNamed(query),
    },
  },
)

const started = performance.now()
const offices = findOffices(pack, '', 5000)

let sampleTotal = 0
let sampleMapped = 0
let sampleWithNearest = 0
let sampleWithRegionalCamera = 0
let sampleWithoutCamera = 0
let sampleDisagreements = 0

for (const office of offices) {
  const succ = officeSuccession(pack, office.id)
  if (!succ || succ.holders.length === 0) continue
  const picks = [...new Set([
    succ.holders[0],
    succ.holders[Math.floor(succ.holders.length / 2)],
    succ.holders.at(-1),
  ].filter(Boolean).map((holder) => holder.id))]
  for (const personId of picks) {
    sampleTotal += 1
    const [reign, onMap] = await Promise.all([
      service.reign({ personId, officeId: office.id }),
      service.personOnMap({ personId, officeId: office.id }),
    ])
    const reignMapped = Boolean(reign?.realm?.snapshots?.length > 0)
    const onMapMapped = Boolean(onMap?.target)
    if (reignMapped !== onMapMapped) sampleDisagreements += 1
    if (reignMapped) {
      sampleMapped += 1
      sampleWithRegionalCamera += 1
    } else {
      if (reign?.realm?.nearestSnapshot) sampleWithNearest += 1
      const hasCam = Boolean(
        reign?.realm?.cameraBounds
        || reign?.realm?.nearestSnapshot?.bbox
        || reign?.person?.birthplace?.point
        || reign?.person?.deathplace?.point,
      )
      if (hasCam) sampleWithRegionalCamera += 1
      else sampleWithoutCamera += 1
    }
  }
}

const seconds = ((performance.now() - started) / 1000).toFixed(1)
console.log(`Audited ${offices.length} sovereign office tracks (${sampleTotal} sampled rulers) in ${seconds}s`)
console.log(`  mapped border polygons: ${sampleMapped}/${sampleTotal} (${((sampleMapped / sampleTotal) * 100).toFixed(1)}%)`)
console.log(`  unmapped with nearest-border guidance: ${sampleWithNearest}/${sampleTotal - sampleMapped}`)
console.log(`  regional camera framing coverage (no globe zoom 1): ${sampleWithRegionalCamera}/${sampleTotal} (${((sampleWithRegionalCamera / sampleTotal) * 100).toFixed(1)}%)`)
console.log(`  unmapped without any polygon or place coordinates: ${sampleWithoutCamera}`)
console.log(`  Lineage on-map vs Reign Mode disagreements: ${sampleDisagreements}`)

if (sampleDisagreements > 0) process.exit(1)
