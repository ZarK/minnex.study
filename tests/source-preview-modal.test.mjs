// Contract, SSR, and behavioral tests for the in-app source preview modal
// (SourcePreviewLink / SourcePreviewDialog) and complete migration of all 11 screens/components
// so Wikipedia, Wikidata, Pleiades, Seshat, and general external source links open in-app first.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const tsModuleUrl = import.meta.resolve('typescript')

const tsxLoader = `
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from ${JSON.stringify(tsModuleUrl)}

const STUB_PREFIX = 'data:text/javascript,'
function stub(source) {
  return { url: STUB_PREFIX + encodeURIComponent(source), shortCircuit: true }
}

function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('.css')) return stub('export default {}')
  if (specifier.endsWith('?url') || /\\.(?:png|svg|webp|jpg|jpeg|woff2?)(?:\\?.*)?$/i.test(specifier)) {
    return stub('export default "/stub-asset"')
  }
  if (specifier === 'maplibre-gl/dist/maplibre-gl-csp') {
    return stub('export default { setWorkerUrl() {}, addProtocol() {} }')
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const ext of ['.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx']) {
      try {
        return await nextResolve(specifier + ext, context)
      } catch {}
    }
  }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(STUB_PREFIX)) {
    return { format: 'module', source: decodeURIComponent(url.slice(STUB_PREFIX.length)), shortCircuit: true }
  }
  if (url.endsWith('.tsx') || url.endsWith('.ts')) {
    const raw = await readFile(fileURLToPath(url), 'utf8')
    const out = ts.transpileModule(raw, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    })
    return { format: 'module', source: out.outputText, shortCircuit: true }
  }
  return nextLoad(url, context)
}
`
register('data:text/javascript,' + encodeURIComponent(tsxLoader), import.meta.url)

const {
  SourcePreviewDialog,
  SourcePreviewLink,
  formatPreviewFailureMessage,
  formatSiteLabel,
  formatSourceDomain,
  handleSourcePreviewKeyDown,
  resolveInitialPreviewState,
  resolvePreviewFailureState,
} = await import('../src/components/knowledge/SourcePreviewLink.tsx')
const { ReignInspector } = await import('../src/components/atlas/world/ReignInspector.tsx')
const { hasKnowledgePreview } = await import('../src/resources/knowledge-preview-api.ts')
const { syncPreferenceValues } = await import('../src/preferences.ts')

const readSrc = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')

const MIGRATED_FILES = [
  'components/atlas/world/ReignInspector.tsx',
  'components/lineage/GraphPersonCard.tsx',
  'screens/LineageWorkspace.tsx',
  'components/objects/EntityFamily.tsx',
  'components/objects/ObjectCard.tsx',
  'components/atlas/AtlasInspector.tsx',
  'components/atlas/world/WorldFeatureInspector.tsx',
  'components/atlas/world/WorldBackgroundControls.tsx',
  'screens/AtlasWorkspace.tsx',
  'screens/ResourceLibraryWorkspace.tsx',
  'screens/SettingsWorkspace.tsx',
]

// --- Migration completeness across all 11 screens & components --------------------------

test('zero raw <a ... target="_blank"> external links remain in any of the 11 migrated files', async () => {
  for (const file of MIGRATED_FILES) {
    const source = await readSrc(file)
    assert.doesNotMatch(
      source,
      /<a\b[^>]*\btarget\s*=\s*["']_blank["']/s,
      `Found raw <a target="_blank"> in src/${file}`,
    )
    assert.doesNotMatch(
      source,
      /\btarget\s*=\s*["']_blank["']/,
      `Found target="_blank" outside SourcePreviewLink in src/${file}`,
    )
    assert.match(
      source,
      /import\s+\{[^}]*\bSourcePreviewLink\b[^}]*\}\s+from\s+['"][^'"]*SourcePreviewLink['"]/,
      `Expected src/${file} to import SourcePreviewLink`,
    )
    assert.match(
      source,
      /<SourcePreviewLink\b/,
      `Expected src/${file} to render <SourcePreviewLink>`,
    )
  }

  // Only SourcePreviewLink.tsx itself opens external tabs (trigger fallback on Cmd/Ctrl-click + Open button inside dialog).
  const previewSource = await readSrc('components/knowledge/SourcePreviewLink.tsx')
  assert.match(previewSource, /data-source-preview-open=""/)
  assert.match(previewSource, /document\.addEventListener\('keydown', handleKey, true\)/)
})

