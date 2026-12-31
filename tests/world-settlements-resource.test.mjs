import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { findResourceDefinition } from '../server/resource-catalog.mjs'
import {
  ResourceValidationError,
  validateSettlementClaims,
  validateWorldSettlements,
} from '../server/validators.mjs'

const claimsPath = fileURLToPath(new URL('../reviewed-sources/settlements/settlement-claims-2026-08-24.json', import.meta.url))

test('the settlements resource pins each published input and its reviewed claims', () => {
  const resource = findResourceDefinition('world-settlements')
  assert.ok(resource)
  assert.equal(resource.validator.kind, 'world-settlements')
  assert.equal(
    resource.publishedVersion,
    'Chandler v3 / Modelski Ancient v2 / Modelski Modern v3 / combination method v1 / Natural Earth 5.1.2 / reviewed claims 2026-08-24',
  )
  assert.equal(resource.estimatedDownloadBytes, resource.assets.reduce((sum, asset) => sum + asset.bytes, 0))
  assert.deepEqual(
    resource.assets.map((asset) => asset.id),
    ['chandler', 'modelski-ancient', 'modelski-modern', 'natural-earth-populated-places', 'reba-combine-script', 'settlement-claims'],
  )
  assert.deepEqual(
    resource.assets.slice(0, 3).map((asset) => asset.allowedRedirectHosts),
    Array.from({ length: 3 }, () => ['s3-eu-west-1.amazonaws.com']),
  )
  assert.equal(resource.assets.find((asset) => asset.id === 'chandler').sha256, '5b8df64e46988b216988eef18b46ebc2cba57ecc1adc8a5c2e1e6d5b78068031')
  assert.equal(resource.assets.find((asset) => asset.id === 'modelski-ancient').sha256, '71beafaacbdeb8d8fc156951521e9a14e20d6704b0d77be5528511c52fad3e1d')
  assert.equal(resource.assets.find((asset) => asset.id === 'modelski-modern').sha256, '927ee6a9122be6aded1a2f71ff5bb6f36312aae6a778574af47f4e8c65265726')
  assert.equal(resource.assets.find((asset) => asset.id === 'natural-earth-populated-places').sha256, 'cd149186f03d2603e0410da399b980a4357d0ac32d3a2305a49ed3dffcc41d7b')
  assert.equal(resource.assets.find((asset) => asset.id === 'reba-combine-script').sha256, '3e3334d245c460842681232eb9283cc9dd49e2d6b045c21032016f4f182691d9')
  assert.equal(resource.assets.find((asset) => asset.id === 'settlement-claims').reviewedSource, 'reviewed-sources/settlements/settlement-claims-2026-08-24.json')
  assert.equal(resource.assets.find((asset) => asset.id === 'settlement-claims').sha256, '11da7cc9c74ebb20f978ce731fb8e6438bc8ce5877c980408aef05dfc2a6a378')
  assert.match(resource.scope, /2,044 published city-series rows/)
  assert.match(resource.rights, /CC BY 4\.0/)
  assert.match(resource.rights, /public domain/)
  assert.match(resource.rights, /CC0 1\.0/)
})

test('the settlements validator accepts the reviewed claims with exact table and Natural Earth structures', async (context) => {
  const fixture = await settlementFixture(context)
  const scope = await validateWorldSettlements(fixture.resource, fixture.paths)

  assert.deepEqual(scope.citySeriesRows, { chandler: 1, 'modelski-ancient': 1, 'modelski-modern': 1 })
  assert.equal(scope.naturalEarthRows, 1)
  assert.equal(scope.settlements, 9)
  assert.equal(scope.capitalClaims, 8)
  assert.ok(scope.identities >= 40)
})

test('the reviewed Tenochtitlan anchor preserves its dated identity and exact published city key', async () => {
  const resource = findResourceDefinition('world-settlements')
  const claims = JSON.parse(await readFile(claimsPath, 'utf8'))
  const tenochtitlan = claims.settlements.find((settlement) => settlement.id === 'tenochtitlan')

  assert.ok(tenochtitlan)
  assert.deepEqual(
    { startYear: tenochtitlan.validity.startYear, endYear: tenochtitlan.validity.endYear, precision: tenochtitlan.validity.precision },
    { startYear: 1325, endYear: 1521, precision: 'day' },
  )
  assert.ok(tenochtitlan.identities.some((identity) => identity.system === 'wikidata' && identity.value === 'Q13695'))
  assert.ok(tenochtitlan.identities.some((identity) => identity.system === 'reba-cityid' && identity.value === 'Mexico City_19.4_-99.1'))
  assert.ok(tenochtitlan.identities.some((identity) => identity.system === 'natural-earth-populated-places' && identity.value === '1159151587'))
  assert.equal(validateSettlementClaims(claims, resource.validator).settlements, 9)
})

