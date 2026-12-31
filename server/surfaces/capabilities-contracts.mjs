// Open data contracts oracle, deterministic artifact/intake validator, starter template
// scaffolding (returning structured JSON + downloadable /api/v1/files/<id> ZIP bundle), and
// local LLM name extraction trigger capabilities.

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { SurfaceError, defineRead, defineWrite, writeResult } from '@tjalve/minnex-surfaces'

import { listZipEntries, readZipEntry } from '../archive.mjs'
import { evaluateCorpusIntake } from '../contracts/corpus-license-intake.mjs'
import {
  SEMANTIC_LAYER_SLOTS,
  TRUST_TIER_MATRIX,
  getStudyContract,
  listContractResources,
  listStudyContracts,
} from '../contracts/study-contracts.mjs'
import { validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'
import { buildZipArchive, id, loose, segment, text } from './helpers.mjs'

const SLUG_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u

function defaultLicenseForTier(trustTier, title) {
  if (trustTier === 'local') {
    return {
      spdx: 'LicenseRef-User-Personal',
      commercial: 'restricted',
      limits: ['Personal local library copy on this device only.'],
      attribution: `${title} (personal local copy).`,
      acceptance: 'none',
    }
  }
  if (trustTier === 'official') {
    return {
      spdx: 'CC-BY-4.0',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      commercial: 'allowed',
      limits: [],
      attribution: `${title} (CC BY 4.0).`,
      acceptance: 'none',
    }
  }
  return {
    spdx: 'CC-BY-SA-4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    commercial: 'allowed',
    limits: [],
    attribution: `${title} (CC BY-SA 4.0).`,
    acceptance: 'none',
  }
}

function normalizeIntakeValidation(report) {
  const errors = []
  const warnings = []
  for (const [key, check] of Object.entries(report.checks ?? {})) {
    if (check.status === 'fail') {
      errors.push({
        path: key,
        code: check.code ?? `${key}_failed`,
        message: check.message,
        hint: 'Resolve the licensing issue before submitting to the official catalog.',
      })
    } else if (check.status === 'needs-review') {
      warnings.push({
        path: key,
        code: check.code ?? `${key}_needs_review`,
        message: check.message,
        hint: 'Supply complete rights proof and death years for automatic approval.',
      })
    }
  }
  if (report.duplicate?.found) {
    warnings.push({
      path: 'duplicate',
      code: 'possible_duplicate',
      message: report.duplicate.matches?.[0]?.reason ?? 'Work may already exist in the catalog.',
      hint: 'Check existing catalog resources before submitting.',
    })
  }
  return {
    valid: report.decision === 'auto-ok' && errors.length === 0,
    format: 'corpus-intake',
    decision: report.decision,
    labels: report.labels ?? [],
    errors,
    warnings,
    intake: report,
  }
}

function validateZipUpload(buffer, { format, trustTier }) {
  let entries
  try {
    entries = listZipEntries(buffer)
  } catch (error) {
    return {
      valid: false,
      format: format ?? 'zip',
      filesChecked: [],
      errors: [{
        path: '$',
        code: 'invalid_zip',
        message: `Uploaded archive is not a valid ZIP file (${error instanceof Error ? error.message : String(error)}).`,
        hint: 'Upload a valid .zip or .minnexpack archive containing Study JSON manifests.',
      }],
      warnings: [],
    }
  }

  const targets = [
    { match: /(?:^|\/)world\.json$/u, expectedFormat: 'minnex.study-world/1' },
    { match: /(?:^|\/)corpus\.json$/u, expectedFormat: 'minnex.study-corpus/1' },
    { match: /(?:^|\/)names\.json$/u, expectedFormat: 'minnex.work-names/4' },
    { match: /(?:^|\/)lineage\.json$/u, expectedFormat: 'minnex.study-lineage/1' },
    { match: /(?:^|\/)catalog\.json$/u, expectedFormat: 'minnex.catalog/1' },
    { match: /(?:^|\/)manifest\.json$/u, expectedFormat: 'minnex.pack/1' },
  ]

  const filesChecked = []
  const errors = []
  const warnings = []
  let primaryFormat = format ?? null

  for (const entry of entries) {
    const rule = targets.find((candidate) => candidate.match.test(entry.name))
    if (!rule) continue
    let parsed
    try {
      parsed = JSON.parse(readZipEntry(buffer, entry).toString('utf8'))
    } catch (error) {
      errors.push({
        path: entry.name,
        code: 'invalid_json',
        message: `${entry.name}: ${error instanceof Error ? error.message : String(error)}`,
        hint: 'Ensure every JSON manifest in the archive is valid UTF-8 JSON.',
      })
      filesChecked.push({ path: entry.name, format: rule.expectedFormat, valid: false })
      continue
    }
    const effectiveFormat = typeof parsed?.format === 'string' ? parsed.format : rule.expectedFormat
    if (!primaryFormat) primaryFormat = effectiveFormat
    const result = validateStudyArtifact({ format: effectiveFormat, data: parsed, trustTier })
    filesChecked.push({ path: entry.name, format: result.format, valid: result.valid })
    for (const err of result.errors) errors.push({ ...err, path: `${entry.name}:${err.path}` })
    for (const warn of result.warnings) warnings.push({ ...warn, path: `${entry.name}:${warn.path}` })
  }

  if (filesChecked.length === 0) {
    errors.push({
      path: '$',
      code: 'no_study_manifests',
      message: 'Archive contains no recognized Study manifest (world.json, corpus.json, names.json, lineage.json, catalog.json, or manifest.json).',
      hint: 'Call study.contracts.list to see supported Study pack layouts.',
    })
  }

  return {
    valid: errors.length === 0,
    format: primaryFormat,
    filesChecked,
    errors,
    warnings,
  }
}

function buildCorpusScaffold(input) {
  const worldId = input.worldId ?? 'earth'
  const language = input.language ?? 'eng'
  const startTick = input.startYear ?? 1
  const endTick = Math.max(startTick, input.endYear ?? startTick)
  const license = defaultLicenseForTier(input.trustTier, input.title)

  const chaptersDoc = {
    format: 'minnex.study-chapters/1',
    workId: input.id,
    editionId: `${input.id}-main`,
    title: input.title,
    ...(input.author ? { author: input.author } : {}),
    language,
    setting: { startYear: startTick, endYear: endTick },
    dividers: [],
    books: [
      {
        slug: 'c1',
        title: 'Chapter 1',
        units: [
          {
            id: 'p1',
            number: 1,
            text: `Opening passage of ${input.title}. Replace this starter paragraph with your text.`,
          },
        ],
      },
    ],
  }

  const corpusManifest = {
    format: 'minnex.study-corpus/1',
    worldId,
    workId: input.id,
    title: input.title,
    ...(input.author ? { author: input.author } : {}),
    language,
    category: 'other-books',
    summary: `Starter corpus manifest for ${input.title}.`,
    setting: {
      startTick,
      endTick,
      label: startTick === endTick ? String(startTick) : `${startTick} - ${endTick}`,
    },
    editions: [
      {
        editionId: `${input.id}-main`,
        label: 'Reader Edition',
        language,
        format: 'chaptered-json',
        entryAsset: 'editions/main/chapters.json',
        chapters: 1,
        units: 1,
      },
    ],
    trustTier: input.trustTier,
    license,
  }

  const corpusBytes = Buffer.from(`${JSON.stringify(corpusManifest, null, 2)}\n`, 'utf8')
  const chaptersBytes = Buffer.from(`${JSON.stringify(chaptersDoc, null, 2)}\n`, 'utf8')

  const files = [
    { path: 'corpus.json', mediaType: 'application/json', content: corpusBytes },
    { path: 'editions/main/chapters.json', mediaType: 'application/json', content: chaptersBytes },
  ]

  return { format: 'minnex.study-corpus/1', manifest: corpusManifest, files }
}

function buildWorldScaffold(input) {
  const startTick = input.startYear ?? -500
  const endTick = Math.max(startTick + 1, input.endYear ?? 1000)
  const defaultTick = Math.min(endTick, Math.max(startTick, 1))
  const license = defaultLicenseForTier(input.trustTier, input.title)
  const mainSurfaceId = `${input.id}-main`
  const interiorSurfaceId = `${input.id}-citadel`

  const surfaces = [
    {
      surfaceId: mainSurfaceId,
      parentSurfaceId: null,
      title: `${input.title} Atlas`,
      summary: `Primary planar surface for ${input.title}.`,
      kind: 'continent',
      spatial: {
        crs: 'planar-bounds',
        bounds: [0, 0, 2000, 1400],
        unitScaleKm: 1,
        origin: 'bottom-left',
        defaultCenter: [1000, 700],
        defaultZoom: 2,
        minZoom: 0,
        maxZoom: 8,
      },
      semanticLayers: {
        polities: {
          label: 'Realms and borders',
          sourceAsset: 'layers/polities.geojson',
          sourceFormat: 'geojson',
          timeBehavior: 'follows-tick',
          defaultVisible: true,
          defaultOpacity: 0.5,
          defaultBlend: 'multiply',
        },
        settlements: {
          label: 'Cities and strongholds',
          sourceAsset: 'layers/settlements.geojson',
          sourceFormat: 'geojson',
          timeBehavior: 'follows-tick',
          defaultVisible: true,
        },
        sites: {
          label: 'Landmarks and places',
          sourceAsset: 'layers/sites.geojson',
          sourceFormat: 'geojson',
          timeBehavior: 'all-times',
          defaultVisible: true,
        },
        craft: {
          label: 'Engraved parchment details',
          sourceFormat: 'procedural',
          timeBehavior: 'all-times',
          defaultVisible: true,
        },
      },
      craft: {
        waterLines: true,
        coastalRipples: true,
        periodShips: false,
        decals: false,
        graticule: false,
        compassRose: true,
      },
      ...(input.multiSurface
        ? {
            portals: [
              {
                portalId: `enter-${interiorSurfaceId}`,
                label: `Enter ${input.title} Keep`,
                fromPosition: [1000, 700],
                targetSurfaceId: interiorSurfaceId,
                targetPosition: [100, 100],
                targetLevelId: 'ground',
                targetZoom: 2,
                kind: 'interior-entry',
              },
            ],
          }
        : {}),
    },
  ]

  if (input.multiSurface) {
    surfaces.push({
      surfaceId: interiorSurfaceId,
      parentSurfaceId: mainSurfaceId,
      title: `${input.title} Keep`,
      summary: 'Multi-level starter interior surface connected by a portal.',
      kind: 'structure',
      levels: [
        { levelId: 'vaults', label: 'Lower vaults', elevationOrder: -1, floorplanAsset: 'layers/keep-vaults.geojson' },
        { levelId: 'ground', label: 'Great hall', elevationOrder: 0, default: true, floorplanAsset: 'layers/keep-ground.geojson' },
      ],
      spatial: {
        crs: 'planar-bounds',
        bounds: [0, 0, 200, 200],
        unitScaleKm: 0.001,
        origin: 'bottom-left',
        defaultCenter: [100, 100],
        defaultZoom: 2,
        minZoom: 0,
        maxZoom: 6,
      },
      semanticLayers: {
        'detail-network': {
          label: 'Walls and passages',
          sourceAsset: 'layers/keep-walls.geojson',
          sourceFormat: 'geojson',
          timeBehavior: 'all-times',
          defaultVisible: true,
        },
        sites: {
          label: 'Chambers',
          sourceAsset: 'layers/keep-chambers.geojson',
          sourceFormat: 'geojson',
          timeBehavior: 'all-times',
          defaultVisible: true,
        },
      },
      craft: {
        waterLines: false,
        coastalRipples: false,
        periodShips: false,
        decals: false,
        graticule: false,
        compassRose: true,
      },
      portals: [
        {
          portalId: `exit-to-${mainSurfaceId}`,
          label: `Return to ${input.title} Atlas`,
          fromPosition: [100, 15],
          fromLevelId: 'ground',
          targetSurfaceId: mainSurfaceId,
          targetPosition: [1000, 700],
          targetZoom: 4,
          kind: 'region-zoom',
        },
      ],
    })
  }

  const worldManifest = {
    format: 'minnex.study-world/1',
    worldId: input.id,
    version: '1.0.0',
    title: input.title,
    summary: `Starter world manifest for ${input.title}.`,
    defaultSurfaceId: mainSurfaceId,
    entityNamespace: `world:${input.id}`,
    trustTier: input.trustTier,
    license,
    calendar: {
      id: `${input.id}-calendar`,
      label: `${input.title} Calendar`,
      unitLabel: 'year',
      epochTick: 0,
      minTick: startTick,
      maxTick: endTick,
      defaultTick,
      eras: [
        { id: 'before-era', label: 'Before Era', shortLabel: 'BE', direction: 'down', startTick: null, endTick: 0, displayOrigin: 1 },
        { id: 'common-era', label: 'Common Era', shortLabel: 'CE', direction: 'up', startTick: 1, endTick: null, displayOrigin: 1 },
      ],
      scrubberMilestones: [
        {
          tick: defaultTick,
          label: `Founding of ${input.title}`,
          surfaceId: mainSurfaceId,
        },
      ],
    },
    surfaces,
  }

  const emptyCollection = Buffer.from(`${JSON.stringify({ type: 'FeatureCollection', features: [] }, null, 2)}\n`, 'utf8')
  const files = [
    { path: 'world.json', mediaType: 'application/json', content: Buffer.from(`${JSON.stringify(worldManifest, null, 2)}\n`, 'utf8') },
    { path: 'layers/polities.geojson', mediaType: 'application/geo+json', content: emptyCollection },
    { path: 'layers/settlements.geojson', mediaType: 'application/geo+json', content: emptyCollection },
    { path: 'layers/sites.geojson', mediaType: 'application/geo+json', content: emptyCollection },
  ]
  if (input.multiSurface) {
    files.push(
      { path: 'layers/keep-vaults.geojson', mediaType: 'application/geo+json', content: emptyCollection },
      { path: 'layers/keep-ground.geojson', mediaType: 'application/geo+json', content: emptyCollection },
      { path: 'layers/keep-walls.geojson', mediaType: 'application/geo+json', content: emptyCollection },
      { path: 'layers/keep-chambers.geojson', mediaType: 'application/geo+json', content: emptyCollection },
    )
  }

  return { format: 'minnex.study-world/1', manifest: worldManifest, files }
}

export function contractsCapabilities({ api, get }) {
  return [
    defineRead({
      id: 'study.contracts.list',
      title: 'List Study data contracts',
      description: 'Lists all open Minnex Study data contracts, semantic map layer slots, trust-tier licensing rules, and MCP resource URIs. Call study.contracts.get for full schemas, examples, and authoring recipes.',
      input: z.object({
        query: text('Optional filter by topic, format id, or title.').optional(),
      }),
      output: loose({
        contracts: z.array(loose()),
        semanticLayerSlots: z.array(loose()),
        trustTiers: loose(),
        resources: z.array(loose()),
      }),
      handler: async (input) => {
        const query = input.query?.toLowerCase() ?? ''
        const contracts = listStudyContracts().filter(
          (item) => !query || [item.topic, item.format, item.title, item.summary].join(' ').toLowerCase().includes(query),
        )
        return {
          contracts,
          semanticLayerSlots: SEMANTIC_LAYER_SLOTS,
          trustTiers: TRUST_TIER_MATRIX,
          resources: listContractResources(),
        }
      },
    }),

    defineRead({
      id: 'study.contracts.get',
      title: 'Read a Study contract specification',
      description: 'Returns the Draft 2020-12 JSON Schema, real-world examples, trust-tier licensing rules, invariants, and step-by-step agent authoring recipe for one Study contract (by format id, topic slug, or MCP URI).',
      input: z.object({
        id: text('Contract format id or topic (e.g. minnex.study-world/1, study-world, minnex.study-corpus/1, licensing, semantic-layers).'),
      }),
      output: loose({
        topic: z.string(),
        title: z.string(),
        resourceUri: z.string(),
      }),
      handler: async (input) => {
        const contract = getStudyContract(input.id)
        if (!contract) {
          throw new SurfaceError('not_found', `Unknown Study contract "${input.id}".`, {
            field: 'id',
            hint: 'Call study.contracts.list to see available topics and format ids.',
          })
        }
        return contract
      },
    }),

    defineRead({
      id: 'study.packs.validate',
      title: 'Validate a Study pack or artifact',
      description: 'Validates an inline JSON artifact, inline corpus-intake markdown, or an uploaded JSON/ZIP/markdown file (via uploadId from POST /api/v1/uploads) against Study contracts and Life+70 licensing rules. Never reads host paths.',
      input: z.object({
        format: text('Optional contract format id (auto-detected when omitted), or "corpus-intake" for licensing intake markdown.').optional(),
        trustTier: z.enum(['official', 'publisher', 'local']).optional().describe('Trust tier to apply when checking license rules.'),
        artifact: z.record(z.string(), z.unknown()).optional().describe('Inline JSON artifact object to validate.'),
        markdown: z.string().min(1).max(200_000).optional().describe('Inline corpus suggestion issue markdown to check against Life+70 rules.'),
        uploadId: id.optional().describe('Upload id from POST /api/v1/uploads containing JSON, ZIP/.minnexpack, or markdown bytes.'),
      }),
      output: loose({
        valid: z.boolean(),
        format: z.string().nullable(),
        errors: z.array(loose()),
        warnings: z.array(loose()),
      }),
      handler: async (input, ctx) => {
        const provided = [input.artifact !== undefined, input.markdown !== undefined, input.uploadId !== undefined].filter(Boolean).length
        if (provided === 0) {
          throw new SurfaceError('invalid_input', 'Provide artifact, markdown, or uploadId.', {
            field: 'artifact',
            hint: 'Pass an inline artifact object, inline markdown, or uploadId from POST /api/v1/uploads.',
          })
        }
        if (provided > 1) {
          throw new SurfaceError('invalid_input', 'Provide only one of artifact, markdown, or uploadId per call.', {
            field: 'artifact',
          })
        }

        if (input.artifact !== undefined) {
          return validateStudyArtifact({ format: input.format, data: input.artifact, trustTier: input.trustTier })
        }

        if (input.markdown !== undefined) {
          const report = await evaluateCorpusIntake(input.markdown)
          return normalizeIntakeValidation(report)
        }

        const uploaded = ctx.upload(input.uploadId)
        const bytes = Buffer.from(uploaded.data)
        const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
        if (isZip || uploaded.mediaType.includes('zip')) {
          return validateZipUpload(bytes, { format: input.format, trustTier: input.trustTier })
        }

        const rawText = bytes.toString('utf8')
        const trimmed = rawText.trimStart()
        const looksLikeMarkdown = input.format === 'corpus-intake'
          || uploaded.mediaType.includes('markdown')
          || (!trimmed.startsWith('{') && /^###\s+/mu.test(trimmed))

        if (looksLikeMarkdown) {
          const report = await evaluateCorpusIntake(rawText)
          return normalizeIntakeValidation(report)
        }

        let parsed
        try {
          parsed = JSON.parse(rawText)
        } catch (error) {
          return {
            valid: false,
            format: input.format ?? null,
            errors: [{
              path: '$',
              code: 'invalid_json',
              message: `Uploaded content is not valid JSON (${error instanceof Error ? error.message : String(error)}).`,
              hint: 'Upload valid UTF-8 JSON, a .zip/.minnexpack archive, or corpus intake markdown.',
            }],
            warnings: [],
          }
        }
        return validateStudyArtifact({ format: input.format, data: parsed, trustTier: input.trustTier })
      },
    }),

    defineWrite({
      id: 'study.packs.scaffold',
      title: 'Scaffold a starter Study pack or world',
      description: 'Generates a contract-validated minnex.study-corpus/1 or minnex.study-world/1 (optional multiSurface) starter template, returning structured JSON and a downloadable /api/v1/files/<id> ZIP bundle.',
      input: z.object({
        kind: z.enum(['corpus', 'world']).describe('Template kind: "corpus" or "world".'),
        id: text('Lowercase slug id for the work or world (e.g. "my-saga" or "eldoria").').max(64),
        title: text('Display title.').max(200),
        author: text('Author name (for corpus templates).').max(200).optional(),
        language: text('ISO-639/BCP-47 language code (default "eng").').max(16).optional(),
        worldId: text('Target world id for a corpus template (default "earth").').max(64).optional(),
        trustTier: z.enum(['official', 'publisher', 'local']).default('local').describe('Trust tier for default license block.'),
        multiSurface: z.boolean().optional().describe('For world templates: include a second interior surface and cross-surface portals.'),
        startYear: z.number().int().min(-300000).max(2500).optional().describe('Optional setting start year/tick.'),
        endYear: z.number().int().min(-300000).max(2500).optional().describe('Optional setting end year/tick.'),
      }),
      output: writeResult({
        format: z.string(),
        manifest: loose(),
        files: z.array(loose()),
        bundle: loose().optional(),
        validation: loose(),
      }),
      annotations: { idempotent: true },
      handler: async (input, ctx) => {
        if (!SLUG_ID_RE.test(input.id)) {
          throw new SurfaceError('invalid_input', 'id: Use lowercase letters, digits, dots, underscores, or hyphens (1-64 chars).', { field: 'id' })
        }
        const built = input.kind === 'world' ? buildWorldScaffold(input) : buildCorpusScaffold(input)
        const validation = validateStudyArtifact({
          format: built.format,
          data: built.manifest,
          trustTier: input.trustTier,
        })
        if (!validation.valid) {
          throw new SurfaceError('internal', `Generated scaffold failed validation: ${validation.errors[0]?.message ?? 'unknown error'}`)
        }

        const fileSummaries = built.files.map((file) => ({
          path: file.path,
          mediaType: file.mediaType,
          bytes: file.content.length,
          sha256: createHash('sha256').update(file.content).digest('hex'),
        }))

        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would scaffold a valid ${built.format} template for "${input.title}" (${fileSummaries.length} files).`,
            format: built.format,
            manifest: built.manifest,
            files: fileSummaries,
            validation,
          }
        }

        return api().idempotent('study.packs.scaffold', input.idempotencyKey, async () => {
          const zipBytes = buildZipArchive(built.files.map((file) => ({ name: file.path, data: file.content })))
          const bundle = ctx.file(zipBytes, 'application/zip')
          return {
            changeId: `scaffold-${input.kind}-${input.id}`,
            summary: `Scaffolded a valid ${built.format} template for "${input.title}" (${fileSummaries.length} files) at ${bundle.url}.`,
            format: built.format,
            manifest: built.manifest,
            files: fileSummaries,
            bundle,
            validation,
          }
        })
      },
    }),

    defineWrite({
      id: 'study.packs.extract',
      title: 'Extract people and places from a local book',
      description: 'Starts, checks, or cancels local LLM name extraction on an installed private local book pack via Study\'s local extraction endpoint. Supports dryRun preview and idempotencyKey.',
      input: z.object({
        packId: id.describe('Local pack id from study.packs.import or study.corpora.list.'),
        mode: z.enum(['start', 'status', 'cancel']).default('start').describe('start: trigger extraction; status: inspect job; cancel: stop or pause extraction.'),
        model: text('Optional local LLM model id override.').max(120).optional(),
        backendId: text('Optional local LLM backend id from /api/local-packs/llm-backends.').max(120).optional(),
        resume: z.boolean().optional().describe('Resume a paused extraction job when mode is start.'),
        pause: z.boolean().optional().describe('Pause instead of cancelling when mode is cancel.'),
      }),
      output: writeResult({
        packId: z.string(),
        status: z.string(),
        job: loose().optional(),
        namesCounts: loose().optional(),
      }),
      handler: async (input) => {
        const listed = await get('/api/local-packs')
        const pack = (listed?.packs ?? []).find((item) => item.id === input.packId)
        if (!pack) {
          throw new SurfaceError('not_found', `Local pack "${input.packId}" was not found.`, {
            field: 'packId',
            hint: 'Import a local book with study.packs.import first, or list catalogs with study.catalogs.list.',
          })
        }

        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would ${input.mode === 'status' ? 'check' : input.mode === 'cancel' ? 'cancel' : 'start'} local name extraction for "${pack.title}" (${pack.id}).`,
            packId: pack.id,
            status: pack.hasNames ? 'has-names' : 'ready',
            namesCounts: pack.names ?? null,
          }
        }

        const route = `/api/local-packs/${segment(pack.id, 'packId')}/extract`
        if (input.mode === 'status') {
          try {
            const response = await get(route)
            const job = response?.job ?? response
            return {
              changeId: null,
              summary: `Extraction status for "${pack.title}" is ${job?.status ?? (pack.hasNames ? 'completed' : 'idle')}.`,
              packId: pack.id,
              status: job?.status ?? (pack.hasNames ? 'completed' : 'idle'),
              job,
              namesCounts: job?.namesCounts ?? pack.names ?? null,
            }
          } catch (error) {
            if (error instanceof SurfaceError && error.code === 'not_found') {
              return {
                changeId: null,
                summary: `Local extraction endpoint is not enabled on this server build; "${pack.title}" currently ${pack.hasNames ? 'has extracted names' : 'has no extracted names'}.`,
                packId: pack.id,
                status: pack.hasNames ? 'has-names' : 'unavailable',
                namesCounts: pack.names ?? null,
              }
            }
            throw error
          }
        }

        if (input.mode === 'cancel') {
          return api().idempotent('study.packs.extract', input.idempotencyKey, async () => {
            try {
              const response = await api().post(`${route}/cancel`, input.pause === true ? { pause: true } : {})
              const job = response?.job ?? response
              return {
                changeId: `extract-cancel-${pack.id}`,
                summary: `${input.pause ? 'Paused' : 'Cancelled'} local name extraction for "${pack.title}" (${pack.id}).`,
                packId: pack.id,
                status: job?.status ?? (input.pause ? 'paused' : 'cancelled'),
                job,
                namesCounts: job?.namesCounts ?? pack.names ?? null,
              }
            } catch (error) {
              if (error instanceof SurfaceError && error.code === 'not_found') {
                throw new SurfaceError('unavailable', 'Local LLM name extraction is not available on this server yet.', {
                  hint: 'Ensure local extraction support and a local LLM provider (Minnex Node, Ollama, or LM Studio) are installed.',
                })
              }
              throw error
            }
          })
        }

        return api().idempotent('study.packs.extract', input.idempotencyKey, async () => {
          try {
            const payload = {}
            if (input.model !== undefined) payload.model = input.model
            if (input.backendId !== undefined) payload.backendId = input.backendId
            if (input.resume !== undefined) payload.resume = input.resume
            const response = await api().post(route, payload)
            const job = response?.job ?? response
            return {
              changeId: job?.jobId ?? job?.id ?? `extract-${pack.id}`,
              summary: `Started local name extraction for "${pack.title}" (${pack.id}).`,
              packId: pack.id,
              status: job?.status ?? 'running',
              job,
              namesCounts: job?.namesCounts ?? pack.names ?? null,
            }
          } catch (error) {
            if (error instanceof SurfaceError && error.code === 'not_found') {
              throw new SurfaceError('unavailable', 'Local LLM name extraction is not available on this server yet.', {
                hint: 'Ensure local extraction support and a local LLM provider (Minnex Node, Ollama, or LM Studio) are installed.',
              })
            }
            throw error
          }
        })
      },
    }),
  ]
}