test('ReignInspector renders Eric Bloodaxe Wikipedia link through SourcePreviewLink with modal semantics', () => {
  const ericBloodaxe = {
    person: {
      id: 'Q215760',
      label: 'Eric Bloodaxe',
      born: { year: 885 },
      died: { year: 954 },
      houses: [{ id: 'Q1429210', label: 'Fairhair dynasty' }],
      primaryHouse: 'Fairhair dynasty',
      birthplace: null,
      deathplace: { id: 'Q1489660', label: 'Stainmore', point: [-2.18, 54.51] },
      enwiki: 'Eric Bloodaxe',
    },
    office: { id: 'Q1294765', label: 'monarch of Norway', stitched: true },
    reign: { start: { year: 930 }, end: { year: 934 }, midpoint: 932, titles: [] },
    before: { id: 'Q180758', label: 'Harald Fairhair', start: { year: 872 }, end: { year: 930 } },
    after: { id: 'Q214896', label: 'Haakon the Good', start: { year: 934 }, end: { year: 961 } },
    realm: {
      wikidataId: 'Q12339798',
      name: 'Old Kingdom of Norway',
      initialTarget: { id: 'territory:nor-900', name: 'Old Kingdom of Norway', year: 932 },
      snapshots: [{ id: 'territory:nor-900', name: 'Old Kingdom of Norway', startYear: 872, endYear: 950, areaSqKm: 185000 }],
      capitals: [],
    },
    books: [],
    mapReady: true,
  }

  const noop = () => {}
  const html = renderToStaticMarkup(createElement(ReignInspector, {
    reign: ericBloodaxe,
    currentYear: 932,
    compareStart: false,
    compareStartYear: null,
    onToggleCompareStart: noop,
    onJumpToSnapshot: noop,
    onFocusLocation: noop,
    onStepReign: noop,
    activeBookEntityId: null,
    onToggleBookOnMap: noop,
  }))

  assert.match(html, /href="https:\/\/en\.wikipedia\.org\/wiki\/Eric_Bloodaxe"/)
  assert.match(html, /aria-haspopup="dialog"/)
  assert.match(html, />Wikipedia</)
  assert.doesNotMatch(html, /\(opens in a new tab\)/)
})

// --- SourcePreviewLink backward compatibility & props -----------------------------------

test('SourcePreviewLink stays backward-compatible and supports optional title, description, ariaLabel, and stopPropagation props', () => {
  const minimal = renderToStaticMarkup(createElement(SourcePreviewLink, {
    href: 'https://en.wikipedia.org/wiki/Eric_Bloodaxe',
    className: 'custom-link',
  }))
  assert.match(minimal, /href="https:\/\/en\.wikipedia\.org\/wiki\/Eric_Bloodaxe"/)
  assert.match(minimal, /class="custom-link"/)
  assert.match(minimal, /target="_blank"/)
  assert.match(minimal, /rel="noreferrer noopener"/)
  assert.match(minimal, /aria-haspopup="dialog"/)
  assert.match(minimal, />Wikipedia<\/a>/)

  const extended = renderToStaticMarkup(createElement(SourcePreviewLink, {
    href: 'https://creativecommons.org/licenses/by-sa/4.0/',
    title: 'CC BY-SA 4.0',
    description: 'Attribution-ShareAlike 4.0 International license terms.',
    ariaLabel: 'Preview CC BY-SA 4.0 license',
    stopPropagation: true,
    className: 'license-link',
  }, 'CC BY-SA 4.0'))
  assert.match(extended, /aria-label="Preview CC BY-SA 4\.0 license"/)
  assert.match(extended, />CC BY-SA 4\.0<\/a>/)
})

