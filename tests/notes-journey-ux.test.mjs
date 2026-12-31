// Wave 2B Notes → Time-Synced Map Journey, Section/Folder Plotting, and Reading/People
// Shortcuts (src/components/notes/capture.ts, src/resources/source-references.ts,
// src/components/atlas/world/journey-map.ts, NotePane.tsx, NoteEditor.tsx, NotesWorkspace.tsx,
// ApplicationShell.tsx, EntityAppearances.tsx, EntityObjectPanel.tsx, PeopleHome.tsx).

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'

const resolveTsExtensionsLoader = `
export async function resolve(specifier, context, nextResolve) {
  const lastSegment = specifier.slice(specifier.lastIndexOf('/') + 1)
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !lastSegment.includes('.')) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  buildJourneyNoteMarkdown,
  captureTargetUri,
  countMappableNoteLinks,
  entityItem,
  featureItem,
  getCaptureYearContext,
  parseLinkYear,
  parseNoteLinkYearInput,
  passageItem,
  resolveSeededCaptureYear,
  setCaptureYearContext,
  sourceListItems,
  withLinkYear,
} = await import('../src/components/notes/capture.ts')

const {
  encodeNoteSectionSource,
  extractNoteSections,
  parseMarkdownLinkMeta,
  parseNoteSourceId,
  referenceItemsFromContext,
} = await import('../src/resources/source-references.ts')

const { buildJourney } = await import('../src/domain/journey.ts')
const { applySourceItemYears } = await import('../src/components/atlas/world/journey-map.ts')

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')

// --- per-stop optional year on Note links -------------------------------------------------

test('parseLinkYear and withLinkYear handle entity, passage/reference, and feature URIs cleanly', () => {
  const entityUri = 'minnex://entity/an-egyptian-princess%3Aplace%3Amemphis'
  const datedEntity = withLinkYear(entityUri, -527)
  assert.equal(datedEntity, 'minnex://entity/an-egyptian-princess%3Aplace%3Amemphis?year=-527')
  assert.equal(parseLinkYear(datedEntity), -527)
  assert.equal(withLinkYear(datedEntity, null), entityUri)

  const passageUri = 'minnex://passage/an-egyptian-princess/b1%2Fc1%2F8/b1%2Fc1%2F8?from=eng-gutenberg'
  const datedPassage = withLinkYear(passageUri, -527)
  assert.equal(parseLinkYear(datedPassage), -527)
  assert.match(datedPassage, /from=eng-gutenberg/)
  assert.match(datedPassage, /year=-527/)

  const featureUri = 'memex:feature/realm/territory%3A283?label=Achaemenid%20Empire&year=-525'
  assert.equal(parseLinkYear(featureUri), -525)
  const reDatedFeature = withLinkYear(featureUri, -521)
  assert.equal(parseLinkYear(reDatedFeature), -521)
  assert.match(reDatedFeature, /label=Achaemenid/)

  assert.equal(parseLinkYear('memex:entity/foo?year=notanumber'), undefined)
  assert.equal(parseLinkYear('https://example.com/?year=117'), undefined)
})

test('parseNoteLinkYearInput accepts BCE, CE, negative years, empty clear, and rejects invalid input', () => {
  assert.deepEqual(parseNoteLinkYearInput('528 BCE'), { kind: 'ok', year: -527 })
  assert.deepEqual(parseNoteLinkYearInput('117 CE'), { kind: 'ok', year: 117 })
  assert.deepEqual(parseNoteLinkYearInput('-527'), { kind: 'ok', year: -526 })
  assert.deepEqual(parseNoteLinkYearInput('   '), { kind: 'empty' })
  assert.deepEqual(parseNoteLinkYearInput('0'), { kind: 'invalid' })
  assert.deepEqual(parseNoteLinkYearInput('sometime'), { kind: 'invalid' })
  assert.deepEqual(parseNoteLinkYearInput('25000 BCE'), { kind: 'out-of-range' })
})

test('capture helpers preserve optional year and auto-seed from active Atlas capture context', () => {
  setCaptureYearContext(-527)
  assert.equal(getCaptureYearContext(), -527)
  assert.equal(resolveSeededCaptureYear(), -527)
  assert.equal(resolveSeededCaptureYear(117), 117)
  setCaptureYearContext(null)
  assert.equal(getCaptureYearContext(), null)
  assert.equal(resolveSeededCaptureYear(), undefined)

  const memphis = entityItem({ entityId: 'ep:place:memphis', name: 'Memphis', year: -527 })
  assert.equal(memphis.target.year, -527)
  assert.equal(captureTargetUri(memphis.target), 'memex:entity/ep%3Aplace%3Amemphis?year=-527')

  const verse = passageItem({ corpusId: 'bible', start: 'bible:osis:GEN.12.10', label: 'Genesis 12:10', year: -1875 })
  assert.equal(verse.target.year, -1875)
  assert.match(captureTargetUri(verse.target), /\?year=-1875$/)

  const feature = featureItem({ featureKind: 'realm', featureId: 'territory:283', name: 'Persia', year: -527 })
  assert.equal(parseLinkYear(captureTargetUri(feature.target)), -527)

  const listItems = sourceListItems({
    items: [
      { reference: null, target: { kind: 'entity', entityId: 'ep:place:sais' }, label: 'Sais', year: -527 },
    ],
  })
  assert.equal(listItems[0].target.year, -527)
})

// --- Markdown section parsing, filtering, and per-stop year propagation ------------------

const SAMPLE_NOTE_MARKDOWN = [
  '# Phanes in Egypt',
  '',
  '## Arrival at Naukratis',
  '- [Naukratis](memex:entity/ep%3Aplace%3Anaukratis?year=-527)',
  '- [Book 1, Ch 1](memex:reference/ep/b1%2Fc1%2F8/b1%2Fc1%2F8?year=-527)',
  '',
  '### Court at Sais',
  '- [Sais](memex:entity/ep%3Aplace%3Asais?year=-526)',
  '',
  '## Flight to Babylon',
  '- [Memphis](memex:entity/ep%3Aplace%3Amemphis?year=-525)',
  '- [Babylon](memex:entity/ep%3Aplace%3Ababylon?year=-524)',
  '- [Amasis](memex:entity/ep%3Aperson%3Aamasis)',
  '',
  '```',
  '- [Ignored in code](memex:entity/ep%3Aplace%3Aignored?year=-500)',
  '```',
].join('\n')

