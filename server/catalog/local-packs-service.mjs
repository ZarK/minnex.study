// LocalPacksService: atomic preview, import, listing, and removal of private local books
// and packs under <studyHome>/local-packs/<packId>/.
//
// Every local pack carries `origin: "local"`, `license.spdx: "LicenseRef-User-Personal"`,
// `license.commercial: "restricted"`, and lives strictly inside the user's Study data folder
// (outside the shared downloadable pack store so it is never overwritten or publicly exported).

import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'

import { MANIFEST_FILE } from '@tjalve/minnex-packs'

import {
  STUDY_CHAPTERS_FORMAT,
  STUDY_CORPUS_FORMAT,
  parseStudyChapters,
  readStudyNamePack,
  validateStudyCorpusManifest,
} from '../corpus/local-corpus-adapter.mjs'
import { packManifest } from '../resource-packs.mjs'
import { RESOURCE_CATEGORIES } from '../resource-categories.mjs'
import { CatalogError, isSafePackFilePath } from './catalog-registry.mjs'
import { parseLocalBookUpload, slugifyIdentifier } from './local-book-importer.mjs'

const VALID_CATEGORIES = new Set(RESOURCE_CATEGORIES.map((category) => category.id))
const PACK_ID_RE = /^[a-z0-9][a-z0-9-]{1,62}$/u

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

const FORMAT_LABELS = Object.freeze({
  epub: 'EPUB local copy',
  md: 'Markdown local copy',
  txt: 'Plain text local copy',
  html: 'HTML local copy',
  xml: 'TEI XML local copy',
  usfm: 'USFM local copy',
  minnexpack: 'Local pack copy',
})

function formatEditionLabel(sourceFormat) {
  return FORMAT_LABELS[sourceFormat] ?? 'Local copy'
}

