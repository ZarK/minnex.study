// The category icon contract (design/ICONS.md): every structured vocabulary resolves
// through the bucket tables with the fallback ladder `exact bucket → family bucket →
// surface default → tag`, matching normalized strings or QID sets — never model
// knowledge — and every mapping points at an icon that actually ships in the module.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync } from 'node:fs'
import { register } from 'node:module'

// The domain module imports the generated icon module without an extension (the app
// convention); Node's type stripping needs the same resolve hook the design-primitives
// tests register.
const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { ICON_ELEMENTS, ICON_ORIGINS } = await import('../src/components/icons/icon-paths.ts')
const {
  ATLAS_LAYER_ICONS,
  CONFIDENCE_ICONS,
  NODE_KIND_ICONS,
  RELATIONSHIP_FAMILY_ICONS,
  TIME_BEHAVIOR_ICONS,
  allMappedIconNames,
  corpusCategoryIcon,
  landmarkClassIcon,
  landmarkHasHeritageDesignation,
  materialIcon,
  normalizeCategorySegments,
  providerIcon,
  seshatVariableIcon,
  taxonIcon,
} = await import('../src/domain/category-icons.ts')

const SOURCE_ROOT = new URL('../assets/icons', import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/, '')

test('the icon module ships every SVG from assets/icons and nothing invented', () => {
  const files = ['lucide', 'custom'].flatMap((directory) =>
    readdirSync(`${SOURCE_ROOT}/${directory}`)
      .filter((entry) => entry.endsWith('.svg'))
      .map((entry) => [entry.replace(/\.svg$/, ''), directory]),
  )
  assert.equal(Object.keys(ICON_ELEMENTS).length, files.length, 'one module entry per SVG asset')
  for (const [name, directory] of files) {
    assert.ok(ICON_ELEMENTS[name], `${name} must be in the module`)
    assert.equal(ICON_ORIGINS[name], directory, `${name} origin must match its source directory`)
    assert.ok(ICON_ELEMENTS[name].length > 0, `${name} must have drawable elements`)
  }
})

test('every icon a mapping can produce exists in the module', () => {
  for (const name of allMappedIconNames()) {
    assert.ok(ICON_ELEMENTS[name], `mapped icon "${name}" must ship in the module`)
  }
})

test('normalization lowercases, de-accents, and splits on semicolons', () => {
  assert.deepEqual(normalizeCategorySegments('Charbon de Bois; CHARCOAL'), ['charbon de bois', 'charcoal'])
  assert.deepEqual(normalizeCategorySegments('collagène osseux'), ['collagene osseux'])
  assert.deepEqual(normalizeCategorySegments('  ;  ; '), [])
  assert.deepEqual(normalizeCategorySegments(null), [])
  assert.deepEqual(normalizeCategorySegments(undefined), [])
})

// The acceptance table from issue #38, verbatim.
test('the bucket resolver passes the acceptance table', () => {
  assert.equal(materialIcon('charbon de bois; charcoal'), 'flame-kindling')
  assert.equal(materialIcon('collagène osseux de bison'), 'bone')
  assert.equal(taxonIcon('zea mays cupule charred'), 'maize')
  assert.equal(taxonIcon('hickory nutshell'), 'acorn')
  assert.equal(landmarkClassIcon(['Q839954']), 'ruin')
  assert.equal(materialIcon('completely unknown substance'), 'flask-conical')
  assert.equal(corpusCategoryIcon('completely unknown category'), 'tag')
})

test('material buckets: specific token beats shorter competing token in the same segment', () => {
  // "charbon de bois" contains both charbon (charcoal) and bois (wood): charcoal wins.
  assert.equal(materialIcon('charbon de bois'), 'flame-kindling')
  assert.equal(materialIcon('waterlogged wood'), 'trees')
  assert.equal(materialIcon('marine shell (mytilus)'), 'shell')
  assert.equal(materialIcon('POTTERY residue'), 'sherd')
  assert.equal(materialIcon('eggshell'), 'egg')
  // Later segments rescue an unmatchable first segment before any fallback.
  assert.equal(materialIcon('inconnu; bone collagen'), 'bone')
  // A value outside the tables falls back even when it looks French-bone-ish: the doc's
  // tokens are the only source, so "os calciné" (not a listed token) is the honest default.
  assert.equal(materialIcon('os calciné'), 'flask-conical')
})