// --- Domain & initial state helpers -----------------------------------------------------

test('formatSourceDomain, formatSiteLabel, and resolveInitialPreviewState classify providers and offline modes cleanly', () => {
  assert.equal(formatSourceDomain('https://en.wikipedia.org/wiki/Eric_Bloodaxe'), 'en.wikipedia.org')
  assert.equal(formatSourceDomain('https://www.naturalearthdata.com/about/terms-of-use/'), 'naturalearthdata.com')
  assert.equal(formatSiteLabel('https://en.wikipedia.org/wiki/Eric_Bloodaxe'), 'Wikipedia')
  assert.equal(formatSiteLabel('https://www.wikidata.org/wiki/Q215760'), 'Wikidata')
  assert.equal(formatSiteLabel('https://pleiades.stoa.org/places/363962'), 'Pleiades')
  assert.equal(formatSiteLabel('https://www.naturalearthdata.com/'), 'naturalearthdata.com')

  // Non-fetchable URL starts directly in the intentional external confirmation state (never loading/error).
  assert.equal(hasKnowledgePreview('https://creativecommons.org/licenses/by-sa/4.0/'), false)
  assert.deepEqual(
    resolveInitialPreviewState('https://creativecommons.org/licenses/by-sa/4.0/', false),
    { status: 'external' },
  )

  // Fetchable URL respects offline-only mode, disabled online previews, and offline browser state cleanly.
  const wikiUrl = 'https://en.wikipedia.org/wiki/Eric_Bloodaxe'
  assert.equal(hasKnowledgePreview(wikiUrl), true)
  assert.equal(resolveInitialPreviewState(wikiUrl, true, { online: true }).status, 'loading')

  const offlineOnlyState = resolveInitialPreviewState(wikiUrl, true, { offlineOnly: true, online: true })
  assert.equal(offlineOnlyState.status, 'unavailable')
  assert.equal(offlineOnlyState.reason, 'offline-only')
  assert.match(offlineOnlyState.message, /Offline-only mode is on/)

  const disabledState = resolveInitialPreviewState(wikiUrl, true, { onlinePreviews: false, online: true })
  assert.equal(disabledState.status, 'unavailable')
  assert.equal(disabledState.reason, 'previews-disabled')
  assert.match(disabledState.message, /Online reference previews are turned off/)

  const offlineState = resolveInitialPreviewState(wikiUrl, true, { online: false })
  assert.equal(offlineState.status, 'unavailable')
  assert.equal(offlineState.reason, 'offline')
  assert.match(offlineState.message, /offline/i)
})

// --- SourcePreviewDialog SSR for fetchable providers (Wikipedia & Wikidata) -------------

