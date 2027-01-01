// Contract and behavioral tests for Wave C Part 1: typed settings/storage/about/preferences
// client, First-Run Setup starter collection calculations and gating rules, live Rail Activity
// derivation, and screen markup contracts for FirstRunSetupWorkspace and SettingsWorkspace.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  AUTOMATIC_UPDATES_LEGACY_KEY,
  SETUP_COMPLETED_STORAGE_KEY,
  STARTER_COLLECTIONS,
  STARTER_LICENSE_SUMMARY,
  applyStarterAtlasOptions,
  clearTileCache,
  countOfflineResources,
  deriveAtlasHeroProgress,
  deriveRailActivity,
  fetchAboutInfo,
  fetchPreferences,
  fetchStorageInfo,
  formatStorageBytes,
  orderStarterQueue,
  parseStudyPreferences,
  readCachedStudyPreferences,
  readSetupCompletedFastPath,
  savePreferences,
  serializePreferencesPatch,
  shouldAutoOpenSetup,
  subscribeStudyPreferences,
  summarizeStarterCollection,
  writeSetupCompletedFastPath,
} from '../src/resources/settings-api.ts'
import { preferences, syncPreferenceValues } from '../src/preferences.ts'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

function fakeResponse(body, { status = 200, ok = status >= 200 && status < 300 } = {}) {
  return {
    ok,
    status,
    async json() {
      return body
    },
  }
}

function makeEntry(id, overrides = {}) {
  const {
    title = id,
    delivery = 'download',
    estimatedDownloadBytes = 1_000_000,
    requiredDiskBytes = 2_000_000,
    status = 'available',
    activeVersion = status === 'installed' || status === 'update-available' ? '1.0.0' : null,
    progress = null,
    failure = null,
    updateComparison = null,
  } = overrides
  return {
    resource: {
      id,
      title,
      delivery,
      estimatedDownloadBytes,
      requiredDiskBytes,
    },
    state: {
      resourceId: id,
      status,
      activeVersion,
      progress,
      failure,
      updateComparison,
    },
  }
}

// --- byte formatting --------------------------------------------------------------------

test('formatStorageBytes formats zero, bytes, KB, MB, and GB cleanly', () => {
  assert.equal(formatStorageBytes(0), '0 B')
  assert.equal(formatStorageBytes(null), '0 B')
  assert.equal(formatStorageBytes(-50), '0 B')
  assert.equal(formatStorageBytes(512), '512 B')
  assert.equal(formatStorageBytes(526_149), '526 KB')
  assert.equal(formatStorageBytes(6_980_831), '7.0 MB')
  assert.equal(formatStorageBytes(81_309_098), '81 MB')
  assert.equal(formatStorageBytes(922_482_811), '922 MB')
  assert.equal(formatStorageBytes(1_600_000_000), '1.6 GB')
})

// --- preferences normalization & fast-path ----------------------------------------------

test('parseStudyPreferences applies local-first defaults and reads legacy autoUpdate key', () => {
  assert.deepEqual(parseStudyPreferences(null), {
    setupCompleted: false,
    onlinePreviews: true,
    onlineMapTiles: true,
    offlineOnly: false,
    autoUpdate: false,
  })
  assert.deepEqual(
    parseStudyPreferences({
      setupCompleted: 'true',
      onlinePreviews: 'false',
      onlineMapTiles: 'false',
      offlineOnly: 'true',
      autoUpdate: 'true',
    }),
    {
      setupCompleted: true,
      onlinePreviews: false,
      onlineMapTiles: false,
      offlineOnly: true,
      autoUpdate: true,
    },
  )
  // Legacy startup-checker key acts as fallback when autoUpdate is absent, while explicit autoUpdate wins.
  assert.equal(parseStudyPreferences({ [AUTOMATIC_UPDATES_LEGACY_KEY]: 'on' }).autoUpdate, true)
  assert.equal(parseStudyPreferences({ [AUTOMATIC_UPDATES_LEGACY_KEY]: 'on', autoUpdate: 'false' }).autoUpdate, false)
})

