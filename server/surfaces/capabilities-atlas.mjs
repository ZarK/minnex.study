// World, surface, atlas, reign, journey, lineage graph, and Map Studio layer preset capabilities.

import { z } from 'zod'
import { SurfaceError, defineRead, defineWrite, writeResult } from '@tjalve/minnex-surfaces'

import { id, loose, page, pageInput, paged, segment, text } from './helpers.mjs'

const LAYER_STATE_SCHEMA = z.object({
  visibility: z.record(z.string(), z.boolean()).describe('Map of layer id to visibility boolean.'),
  strengths: z.record(z.string(), z.number().min(0).max(1)).default({}).describe('Map of layer id to opacity 0..1.'),
  blends: z.record(z.string(), z.enum(['tint', 'multiply', 'soft-light'])).default({}).describe('Map of layer id to blend mode.'),
  contextEnabled: z.boolean().default(true).describe('Show located book places layer.'),
  terrainOn: z.boolean().default(false).describe('Enable shaded terrain relief.'),
  satelliteOn: z.boolean().default(false).describe('Enable satellite imagery layer.'),
  terrainStrength: z.number().min(0).max(1).optional(),
  terrainExaggeration: z.number().min(0).max(3).optional(),
})

function zoomForBbox(bbox) {
  if (!bbox) return 2
  const [west, south, east, north] = bbox
  const lonSpan = east >= west ? east - west : (180 - west) + (east + 180)
  const latSpan = north - south
  const span = Math.max(lonSpan, latSpan)
  if (span >= 160) return 2
  if (span >= 80) return 3
  if (span >= 40) return 4
  if (span >= 20) return 5
  if (span >= 8) return 6
  if (span >= 3) return 7
  return 8
}

function pointInBbox(coordinates, bbox) {
  if (!bbox || !Array.isArray(coordinates) || coordinates.length < 2) return true
  const [lon, lat] = coordinates
  const [west, south, east, north] = bbox
  if (lat < south || lat > north) return false
  return west <= east ? (lon >= west && lon <= east) : (lon >= west || lon <= east)
}

function normalizeSceneFeature(feature, defaultKind) {
  const props = feature?.properties ?? {}
  const geom = feature?.geometry ?? null
  let coordinates = null
  if (geom?.type === 'Point' && Array.isArray(geom.coordinates)) {
    coordinates = geom.coordinates
  } else if (typeof props.longitude === 'number' && typeof props.latitude === 'number') {
    coordinates = [props.longitude, props.latitude]
  }
  return {
    id: String(feature?.id ?? props.id ?? ''),
    name: String(props.name ?? props.label ?? ''),
    kind: String(props.kind ?? defaultKind),
    coordinates,
    bbox: Array.isArray(props.bbox) ? props.bbox : null,
    startYear: props.validFrom ?? props.startYear ?? null,
    endYear: props.validTo ?? props.endYear ?? null,
    wikidataId: props.wikidataId ?? null,
    detail: props.detail ?? props.bordersLabel ?? null,
  }
}

function normalizeSearchResult(item, fallbackKind) {
  const coordinates = (typeof item.longitude === 'number' && typeof item.latitude === 'number')
    ? [item.longitude, item.latitude]
    : null
  return {
    id: String(item.id ?? ''),
    name: String(item.name ?? item.label ?? ''),
    kind: String(item.kind ?? fallbackKind),
    coordinates,
    bbox: Array.isArray(item.bbox) ? item.bbox : null,
    startYear: item.startYear ?? item.validFrom ?? null,
    endYear: item.endYear ?? item.validTo ?? null,
    detail: item.detail ?? null,
  }
}

function matchesKindFilter(featureKind, requestedKind) {
  if (!requestedKind || requestedKind === 'all') return true
  const normalized = String(featureKind ?? '').toLowerCase()
  if (requestedKind === 'territory') {
    return normalized === 'territory' || normalized === 'realm' || normalized === 'polity' || normalized === 'alliance' || normalized === 'country'
  }
  if (requestedKind === 'settlement') {
    return normalized === 'settlement' || normalized === 'city' || normalized === 'capital'
  }
  if (requestedKind === 'landmark') {
    return normalized === 'landmark' || normalized === 'place' || normalized === 'site' || normalized === 'ancient-place'
  }
  return normalized === requestedKind
}