test('SourcePreviewDialog renders rich summary, structured facts, attribution, Copy link, and Open button for Wikipedia & Wikidata', () => {
  const wikiHtml = renderToStaticMarkup(createElement(SourcePreviewDialog, {
    sourceUrl: 'https://en.wikipedia.org/wiki/Eric_Bloodaxe',
    fetchable: true,
    onClose: () => {},
    initialState: {
      status: 'ready',
      preview: {
        provider: 'wikipedia',
        providerLabel: 'Wikipedia',
        language: 'en',
        title: 'Eric Bloodaxe',
        url: 'https://en.wikipedia.org/wiki/Eric_Bloodaxe',
        extract: 'Eric Haraldsson, nicknamed Eric Bloodaxe, was a 10th-century Norwegian ruler.',
        sections: [
          {
            heading: 'Quick facts',
            facts: [
              { label: 'Reign', value: 'c. 930–934 CE' },
              { label: 'Dynasty', value: 'Fairhair' },
            ],
          },
        ],
      },
    },
  }))

  assert.match(wikiHtml, /role="dialog"/)
  assert.match(wikiHtml, /aria-modal="true"/)
  assert.match(wikiHtml, /data-source-preview-card="ready"/)
  assert.match(wikiHtml, />Eric Bloodaxe<\/h2>/)
  assert.match(wikiHtml, /Eric Haraldsson, nicknamed Eric Bloodaxe/)
  assert.match(wikiHtml, />Quick facts<\/h3>/)
  assert.match(wikiHtml, />Reign<\/dt>/)
  assert.match(wikiHtml, />c\. 930–934 CE<\/dd>/)
  assert.match(wikiHtml, /From Wikipedia, the free encyclopedia — CC BY-SA/)
  assert.match(wikiHtml, /data-source-preview-copy=""[^>]*>[\s\S]*?Copy link/)
  assert.match(wikiHtml, /data-source-preview-open=""[^>]*>[\s\S]*?Open Wikipedia/)
  assert.doesNotMatch(wikiHtml, /role="alert"/)

  // Wikidata preview with flat facts list + CC0 attribution.
  const wikidataHtml = renderToStaticMarkup(createElement(SourcePreviewDialog, {
    sourceUrl: 'https://www.wikidata.org/wiki/Q215760',
    fetchable: true,
    onClose: () => {},
    initialState: {
      status: 'ready',
      preview: {
        provider: 'wikidata',
        providerLabel: 'Wikidata',
        language: 'en',
        title: 'Eric Bloodaxe',
        url: 'https://www.wikidata.org/wiki/Q215760',
        extract: 'King of Norway and Northumbria.',
        facts: [{ label: 'Identifier', value: 'Q215760' }],
      },
    },
  }))
  assert.match(wikidataHtml, />Q215760<\/dd>/)
  assert.match(wikidataHtml, /From Wikidata, the free knowledge base — CC0/)
  assert.match(wikidataHtml, /Open Wikidata/)
})

test('SourcePreviewDialog renders a calm info card (never role="alert" or red error) when offline, offline-only, or preview fetch fails', () => {
  syncPreferenceValues({ offlineOnly: 'true', onlinePreviews: 'true' })
  try {
    const offlineOnlyHtml = renderToStaticMarkup(createElement(SourcePreviewDialog, {
      sourceUrl: 'https://en.wikipedia.org/wiki/Eric_Bloodaxe',
      fetchable: true,
      title: 'Eric Bloodaxe',
      onClose: () => {},
    }))
    assert.match(offlineOnlyHtml, /data-source-preview-card="unavailable"/)
    assert.match(offlineOnlyHtml, /data-source-preview-reason="offline-only"/)
    assert.match(offlineOnlyHtml, /role="status"/)
    assert.doesNotMatch(offlineOnlyHtml, /role="alert"/)
    assert.doesNotMatch(offlineOnlyHtml, /study-danger/)
    assert.match(offlineOnlyHtml, /en\.wikipedia\.org/)
    assert.match(offlineOnlyHtml, /data-source-preview-url=""[^>]*>https:\/\/en\.wikipedia\.org\/wiki\/Eric_Bloodaxe</)
    assert.match(offlineOnlyHtml, />Try again</)
    assert.match(offlineOnlyHtml, /Copy link/)
    assert.match(offlineOnlyHtml, /Open Wikipedia/)
  } finally {
    syncPreferenceValues({ offlineOnly: null, onlinePreviews: null })
  }

  const fetchFailedHtml = renderToStaticMarkup(createElement(SourcePreviewDialog, {
    sourceUrl: 'https://www.wikidata.org/wiki/Q215760',
    fetchable: true,
    onClose: () => {},
    initialState: {
      status: 'unavailable',
      reason: 'fetch-failed',
      message: 'A short preview from Wikidata could not be loaded right now. You can try again, copy the link, or open the full page.',
    },
  }))
  assert.match(fetchFailedHtml, /data-source-preview-card="unavailable"/)
  assert.doesNotMatch(fetchFailedHtml, /role="alert"/)
  assert.doesNotMatch(fetchFailedHtml, /study-danger/)
  assert.match(fetchFailedHtml, /wikidata\.org/)
  assert.match(fetchFailedHtml, /https:\/\/www\.wikidata\.org\/wiki\/Q215760/)
  assert.match(fetchFailedHtml, />Try again</)
  assert.match(fetchFailedHtml, /Copy link/)
  assert.match(fetchFailedHtml, /Open Wikidata/)
  assert.doesNotMatch(fetchFailedHtml, /text-xs\/5/)
  assert.match(fetchFailedHtml, /text-style-meta/)
})