test('the reviewed Antiochia name uses the pinned Pleiades record and period', async () => {
  const resource = findResourceDefinition('world-settlements')
  const claims = JSON.parse(await readFile(claimsPath, 'utf8'))
  const pleiades = claims.sources.find((source) => source.id === 'pleiades-4.1')
  const antioch = claims.settlements.find((settlement) => settlement.id === 'antioch')

  assert.deepEqual(
    { sourceUrl: pleiades.sourceUrl, revisionUrl: pleiades.revisionUrl },
    {
      sourceUrl: 'https://github.com/isawnyu/pleiades.datasets/releases/tag/v4.1',
      revisionUrl: 'https://github.com/isawnyu/pleiades.datasets/tree/b6a6790f71c45e4a4ef60fce296c506f28f458bf/data/json',
    },
  )
  assert.deepEqual(antioch.names, [
    {
      value: 'Antiochia',
      language: 'und',
      startYear: -749,
      endYear: 640,
      sourceIds: ['pleiades-4.1'],
      sourceProperty: 'names/antiochia',
      statementId: '658381#antiochia',
      sourceStartTime: '-750',
      sourceEndTime: '640',
    },
  ])
  assert.equal(validateSettlementClaims(claims, resource.validator).settlements, 9)
})

test('the reviewed Constantinople anchor separates its historical entity from the Istanbul continuation', async () => {
  const resource = findResourceDefinition('world-settlements')
  const claims = JSON.parse(await readFile(claimsPath, 'utf8'))
  const constantinople = claims.settlements.find((settlement) => settlement.id === 'constantinople')

  assert.deepEqual(
    { startYear: constantinople.validity.startYear, endYear: constantinople.validity.endYear },
    { startYear: 330, endYear: 1922 },
  )
  assert.deepEqual(
    { label: constantinople.successorValidity.label, startYear: constantinople.successorValidity.startYear, endYear: constantinople.successorValidity.endYear },
    { label: 'Istanbul', startYear: 1923, endYear: null },
  )
  assert.equal(constantinople.successorValidity.derivedFromSources, true)
  assert.ok(constantinople.successorValidity.sourceIds.includes('natural-earth-populated-places'))
  assert.equal(validateSettlementClaims(claims, resource.validator).successorValidities, 1)

  constantinople.successorValidity = Object.fromEntries(
    Object.entries(constantinople.successorValidity).filter(([key]) => key !== 'startBasis'),
  )
  assert.throws(
    () => validateSettlementClaims(claims, resource.validator),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible' && /keys changed/.test(error.message),
  )
})

test('the settlements validator rejects changed CSV headers and row counts', async (context) => {
  const fixture = await settlementFixture(context)
  await writeFile(fixture.paths.get('chandler'), fixture.csv.replace('City,', 'Place,'))
  await assert.rejects(
    validateWorldSettlements(fixture.resource, fixture.paths),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible' && /header/.test(error.message),
  )

  await writeFile(fixture.paths.get('chandler'), `${fixture.csv}Alexandria,,Egypt,31.2,29.9,1,100000\n`)
  await assert.rejects(
    validateWorldSettlements(fixture.resource, fixture.paths),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete' && /row count/.test(error.message),
  )
})

test('the settlements validator rejects changed Natural Earth members and DBF counts', async (context) => {
  const fixture = await settlementFixture(context)
  await writeFile(
    fixture.paths.get('natural-earth-populated-places'),
    storedZip([['ne_10m_populated_places.dbf', dbfRows([{ NAME: 'Rome', NE_ID: 1 }])]]),
  )
  await assert.rejects(
    validateWorldSettlements(fixture.resource, fixture.paths),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete' && /members/.test(error.message),
  )

  await writeFile(
    fixture.paths.get('natural-earth-populated-places'),
    storedZip([
      ['ne_10m_populated_places.dbf', dbfRows([{ NAME: 'Rome', NE_ID: 1 }, { NAME: 'Oslo', NE_ID: 2 }])],
      ['ne_10m_populated_places.shp', Buffer.from('point geometry')],
    ]),
  )
  await assert.rejects(
    validateWorldSettlements(fixture.resource, fixture.paths),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete' && /place count/.test(error.message),
  )
})

test('the reviewed settlement schema rejects unknown keys, impossible coordinates and years, and duplicate crosswalks', async () => {
  const resource = findResourceDefinition('world-settlements')
  const claims = JSON.parse(await readFile(claimsPath, 'utf8'))

  const unknownKey = structuredClone(claims)
  unknownKey.settlements[0].unexpected = true
  assert.throws(
    () => validateSettlementClaims(unknownKey, resource.validator),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible' && /unknown or missing keys/.test(error.message),
  )

  const invalidCoordinate = structuredClone(claims)
  invalidCoordinate.settlements[0].coordinates.latitude = 91
  assert.throws(
    () => validateSettlementClaims(invalidCoordinate, resource.validator),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible' && /outside Earth/.test(error.message),
  )

  const invalidYear = structuredClone(claims)
  invalidYear.settlements[0].validity.startYear = -10_001
  assert.throws(
    () => validateSettlementClaims(invalidYear, resource.validator),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible' && /start year/.test(error.message),
  )

  const duplicateCrosswalk = structuredClone(claims)
  duplicateCrosswalk.settlements[1].identities.push(structuredClone(duplicateCrosswalk.settlements[0].identities[0]))
  assert.throws(
    () => validateSettlementClaims(duplicateCrosswalk, resource.validator),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible' && /more than one settlement/.test(error.message),
  )
})

