import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  REPO_ROOT,
  resolveElectronDist,
  resolveMinnexLicensesBin,
  runGenerateNotices,
  runLicenseCheck,
  runOwnLicenseCheck,
} from '../scripts/licenses/run-licenses.mjs'
import {
  buildReleasePlan,
  verifyLocalPlanAssets,
} from '../scripts/release/publish-study-packs.mjs'

test('minnex-licenses.json and third-party.json conform to minnex formats with zero em-dashes', () => {
  const configText = readFileSync(join(REPO_ROOT, 'minnex-licenses.json'), 'utf8')
  const thirdPartyText = readFileSync(join(REPO_ROOT, 'third-party.json'), 'utf8')
  assert.doesNotMatch(configText, /\u2014/u)
  assert.doesNotMatch(thirdPartyText, /\u2014/u)

  const config = JSON.parse(configText)
  assert.equal(config.format, 'minnex.licenses/1')
  assert.equal(config.product, 'Minnex.Study')
  assert.deepEqual(config.pnpm, { importers: ['.', 'desktop'], dev: false })
  assert.deepEqual(config.thirdParty, ['third-party.json'])

  const thirdParty = JSON.parse(thirdPartyText)
  assert.equal(thirdParty.format, 'minnex.third-party/1')
  assert.ok(Array.isArray(thirdParty.items) && thirdParty.items.length >= 30)

  const deliveries = new Set(thirdParty.items.map((item) => item.delivery))
  for (const required of ['bundled', 'hosted', 'download', 'service']) {
    assert.ok(deliveries.has(required), `third-party.json covers ${required} delivery`)
  }

  for (const item of thirdParty.items) {
    assert.equal(typeof item.id, 'string')
    assert.equal(typeof item.license?.spdx, 'string')
    assert.notEqual(item.license.attribution, undefined)
    if (item.delivery === 'bundled' || item.delivery === 'hosted') {
      assert.equal(item.license.commercial, 'allowed', `${item.id} is bundled/hosted and must allow commercial use`)
      assert.deepEqual(item.license.limits ?? [], [], `${item.id} bundled/hosted has no unreviewed limits`)
      assert.deepEqual(item.license.territories ?? [], [], `${item.id} bundled/hosted has no territory limits`)
      assert.equal(item.blocker ?? null, null, `${item.id} bundled/hosted has no open blocker`)
    }
  }
})

test('publish-study-packs release plan verifies every pinned map-packs, texts, and work-names local file', () => {
  const plans = buildReleasePlan({ repoRoot: REPO_ROOT })
  assert.deepEqual(plans.map((p) => p.group), ['map-packs', 'texts', 'work-names'])

  const mapPlan = plans.find((p) => p.group === 'map-packs')
  assert.ok(mapPlan.assets.some((a) => a.name === 'settlement-claims-2026-08-24.json'))
  assert.ok(mapPlan.assets.some((a) => a.name === 'wikidata-realms-2026-12-31.json'))
  assert.ok(mapPlan.assets.some((a) => a.name === 'wikidata-lineage-2027-01-01.json.gz'))

  const textsPlan = plans.find((p) => p.group === 'texts')
  assert.equal(textsPlan.tag, 'texts-2026-12-15')
  assert.equal(textsPlan.assets.length, 1)
  assert.equal(textsPlan.assets[0].name, 'kransen.txt')

  const namesPlan = plans.find((p) => p.group === 'work-names')
  assert.ok(namesPlan.assets.length >= 177 && namesPlan.assets.length % 3 === 0)

  const check = verifyLocalPlanAssets(plans)
  assert.equal(check.ok, true, check.problems.join('\n'))
  assert.ok(check.checked >= 181)
})

test('@tjalve/minnex-licenses own, check, and notices pass with 0 errors when CLI and Electron dist are available', (context) => {
  let bin = null
  try {
    bin = resolveMinnexLicensesBin(REPO_ROOT)
  } catch {
    context.skip('@tjalve/minnex-licenses CLI binary not present in this checkout.')
    return
  }
  assert.ok(bin)

  const own = runOwnLicenseCheck({ repoRoot: REPO_ROOT })
  assert.equal(own.ok, true, own.errors.join('\n'))
  assert.equal(own.report.expected, 'AGPL-3.0-or-later')

  const electronDist = resolveElectronDist(REPO_ROOT)
  if (!electronDist) {
    context.skip('Electron dist with LICENSES.chromium.html not present in this checkout.')
    return
  }

  const check = runLicenseCheck({ repoRoot: REPO_ROOT, electronDist })
  assert.equal(check.ok, true, check.errors.join('\n'))
  assert.equal(check.report.errors, 0)
  assert.ok(check.report.components >= 200)

  const scratch = mkdtempSync(join(tmpdir(), 'minnex-study-notices-'))
  context.after(() => rmSync(scratch, { recursive: true, force: true }))
  const outDir = join(scratch, 'notices')
  const generated = runGenerateNotices({ repoRoot: REPO_ROOT, outDir, electronDist, clean: true })
  assert.equal(existsSync(generated.noticesMarkdown), true)
  assert.equal(existsSync(generated.noticesJson), true)
  const noticesDoc = JSON.parse(readFileSync(generated.noticesJson, 'utf8'))
  assert.equal(noticesDoc.format, 'minnex.notices/1')
  assert.equal(noticesDoc.product, 'Minnex.Study')
  assert.ok(noticesDoc.components.length >= 200)
})