test('formatPreviewFailureMessage and resolvePreviewFailureState surface structured server problem messages calmly without repeating Try again', () => {
  const busyError = Object.assign(new Error('Wikipedia is busy right now. Try again in a moment.'), {
    problem: { code: 'wikipedia-busy', message: 'Wikipedia is busy right now. Try again in a moment.' },
  })
  assert.equal(
    formatPreviewFailureMessage(busyError, 'Wikipedia'),
    'Wikipedia is busy right now. Try again in a moment. You can also copy the link or open the full page.',
  )
  assert.deepEqual(resolvePreviewFailureState(busyError, 'Wikipedia'), {
    status: 'unavailable',
    reason: 'fetch-failed',
    message: 'Wikipedia is busy right now. Try again in a moment. You can also copy the link or open the full page.',
  })

  const timeoutError = Object.assign(new Error('Wikipedia took too long to answer. Try again in a moment.'), {
    problem: { code: 'wikipedia-timeout', message: 'Wikipedia took too long to answer. Try again in a moment.' },
  })
  assert.equal(
    formatPreviewFailureMessage(timeoutError, 'Wikipedia'),
    'Wikipedia took too long to answer. Try again in a moment. You can also copy the link or open the full page.',
  )

  const missingError = Object.assign(new Error('Wikipedia does not have this article anymore.'), {
    problem: { code: 'wikipedia-not-found', message: 'Wikipedia does not have this article anymore.' },
  })
  assert.equal(
    formatPreviewFailureMessage(missingError, 'Wikipedia'),
    'Wikipedia does not have this article anymore. You can try again, copy the link, or open the full page.',
  )

  const offlineModeError = Object.assign(new Error('Offline'), {
    problem: { code: 'offline-mode', message: 'Offline-only mode is active.' },
  })
  assert.equal(resolvePreviewFailureState(offlineModeError, 'Wikipedia', { offlineOnly: true }).reason, 'offline-only')
  assert.equal(resolvePreviewFailureState(offlineModeError, 'Wikipedia', { offlineOnly: false }).reason, 'previews-disabled')

  // Generic network failure without a structured problem falls back to the calm generic guidance.
  assert.equal(
    formatPreviewFailureMessage(new TypeError('Failed to fetch'), 'Wikipedia'),
    'A short preview from Wikipedia could not be loaded right now. You can try again, copy the link, or open the full page.',
  )

  // Structured message renders inside the calm info card (never role="alert" or study-danger).
  const busyHtml = renderToStaticMarkup(createElement(SourcePreviewDialog, {
    sourceUrl: 'https://en.wikipedia.org/wiki/Atossa_(daughter_of_Artaxerxes_II)',
    fetchable: true,
    onClose: () => {},
    initialState: resolvePreviewFailureState(busyError, 'Wikipedia'),
  }))
  assert.match(busyHtml, /Wikipedia is busy right now\. Try again in a moment\. You can also copy the link or open the full page\./)
  assert.match(busyHtml, /role="status"/)
  assert.doesNotMatch(busyHtml, /role="alert"/)
  assert.doesNotMatch(busyHtml, /study-danger/)
})

// --- SourcePreviewDialog SSR for non-fetchable external URLs ----------------------------