test('parseMarkdownLinkMeta and extractNoteSections track headings, subsections, and per-link years', () => {
  const meta = parseMarkdownLinkMeta(SAMPLE_NOTE_MARKDOWN)
  assert.equal(meta.length, 6, 'links inside fenced code blocks are excluded')
  assert.deepEqual(meta.map((entry) => [entry.label, entry.year ?? null, entry.section]), [
    ['Naukratis', -527, 'Arrival at Naukratis'],
    ['Book 1, Ch 1', -527, 'Arrival at Naukratis'],
    ['Sais', -526, 'Court at Sais'],
    ['Memphis', -525, 'Flight to Babylon'],
    ['Babylon', -524, 'Flight to Babylon'],
    ['Amasis', null, 'Flight to Babylon'],
  ])
  assert.deepEqual(meta[2].sectionPath, ['Phanes in Egypt', 'Arrival at Naukratis', 'Court at Sais'])

  const linkKinds = new Map([
    ['entity|ep:place:naukratis', 'place'],
    ['entity|ep:place:sais', 'place'],
    ['entity|ep:place:memphis', 'place'],
    ['entity|ep:place:babylon', 'place'],
    ['entity|ep:person:amasis', 'person'],
  ])
  const sections = extractNoteSections(SAMPLE_NOTE_MARKDOWN, linkKinds)
  assert.deepEqual(sections.map((section) => [section.title, section.level, section.mappableCount]), [
    ['Phanes in Egypt', 1, 5],
    ['Arrival at Naukratis', 2, 3],
    ['Court at Sais', 3, 1],
    ['Flight to Babylon', 2, 2],
  ])
})