test('serializePreferencesPatch keeps autoUpdate and server startup checker key synchronized', () => {
  assert.deepEqual(serializePreferencesPatch({ autoUpdate: true, offlineOnly: true }), {
    autoUpdate: 'true',
    [AUTOMATIC_UPDATES_LEGACY_KEY]: 'on',
    offlineOnly: 'true',
  })
  assert.deepEqual(serializePreferencesPatch({ autoUpdate: false, onlinePreviews: false, onlineMapTiles: true }), {
    autoUpdate: 'false',
    [AUTOMATIC_UPDATES_LEGACY_KEY]: 'off',
    onlinePreviews: 'false',
    onlineMapTiles: 'true',
  })
})

test('setupCompleted localStorage fast-path prevents reload flicker safely', () => {
  const store = new Map()
  const previousWindow = globalThis.window
  globalThis.window = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  }
  try {
    assert.equal(readSetupCompletedFastPath(), false)
    assert.equal(readSetupCompletedFastPath('true'), true)
    writeSetupCompletedFastPath(true)
    assert.equal(store.get(SETUP_COMPLETED_STORAGE_KEY), 'true')
    assert.equal(readSetupCompletedFastPath(), true)
    writeSetupCompletedFastPath(false)
    assert.equal(store.has(SETUP_COMPLETED_STORAGE_KEY), false)
    assert.equal(readSetupCompletedFastPath(), false)
  } finally {
    globalThis.window = previousWindow
  }
})

// --- settings-api fetch wrappers --------------------------------------------------------

test('fetchStorageInfo, clearTileCache, fetchAboutInfo, fetchPreferences, and savePreferences handle responses and errors', async () => {
  const storage = await fetchStorageInfo({
    fetch: async (url) => {
      assert.equal(url, '/api/storage/info')
      return fakeResponse({
        dataDir: '/Users/demo/Minnex/Study',
        packsDir: '/Users/demo/Minnex/Packs',
        cacheDir: '/Users/demo/Minnex/Cache',
        warnings: [{ key: 'data', path: '/Users/demo/iCloud/Study', text: 'Folder is synced by iCloud Drive.' }],
        sizes: { dataBytes: 1_200_000, packsBytes: 85_000_000, tileCacheBytes: 4_500_000, totalBytes: 90_700_000 },
      })
    },
  })
  assert.equal(storage.dataDir, '/Users/demo/Minnex/Study')
  assert.equal(storage.packsDir, '/Users/demo/Minnex/Packs')
  assert.equal(storage.warnings.length, 1)
  assert.equal(storage.sizes.totalBytes, 90_700_000)

  const cleared = await clearTileCache({
    fetch: async (url, init) => {
      assert.equal(url, '/api/storage/clear-tile-cache')
      assert.equal(init.method, 'POST')
      assert.equal(init.body, '{}')
      return fakeResponse({ clearedBytes: 4_500_000 })
    },
  })
  assert.equal(cleared.clearedBytes, 4_500_000)

  const about = await fetchAboutInfo({
    fetch: async (url) => {
      assert.equal(url, '/api/about')
      return fakeResponse({
        name: 'Minnex Study',
        version: '0.8.0',
        license: 'AGPL-3.0-or-later',
        notices: '# Third-party notices\n\nContent here.',
      })
    },
  })
  assert.equal(about.version, '0.8.0')
  assert.equal(about.license, 'AGPL-3.0-or-later')
  assert.match(about.notices, /Third-party notices/)

  const fetched = await fetchPreferences({
    fetch: async (url) => {
      assert.equal(url, '/api/preferences')
      return fakeResponse({ values: { offlineOnly: 'true', onlinePreviews: 'false', autoUpdate: 'true' } })
    },
  })
  assert.deepEqual(fetched.preferences, {
    setupCompleted: false,
    onlinePreviews: false,
    onlineMapTiles: true,
    offlineOnly: true,
    autoUpdate: true,
  })

  let sentBody = null
  const saved = await savePreferences(
    { onlineMapTiles: false, autoUpdate: true },
    {
      fetch: async (url, init) => {
        assert.equal(url, '/api/preferences')
        assert.equal(init.method, 'PUT')
        sentBody = JSON.parse(init.body)
        return fakeResponse({ values: sentBody.values })
      },
    },
  )
  assert.equal(sentBody.values.onlineMapTiles, 'false')
  assert.equal(sentBody.values.autoUpdate, 'true')
  assert.equal(sentBody.values[AUTOMATIC_UPDATES_LEGACY_KEY], 'on')
  assert.equal(saved.onlineMapTiles, false)
  assert.equal(saved.autoUpdate, true)

  // Graceful network and HTTP errors
  await assert.rejects(
    () =>
      fetchStorageInfo({
        fetch: async () => {
          throw new TypeError('Failed to fetch')
        },
      }),
    /Could not reach Minnex Study/,
  )
  await assert.rejects(
    () =>
      clearTileCache({
        fetch: async () => fakeResponse({ error: { message: 'Cache directory busy.' } }, { status: 503 }),
      }),
    /Cache directory busy\./,
  )
})