test('taxa buckets: crops, trees, animals, and the leaf fallback', () => {
  assert.equal(taxonIcon('quercus sp.'), 'trees')
  assert.equal(taxonIcon('hickory'), 'trees')
  assert.equal(taxonIcon('equus caballus'), 'horse')
  assert.equal(taxonIcon('bison bison'), 'paw-print')
  assert.equal(taxonIcon('mytilus edulis'), 'shell')
  assert.equal(taxonIcon('homo sapiens'), 'user-round')
  assert.equal(taxonIcon('unidentified taxon'), 'leaf')
  assert.equal(taxonIcon(null), 'leaf')
})

test('landmark QID ladder resolves the first bucket in document order', () => {
  // A site carrying both the archaeological-site class and the pyramid class is a pyramid.
  assert.equal(landmarkClassIcon(['Q839954', 'Q12516']), 'pyramid')
  assert.equal(landmarkClassIcon(['Q44539']), 'temple')
  assert.equal(landmarkClassIcon(['Q515']), 'building-2')
  assert.equal(landmarkClassIcon(['Q999999999']), 'landmark')
  assert.equal(landmarkClassIcon([]), 'landmark')
  assert.equal(landmarkClassIcon(null), 'landmark')
  // Heritage designation is a secondary chip, never the primary icon.
  assert.equal(landmarkClassIcon(['Q9259']), 'landmark')
  assert.ok(landmarkHasHeritageDesignation(['Q9259']))
  assert.ok(!landmarkHasHeritageDesignation(['Q839954']))
})

test('fixed vocabularies cover their closed sets completely', () => {
  assert.deepEqual(Object.keys(NODE_KIND_ICONS).sort(), ['concept', 'event', 'group', 'object', 'passage', 'period', 'person', 'place', 'work'])
  assert.deepEqual(Object.keys(RELATIONSHIP_FAMILY_ICONS).sort(), ['alliance-service', 'claim-succession', 'containment-membership', 'kinship-household', 'location-participation', 'reference-derivation'])
  for (const layer of ['territories', 'landuse', 'settlements', 'activity', 'landmarks']) {
    assert.ok(ATLAS_LAYER_ICONS[layer], `atlas layer ${layer} must have an icon`)
  }
  for (const behavior of ['follows-year', 'nearest-snapshot', 'all-times', 'today-reference']) {
    assert.ok(TIME_BEHAVIOR_ICONS[behavior], `time behavior ${behavior} must have an icon`)
  }
  assert.equal(Object.keys(CONFIDENCE_ICONS).length, 5)
})

test('providers resolve known ids and fall back to the generic source icon', () => {
  assert.equal(providerIcon('wikipedia'), 'globe')
  assert.equal(providerIcon('Wikidata'), 'database')
  assert.equal(providerIcon('pleiades'), 'column')
  assert.equal(providerIcon('seshat'), 'scroll')
  assert.equal(providerIcon('some-new-provider'), 'book-marked')
  assert.equal(providerIcon(null), 'book-marked')
})

test('seshat variable labels resolve through phrase stems with a scroll fallback', () => {
  assert.equal(seshatVariableIcon('Capital'), 'star')
  assert.equal(seshatVariableIcon('Religion Genus'), 'flame')
  assert.equal(seshatVariableIcon('Professional Military Officer'), 'medal')
  assert.equal(seshatVariableIcon('Military Level'), 'shield')
  assert.equal(seshatVariableIcon('Formal Legal Code'), 'scale')
  assert.equal(seshatVariableIcon('Bridge'), 'bridge')
  assert.equal(seshatVariableIcon('Entirely Novel Variable'), 'scroll-text')
})

test('resolvers never throw and never return a blank for hostile input', () => {
  for (const hostile of ['', '   ', ';;;','\u0000', 'ⅢⅣⅤ', null, undefined]) {
    for (const resolve of [materialIcon, taxonIcon, corpusCategoryIcon]) {
      const icon = resolve(hostile)
      assert.equal(typeof icon, 'string')
      assert.ok(icon.length > 0)
      assert.ok(ICON_ELEMENTS[icon], `fallback "${icon}" must ship in the module`)
    }
  }
})