function chooseUniquePackId(requestedId, catalogRegistry) {
  const cleaned = slugifyIdentifier(requestedId, 'book')
  const base = cleaned.startsWith('local-') ? cleaned.slice(0, 56) : `local-${cleaned.slice(0, 50)}`
  if (!catalogRegistry.findResource(base)) return base
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base.slice(0, 56)}-${suffix}`
    if (!catalogRegistry.findResource(candidate)) return candidate
  }
  return `${base.slice(0, 48)}-${randomUUID().slice(0, 8)}`
}

export class LocalPacksService {
  constructor({
    localPacksDir,
    catalogRegistry,
    onPackActivated = null,
    onPackRemoved = null,
  }) {
    if (!localPacksDir) throw new Error('LocalPacksService requires localPacksDir.')
    if (!catalogRegistry) throw new Error('LocalPacksService requires catalogRegistry.')
    this.localPacksDir = localPacksDir
    this.catalogRegistry = catalogRegistry
    this.onPackActivated = onPackActivated
    this.onPackRemoved = onPackRemoved
  }

  list() {
    return this.catalogRegistry
      .allResources()
      .filter((resource) => resource.trustTier === 'local')
      .map((resource) => ({
        id: resource.id,
        title: resource.title,
        summary: resource.summary,
        worldId: resource.worldId ?? 'earth',
        category: resource.category,
        language: resource.language ?? 'eng',
        languageName: resource.languageName ?? 'English',
        version: resource.publishedVersion,
        bytes: resource.estimatedDownloadBytes ?? 0,
        scope: resource.scope,
        license: resource.license,
        hasNames: Boolean(resource.names),
        names: resource.names ?? null,
        corpusId: resource.corpusManifest?.workId ?? null,
        editionId: resource.corpusManifest?.editions?.[0]?.id ?? null,
        installedAt: resource.installedAt ?? null,
      }))
  }

  /** Preview an uploaded book file or prebuilt archive without writing anything to disk. */
  preview({ filename, bytes, metadata = {} }) {
    const parsed = parseLocalBookUpload({ filename, bytes, metadata })
    const suggestedId = chooseUniquePackId(metadata.id || parsed.suggestedId, this.catalogRegistry)
    return {
      kind: 'corpus',
      suggestedId,
      sourceFormat: parsed.sourceFormat,
      filename: parsed.filename,
      title: parsed.title,
      author: parsed.author,
      language: parsed.language,
      languageName: parsed.languageName,
      worldId: 'earth',
      category: VALID_CATEGORIES.has(parsed.category) ? parsed.category : 'other-books',
      summary: parsed.summary,
      setting: parsed.setting,
      chapters: parsed.chapters,
      totals: parsed.totals,
      hasNames: parsed.hasNames,
      namesCounts: parsed.namesCounts,
      warnings: parsed.warnings,
    }
  }

  /** Atomically imports a book file or .minnexpack archive into <studyHome>/local-packs/<id>/. */
  async importUpload({ filename, bytes, metadata = {} }) {
    const parsed = parseLocalBookUpload({ filename, bytes, metadata })
    const packId = chooseUniquePackId(metadata.id || parsed.suggestedId, this.catalogRegistry)
    if (!PACK_ID_RE.test(packId)) {
      throw new CatalogError('invalid-pack-id', `Invalid local pack id "${packId}".`)
    }

    const editionId = `${packId}-main`
    const editionFile = 'edition-main.json'
    const category = VALID_CATEGORIES.has(parsed.category) ? parsed.category : 'other-books'
    const authors = parsed.author ? [parsed.author] : []
    const nowIso = new Date().toISOString()
    const version = nowIso.slice(0, 10)

    const chapteredDocument = {
      format: STUDY_CHAPTERS_FORMAT,
      workId: packId,
      editionId,
      title: parsed.title,
      ...(parsed.author ? { author: parsed.author } : {}),
      language: parsed.language,
      ...(parsed.setting ? { setting: parsed.setting } : {}),
      dividers: parsed.dividers,
      books: parsed.books,
    }

    const corpusManifest = {
      format: STUDY_CORPUS_FORMAT,
      worldId: parsed.worldId,
      workId: packId,
      title: parsed.title,
      ...(parsed.author ? { author: parsed.author } : {}),
      authors,
      language: parsed.language,
      languageName: parsed.languageName,
      category,
      summary: parsed.summary,
      scope: `${parsed.totals.chapters} ${parsed.totals.chapters === 1 ? 'chapter' : 'chapters'}, ${parsed.totals.units.toLocaleString('en-US')} paragraphs`,
      ...(parsed.setting ? { setting: parsed.setting } : {}),
      attribution: parsed.author
        ? `${parsed.title} — ${parsed.author} (personal local copy imported from ${parsed.filename}).`
        : `${parsed.title} (personal local copy imported from ${parsed.filename}).`,
      editions: [
        {
          id: editionId,
          label: formatEditionLabel(parsed.sourceFormat),
          language: parsed.language,
          languageName: parsed.languageName,
          assetId: 'edition-main',
          file: editionFile,
          format: STUDY_CHAPTERS_FORMAT,
          spinePaths: parsed.books.map((book) => book.slug),
        },
      ],
      ...(parsed.namesBytes ? { namesAsset: 'names.json' } : {}),
    }

    const filesToWrite = [
      { name: 'corpus.json', role: 'corpus', content: Buffer.from(`${JSON.stringify(corpusManifest, null, 2)}\n`, 'utf8') },
      { name: editionFile, role: 'edition-main', content: Buffer.from(`${JSON.stringify(chapteredDocument, null, 2)}\n`, 'utf8') },
    ]
    if (parsed.namesBytes) {
      // Rewrite workId/editionId only if needed? Keep user's exact validated names.json bytes.
      filesToWrite.push({ name: 'names.json', role: 'names', content: Buffer.from(parsed.namesBytes) })
    }

    const resourceMeta = {
      id: packId,
      title: parsed.title,
      kind: 'corpus',
      trustTier: 'local',
      sourceName: 'Local library',
      sourceUrl: null,
      attribution: corpusManifest.attribution,
    }

    return this.#commitStagedLocalPack({
      packId,
      version,
      importedAt: nowIso,
      resourceMeta,
      filesToWrite,
      firstSlug: parsed.books[0]?.slug ?? 'c1',
      editionId,
    })
  }

  /** Imports a prebuilt local `minnex.study-corpus/1` pack folder from disk into <studyHome>/local-packs/. */
  async importFolder(folderPath, metadata = {}) {
    if (typeof folderPath !== 'string' || folderPath.trim().length === 0) {
      throw new CatalogError('invalid-folder', 'Provide a local pack folder path to import.')
    }
    const resolvedFolder = await realpath(resolve(folderPath.trim())).catch(() => {
      throw new CatalogError('not-found', 'The selected pack folder could not be found.', { status: 404 })
    })
    const folderStatus = await lstat(resolvedFolder)
    if (!folderStatus.isDirectory()) {
      throw new CatalogError('invalid-folder', 'The selected path is not a folder.')
    }
    const corpusPath = join(resolvedFolder, 'corpus.json')
    let manifest
    try {
      manifest = JSON.parse(await readFile(corpusPath, 'utf8'))
    } catch (error) {
      throw new CatalogError('invalid-pack', `The folder must contain a valid corpus.json (${error instanceof Error ? error.message : String(error)}).`)
    }
    const problems = validateStudyCorpusManifest(manifest)
    if (problems.length > 0) {
      throw new CatalogError('invalid-pack', `corpus.json is invalid: ${problems.join('; ')}.`)
    }

    const packId = chooseUniquePackId(metadata.id || manifest.workId || basename(resolvedFolder), this.catalogRegistry)
    const updatedEditions = []
    const filesToWrite = []
    let firstSlug = 'c1'

    for (let index = 0; index < manifest.editions.length; index += 1) {
      const edition = manifest.editions[index]
      if (!isSafePackFilePath(edition.file)) {
        throw new CatalogError('unsafe-path', `Edition file path "${edition.file}" is not valid.`)
      }
      const sourceFile = resolve(resolvedFolder, ...edition.file.split('/'))
      if (!sourceFile.startsWith(`${resolvedFolder}${sep}`)) {
        throw new CatalogError('unsafe-path', 'Edition file path escapes the pack folder.')
      }
      const bytes = await readFile(sourceFile)
      const parsed = parseStudyChapters(bytes, {
        workId: packId,
        editionId: edition.id,
        title: metadata.title || manifest.title,
        author: metadata.author ?? manifest.author ?? manifest.authors?.[0] ?? '',
        language: edition.language,
        setting: metadata.setting !== undefined ? metadata.setting : manifest.setting,
      })
      if (index === 0 && parsed.books[0]?.slug) firstSlug = parsed.books[0].slug
      const assetId = edition.assetId ?? `edition-${index + 1}`
      const targetFile = `${assetId}.json`
      updatedEditions.push({
        ...edition,
        id: index === 0 ? `${packId}-main` : `${packId}-${index + 1}`,
        assetId,
        file: targetFile,
        spinePaths: parsed.books.map((book) => book.slug),
      })
      filesToWrite.push({
        name: targetFile,
        role: assetId,
        content: Buffer.from(`${JSON.stringify({
          format: STUDY_CHAPTERS_FORMAT,
          workId: packId,
          editionId: updatedEditions[index].id,
          title: metadata.title || manifest.title,
          language: edition.language,
          ...(manifest.setting ? { setting: manifest.setting } : {}),
          dividers: [...parsed.dividers.entries()],
          books: parsed.books,
        }, null, 2)}\n`, 'utf8'),
      })
    }

    let namesAsset = null
    if (manifest.namesAsset) {
      if (!isSafePackFilePath(manifest.namesAsset)) {
        throw new CatalogError('unsafe-path', 'Invalid namesAsset path.')
      }
      const namesSource = resolve(resolvedFolder, ...manifest.namesAsset.split('/'))
      if (!namesSource.startsWith(`${resolvedFolder}${sep}`)) {
        throw new CatalogError('unsafe-path', 'namesAsset path escapes the pack folder.')
      }
      const namesBytes = await readFile(namesSource)
      readStudyNamePack(namesBytes)
      namesAsset = 'names.json'
      filesToWrite.push({ name: 'names.json', role: 'names', content: namesBytes })
    }

    const finalManifest = {
      ...manifest,
      format: STUDY_CORPUS_FORMAT,
      workId: packId,
      worldId: 'earth',
      title: metadata.title || manifest.title,
      ...(metadata.author !== undefined ? { author: metadata.author, authors: metadata.author ? [metadata.author] : [] } : {}),
      ...(metadata.category && VALID_CATEGORIES.has(metadata.category) ? { category: metadata.category } : {}),
      editions: updatedEditions,
      ...(namesAsset ? { namesAsset } : {}),
    }
    filesToWrite.unshift({
      name: 'corpus.json',
      role: 'corpus',
      content: Buffer.from(`${JSON.stringify(finalManifest, null, 2)}\n`, 'utf8'),
    })

    const nowIso = new Date().toISOString()
    return this.#commitStagedLocalPack({
      packId,
      version: nowIso.slice(0, 10),
      importedAt: nowIso,
      resourceMeta: {
        id: packId,
        title: finalManifest.title,
        kind: 'corpus',
        trustTier: 'local',
        sourceName: 'Local library',
        sourceUrl: null,
        attribution: finalManifest.attribution ?? `${finalManifest.title} (personal local copy).`,
      },
      filesToWrite,
      firstSlug,
      editionId: updatedEditions[0].id,
    })
  }

  async #commitStagedLocalPack({ packId, version, importedAt, resourceMeta, filesToWrite, firstSlug, editionId }) {
    await mkdir(this.localPacksDir, { recursive: true })
    const rootReal = await realpath(this.localPacksDir)
    const targetDir = resolve(rootReal, packId)
    if (!targetDir.startsWith(`${rootReal}${sep}`)) {
      throw new CatalogError('unsafe-path', 'Local pack target path escapes local-packs directory.')
    }
    const stagingDir = join(rootReal, `.staging-${packId}-${randomUUID()}`)
    await mkdir(stagingDir, { recursive: true })

    try {
      const manifestFiles = []
      for (const file of filesToWrite) {
        if (!isSafePackFilePath(file.name)) {
          throw new CatalogError('unsafe-path', `Unsafe file path "${file.name}".`)
        }
        const destination = resolve(stagingDir, ...file.name.split('/'))
        if (!destination.startsWith(`${stagingDir}${sep}`)) {
          throw new CatalogError('unsafe-path', `File path "${file.name}" escapes staging directory.`)
        }
        await writeFile(destination, file.content)
        manifestFiles.push({
          name: file.name,
          role: file.role,
          bytes: file.content.length,
          sha256: sha256Buffer(file.content),
        })
      }

      const packDoc = {
        ...packManifest(resourceMeta, version, manifestFiles),
        importedAt,
      }
      await writeFile(join(stagingDir, MANIFEST_FILE), `${JSON.stringify(packDoc, null, 2)}\n`, 'utf8')
      await rename(stagingDir, targetDir)
    } catch (error) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }

    await this.catalogRegistry.refreshLocalPacks({ syncCorpora: true })
    const resource = this.catalogRegistry.findResource(packId)
    if (!resource) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => undefined)
      await this.catalogRegistry.refreshLocalPacks({ syncCorpora: true })
      throw new CatalogError('import-failed', 'The imported local pack could not be verified after writing.', { status: 500 })
    }

    if (typeof this.onPackActivated === 'function') {
      await this.onPackActivated(resource)
    }

    return {
      pack: this.list().find((item) => item.id === packId),
      resource,
      corpusId: packId,
      workId: packId,
      editionId,
      firstAddress: `${packId}:prose:${packId}/${firstSlug}`,
    }
  }

  async remove(packId) {
    if (typeof packId !== 'string' || !PACK_ID_RE.test(packId)) {
      throw new CatalogError('invalid-pack-id', 'Invalid local pack identifier.')
    }
    const resource = this.catalogRegistry.findResource(packId)
    if (!resource || resource.trustTier !== 'local') {
      throw new CatalogError('not-found', `Local pack "${packId}" was not found.`, { status: 404 })
    }
    const rootReal = await realpath(this.localPacksDir)
    const targetDir = resolve(rootReal, packId)
    if (!targetDir.startsWith(`${rootReal}${sep}`)) {
      throw new CatalogError('unsafe-path', 'Local pack path escapes local-packs directory.')
    }
    const status = await lstat(targetDir).catch((error) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (status) {
      if (status.isSymbolicLink() || !status.isDirectory()) {
        throw new CatalogError('unsafe-path', 'Local pack target is not a managed directory.')
      }
      const resolvedTarget = await realpath(targetDir)
      if (!resolvedTarget.startsWith(`${rootReal}${sep}`)) {
        throw new CatalogError('unsafe-path', 'Local pack target escapes local-packs directory.')
      }
      await rm(resolvedTarget, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
    }

    await this.catalogRegistry.refreshLocalPacks({ syncCorpora: true })
    if (typeof this.onPackRemoved === 'function') {
      await this.onPackRemoved(resource)
    }
    return { removed: true, id: packId }
  }
}