// --- starter collection calculations against the real catalog ---------------------------

test('starter collections match live catalog resources and compute both download and disk sizes', () => {
  const catalogEntries = releaseResourceCatalog.map((resource) => ({
    resource: { ...resource, delivery: resource.delivery ?? 'download' },
    state: { resourceId: resource.id, status: 'available', activeVersion: null, progress: null, failure: null, updateComparison: null },
  }))

  const [readerAndAtlas, booksOnly, startEmpty] = STARTER_COLLECTIONS.map((definition) =>
    summarizeStarterCollection(definition, catalogEntries),
  )

  assert.deepEqual(
    readerAndAtlas.entries.map((entry) => entry.resource.id),
    [
      'world-history-atlas',
      'wikidata-realms',
      'world-settlements',
      'lineage',
      'world-landmarks',
      'world-atlas-index',
      'historical-map',
      'world-terrain-relief',
      'world-settlement-art',
      'ebible-engbsb',
      'ebible-eng-kjv',
      'bible-evidence',
      'arrian-anabasis-of-alexander',
      'beowulf',
      'beowulf-ang',
      'eiriks-saga-rauda',
      'eiriks-saga-rauda-nob',
      'eiriks-saga-rauda-non',
      'travels-of-marco-polo-yule',
      'three-musketeers',
    ],
  )
  assert.match(readerAndAtlas.definition.description, /borders.*coastlines.*relief.*landmarks.*cities.*realm.*rulers/i)
  assert.match(readerAndAtlas.definition.description, /Bible \(BSB & KJV\).*Anabasis of Alexander.*Beowulf.*Eiríks saga rauða.*Marco Polo.*Three Musketeers/i)
  assert.ok(readerAndAtlas.downloadBytes > 1_100_000_000, 'Reader & World Atlas download includes all 9 offline atlas packs plus the 11 starter book/evidence packs')
  assert.ok(readerAndAtlas.diskBytes > 3_500_000_000, 'Reader & World Atlas disk size reflects unpacked atlas packs + books')

  assert.deepEqual(
    booksOnly.entries.map((entry) => entry.resource.id),
    [
      'ebible-engbsb',
      'ebible-eng-kjv',
      'bible-evidence',
      'arrian-anabasis-of-alexander',
      'beowulf',
      'beowulf-ang',
      'eiriks-saga-rauda',
      'eiriks-saga-rauda-nob',
      'eiriks-saga-rauda-non',
      'travels-of-marco-polo-yule',
      'three-musketeers',
    ],
  )
  const rawBooksOnlyDownload = booksOnly.entries.reduce((sum, entry) => sum + (entry.resource.estimatedDownloadBytes ?? 0), 0)
  assert.equal(
    booksOnly.downloadBytes,
    rawBooksOnlyDownload,
    'explicitly listed bible-evidence companion is counted once without double-counting',
  )
  assert.ok(booksOnly.downloadBytes > 150_000_000 && booksOnly.downloadBytes < 170_000_000)
  assert.ok(booksOnly.diskBytes > booksOnly.downloadBytes)

  // A collection that lists a corpus without its companion evidence pack still accounts for the companion.
  const odysseyOnly = summarizeStarterCollection(
    { id: 'books-only', title: 'Odyssey check', description: '', resourceIds: ['odyssey-editions'] },
    catalogEntries,
  )
  const odysseyEditions = catalogEntries.find((entry) => entry.resource.id === 'odyssey-editions')
  const odysseyAnnotations = catalogEntries.find((entry) => entry.resource.id === 'odyssey-annotations')
  assert.equal(
    odysseyOnly.downloadBytes,
    odysseyEditions.resource.estimatedDownloadBytes + odysseyAnnotations.resource.estimatedDownloadBytes,
    'starter size honestly includes auto-fetched companion evidence when not explicitly listed',
  )

  assert.equal(startEmpty.entries.length, 0)
  assert.equal(startEmpty.downloadBytes, 0)
  assert.equal(startEmpty.diskBytes, 0)
})