test('encodeNoteSectionSource / parseNoteSourceId and referenceItemsFromContext filter by section and propagate year', () => {
  const encoded = encodeNoteSectionSource('01NOTE00000000000000000000', 'Flight to Babylon')
  assert.equal(encoded.kind, 'note')
  assert.deepEqual(parseNoteSourceId(encoded.noteId), { noteId: '01NOTE00000000000000000000', section: 'Flight to Babylon' })
  assert.deepEqual(parseNoteSourceId('01NOTE00000000000000000000'), { noteId: '01NOTE00000000000000000000' })

  const context = {
    note: { id: '01NOTE00000000000000000000', title: 'Phanes in Egypt', markdown: SAMPLE_NOTE_MARKDOWN },
    links: [
      { id: 'i1', form: 'inline', target: { kind: 'entity', entityId: 'ep:place:naukratis' }, label: 'Naukratis', detail: '', availability: 'available', entityKind: 'place' },
      { id: 'i2', form: 'inline', target: { kind: 'reference', corpusId: 'ep', workId: 'ep', start: 'b1/c1/8', end: 'b1/c1/8' }, label: 'Book 1, Ch 1', detail: '', availability: 'available' },
      { id: 'i3', form: 'inline', target: { kind: 'entity', entityId: 'ep:place:sais' }, label: 'Sais', detail: '', availability: 'available', entityKind: 'place' },
      { id: 'i4', form: 'inline', target: { kind: 'entity', entityId: 'ep:place:memphis' }, label: 'Memphis', detail: '', availability: 'available', entityKind: 'place' },
      { id: 'i5', form: 'inline', target: { kind: 'entity', entityId: 'ep:place:babylon' }, label: 'Babylon', detail: '', availability: 'available', entityKind: 'place' },
      { id: 'i6', form: 'inline', target: { kind: 'entity', entityId: 'ep:person:amasis' }, label: 'Amasis', detail: '', availability: 'available', entityKind: 'person' },
    ],
    backlinks: [],
    noteMarks: [],
  }

  assert.equal(countMappableNoteLinks(context.links), 5)

  const allItems = referenceItemsFromContext(context)
  assert.deepEqual(allItems.map((item) => [item.label, item.year ?? null]), [
    ['Naukratis', -527],
    ['Book 1, Ch 1', -527],
    ['Sais', -526],
    ['Memphis', -525],
    ['Babylon', -524],
    ['Amasis', null],
  ])

  const babylonSection = referenceItemsFromContext(context, { section: 'Flight to Babylon' })
  assert.deepEqual(babylonSection.map((item) => [item.label, item.year ?? null]), [
    ['Memphis', -525],
    ['Babylon', -524],
    ['Amasis', null],
  ])

  // Parent heading includes its deeper subsections (`Court at Sais`).
  const arrivalSection = referenceItemsFromContext(context, { section: 'arrival at naukratis' })
  assert.deepEqual(arrivalSection.map((item) => item.label), ['Naukratis', 'Book 1, Ch 1', 'Sais'])
})

test('applySourceItemYears propagates per-link years onto entity place stops in both Note order and Time order', () => {
  const list = {
    source: { kind: 'note', noteId: '01NOTE' },
    title: 'Phanes route',
    orderLabel: 'Note order',
    items: [
      { reference: null, target: { kind: 'entity', entityId: 'ep:place:babylon' }, label: 'Babylon', entityKind: 'place', year: -524 },
      { reference: null, target: { kind: 'entity', entityId: 'ep:place:naukratis' }, label: 'Naukratis', entityKind: 'place', year: -527 },
      { reference: null, target: { kind: 'entity', entityId: 'ep:place:memphis' }, label: 'Memphis', entityKind: 'place', year: -525 },
    ],
    total: 3,
  }
  const locatedByItem = [
    { places: [{ id: 'p:babylon', label: 'Babylon', point: [44.42, 32.54], precision: 'exact', kind: 'place' }] },
    { places: [{ id: 'p:naukratis', label: 'Naukratis', point: [30.59, 30.9], precision: 'exact', kind: 'place' }] },
    { places: [{ id: 'p:memphis', label: 'Memphis', point: [31.25, 29.85], precision: 'exact', kind: 'place' }] },
  ]

  const inNoteOrder = applySourceItemYears(buildJourney(list, locatedByItem, 'source'), list, 'source')
  assert.equal(inNoteOrder.order, 'source')
  assert.equal(inNoteOrder.timeOrderAvailable, true)
  assert.deepEqual(inNoteOrder.stops.map((stop) => [stop.label, stop.year, stop.yearLabel]), [
    ['Babylon', -524, '525 BCE'],
    ['Naukratis', -527, '528 BCE'],
    ['Memphis', -525, '526 BCE'],
  ])

  const inTimeOrder = applySourceItemYears(buildJourney(list, locatedByItem, 'time'), list, 'time')
  assert.equal(inTimeOrder.order, 'time')
  assert.deepEqual(inTimeOrder.stops.map((stop) => [stop.number, stop.label, stop.year]), [
    [1, 'Naukratis', -527],
    [2, 'Memphis', -525],
    [3, 'Babylon', -524],
  ])
})