test('an unqualified capital start must retain its reviewed derivation basis', async () => {
  const resource = findResourceDefinition('world-settlements')
  const claims = JSON.parse(await readFile(claimsPath, 'utf8'))
  const oslo = claims.settlements.find((settlement) => settlement.id === 'oslo')
  oslo.capitalClaims[0] = Object.fromEntries(
    Object.entries(oslo.capitalClaims[0]).filter(
      ([key]) => key !== 'startBasis' && key !== 'derivedFromSources',
    ),
  )

  assert.throws(
    () => validateSettlementClaims(claims, resource.validator),
    (error) => error instanceof ResourceValidationError && error.code === 'incompatible' && /extrapolates an unqualified start/.test(error.message),
  )
})

async function settlementFixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'memex-settlements-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const csv = 'City,OtherName,Country,Latitude,Longitude,Certainty,AD_1\nRome,,Italy,41.9,12.5,1,100000\n'
  const header = csv.slice(0, csv.indexOf('\n'))
  const expectedHeaderSha256 = createHash('sha256').update(header).digest('hex')
  const paths = new Map()
  for (const assetId of ['chandler', 'modelski-ancient', 'modelski-modern']) {
    const path = join(root, `${assetId}.csv`)
    await writeFile(path, csv)
    paths.set(assetId, path)
  }
  const methodPath = join(root, 'combine.r')
  await writeFile(methodPath, 'cityid marker\noverlap marker\n')
  paths.set('reba-combine-script', methodPath)
  const naturalEarthPath = join(root, 'places.zip')
  await writeFile(
    naturalEarthPath,
    storedZip([
      ['ne_10m_populated_places.dbf', dbfRows([{ NAME: 'Rome', NE_ID: 1 }])],
      ['ne_10m_populated_places.shp', Buffer.from('point geometry')],
    ]),
  )
  paths.set('natural-earth-populated-places', naturalEarthPath)
  paths.set('settlement-claims', claimsPath)
  const catalog = findResourceDefinition('world-settlements')
  return {
    csv,
    paths,
    resource: {
      validator: {
        ...catalog.validator,
        csvAssets: Object.fromEntries(['chandler', 'modelski-ancient', 'modelski-modern'].map((assetId) => [assetId, {
          expectedRows: 1,
          expectedHeaderSha256,
        }])),
        naturalEarthMembers: ['ne_10m_populated_places.dbf', 'ne_10m_populated_places.shp'],
        naturalEarthRows: 1,
        naturalEarthFields: ['NAME', 'NE_ID'],
        combineScriptMarkers: ['cityid marker', 'overlap marker'],
      },
    },
  }
}

function dbfRows(values) {
  const fields = [
    { name: 'NAME', type: 'C', length: 24 },
    { name: 'NE_ID', type: 'N', length: 12 },
  ]
  const headerSize = 32 + fields.length * 32 + 1
  const recordSize = 1 + fields.reduce((sum, field) => sum + field.length, 0)
  const buffer = Buffer.alloc(headerSize + values.length * recordSize)
  buffer[0] = 3
  buffer.writeUInt32LE(values.length, 4)
  buffer.writeUInt16LE(headerSize, 8)
  buffer.writeUInt16LE(recordSize, 10)
  fields.forEach((field, index) => {
    const offset = 32 + index * 32
    buffer.write(field.name, offset, 'latin1')
    buffer[offset + 11] = field.type.charCodeAt(0)
    buffer[offset + 16] = field.length
  })
  buffer[headerSize - 1] = 0x0d
  values.forEach((value, rowIndex) => {
    let offset = headerSize + rowIndex * recordSize
    buffer[offset] = 0x20
    offset += 1
    buffer.write(String(value.NAME).padEnd(24), offset, 24, 'latin1')
    offset += 24
    buffer.write(String(value.NE_ID).padStart(12), offset, 12, 'latin1')
  })
  return buffer
}

function storedZip(files) {
  const localRecords = []
  const centralRecords = []
  let localOffset = 0
  for (const [name, value] of files) {
    const nameBytes = Buffer.from(name)
    const content = Buffer.from(value)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(0, 14)
    local.writeUInt32LE(content.length, 18)
    local.writeUInt32LE(content.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    localRecords.push(local, nameBytes, content)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(content.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(localOffset, 42)
    centralRecords.push(central, nameBytes)
    localOffset += local.length + nameBytes.length + content.length
  }
  const centralBytes = Buffer.concat(centralRecords)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(localOffset, 16)
  return Buffer.concat([...localRecords, centralBytes, end])
}