// --- first-run setup auto-open gating ---------------------------------------------------

test('first-run setup opens automatically only on bare launch with 0 offline downloads and setupCompleted !== true', () => {
  const liveOnlyEntries = [
    makeEntry('openhistoricalmap', { delivery: 'live', status: 'online', activeVersion: null }),
    makeEntry('world-history-atlas', { delivery: 'download', status: 'available', activeVersion: null }),
  ]
  assert.equal(countOfflineResources(liveOnlyEntries), 0)

  // Bare launch, 0 offline downloads, setup not completed → opens setup.
  assert.equal(
    shouldAutoOpenSetup({
      hadExplicitHash: false,
      fastPathCompleted: false,
      serverSetupCompleted: false,
      entries: liveOnlyEntries,
      libraryProblem: null,
    }),
    true,
  )

  // Direct deep link (#/reading, #/library, #/settings) is NEVER blocked.
  assert.equal(
    shouldAutoOpenSetup({
      hadExplicitHash: true,
      fastPathCompleted: false,
      serverSetupCompleted: false,
      entries: liveOnlyEntries,
      libraryProblem: null,
    }),
    false,
  )

  // localStorage fast-path or server setupCompleted prevents setup.
  assert.equal(
    shouldAutoOpenSetup({
      hadExplicitHash: false,
      fastPathCompleted: true,
      serverSetupCompleted: false,
      entries: liveOnlyEntries,
      libraryProblem: null,
    }),
    false,
  )
  assert.equal(
    shouldAutoOpenSetup({
      hadExplicitHash: false,
      fastPathCompleted: false,
      serverSetupCompleted: true,
      entries: liveOnlyEntries,
      libraryProblem: null,
    }),
    false,
  )

  // Any installed or actively downloading offline resource suppresses setup.
  const withBook = [makeEntry('mhudi', { delivery: 'download', status: 'installed', activeVersion: '1.0.0' })]
  assert.equal(countOfflineResources(withBook), 1)
  assert.equal(
    shouldAutoOpenSetup({
      hadExplicitHash: false,
      fastPathCompleted: false,
      serverSetupCompleted: false,
      entries: withBook,
      libraryProblem: null,
    }),
    false,
  )

  // Server/network problem never traps the user in setup.
  assert.equal(
    shouldAutoOpenSetup({
      hadExplicitHash: false,
      fastPathCompleted: false,
      serverSetupCompleted: false,
      entries: liveOnlyEntries,
      libraryProblem: 'Service unavailable',
    }),
    false,
  )
})

// --- live rail activity derivation ------------------------------------------------------