function isAtlasNotReadyError(error) {
  if (!(error instanceof SurfaceError)) return false
  if (error.code === 'not_found' || error.code === 'unavailable') return true
  return /not installed|preparing|atlas/iu.test(error.message)
}

function classifyLineageGraph(focusId, family) {
  const edges = Array.isArray(family?.edges) ? family.edges : []
  const people = Array.isArray(family?.people) ? family.people : []
  const byId = new Map(people.map((person) => [person.id, person]))
  const parentMap = new Map()
  const childMap = new Map()
  const partnerMap = new Map()

  const add = (map, from, to) => {
    const set = map.get(from) ?? new Set()
    set.add(to)
    map.set(from, set)
  }

  for (const edge of edges) {
    if (edge.kind === 'parent-of') {
      add(childMap, edge.subject, edge.object)
      add(parentMap, edge.object, edge.subject)
    } else if (edge.kind === 'partner-of') {
      add(partnerMap, edge.subject, edge.object)
      add(partnerMap, edge.object, edge.subject)
    }
  }

  const walk = (map) => {
    const seen = new Set()
    const queue = [...(map.get(focusId) ?? [])]
    while (queue.length > 0) {
      const next = queue.shift()
      if (next === focusId || seen.has(next)) continue
      seen.add(next)
      for (const deeper of map.get(next) ?? []) {
        if (!seen.has(deeper)) queue.push(deeper)
      }
    }
    return [...seen].map((personId) => byId.get(personId) ?? { id: personId })
  }

  const directIds = (map) => [...(map.get(focusId) ?? [])].map((personId) => byId.get(personId) ?? { id: personId })

  return {
    ancestors: walk(parentMap),
    descendants: walk(childMap),
    nuclear: {
      parents: directIds(parentMap),
      children: directIds(childMap),
      partners: directIds(partnerMap),
    },
    nodes: people,
    edges,
  }
}

