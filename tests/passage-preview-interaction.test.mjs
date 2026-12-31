// Map hover preview hitbox, pointer-events pass-through, Apple-like enter/exit motion,
// and territory border wiring contracts (PassagePreviewPopup.tsx + WorldMap.tsx).

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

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
  if (specifier.startsWith('@heroicons/')) {
    return stub('export function BookOpenIcon() { return null }\\nexport function XMarkIcon() { return null }\\nexport function InformationCircleIcon() { return null }')
  }
  if (specifier === 'maplibre-gl/dist/maplibre-gl-csp' || specifier === 'maplibre-gl') {
    return stub('export default { setWorkerUrl() {}, addProtocol() {} }')
  }
  if (specifier.endsWith('?url') || specifier.endsWith('.css')) {
    return stub('export default ""')
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const ext of ['.ts', '.tsx', '.mjs', '.js']) {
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

const React = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { PassagePreviewPopup } = await import('../src/components/atlas/world/PassagePreviewPopup.tsx')
const {
  JOURNEY_CLICK_HIT_RADIUS,
  JOURNEY_HOVER_HIT_RADIUS,
  JOURNEY_NAME_LAYER_ID,
  PREVIEW_ENTER_MS,
  PREVIEW_EXIT_MS,
  PREVIEW_LAYER_IDS,
  partitionDirectInteractionLayers,
  previewMotionStyle,
} = await import('../src/components/atlas/world/WorldMap.tsx')

const SAMPLE_TARGET = {
  key: 'journey:4',
  title: 'Hordaland',
  subtitle: 'Stops 4, 6',
  corpusId: 'sagas',
  editionId: 'egils-saga',
  address: 'sagas:egils-saga/c56/p2',
  displayAddress: 'Chapter 56',
  point: [5.33, 60.39],
  subjectLabel: 'Egill',
  placeLabel: 'Hordaland',
  excerpt: 'Egill sailed north along Hordaland before autumn.',
}

test('unpinned hover popup stays pointer-events-none with a quiet click hint instead of dead buttons', () => {
  const html = renderToStaticMarkup(
    React.createElement(PassagePreviewPopup, {
      target: SAMPLE_TARGET,
      pinned: false,
      focusSignal: 0,
      maxHeight: 200,
      onClose: () => {},
      onOpenReading: () => {},
    }),
  )

  assert.ok(html.includes('data-preview-pinned="false"'))
  assert.ok(html.includes('pointer-events-none'), 'unpinned hover popup never blocks nodes behind it')
  assert.ok(html.includes('Click stop to open in text'), 'shows quiet muted footer hint')
  assert.equal(html.includes('<button'), false, 'renders zero dead buttons on unpinned hover popups')
  assert.equal(html.includes('Close the passage preview'), false)
  assert.equal(html.includes('tabindex="0"'), false, 'unpinned hover popups are not keyboard-focusable')
})

test('pinned popup becomes interactive with Go to text button, close button, and scroll focus', () => {
  const html = renderToStaticMarkup(
    React.createElement(PassagePreviewPopup, {
      target: SAMPLE_TARGET,
      pinned: true,
      focusSignal: 0,
      maxHeight: 200,
      onClose: () => {},
      onOpenReading: () => {},
    }),
  )

  assert.ok(html.includes('data-preview-pinned="true"'))
  assert.ok(html.includes('pointer-events-auto'))
  assert.ok(html.includes('Close the passage preview'))
  assert.ok(html.includes('Go to text'))
  assert.equal(html.includes('Click stop to open in text'), false)
  assert.ok(html.includes('tabindex="0"'))
})

test('journey hover & click hitboxes exclude wide text labels and stay tightly bound to discs and badges', () => {
  assert.deepEqual([...PREVIEW_LAYER_IDS], ['journey-markers', 'journey-marker-badges'])
  assert.equal(PREVIEW_LAYER_IDS.includes(JOURNEY_NAME_LAYER_ID), false, 'journey-marker-names never triggers hover previews')
  assert.ok(JOURNEY_HOVER_HIT_RADIUS >= 0 && JOURNEY_HOVER_HIT_RADIUS <= 2, `tight hover radius (${JOURNEY_HOVER_HIT_RADIUS}px)`)
  assert.ok(JOURNEY_CLICK_HIT_RADIUS >= 1 && JOURNEY_CLICK_HIT_RADIUS <= 3, `tight click radius (${JOURNEY_CLICK_HIT_RADIUS}px)`)

  const split = partitionDirectInteractionLayers(
    ['journey-markers', 'journey-marker-badges', 'journey-marker-names', 'settlements-points', 'landmarks-points'],
    false,
  )
  assert.deepEqual(split.journeyLayers, ['journey-markers', 'journey-marker-badges'])
  assert.deepEqual(split.otherDirectLayers, ['settlements-points', 'landmarks-points'])
})

test('previewMotionStyle produces snappy Apple-like enter/exit transitions and respects reducedMotion', () => {
  assert.ok(PREVIEW_ENTER_MS >= 90 && PREVIEW_ENTER_MS <= 140)
  assert.ok(PREVIEW_EXIT_MS >= 70 && PREVIEW_EXIT_MS <= 120)

  const enterAbove = previewMotionStyle('above', 'entering', false)
  assert.equal(enterAbove.transformOrigin, '50% 100%')
  assert.equal(enterAbove.opacity, 0)
  assert.match(String(enterAbove.transform), /translate3d\(0, 4px, 0\) scale\(0\.96\)/)

  const openAbove = previewMotionStyle('above', 'open', false)
  assert.equal(openAbove.opacity, 1)
  assert.equal(openAbove.transform, 'translate3d(0, 0, 0) scale(1)')
  assert.match(String(openAbove.transition), new RegExp(`${PREVIEW_ENTER_MS}ms`))

  const exitRight = previewMotionStyle('right', 'exiting', false)
  assert.equal(exitRight.transformOrigin, '0% 50%')
  assert.equal(exitRight.opacity, 0)
  assert.match(String(exitRight.transform), /translate3d\(-3px, 0, 0\) scale\(0\.96\)/)
  assert.match(String(exitRight.transition), new RegExp(`${PREVIEW_EXIT_MS}ms`))

  const reduced = previewMotionStyle('below', 'open', true)
  assert.equal(reduced.transition, 'none')
  assert.equal(reduced.transform, 'none')
  assert.equal(reduced.opacity, 1)
  assert.equal(previewMotionStyle('below', 'exiting', true).opacity, 0)
})

test('WorldMap eliminates 260ms hover linger, keeps hover/exiting wrappers pointer-events-none, and wires territory borderColor + casing', () => {
  const source = readFileSync(new URL('../src/components/atlas/world/WorldMap.tsx', import.meta.url), 'utf8')

  // Zero 260ms hover linger and zero hover-trap mouse handlers on the popup wrapper.
  assert.equal(source.includes('scheduleHoverClose'), false, '260ms hover linger removed')
  assert.equal(source.includes('cancelHoverClose'), false)
  assert.equal(source.includes('onMouseEnter={cancelHoverClose}'), false)
  assert.match(source, /displayedPopup\.pinned && !displayedPopup\.isExiting\s*\?\s*'pointer-events-auto'\s*:\s*'pointer-events-none'/)

  // High-contrast static GPU territory fills, adaptive borders, and contrast casing beneath sea.
  assert.match(source, /id: 'territories-outline-casing'/)
  assert.match(source, /'line-color': territoryOutlineCasingColorExpression\(/)
  assert.match(source, /'line-color': territoryOutlineColorExpression\(/)
  assert.equal(source.includes("querySourceFeatures('world-territories'"), false, 'zero client sourcedata territory recoloring')
  const casingIndex = source.indexOf("id: 'territories-outline-casing'")
  const outlineIndex = source.indexOf("id: 'territories-outline'")
  const seaIndex = source.indexOf('...shoreAndGraticuleLayers(colors,')
  assert.ok(casingIndex > 0 && casingIndex < outlineIndex && outlineIndex < seaIndex, 'casing sits beneath outline and both sit beneath sea')
})