test('deriveRailActivity stays idle when nothing is running and tracks download, indexing, and failed states', () => {
  const opened = []
  const retried = []
  const baseOptions = {
    trackedIds: new Set(['world-history-atlas', 'odyssey-editions', 'mhudi']),
    onOpenLibrary: (id) => opened.push(id),
    onRetryFailed: (ids) => retried.push(ids),
  }

  // Idle when all packs are installed or available.
  assert.equal(
    deriveRailActivity(
      [
        makeEntry('world-history-atlas', { status: 'installed' }),
        makeEntry('mhudi', { status: 'available' }),
      ],
      baseOptions,
    ),
    null,
  )

  // Active multi-pack download batch.
  const downloading = deriveRailActivity(
    [
      makeEntry('mhudi', { title: 'Mhudi', status: 'installed', estimatedDownloadBytes: 500_000 }),
      makeEntry('odyssey-editions', { title: 'Homer, Odyssey', status: 'installed', estimatedDownloadBytes: 3_500_000 }),
      makeEntry('world-history-atlas', {
        title: 'World history map',
        status: 'downloading',
        estimatedDownloadBytes: 76_000_000,
        progress: { completedBytes: 38_000_000, totalBytes: 76_000_000, assets: [] },
      }),
    ],
    baseOptions,
  )
  assert.equal(downloading.state, 'active')
  assert.equal(downloading.title, 'Downloading')
  assert.match(downloading.summary, /^2 of 3 ready \(42 MB of 80 MB\)$/)
  assert.equal(downloading.detail, 'World history map · 50%')
  assert.ok(downloading.progress > 0.5 && downloading.progress < 0.55)
  downloading.onOpen()
  assert.deepEqual(opened, ['world-history-atlas'])

  // Single-item offline indexing shows indeterminate progress and calm indexing copy.
  const indexing = deriveRailActivity(
    [makeEntry('world-history-atlas', { title: 'World history map', status: 'indexing' })],
    { ...baseOptions, trackedIds: new Set(['world-history-atlas']) },
  )
  assert.equal(indexing.state, 'active')
  assert.equal(indexing.title, 'Building offline index')
  assert.equal(indexing.progress, null)
  assert.equal(indexing.detail, 'World history map')

  // Tracked failure exposes Retry action; untracked failure stays quiet.
  const failed = deriveRailActivity(
    [makeEntry('mhudi', { title: 'Mhudi', status: 'error', failure: { code: 'net', message: 'Connection reset' } })],
    baseOptions,
  )
  assert.equal(failed.state, 'failed')
  assert.equal(failed.title, 'Download interrupted')
  assert.equal(failed.summary, 'Mhudi')
  assert.equal(failed.detail, 'Connection reset')
  failed.action.onAct()
  assert.deepEqual(retried, [['mhudi']])

  const untrackedFailure = deriveRailActivity(
    [makeEntry('other-pack', { title: 'Other', status: 'error', failure: { code: 'net', message: 'Old error' } })],
    baseOptions,
  )
  assert.equal(untrackedFailure, null)
})

// --- UI screen & shell wiring contracts -------------------------------------------------

