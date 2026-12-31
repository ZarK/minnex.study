// Note authoring, study list management, publisher catalog feeds, resource removal/tier
// switching, and bytes-only local book/pack import capabilities.

import { z } from 'zod'
import { SurfaceError, defineRead, defineWrite, writeResult } from '@tjalve/minnex-surfaces'

import { hasNoControlChars, id, loose, page, pageInput, paged, segment, text } from './helpers.mjs'

const safeLine = (description, max = 300) =>
  z.string().max(max).refine(hasNoControlChars, 'Control characters are not allowed.').describe(description)

export function libraryAndOrganizeCapabilities({ api, get }) {
  return [
    // --- organize: notes ---
    defineWrite({
      id: 'study.notes.create',
      title: 'Create a note',
      description: 'Creates a new private note with title, markdown body, optional collectionId, tags, and pinned state. Provide a non-empty title or markdown body. Supports dryRun and idempotencyKey.',
      input: z.object({
        title: safeLine('Note title (up to 300 chars).', 300).default(''),
        markdown: z.string().max(200_000).default('').describe('Markdown content of the note.'),
        collectionId: id.nullable().optional().describe('Optional note collection id.'),
        tags: z.array(text('Tag label.').max(200)).max(100).optional(),
        pinned: z.boolean().optional(),
      }),
      output: writeResult({
        id: z.string().optional(),
        note: loose().optional(),
        noteUrl: z.string().optional(),
      }),
      handler: async (input) => {
        if (!input.title.trim() && !input.markdown.trim()) {
          throw new SurfaceError('invalid_input', 'Provide a non-empty title or markdown body to create a note.', {
            field: 'title',
          })
        }
        const label = input.title.trim() || 'Untitled note'
        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would create note "${label}".`,
          }
        }
        return api().idempotent('study.notes.create', input.idempotencyKey, async () => {
          const note = await api().post('/api/library/notebook/notes', {
            title: input.title,
            markdown: input.markdown,
            ...(input.collectionId !== undefined ? { collectionId: input.collectionId } : {}),
            ...(input.tags !== undefined ? { tags: input.tags } : {}),
            ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
          })
          return {
            changeId: note.id,
            summary: `Created note "${note.title || label}".`,
            id: note.id,
            note,
            noteUrl: api().viewUrl('note', null, note.id),
          }
        })
      },
    }),

    defineWrite({
      id: 'study.notes.update',
      title: 'Update a note',
      description: 'Updates an existing private note\'s title, markdown body, collectionId, tags, or pinned state (with optional baseUpdatedAt conflict guard). Supports dryRun and idempotencyKey.',
      input: z.object({
        id,
        title: safeLine('Updated note title.', 300).optional(),
        markdown: z.string().max(200_000).optional().describe('Updated markdown content.'),
        collectionId: id.nullable().optional(),
        tags: z.array(text('Tag label.').max(200)).max(100).optional(),
        pinned: z.boolean().optional(),
        baseUpdatedAt: text('Previous updatedAt timestamp for optimistic concurrency.').optional(),
      }),
      output: writeResult({
        id: z.string(),
        note: loose().optional(),
        noteUrl: z.string().optional(),
      }),
      handler: async (input) => {
        const patch = {}
        if (input.title !== undefined) patch.title = input.title
        if (input.markdown !== undefined) patch.markdown = input.markdown
        if (input.collectionId !== undefined) patch.collectionId = input.collectionId
        if (input.tags !== undefined) patch.tags = input.tags
        if (input.pinned !== undefined) patch.pinned = input.pinned
        if (input.baseUpdatedAt !== undefined) patch.baseUpdatedAt = input.baseUpdatedAt
        if (Object.keys(patch).length === 0) {
          throw new SurfaceError('invalid_input', 'Provide at least one field to update (title, markdown, collectionId, tags, or pinned).', {
            field: 'title',
          })
        }
        const existing = await get(`/api/library/notebook/notes/${segment(input.id, 'id')}`)
        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would update note "${existing.title || existing.id}".`,
            id: existing.id,
            note: existing,
          }
        }
        return api().idempotent('study.notes.update', input.idempotencyKey, async () => {
          const updated = await api().put(`/api/library/notebook/notes/${segment(input.id, 'id')}`, patch)
          return {
            changeId: updated.id,
            summary: `Updated note "${updated.title || updated.id}".`,
            id: updated.id,
            note: updated,
            noteUrl: api().viewUrl('note', null, updated.id),
          }
        })
      },
    }),

    defineWrite({
      id: 'study.notes.archive',
      title: 'Archive or restore a note',
      description: 'Archives or restores a private note without deleting it. Set archived to false to unarchive. Supports dryRun and idempotencyKey.',
      input: z.object({
        id,
        archived: z.boolean().default(true).describe('true to archive; false to restore.'),
      }),
      output: writeResult({
        id: z.string(),
        archived: z.boolean(),
        note: loose().optional(),
      }),
      annotations: { idempotent: true },
      handler: async (input) => {
        const existing = await get(`/api/library/notebook/notes/${segment(input.id, 'id')}`)
        const verb = input.archived ? 'archive' : 'restore'
        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would ${verb} note "${existing.title || existing.id}".`,
            id: existing.id,
            archived: input.archived,
            note: existing,
          }
        }
        return api().idempotent('study.notes.archive', input.idempotencyKey, async () => {
          const updated = await api().put(`/api/library/notebook/notes/${segment(input.id, 'id')}`, { archived: input.archived })
          return {
            changeId: updated.id,
            summary: `${input.archived ? 'Archived' : 'Restored'} note "${updated.title || updated.id}".`,
            id: updated.id,
            archived: updated.archived === true,
            note: updated,
          }
        })
      },
    }),

    // --- organize: study lists ---
    defineWrite({
      id: 'study.lists.update',
      title: 'Update a study list',
      description: 'Updates a saved study list\'s title, note, or active ordering. Supports dryRun and idempotencyKey.',
      input: z.object({
        id,
        title: text('Updated list title.').max(200).optional(),
        note: z.string().max(10_000).nullable().optional().describe('List note text, or null to clear.'),
        ordering: z.enum(['input', 'canonical', 'chronological']).optional(),
      }),
      output: writeResult({
        id: z.string(),
        list: loose().optional(),
      }),
      handler: async (input) => {
        const patch = {}
        if (input.title !== undefined) patch.title = input.title
        if (input.note !== undefined) patch.note = input.note
        if (input.ordering !== undefined) patch.ordering = input.ordering
        if (Object.keys(patch).length === 0) {
          throw new SurfaceError('invalid_input', 'Provide at least one field to update (title, note, or ordering).', {
            field: 'title',
          })
        }
        const existing = await get(`/api/library/lists/${segment(input.id, 'id')}`)
        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would update study list "${existing.title || existing.id}".`,
            id: existing.id,
            list: existing,
          }
        }
        return api().idempotent('study.lists.update', input.idempotencyKey, async () => {
          const updated = await api().put(`/api/library/lists/${segment(input.id, 'id')}`, patch)
          return {
            changeId: updated.id,
            summary: `Updated study list "${updated.title || updated.id}".`,
            id: updated.id,
            list: updated,
          }
        })
      },
    }),

    defineWrite({
      id: 'study.lists.archive',
      title: 'Archive or restore a study list',
      description: 'Archives or restores a saved study list without deleting it. Set archived to false to restore. Supports dryRun and idempotencyKey.',
      input: z.object({
        id,
        archived: z.boolean().default(true).describe('true to archive; false to restore.'),
      }),
      output: writeResult({
        id: z.string(),
        archived: z.boolean(),
        list: loose().optional(),
      }),
      annotations: { idempotent: true },
      handler: async (input) => {
        const existing = await get(`/api/library/lists/${segment(input.id, 'id')}`)
        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would ${input.archived ? 'archive' : 'restore'} study list "${existing.title || existing.id}".`,
            id: existing.id,
            archived: input.archived,
            list: existing,
          }
        }
        return api().idempotent('study.lists.archive', input.idempotencyKey, async () => {
          const updated = await api().put(`/api/library/lists/${segment(input.id, 'id')}`, { archived: input.archived })
          return {
            changeId: updated.id,
            summary: `${input.archived ? 'Archived' : 'Restored'} study list "${updated.title || updated.id}".`,
            id: updated.id,
            archived: updated.archived === true,
            list: updated,
          }
        })
      },
    }),

    // --- read: catalogs ---
    defineRead({
      id: 'study.catalogs.list',
      title: 'List catalog feeds and local pack count',
      description: 'Lists the built-in official catalog, subscribed third-party HTTPS publisher catalog feeds, and the count of private local packs on this device.',
      input: z.object({ ...pageInput(30) }),
      output: page().extend({ localPackCount: z.number().int() }),
      handler: async (input) => {
        const [catalogs, localPacks] = await Promise.all([
          get('/api/catalogs'),
          get('/api/local-packs'),
        ])
        const sources = Array.isArray(catalogs?.sources) ? catalogs.sources : []
        const packs = Array.isArray(localPacks?.packs) ? localPacks.packs : []
        return paged(sources, input, { localPackCount: packs.length })
      },
    }),

    // --- library: catalogs & resources ---
    defineWrite({
      id: 'study.catalogs.add',
      title: 'Subscribe to a publisher catalog feed',
      description: 'Subscribes to a third-party HTTPS minnex.catalog/1 publisher catalog feed after checking HTTPS, public IP resolution, SHA-256 asset pins, and licenses. Supports dryRun and idempotencyKey.',
      input: z.object({
        url: text('HTTPS URL of the minnex.catalog/1 feed.').max(2000),
      }),
      output: writeResult({
        source: loose().optional(),
        sources: z.array(loose()).optional(),
      }),
      handler: async (input) => {
        let parsed
        try {
          parsed = new URL(input.url.trim())
        } catch {
          throw new SurfaceError('invalid_input', 'url: Enter a valid HTTPS catalog feed URL.', { field: 'url' })
        }
        if (parsed.protocol !== 'https:') {
          throw new SurfaceError('invalid_input', 'url: Catalog feeds must use https://.', { field: 'url' })
        }
        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would validate and subscribe to publisher catalog feed ${parsed.href}.`,
          }
        }
        return api().idempotent('study.catalogs.add', input.idempotencyKey, async () => {
          const result = await api().post('/api/catalogs', { url: parsed.href })
          return {
            changeId: result.source?.id ?? parsed.href,
            summary: `Subscribed to publisher catalog "${result.source?.title ?? parsed.hostname}".`,
            source: result.source,
            sources: result.sources,
          }
        })
      },
    }),

    defineWrite({
      id: 'study.catalogs.remove',
      title: 'Remove a publisher catalog feed',
      description: 'Unsubscribes from a third-party publisher catalog feed by id (the built-in official catalog cannot be removed). Supports dryRun and idempotencyKey.',
      input: z.object({
        id: id.describe('Publisher catalog feed id from study.catalogs.list.'),
      }),
      output: writeResult({
        id: z.string(),
        removed: z.boolean(),
      }),
      annotations: { destructive: true },
      handler: async (input) => {
        if (input.id === 'official') {
          throw new SurfaceError('invalid_input', 'The built-in official catalog cannot be removed.', { field: 'id' })
        }
        const { sources = [] } = await get('/api/catalogs')
        const found = sources.find((source) => source.id === input.id)
        if (!found) {
          throw new SurfaceError('not_found', `Catalog feed "${input.id}" was not found.`, {
            field: 'id',
            hint: 'Call study.catalogs.list to see subscribed publisher feeds.',
          })
        }
        if (input.dryRun) {
          return {
            changeId: null,
            summary: `Would remove publisher catalog "${found.title}" (${found.id}).`,
            id: found.id,
            removed: false,
          }
        }
        return api().idempotent('study.catalogs.remove', input.idempotencyKey, async () => {
          await api().del(`/api/catalogs/${segment(input.id, 'id')}`)
          return {
            changeId: found.id,
            summary: `Removed publisher catalog "${found.title}" (${found.id}).`,
            id: found.id,
            removed: true,
          }
        })
      },
    }),

    defineWrite({
      id: 'study.resources.remove',
      title: 'Remove an installed resource',
      description: 'Removes an installed catalog resource or private local pack from this device. Use dryRun to inspect dependent capabilities before removing. Supports idempotencyKey.',
      input: z.object({
        id,
        confirmDependencies: z.boolean().default(true).describe('Confirm removal when capabilities depend on this resource (default true).'),
      }),
      output: writeResult({
        id: z.string(),
        removed: z.boolean().optional(),
        dependencies: z.array(z.string()).optional(),
        resource: loose().optional(),
        state: loose().optional(),
      }),
      annotations: { destructive: true },
      handler: async (input) => {
        const current = await get(`/api/resources/${segment(input.id, 'id')}`)
        const dependencies = Array.isArray(current.resource?.dependentCapabilities) ? current.resource.dependentCapabilities : []
        if (input.dryRun) {
          const installed = current.state?.status === 'installed' || current.state?.activeVersion !== null
          return {
            changeId: null,
            summary: installed
              ? `Would remove "${current.resource?.title ?? input.id}" from this device.`
              : `"${current.resource?.title ?? input.id}" is not installed; removing would change nothing.`,
            id: input.id,
            removed: false,
            dependencies,
            resource: current.resource,
            state: current.state,
          }
        }
        return api().idempotent('study.resources.remove', input.idempotencyKey, async () => {
          const result = await api().post(`/api/resources/${segment(input.id, 'id')}/remove`, {
            confirmDependencies: input.confirmDependencies !== false,
          })
          return {
            changeId: input.id,
            summary: `Removed "${current.resource?.title ?? input.id}" from this device.`,
            id: input.id,
            removed: true,
            dependencies,
            resource: current.resource,
            state: result?.state ?? result,
          }
        })
      },
    }),

    defineWrite({
      id: 'study.resources.tier',
      title: 'Switch a tiered resource quality',
      description: 'Switches a tiered resource group (such as terrain-relief or ohm-offline) to target tier (low, default, or high), removing any other installed sibling tier and optionally starting install of the chosen tier.',
      input: z.object({
        tierGroup: id.describe('Tier group id (e.g. "terrain-relief" or "ohm-offline") or any resource id in that group.'),
        tier: z.enum(['low', 'default', 'high']).describe('Target quality/size tier.'),
        install: z.boolean().default(true).describe('Start installing the target tier when Study is running.'),
      }),
      output: writeResult({
        tierGroup: z.string(),
        targetId: z.string(),
        removedIds: z.array(z.string()),
        state: loose().optional(),
      }),
      annotations: { idempotent: true },
      handler: async (input) => {
        const { resources = [] } = await get('/api/resources')
        let resolvedGroup = input.tierGroup
        const byResourceId = resources.find(({ resource }) => resource.id === input.tierGroup)
        if (byResourceId?.resource?.tierGroup) {
          resolvedGroup = byResourceId.resource.tierGroup
        }
        const members = resources.filter(({ resource }) => resource.tierGroup === resolvedGroup)
        if (members.length === 0) {
          throw new SurfaceError('not_found', `No tiered resource group "${input.tierGroup}" was found.`, {
            field: 'tierGroup',
            hint: 'Call study.corpora.list to inspect resources and their tierGroup ids.',
          })
        }
        const target = members.find(({ resource }) => resource.tier === input.tier)
        if (!target) {
          const available = members.map(({ resource }) => resource.tier).filter(Boolean).join(', ')
          throw new SurfaceError('not_found', `Tier "${input.tier}" is not available in group "${resolvedGroup}".`, {
            field: 'tier',
            hint: `Available tiers for ${resolvedGroup}: ${available || 'none'}.`,
          })
        }
        const installedSiblings = members.filter(
          ({ resource, state }) => resource.id !== target.resource.id && (state.status === 'installed' || state.activeVersion !== null),
        )
        const targetInstalled = target.state.status === 'installed' || target.state.activeVersion !== null

        if (input.dryRun) {
          const actions = []
          if (installedSiblings.length > 0) actions.push(`remove ${installedSiblings.map(({ resource }) => resource.id).join(', ')}`)
          if (input.install && !targetInstalled) actions.push(`install ${target.resource.id}`)
          return {
            changeId: null,
            summary: actions.length > 0
              ? `Would switch ${resolvedGroup} to "${input.tier}": ${actions.join(' and ')}.`
              : `${target.resource.title} (${input.tier}) is already active; nothing would change.`,
            tierGroup: resolvedGroup,
            targetId: target.resource.id,
            removedIds: installedSiblings.map(({ resource }) => resource.id),
            state: target.state,
          }
        }

        if (input.install && !targetInstalled && !api().installAllowed()) {
          throw new SurfaceError('unavailable', 'A resource is installed by the running Study app, which keeps the download going.', {
            hint: 'Start Study with minnex-study open, or pass install: false to only remove other tiers.',
          })
        }

        return api().idempotent('study.resources.tier', input.idempotencyKey, async () => {
          const removedIds = []
          for (const sibling of installedSiblings) {
            await api().post(`/api/resources/${segment(sibling.resource.id, 'id')}/remove`, { confirmDependencies: true })
            removedIds.push(sibling.resource.id)
          }
          let finalState = target.state
          if (input.install && !targetInstalled) {
            finalState = await api().post(`/api/resources/${segment(target.resource.id, 'id')}/acquire`, {})
          }
          return {
            changeId: `${resolvedGroup}:${target.resource.id}`,
            summary: `Switched ${resolvedGroup} to "${input.tier}" (${target.resource.title}).`,
            tierGroup: resolvedGroup,
            targetId: target.resource.id,
            removedIds,
            state: finalState,
          }
        })
      },
    }),

    // --- library: bytes-only local pack/book import ---
    defineWrite({
      id: 'study.packs.import',
      title: 'Import an uploaded book or pack',
      description: 'Imports an uploaded local book (EPUB, Markdown, TXT, HTML, TEI XML, USFM) or .minnexpack archive via uploadId from POST /api/v1/uploads into private local packs. Never accepts host paths. Supports dryRun and idempotencyKey.',
      input: z.object({
        uploadId: id.describe('Upload id returned by POST /api/v1/uploads.'),
        filename: text('Original filename with extension, e.g. "chronicle.md" or "book.epub".').max(260),
        title: text('Optional title override.').max(200).optional(),
        author: text('Optional author override.').max(200).optional(),
        language: text('Optional ISO-639/BCP-47 language code (e.g. "eng", "nob").').max(16).optional(),
        worldId: text('Optional world id (default "earth").').max(64).optional(),
        category: text('Optional library category id.').max(64).optional(),
        summary: text('Optional short description.').max(500).optional(),
        startYear: z.number().int().min(-300000).max(2500).optional(),
        endYear: z.number().int().min(-300000).max(2500).optional(),
      }),
      output: writeResult({
        packId: z.string().optional(),
        corpusId: z.string().optional(),
        editionId: z.string().optional(),
        firstAddress: z.string().optional(),
        preview: loose().optional(),
        pack: loose().optional(),
      }),
      handler: async (input, ctx) => {
        const metadata = {}
        if (input.title !== undefined) metadata.title = input.title
        if (input.author !== undefined) metadata.author = input.author
        if (input.language !== undefined) metadata.language = input.language
        if (input.worldId !== undefined) metadata.worldId = input.worldId
        if (input.category !== undefined) metadata.category = input.category
        if (input.summary !== undefined) metadata.summary = input.summary
        if (input.startYear !== undefined) {
          metadata.setting = {
            startYear: input.startYear,
            endYear: input.endYear ?? input.startYear,
          }
        }

        if (input.dryRun) {
          const uploaded = ctx.upload(input.uploadId)
          const contentBase64 = Buffer.from(uploaded.data).toString('base64')
          const { preview } = await api().post('/api/local-packs/preview', {
            filename: input.filename,
            contentBase64,
            metadata,
          })
          return {
            changeId: null,
            summary: `Would import "${preview.title}" (${preview.totals.chapters} chapters, ${preview.totals.units} units) as ${preview.suggestedId}.`,
            packId: preview.suggestedId,
            preview,
          }
        }

        return api().idempotent('study.packs.import', input.idempotencyKey, async () => {
          const uploaded = ctx.upload(input.uploadId)
          const contentBase64 = Buffer.from(uploaded.data).toString('base64')
          const imported = await api().post('/api/local-packs/import', {
            filename: input.filename,
            contentBase64,
            metadata,
          })
          const packId = imported.pack?.id ?? imported.corpusId
          return {
            changeId: packId,
            summary: `Imported "${imported.pack?.title ?? input.filename}" as local pack ${packId}.`,
            packId,
            corpusId: imported.corpusId,
            editionId: imported.editionId,
            firstAddress: imported.firstAddress,
            pack: imported.pack,
          }
        })
      },
    }),
  ]
}