test('buildJourneyNoteMarkdown saves an entity journey as an editable dated Markdown note', () => {
  const result = buildJourneyNoteMarkdown(
    {
      title: 'Places in Phanes’ passages',
      subjectLabel: 'Phanes',
      stops: [
        {
          number: 1,
          label: 'Book 1, Ch 1 · Naukratis',
          reference: { corpusId: 'ep', workId: 'ep', start: 'b1/c1/8', end: 'b1/c1/8' },
          place: { id: 'p:naukratis', name: 'Naukratis', kind: 'place', entityIds: ['ep:place:naukratis'] },
          presenceTier: 'present',
        },
        {
          number: 2,
          label: 'Book 1, Ch 3 · Naukratis',
          reference: { corpusId: 'ep', workId: 'ep', start: 'b1/c3/2', end: 'b1/c3/2' },
          place: { id: 'p:naukratis', name: 'Naukratis', kind: 'place', entityIds: ['ep:place:naukratis'] },
          presenceTier: 'present',
        },
        {
          number: 3,
          label: 'Book 1, Ch 5 · Memphis',
          reference: { corpusId: 'ep', workId: 'ep', start: 'b1/c5/4', end: 'b1/c5/4' },
          place: { id: 'p:memphis', name: 'Memphis', kind: 'place', entityIds: ['ep:place:memphis'] },
          presenceTier: 'present',
        },
      ],
    },
    { defaultYear: -527, mode: 'places', presenceFilter: 'present' },
  )
  assert.equal(result.title, 'Phanes — journey')
  assert.equal(result.stopCount, 2, 'Places mode deduplicates repeated visits to Naukratis')
  assert.match(result.markdown, /^## Likely here/)
  assert.match(result.markdown, /\[Naukratis\]\(memex:entity\/ep%3Aplace%3Anaukratis\?year=-527\)/)
  assert.match(result.markdown, /\[Memphis\]\(memex:entity\/ep%3Aplace%3Amemphis\?year=-527\)/)
})

// --- UI wiring contracts across Notes, Shell, Reading, and People -------------------------

test('NotePane header exposes Show on map with live count and supports embedded Atlas mode', async () => {
  const pane = await read('components/notes/NotePane.tsx')
  assert.match(pane, /countMappableNoteLinks/)
  assert.match(pane, /Map \(\{mappableLinkCount\}\)/)
  assert.match(pane, /shell\.showOnMap\(\{ kind: 'note', noteId: note\.id \}\)/)
  assert.match(pane, /embedded = false/)
  assert.match(pane, /hideMapButton = false/)
  assert.match(pane, /onMapSection=/)
})

test('NoteEditor renders inline year chips, inline year form, auto-seeds capture year, and offers Map section triggers', async () => {
  const editor = await read('components/notes/NoteEditor.tsx')
  assert.match(editor, /resolveSeededCaptureYear/)
  assert.match(editor, /withLinkYear\(/)
  assert.match(editor, /data-note-year-chip="true"/)
  assert.match(editor, /\+ Year/)
  assert.match(editor, /parseNoteLinkYearInput/)
  assert.match(editor, /Map section/)
  assert.match(editor, /onMapSection/)
})

test('NotesWorkspace wires Show folder on map and section plotting', async () => {
  const notes = await read('screens/NotesWorkspace.tsx')
  assert.match(notes, /Show folder on map/)
  assert.match(notes, /shell\.showOnMap\(\{ kind: 'folder', folderId \}\)/)
  assert.match(notes, /encodeNoteSectionSource/)
  assert.match(notes, /onMapSection=/)
})

test('ApplicationShell supports suppressDockedNote to eliminate the 640px double-drawer collision', async () => {
  const shell = await read('components/layout/ApplicationShell.tsx')
  assert.match(shell, /suppressDockedNote\?: boolean/)
  assert.match(shell, /const dockedNote = !suppressDockedNote && shell\.noteMode\.open/)
})

test('Reading and People cut clicks to Atlas via Top places chips, visible Show on map in Connections, and row map icons', async () => {
  const appearances = await read('components/objects/EntityAppearances.tsx')
  assert.match(appearances, /aria-label="Top places"/)
  assert.match(appearances, /Top places/)
  assert.match(appearances, /rankAnchorPlaceIds/)

  const panel = await read('components/objects/EntityObjectPanel.tsx')
  // When onCenter is set (ConnectionsView), Show on map stays in visibleActions beside Open page.
  const onCenterBlock = panel.slice(panel.indexOf('if (onCenter)'), panel.indexOf('} else {', panel.indexOf('if (onCenter)')))
  assert.match(onCenterBlock, /mapButton\(false\)/)
  assert.doesNotMatch(onCenterBlock, /label: 'Show on map'/, 'Show on map is not buried in overflow when onCenter is set')
  assert.match(panel, /topPlaces=\{topPlaces\}/)

  const peopleHome = await read('screens/people/PeopleHome.tsx')
  assert.match(peopleHome, /Show \$\{entry\.label\} on map/)
  assert.match(peopleHome, /Show \$\{name\} on map/)
  assert.match(peopleHome, /shell\.showOnMap\(\{ kind: 'entity', entityId: entity\.id \}\)/)

  const peopleWorkspace = await read('screens/PeopleWorkspace.tsx')
  assert.match(peopleWorkspace, /onShowOnMap=/)
})