test('FirstRunSetupWorkspace uses Bold Defaults Collapsed Advanced layout fitting above the fold with Customize setup disclosure', async () => {
  const setup = await read('src/screens/FirstRunSetupWorkspace.tsx')
  assert.match(setup, /Welcome to Minnex Study/)
  assert.match(setup, /Read classic works, explore history on offline maps, and keep your notes local\./)
  assert.match(setup, /Reader & World Atlas/)
  assert.match(setup, /Get started/)
  assert.match(setup, /Customize setup/)
  assert.match(setup, /const \[customizeOpen, setCustomizeOpen\] = useState\(false\)/)
  assert.match(setup, /aria-expanded=\{customizeOpen\}/)
  assert.match(setup, /Terrain detail/)
  assert.match(setup, /Books only/)
  assert.match(setup, /Start empty/)
  assert.match(setup, /storage\.dataDir/)
  assert.match(setup, /storage\.packsDir/)
  assert.match(setup, /storage\.warnings\.length > 0/)
  assert.equal(setup.match(/Skip for now/g)?.length, 1, 'keep exactly one Skip for now button')
  assert.match(setup, /const waitingForCatalog = selected !== 'start-empty' && library\.loading/)
  assert.match(setup, /Checking catalog\\u2026/)
  assert.match(setup, /disabled=\{submitting \|\| waitingForCatalog/)
  assert.match(setup, /Open Study/)
  assert.match(setup, /STARTER_LICENSE_SUMMARY/)
  assert.equal(
    STARTER_LICENSE_SUMMARY,
    'Books are public domain; map & knowledge packs use open licenses (CC0, CC BY, CC BY-SA).',
  )
})

test('SettingsWorkspace provides all six pill tabs, storage actions, appearance controls, devices & sharing, privacy switches, and notices viewer', async () => {
  const settings = await read('src/screens/SettingsWorkspace.tsx')
  for (const label of ['Library & storage', 'Reading & appearance', 'Packs & updates', 'Devices & sharing', 'Online & privacy', 'About & licenses']) {
    assert.ok(settings.includes(label), `missing tab label ${label}`)
  }
  assert.match(settings, /role="tablist"/)
  assert.match(settings, /overflow-x-auto rounded-full/)
  assert.match(settings, /md:flex-wrap md:rounded-2xl/)
  assert.match(settings, /phoneChrome && 'sr-only'[\s\S]{0,80}Settings/)
  assert.match(settings, /Books &amp; packs/)
  assert.match(settings, /Notes &amp; catalog/)
  assert.match(settings, /Map tile cache/)
  assert.match(settings, /Clear map tile cache/)
  assert.match(settings, /Open Library/)
  assert.match(settings, /<TextScaleControl size="comfortable" \/>/)
  assert.match(settings, /Side panel dock/)
  assert.match(settings, /Check and update automatically/)
  assert.match(settings, /Check for updates/)
  assert.match(settings, /Offline-only mode/)
  assert.match(settings, /Reference previews/)
  assert.match(settings, /Online map layers/)
  assert.match(settings, /Third-party notices/)
  assert.match(settings, /AGPL-3\.0-or-later/)
})

test('autoUpdate syncs both keys immediately across settings-api, in-memory preferences, Settings, and Library', async () => {
  syncPreferenceValues({
    autoUpdate: null,
    [AUTOMATIC_UPDATES_LEGACY_KEY]: null,
    offlineOnly: null,
    onlinePreviews: null,
    onlineMapTiles: null,
    setupCompleted: null,
  })
  const observed = []
  const unsubscribe = subscribeStudyPreferences((next) => observed.push(next.autoUpdate))
  try {
    assert.equal(readCachedStudyPreferences().autoUpdate, false)

    await savePreferences(
      { autoUpdate: true },
      {
        fetch: async (_url, init) => {
          const parsed = JSON.parse(init.body)
          // While the PUT is in flight, in-memory preferences already reflect both keys.
          assert.equal(preferences.getItem('autoUpdate'), 'true')
          assert.equal(preferences.getItem(AUTOMATIC_UPDATES_LEGACY_KEY), 'on')
          assert.equal(readCachedStudyPreferences().autoUpdate, true)
          return fakeResponse({ values: parsed.values })
        },
      },
    )
    assert.equal(readCachedStudyPreferences().autoUpdate, true)
    assert.equal(preferences.getItem('autoUpdate'), 'true')
    assert.equal(preferences.getItem(AUTOMATIC_UPDATES_LEGACY_KEY), 'on')

    // Failed save rolls back in-memory cache so UI stays honest.
    await assert.rejects(
      () =>
        savePreferences(
          { autoUpdate: false },
          {
            fetch: async () => fakeResponse({ error: { message: 'Disk full' } }, { status: 500 }),
          },
        ),
      /Disk full/,
    )
    assert.equal(readCachedStudyPreferences().autoUpdate, true)
    assert.equal(preferences.getItem(AUTOMATIC_UPDATES_LEGACY_KEY), 'on')

    // Toggling off updates both keys immediately.
    await savePreferences(
      { autoUpdate: false },
      {
        fetch: async (_url, init) => fakeResponse({ values: JSON.parse(init.body).values }),
      },
    )
    assert.equal(readCachedStudyPreferences().autoUpdate, false)
    assert.equal(preferences.getItem('autoUpdate'), 'false')
    assert.equal(preferences.getItem(AUTOMATIC_UPDATES_LEGACY_KEY), 'off')
    assert.ok(observed.includes(true) && observed.at(-1) === false)
  } finally {
    unsubscribe()
    syncPreferenceValues({
      autoUpdate: null,
      [AUTOMATIC_UPDATES_LEGACY_KEY]: null,
      offlineOnly: null,
      onlinePreviews: null,
      onlineMapTiles: null,
      setupCompleted: null,
    })
  }

  const library = await read('src/screens/ResourceLibraryWorkspace.tsx')
  assert.match(library, /readCachedStudyPreferences/)
  assert.match(library, /subscribeStudyPreferences/)
  assert.match(library, /savePreferences\(\{ autoUpdate: checked \}\)/)
  assert.doesNotMatch(library, /memex-study-update-automatically/)
  assert.match(library, /Offline-only mode is on/)
  assert.match(library, /phoneChrome && 'sr-only'\)?}>Library<\/h1>/)
})