test('SourcePreviewDialog renders a clean External reference confirmation card with zero role="alert" for general external URLs', () => {
  const defaultExternal = renderToStaticMarkup(createElement(SourcePreviewDialog, {
    sourceUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
    fetchable: false,
    onClose: () => {},
  }))

  assert.match(defaultExternal, /role="dialog"/)
  assert.match(defaultExternal, /data-source-preview-card="external"/)
  assert.doesNotMatch(defaultExternal, /role="alert"/)
  assert.match(defaultExternal, />naturalearthdata\.com</)
  assert.match(defaultExternal, />External reference<\/h2>/)
  assert.match(defaultExternal, /data-source-preview-url=""[^>]*>https:\/\/www\.naturalearthdata\.com\/about\/terms-of-use\/</)
  assert.match(defaultExternal, /select-all/)
  assert.match(defaultExternal, /Copy link/)
  assert.match(defaultExternal, /Open naturalearthdata\.com/)

  // Caller-provided title & description render inside the external reference preview card.
  const titledExternal = renderToStaticMarkup(createElement(SourcePreviewDialog, {
    sourceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    fetchable: false,
    title: 'Creative Commons CC BY-SA 4.0',
    description: 'Share and adapt with attribution under the same license.',
    onClose: () => {},
  }))
  assert.match(titledExternal, />Creative Commons CC BY-SA 4\.0<\/h2>/)
  assert.match(titledExternal, /External reference/)
  assert.match(titledExternal, /Share and adapt with attribution under the same license\./)
  assert.match(titledExternal, /creativecommons\.org/)
  assert.match(titledExternal, /Open creativecommons\.org/)
  assert.doesNotMatch(titledExternal, /role="alert"/)
})

// --- Escape isolation & theme tokens ----------------------------------------------------

test('Escape inside SourcePreviewDialog stops propagation, prevents default, and closes only the modal', () => {
  let closedCount = 0
  let prevented = false
  let stopped = false
  let stoppedImmediate = false

  const handledEscape = handleSourcePreviewKeyDown(
    {
      key: 'Escape',
      shiftKey: false,
      preventDefault() { prevented = true },
      stopPropagation() { stopped = true },
      stopImmediatePropagation() { stoppedImmediate = true },
    },
    {
      dialog: null,
      onClose() { closedCount += 1 },
    },
  )

  assert.equal(handledEscape, true)
  assert.equal(prevented, true)
  assert.equal(stopped, true)
  assert.equal(stoppedImmediate, true)
  assert.equal(closedCount, 1)

  // Non-Escape keys never close the dialog or swallow propagation.
  let nonEscapePrevented = false
  let nonEscapeStopped = false
  const handledOther = handleSourcePreviewKeyDown(
    {
      key: 'Enter',
      shiftKey: false,
      preventDefault() { nonEscapePrevented = true },
      stopPropagation() { nonEscapeStopped = true },
    },
    {
      dialog: null,
      onClose() { closedCount += 1 },
    },
  )
  assert.equal(handledOther, false)
  assert.equal(nonEscapePrevented, false)
  assert.equal(nonEscapeStopped, false)
  assert.equal(closedCount, 1)
})

test('SourcePreviewDialog uses semantic Study theme tokens for Dark, Parchment, and Light contrast', () => {
  const html = renderToStaticMarkup(createElement(SourcePreviewDialog, {
    sourceUrl: 'https://ebible.org/',
    fetchable: false,
    title: 'eBible.org',
    onClose: () => {},
  }))

  for (const token of [
    'bg-study-elevated',
    'bg-study-surface',
    'text-study-ink',
    'text-study-text',
    'text-study-muted',
    'border-study-ink/10',
    'bg-study-accent',
    'text-study-accent-ink',
  ]) {
    assert.ok(html.includes(token), `Expected SourcePreviewDialog to use theme token ${token}`)
  }
  assert.doesNotMatch(html, /\b(?:bg-white|bg-black|text-black|bg-gray-|text-gray-)\b/)
})