export function atlasCapabilities({ api, get }) {
  return [
    defineRead({
      id: 'study.worlds.list',
      title: 'List installed worlds',
      description: 'Lists installed worlds (Earth plus any local or publisher minnex.study-world/1 packs) with calendars, default surfaces, and surface counts. Next call study.surfaces.list or study.atlas.features.',
      input: z.object({
        query: text('Filter worlds by id, title, or summary.').optional(),
        ...pageInput(30),
      }),
      output: page(),
      handler: async (input) => {
        const { worlds = [] } = await get('/api/worlds')
        const query = input.query?.toLowerCase() ?? ''
        const filtered = worlds
          .filter((world) => !query || [world.worldId, world.title, world.summary].join(' ').toLowerCase().includes(query))
          .map((world) => ({
            worldId: world.worldId,
            title: world.title,
            summary: world.summary,
            version: world.version,
            trustTier: world.trustTier,
            builtIn: world.builtIn === true,
            defaultSurfaceId: world.defaultSurfaceId,
            entityNamespace: world.entityNamespace,
            calendar: world.calendar,
            surfaceCount: Array.isArray(world.surfaces) ? world.surfaces.length : 0,
            surfaceIds: (world.surfaces ?? []).map((surface) => surface.surfaceId),
          }))
        return paged(filtered, input)
      },
    }),

    defineRead({
      id: 'study.surfaces.list',
      title: 'List world surfaces',
      description: 'Lists surfaces for an installed world (or all worlds), including coordinate reference system (CRS), spatial bounds, calendar eras, portals, craft flags, and semantic layer slots.',
      input: z.object({
        world: id.optional().describe('World id from study.worlds.list (omit for all worlds).'),
        ...pageInput(30),
      }),
      output: page().extend({ world: z.string().optional() }),
      handler: async (input) => {
        const { worlds = [] } = await get('/api/worlds')
        let selectedWorlds = worlds
        if (input.world) {
          const match = worlds.find((world) => world.worldId === input.world)
          if (!match) {
            throw new SurfaceError('not_found', `World "${input.world}" is not installed.`, {
              field: 'world',
              hint: 'Call study.worlds.list to see installed world ids.',
            })
          }
          selectedWorlds = [match]
        }
        const surfaces = selectedWorlds.flatMap((world) => world.surfaces ?? [])
        return paged(surfaces, input, input.world ? { world: input.world } : {})
      },
    }),

    defineRead({
      id: 'study.atlas.features',
      title: 'Query atlas features by year',
      description: 'Queries realms/territories, settlements/cities, and landmarks for a year (astronomical numbering: 0 = 1 BCE) with optional world, surface, kind, name query, and bbox [west,south,east,north] filters.',
      input: z.object({
        world: id.optional().describe('World id (default "earth").'),
        surface: id.optional().describe('Surface id (default world default surface).'),
        level: id.optional().describe('Optional levelId when querying a multi-deck structure surface.'),
        year: z.number().int().min(-300000).max(100000).describe('Historical year or world calendar tick.'),
        kind: z.enum(['territory', 'settlement', 'landmark', 'all']).optional().describe('Filter by feature kind.'),
        query: text('Optional place or realm name filter.').optional(),
        bbox: z.array(z.number().finite()).length(4).optional().describe('Bounding box [minX, minY, maxX, maxY] in surface coordinates.'),
        ...pageInput(30, 100),
      }),
      output: page().extend({
        world: z.string(),
        surface: z.string(),
        year: z.number().int(),
        yearLabel: z.string().optional(),
        level: z.string().nullable().optional(),
        atlasStatus: z.string().optional(),
      }),
      handler: async (input) => {
        const { worlds = [] } = await get('/api/worlds')
        const worldId = input.world ?? 'earth'
        const world = worlds.find((entry) => entry.worldId === worldId)
        if (!world) {
          throw new SurfaceError('not_found', `World "${worldId}" is not installed.`, {
            field: 'world',
            hint: 'Call study.worlds.list to see installed worlds.',
          })
        }
        const surfaceId = input.surface ?? world.defaultSurfaceId
        const surface = (world.surfaces ?? []).find((entry) => entry.surfaceId === surfaceId)
        if (!surface) {
          throw new SurfaceError('not_found', `Surface "${surfaceId}" was not found on world "${worldId}".`, {
            field: 'surface',
            hint: 'Call study.surfaces.list to see surfaces on this world.',
          })
        }

        if (input.bbox) {
          const [minX, minY, maxX, maxY] = input.bbox
          const isPlanar = surface.spatial?.crs === 'planar-bounds'
          const invalidPlanar = isPlanar && (minX >= maxX || minY >= maxY)
          const invalidSpherical = !isPlanar && (minX < -180 || minX > 180 || maxX < -180 || maxX > 180 || minY < -90 || minY > 90 || maxY < -90 || maxY > 90 || minY >= maxY || minX === maxX)
          if (invalidPlanar || invalidSpherical) {
            throw new SurfaceError(
              'invalid_input',
              isPlanar
                ? 'bbox: Use [minX, minY, maxX, maxY] with minX < maxX and minY < maxY.'
                : 'bbox: Use [west, south, east, north] with south < north and west != east within valid lon/lat ranges.',
              { field: 'bbox' },
            )
          }
        }

        const extra = { world: worldId, surface: surfaceId, year: input.year }
        const queryText = input.query?.trim() ?? ''

        if (worldId !== 'earth' || surfaceId !== 'earth-globe') {
          const scene = await get(
            `/api/atlas/worlds/${segment(worldId, 'world')}/surfaces/${segment(surfaceId, 'surface')}/scene`,
            { year: input.year, level: input.level },
          )
          const rows = [
            ...(scene.layers?.polities?.features ?? []).map((feature) => normalizeSceneFeature(feature, 'territory')),
            ...(scene.layers?.settlements?.features ?? []).map((feature) => normalizeSceneFeature(feature, 'settlement')),
            ...(scene.layers?.sites?.features ?? []).map((feature) => normalizeSceneFeature(feature, 'landmark')),
            ...(scene.layers?.traces?.features ?? []).map((feature) => normalizeSceneFeature(feature, 'landmark')),
          ]
          const seen = new Set()
          const filtered = rows.filter((row) => {
            if (!row.id || seen.has(row.id)) return false
            seen.add(row.id)
            if (!matchesKindFilter(row.kind, input.kind)) return false
            if (queryText.length > 0 && !row.name.toLowerCase().includes(queryText.toLowerCase())) return false
            if (input.bbox && row.coordinates) {
              const [x, y] = row.coordinates
              const [minX, minY, maxX, maxY] = input.bbox
              if (surface.spatial?.crs === 'planar-bounds') {
                if (x < minX || x > maxX || y < minY || y > maxY) return false
              } else if (!pointInBbox(row.coordinates, input.bbox)) {
                return false
              }
            }
            return true
          })
          return paged(filtered, input, {
            ...extra,
            yearLabel: scene.year?.label,
            level: scene.levelId ?? null,
            atlasStatus: 'ready',
          })
        }

        try {
          let rows = []
          if (queryText.length >= 2) {
            const searched = await get('/api/atlas/world/search', { q: queryText, year: input.year })
            rows = [
              ...(searched.territories ?? []).map((item) => normalizeSearchResult(item, 'territory')),
              ...(searched.countries ?? []).map((item) => normalizeSearchResult(item, 'territory')),
              ...(searched.settlements ?? []).map((item) => normalizeSearchResult(item, 'settlement')),
              ...(searched.landmarks ?? []).map((item) => normalizeSearchResult(item, 'landmark')),
              ...(searched.results ?? []).map((item) => normalizeSearchResult(item, item.kind ?? 'landmark')),
            ]
          } else {
            const [west, south, east, north] = input.bbox ?? [-180, -85, 180, 85]
            const layers = input.kind === 'territory'
              ? 'territories'
              : input.kind === 'settlement'
                ? 'settlements'
                : input.kind === 'landmark'
                  ? 'landmarks'
                  : 'territories,settlements,landmarks'
            const scene = await get('/api/atlas/world/scene', {
              year: input.year,
              west,
              south,
              east,
              north,
              zoom: zoomForBbox(input.bbox),
              layers,
            })
            rows = [
              ...(scene.territories ?? []).map((feature) => normalizeSceneFeature(feature, 'territory')),
              ...(scene.settlements ?? []).map((feature) => normalizeSceneFeature(feature, 'settlement')),
              ...(scene.landmarks ?? []).map((feature) => normalizeSceneFeature(feature, 'landmark')),
            ]
          }

          const seen = new Set()
          const filtered = rows.filter((row) => {
            if (!row.id || seen.has(row.id)) return false
            seen.add(row.id)
            if (!matchesKindFilter(row.kind, input.kind)) return false
            if (queryText.length > 0 && !row.name.toLowerCase().includes(queryText.toLowerCase())) return false
            if (input.bbox && row.coordinates && !pointInBbox(row.coordinates, input.bbox)) return false
            return true
          })
          return paged(filtered, input, { ...extra, atlasStatus: 'ready' })
        } catch (error) {
          if (!isAtlasNotReadyError(error)) throw error
          // Fall back honestly to located corpus places when the world-history-atlas pack is not installed yet.
          const context = await get('/api/atlas/context-places').catch(() => ({ places: [] }))
          const fallbackRows = (context.places ?? [])
            .map((place) => ({
              id: String(place.id ?? ''),
              name: String(place.label ?? place.name ?? ''),
              kind: 'landmark',
              coordinates: Array.isArray(place.geometry?.coordinates) ? place.geometry.coordinates : null,
              bbox: null,
              startYear: null,
              endYear: null,
              detail: place.corpusId ?? null,
            }))
            .filter((row) => {
              if (!matchesKindFilter(row.kind, input.kind)) return false
              if (queryText.length > 0 && !row.name.toLowerCase().includes(queryText.toLowerCase())) return false
              if (input.bbox && row.coordinates && !pointInBbox(row.coordinates, input.bbox)) return false
              return true
            })
          return paged(fallbackRows, input, {
            ...extra,
            atlasStatus: 'not-installed',
            note: 'The world-history-atlas pack is not installed; install it with study.resources.install for full temporal realms, cities, and landmarks.',
          })
        }
      },
    }),

    defineRead({
      id: 'study.atlas.reign',
      title: 'Read a ruler reign on the atlas',
      description: 'Reads Reign Mode context for a ruler: reign steps, offices, multi-realm border snapshots, capitals, timeline bounds, and linked books for a Wikidata person id.',
      input: z.object({
        personId: id.describe('Wikidata person QID (e.g. Q1405).'),
        officeId: id.optional().describe('Optional Wikidata office QID to focus a specific office.'),
      }),
      output: loose({ personId: z.string(), mapUrl: z.string().optional() }),
      handler: async (input) => {
        const reign = await get('/api/lineage/reign', { person: input.personId, office: input.officeId })
        return {
          ...reign,
          personId: input.personId,
          mapUrl: api().viewUrl('atlas', 'reign', input.personId),
        }
      },
    }),

    defineRead({
      id: 'study.journeys.trace',
      title: 'Trace literary journey stops',
      description: 'Returns forward literary journey stops with coordinates, dates, and passage references for a personId, saved listId, or corpus (and optional work). Provide at least one selector.',
      input: z.object({
        personId: id.optional().describe('Person entity id from study.people.find.'),
        listId: id.optional().describe('Saved study list id from study.lists.list.'),
        corpus: id.optional().describe('Corpus id from study.corpora.list.'),
        work: id.optional().describe('Optional work id within the corpus.'),
        includeParatext: z.boolean().optional().describe('Include prefaces and introductions when tracing a person.'),
        ...pageInput(50, 200),
      }),
      output: page().extend({ mode: z.string(), mapUrl: z.string().optional() }),
      handler: async (input) => {
        if (!input.personId && !input.listId && !input.corpus) {
          throw new SurfaceError('invalid_input', 'Provide personId, listId, or corpus to trace a journey.', {
            field: 'personId',
            hint: 'Find a person with study.people.find, a list with study.lists.list, or a corpus with study.corpora.list.',
          })
        }

        if (input.personId) {
          const journey = await get('/api/atlas/entity-journey', {
            id: input.personId,
            includeParatext: input.includeParatext ? '1' : undefined,
          })
          const stops = (journey.stops ?? []).map((stop, index) => ({
            index: index + 1,
            placeId: stop.placeId ?? stop.place?.id ?? null,
            label: stop.placeLabel ?? stop.label ?? stop.place?.label ?? '',
            coordinates: stop.coordinates ?? stop.place?.geometry?.coordinates ?? null,
            presenceTier: stop.presenceTier ?? null,
            relationRole: stop.relationRole ?? null,
            address: stop.address ?? null,
            displayAddress: stop.displayAddress ?? null,
            year: stop.year ?? null,
            yearLabel: stop.yearLabel ?? null,
            bookId: stop.bookId ?? null,
            bookLabel: stop.bookLabel ?? null,
            excerpt: stop.excerpt ?? null,
          }))
          return paged(stops, input, {
            mode: 'person',
            entity: journey.entity,
            hasVerifiedTravel: journey.hasVerifiedTravel === true,
            totalPassages: journey.totalPassages ?? stops.length,
            unmappedCount: journey.unmappedCount ?? 0,
            mapUrl: api().viewUrl('atlas', 'show', `entity:${input.personId}`),
          })
        }

        if (input.listId) {
          const list = await get(`/api/library/lists/${segment(input.listId, 'listId')}`)
          const entries = Array.isArray(list.entries) ? list.entries.slice(0, 100) : []
          const stops = []
          for (const entry of entries) {
            const ref = entry.reference ?? entry
            const corpusId = ref?.corpusId
            const address = ref?.start ?? ref?.address
            if (!corpusId || !address) continue
            const found = await get('/api/atlas/places', { corpus: corpusId, address }).catch(() => ({ places: [] }))
            for (const place of found.places ?? []) {
              stops.push({
                index: stops.length + 1,
                placeId: place.id ?? null,
                label: place.label ?? '',
                coordinates: place.geometry?.coordinates ?? null,
                corpusId,
                address,
                displayAddress: ref.displayAddress ?? address,
              })
            }
          }
          return paged(stops, input, {
            mode: 'list',
            list: { id: list.id, title: list.title, entryCount: list.entries?.length ?? 0 },
            mapUrl: api().viewUrl('atlas', 'list', input.listId),
          })
        }

        const context = await get('/api/atlas/context-places')
        const stops = (context.places ?? [])
          .filter((place) => {
            if (place.corpusId && place.corpusId !== input.corpus) return false
            if (input.work && place.workId && place.workId !== input.work) return false
            return true
          })
          .map((place, index) => ({
            index: index + 1,
            placeId: place.id ?? null,
            label: place.label ?? '',
            coordinates: place.geometry?.coordinates ?? null,
            corpusId: place.corpusId ?? input.corpus,
            workId: place.workId ?? input.work ?? null,
            address: place.firstAddress ?? place.address ?? null,
          }))
        return paged(stops, input, {
          mode: 'corpus',
          corpus: input.corpus,
          work: input.work ?? null,
        })
      },
    }),

    defineRead({
      id: 'study.lineage.graph',
      title: 'Read a lineage family graph',
      description: 'Returns a person\'s ancestors, descendants, nuclear family connections, partners, houses, and offices from the installed lineage pack or book families up to depth 1-4.',
      input: z.object({
        id: id.describe('Wikidata QID (e.g. Q1405) or book person entity id.'),
        depth: z.number().int().min(1).max(4).default(2).describe('Generations to traverse (1 to 4, default 2).'),
      }),
      output: loose({
        focus: z.string(),
        depth: z.number().int(),
        nodes: z.array(loose()),
        edges: z.array(loose()),
      }),
      handler: async (input) => {
        const family = await get('/api/lineage/family', { person: input.id, generations: input.depth })
        const isQid = /^Q[0-9]+$/u.test(input.id)
        const details = isQid
          ? await get('/api/lineage/person', { id: input.id, optional: '1' }).catch(() => null)
          : await get('/api/lineage/book-person', { id: input.id }).catch(() => null)
        const classified = classifyLineageGraph(input.id, family)
        return {
          focus: input.id,
          depth: input.depth,
          person: details ?? family.person ?? null,
          ancestors: classified.ancestors,
          descendants: classified.descendants,
          nuclear: classified.nuclear,
          nodes: classified.nodes,
          edges: classified.edges,
          offices: details?.offices ?? details?.tenures ?? [],
          houses: details?.houses ?? [],
          truncated: family.truncated === true,
          lineageUrl: api().viewUrl('lineage', 'person', input.id),
        }
      },
    }),

    defineRead({
      id: 'study.layers.list',
      title: 'List Map Studio layer presets',
      description: 'Lists saved Map Studio layer presets and the current atlas view state. Use study.layers.save to create, update, remove, or apply a preset.',
      input: z.object({ ...pageInput(30) }),
      output: page().extend({ atlasViewState: loose().nullable().optional() }),
      handler: async (input) => {
        const [presetsResult, viewResult] = await Promise.all([
          get('/api/library/atlas-presets'),
          get('/api/library/atlas-view'),
        ])
        const presets = Array.isArray(presetsResult?.atlasLayerPresets) ? presetsResult.atlasLayerPresets : []
        return paged(presets, input, { atlasViewState: viewResult?.atlasViewState ?? null })
      },
    }),

    defineWrite({
      id: 'study.layers.save',
      title: 'Save or apply a Map Studio layer preset',
      description: 'Creates, updates, removes, or applies a saved Map Studio layer preset. action="upsert" saves a preset, "remove" deletes it, and "apply" applies its layer visibility and opacity to the active atlas view.',
      input: z.object({
        action: z.enum(['upsert', 'remove', 'apply']).default('upsert').describe('Operation: upsert, remove, or apply.'),
        id: text('Preset id (1 to 80 chars).').max(80),
        label: text('Display name for the preset (required for upsert).').max(60).optional(),
        state: LAYER_STATE_SCHEMA.optional().describe('Layer studio state (required for upsert).'),
      }),
      output: writeResult({
        preset: loose().nullable().optional(),
        presetsCount: z.number().int().optional(),
        applied: z.boolean().optional(),
      }),
      annotations: { idempotent: true },
      handler: async (input) => {
        const current = await get('/api/library/atlas-presets')
        const existing = Array.isArray(current?.atlasLayerPresets) ? current.atlasLayerPresets : []
        const found = existing.find((preset) => preset.id === input.id) ?? null

        if (input.action === 'upsert') {
          if (!input.label || !input.state) {
            throw new SurfaceError('invalid_input', 'action "upsert" requires both label and state.', {
              field: !input.label ? 'label' : 'state',
            })
          }
          const nextPreset = { id: input.id, label: input.label, state: input.state }
          const nextList = found
            ? existing.map((preset) => (preset.id === input.id ? nextPreset : preset))
            : [...existing, nextPreset]
          if (input.dryRun) {
            return {
              changeId: null,
              summary: `Would ${found ? 'update' : 'save'} Map Studio preset "${input.label}" (${input.id}).`,
              preset: nextPreset,
              presetsCount: nextList.length,
            }
          }
          return api().idempotent('study.layers.save', input.idempotencyKey, async () => {
            await api().put('/api/library/atlas-presets', { atlasLayerPresets: nextList })
            return {
              changeId: input.id,
              summary: `${found ? 'Updated' : 'Saved'} Map Studio preset "${input.label}" (${input.id}).`,
              preset: nextPreset,
              presetsCount: nextList.length,
            }
          })
        }

        if (!found) {
          throw new SurfaceError('not_found', `Map Studio preset "${input.id}" was not found.`, {
            field: 'id',
            hint: 'Call study.layers.list to see saved preset ids.',
          })
        }

        if (input.action === 'remove') {
          const nextList = existing.filter((preset) => preset.id !== input.id)
          if (input.dryRun) {
            return {
              changeId: null,
              summary: `Would remove Map Studio preset "${found.label}" (${input.id}).`,
              preset: found,
              presetsCount: nextList.length,
            }
          }
          return api().idempotent('study.layers.save', input.idempotencyKey, async () => {
            await api().put('/api/library/atlas-presets', { atlasLayerPresets: nextList })
            return {
              changeId: input.id,
              summary: `Removed Map Studio preset "${found.label}" (${input.id}).`,
              preset: found,
              presetsCount: nextList.length,
            }
          })
        }

        // action === 'apply'
        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would apply Map Studio preset "${found.label}" (${input.id}) to the active atlas view.`,
            preset: found,
            applied: false,
          }
        }
        return api().idempotent('study.layers.save', input.idempotencyKey, async () => {
          const viewRes = await get('/api/library/atlas-view')
          const baseView = viewRes?.atlasViewState && typeof viewRes.atlasViewState === 'object'
            ? viewRes.atlasViewState
            : { layerVisibility: {}, timeWindow: null }
          const nextView = {
            ...baseView,
            layerVisibility: { ...(baseView.layerVisibility ?? {}), ...(found.state?.visibility ?? {}) },
            worldLayerVisibility: { ...(baseView.worldLayerVisibility ?? {}), ...(found.state?.visibility ?? {}) },
            layerOpacity: { ...(baseView.layerOpacity ?? {}), ...(found.state?.strengths ?? {}) },
            timeWindow: baseView.timeWindow ?? null,
          }
          await api().put('/api/library/atlas-view', { atlasViewState: nextView })
          return {
            changeId: input.id,
            summary: `Applied Map Studio preset "${found.label}" (${input.id}) to the active atlas view.`,
            preset: found,
            applied: true,
          }
        })
      },
    }),
  ]
}