test('mobile navigation, popover order, splash wordmark, and theme token hygiene stay clean', async () => {
  const phone = await read('src/components/layout/PhoneNavigation.tsx')
  assert.match(phone, /useRailActivity\(\)/)
  assert.match(phone, /<PhoneActivityChip \/>/)

  const popover = await read('src/components/layout/SettingsPopover.tsx')
  assert.ok(popover.indexOf("value: 'system'") < popover.indexOf("value: 'light'"))
  assert.ok(popover.indexOf("value: 'light'") < popover.indexOf("value: 'dark'"))
  assert.ok(popover.indexOf("value: 'right'") < popover.indexOf("value: 'left'"))

  const html = await read('index.html')
  assert.match(html, /minnex<span class="sr-only"> <\/span><span aria-hidden="true"><\/span>study/)
  assert.match(html, /\.study-splash-word span\[aria-hidden="true"\]/)

  const bgControls = await read('src/components/atlas/world/WorldBackgroundControls.tsx')
  assert.doesNotMatch(bgControls, /bg-study-raised/)
  assert.doesNotMatch(bgControls, /window\.confirm/)
  assert.match(bgControls, /bg-study-surface/)
  assert.match(bgControls, /Remove area/)

  const basemaps = await read('src/components/atlas/world/basemap-styles.ts')
  assert.doesNotMatch(basemaps, /#8b93f8|#4f46e5|99,102,241|79,70,229/)
  assert.match(basemaps, /selectionHalo: '#d47a52'/)
  assert.match(basemaps, /selectionHalo: '#95421d'/)

  const worldMap = await read('src/components/atlas/world/WorldMap.tsx')
  assert.doesNotMatch(worldMap, /#eef2ff/)
  assert.match(worldMap, /'text-color': '#fff3e6'/)

  const toggle = await read('src/components/primitives/Toggle.tsx')
  assert.doesNotMatch(toggle, /bg-white/)
  assert.match(toggle, /bg-\[#fffdf8\]/)
})

test('StudyApplication wires settings/setup routes, non-blocking setup gate, and live rail activity', async () => {
  const app = await read('src/StudyApplication.tsx')
  assert.match(app, /case 'settings':/)
  assert.match(app, /<SettingsWorkspace /)
  assert.match(app, /case 'setup':/)
  assert.match(app, /<FirstRunSetupWorkspace/)
  assert.match(app, /setRailActivity\(/)
  assert.match(app, /clearRailActivity\(\)/)
  assert.match(app, /shouldAutoOpenSetup\(/)
  assert.match(app, /target\.view === 'setup'/)
})

test('orderStarterQueue schedules lightweight core atlas & ruler packs before heavy terrain relief, city art, and OHM archives', () => {
  const unordered = [
    makeEntry('ohm-offline', { estimatedDownloadBytes: 428_671_212 }),
    makeEntry('world-settlement-art', { estimatedDownloadBytes: 300_269_568 }),
    makeEntry('world-terrain-relief', { estimatedDownloadBytes: 277_936_243 }),
    makeEntry('historical-map', { estimatedDownloadBytes: 214_610_021 }),
    makeEntry('mhudi', { estimatedDownloadBytes: 450_000 }),
    makeEntry('world-landmarks', { estimatedDownloadBytes: 20_000_000 }),
    makeEntry('world-atlas-index', { estimatedDownloadBytes: 59_895_305 }),
    makeEntry('world-settlements', { estimatedDownloadBytes: 4_304_095 }),
    makeEntry('lineage', { estimatedDownloadBytes: 4_492_936 }),
    makeEntry('wikidata-realms', { estimatedDownloadBytes: 1_967_618 }),
    makeEntry('world-history-atlas', { estimatedDownloadBytes: 79_258_759 }),
  ]
  const orderedIds = orderStarterQueue(unordered).map((entry) => entry.resource.id)
  assert.deepEqual(orderedIds, [
    'world-history-atlas',
    'wikidata-realms',
    'world-settlements',
    'lineage',
    'world-landmarks',
    'world-atlas-index',
    'historical-map',
    'mhudi',
    'world-terrain-relief',
    'world-settlement-art',
    'ohm-offline',
  ])
})

test('deriveAtlasHeroProgress shows unified starter-batch progress and active step subtitle instead of stalling on one pack', () => {
  const entries = [
    makeEntry('world-history-atlas', {
      title: 'World history map',
      status: 'installed',
      estimatedDownloadBytes: 79_000_000,
    }),
    makeEntry('wikidata-realms', {
      title: 'Realm names and dates',
      status: 'installed',
      estimatedDownloadBytes: 2_000_000,
    }),
    makeEntry('world-terrain-relief', {
      title: 'World terrain relief',
      status: 'downloading',
      estimatedDownloadBytes: 278_000_000,
      progress: { completedBytes: 139_000_000, totalBytes: 278_000_000, assets: [] },
    }),
    makeEntry('historical-map', {
      title: 'Pleiades ancient places',
      status: 'queued',
      estimatedDownloadBytes: 215_000_000,
    }),
  ]
  const rail = deriveRailActivity(entries, {
    trackedIds: new Set(entries.map((entry) => entry.resource.id)),
    onOpenLibrary: () => undefined,
  })
  assert.ok(rail?.batch)
  const hero = deriveAtlasHeroProgress(entries, rail, { status: 'preparing', waitingForBatch: true })
  assert.ok(hero)
  assert.equal(hero.heading, 'Setting up World History Atlas')
  assert.equal(hero.batchMode, true)
  assert.equal(hero.percent, 38)
  assert.match(hero.summary, /^2 of 4 packs ready \(220 MB of 574 MB\) · 38%$/)
  assert.equal(hero.stepSubtitle, 'Downloading shaded mountain relief…')
  assert.equal(hero.primaryResourceId, 'world-terrain-relief')

  // Unpacking pre-built index transitions cleanly to instant-open copy.
  const unpacking = deriveAtlasHeroProgress(
    entries.map((entry) => ({ ...entry, state: { ...entry.state, status: 'installed', activeVersion: '1.0' } })),
    null,
    { status: 'preparing', waitingForBatch: false, message: 'Unpacking pre-built world map index.' },
  )
  assert.ok(unpacking)
  assert.equal(unpacking.heading, 'Opening World History Atlas')
  assert.match(unpacking.stepSubtitle, /about a second/i)
})

test('applyStarterAtlasOptions offers a lightweight ~160 MB Core Atlas & Books option and optional Terrain / City art toggles', () => {
  const catalogEntries = releaseResourceCatalog.map((resource) => ({
    resource: { ...resource, delivery: resource.delivery ?? 'download' },
    state: { resourceId: resource.id, status: 'available', activeVersion: null, progress: null, failure: null, updateComparison: null },
  }))
  const readerDef = STARTER_COLLECTIONS[0]

  const core = summarizeStarterCollection(
    applyStarterAtlasOptions(readerDef, { scope: 'core', terrainTier: 'off', includeSettlementArt: false }),
    catalogEntries,
  )
  assert.ok(core.entries.some((entry) => entry.resource.id === 'world-history-atlas'))
  assert.ok(core.entries.some((entry) => entry.resource.id === 'lineage'))
  assert.ok(core.entries.some((entry) => entry.resource.id === 'world-atlas-index'))
  assert.ok(core.entries.some((entry) => entry.resource.id === 'arrian-anabasis-of-alexander'))
  assert.equal(core.entries.some((entry) => entry.resource.id === 'world-terrain-relief'), false)
  assert.equal(core.entries.some((entry) => entry.resource.id === 'world-settlement-art'), false)
  assert.ok(core.downloadBytes > 140_000_000 && core.downloadBytes < 190_000_000, `expected ~160 MB core download, got ${core.downloadBytes}`)

  const coreWithCompactTerrain = summarizeStarterCollection(
    applyStarterAtlasOptions(readerDef, { scope: 'core', terrainTier: 'low', includeSettlementArt: false }),
    catalogEntries,
  )
  assert.ok(coreWithCompactTerrain.entries.some((entry) => entry.resource.id === 'world-terrain-relief-low'))
  assert.ok(coreWithCompactTerrain.downloadBytes > core.downloadBytes + 75_000_000)

  const fullWithoutHeavyVisuals = summarizeStarterCollection(
    applyStarterAtlasOptions(readerDef, { scope: 'full', terrainTier: 'off', includeSettlementArt: false }),
    catalogEntries,
  )
  assert.equal(fullWithoutHeavyVisuals.entries.some((entry) => entry.resource.id === 'world-terrain-relief'), false)
  assert.equal(fullWithoutHeavyVisuals.entries.some((entry) => entry.resource.id === 'world-settlement-art'), false)
  assert.ok(fullWithoutHeavyVisuals.downloadBytes < 600_000_000)
})
