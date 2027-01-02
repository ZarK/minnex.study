#!/usr/bin/env node
/**
 * Deterministically merges per-architecture electron-updater YAML manifests
 * (`latest.yml`, `latest-mac.yml`, `beta.yml`, `beta-mac.yml`, `rc.yml`, `rc-mac.yml`)
 * emitted by multi-architecture Stage 1 desktop builds.
 *
 * - Validates matching `version` across all input manifests (and optional `--version`).
 * - Rejects path traversal in `url`, missing `sha512`, or conflicting `sha512`/`size`/`blockMapSize`
 *   for the same artifact filename.
 * - Sorts `files:` entries deterministically and selects `.zip` over `.dmg` for top-level `path:`
 *   when `.zip` entries exist (required by `MacUpdater` / `Squirrel.Mac`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const UPDATER_YAML_FILENAME_RE = /^(latest|beta|rc)(-mac)?\.yml$/

export function isMergeableUpdaterYamlFilename(filename) {
  return typeof filename === 'string' && UPDATER_YAML_FILENAME_RE.test(filename)
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim()
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'")
  }
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function assertCleanSingleLine(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Updater YAML ${label} is required.`)
  }
  if (/[\r\n\x00-\x1f\x7f]/u.test(value)) {
    throw new Error(`Updater YAML ${label} must not contain control characters.`)
  }
  return value.trim()
}

function assertSafeArtifactFilename(url) {
  const clean = assertCleanSingleLine(url, 'file url')
  if (
    clean !== path.posix.basename(clean)
    || clean !== path.win32.basename(clean)
    || clean.includes('/')
    || clean.includes('\\')
    || clean.includes('..')
    || clean === '.'
  ) {
    throw new Error(`Update file names a path outside the release: ${clean}`)
  }
  return clean
}

function parseNonNegativeSafeInt(raw, label) {
  const clean = unquoteYamlScalar(raw)
  if (!/^\d+$/u.test(clean)) {
    throw new Error(`Updater YAML ${label} must be a non-negative integer, got '${clean}'.`)
  }
  const value = Number(clean)
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Updater YAML ${label} exceeds safe integer range: '${clean}'.`)
  }
  return value
}

export function parseUpdaterYaml(text) {
  if (typeof text !== 'string') {
    throw new Error('Updater YAML content must be a string.')
  }
  let version
  let releaseDate
  const files = []
  let current
  let inFiles = false

  const flush = () => {
    if (!current) return
    if (!current.sha512) {
      throw new Error(`Updater YAML file entry '${current.url}' is missing sha512.`)
    }
    files.push({
      url: current.url,
      sha512: current.sha512,
      ...(current.size !== undefined ? { size: current.size } : {}),
      ...(current.blockMapSize !== undefined ? { blockMapSize: current.blockMapSize } : {}),
    })
    current = undefined
  }

  for (const line of text.split(/\r?\n/u)) {
    if (!line.trim() || /^\s*#/u.test(line)) continue
    if (/^\S/u.test(line)) {
      flush()
      inFiles = /^files:\s*$/u.test(line)
      const versionMatch = /^version:\s*(.+)$/u.exec(line)
      if (versionMatch) {
        version = assertCleanSingleLine(unquoteYamlScalar(versionMatch[1]), 'version')
        continue
      }
      const dateMatch = /^releaseDate:\s*(.+)$/u.exec(line)
      if (dateMatch) {
        releaseDate = assertCleanSingleLine(unquoteYamlScalar(dateMatch[1]), 'releaseDate')
      }
      continue
    }

    if (!inFiles) continue

    const entryMatch = /^\s*-\s+url:\s*(.+)$/u.exec(line)
    if (entryMatch) {
      flush()
      current = { url: assertSafeArtifactFilename(unquoteYamlScalar(entryMatch[1])) }
      continue
    }
    const shaMatch = /^\s+sha512:\s*(.+)$/u.exec(line)
    if (shaMatch && current) {
      current.sha512 = assertCleanSingleLine(unquoteYamlScalar(shaMatch[1]), `sha512 for ${current.url}`)
      continue
    }
    const sizeMatch = /^\s+size:\s*(.+)$/u.exec(line)
    if (sizeMatch && current) {
      current.size = parseNonNegativeSafeInt(sizeMatch[1], `size for ${current.url}`)
      continue
    }
    const blockMapSizeMatch = /^\s+blockMapSize:\s*(.+)$/u.exec(line)
    if (blockMapSizeMatch && current) {
      current.blockMapSize = parseNonNegativeSafeInt(blockMapSizeMatch[1], `blockMapSize for ${current.url}`)
    }
  }
  flush()

  if (!version) {
    throw new Error('The update file has no version.')
  }
  if (files.length === 0) {
    throw new Error('The update file lists no files.')
  }
  return {
    version,
    files,
    ...(releaseDate !== undefined ? { releaseDate } : {}),
  }
}

function selectDeterministicReleaseDate(dates) {
  if (dates.length === 0) return undefined
  return [...dates].sort((a, b) => {
    const msA = Date.parse(a)
    const msB = Date.parse(b)
    if (!Number.isNaN(msA) && !Number.isNaN(msB) && msA !== msB) {
      return msA - msB
    }
    return a < b ? -1 : a > b ? 1 : 0
  }).at(-1)
}

export function mergeUpdaterYamls(texts, { expectedVersion } = {}) {
  if (!Array.isArray(texts) || texts.length === 0) {
    throw new Error('At least one update file is required to merge.')
  }
  let version = expectedVersion !== undefined
    ? assertCleanSingleLine(expectedVersion, 'expectedVersion')
    : undefined
  const merged = new Map()
  const releaseDates = []

  for (const text of texts) {
    const parsed = parseUpdaterYaml(text)
    if (version !== undefined && parsed.version !== version) {
      throw new Error(`Update files disagree on version: ${version} and ${parsed.version}.`)
    }
    version = parsed.version
    if (parsed.releaseDate) {
      releaseDates.push(parsed.releaseDate)
    }
    for (const file of parsed.files) {
      const existing = merged.get(file.url)
      if (existing) {
        if (existing.sha512 !== file.sha512) {
          throw new Error(`Conflicting sha512 digests for ${file.url} in update files.`)
        }
        if (existing.size !== undefined && file.size !== undefined && existing.size !== file.size) {
          throw new Error(`Conflicting size values for ${file.url} in update files.`)
        }
        if (
          existing.blockMapSize !== undefined
          && file.blockMapSize !== undefined
          && existing.blockMapSize !== file.blockMapSize
        ) {
          throw new Error(`Conflicting blockMapSize values for ${file.url} in update files.`)
        }
        merged.set(file.url, {
          url: file.url,
          sha512: file.sha512,
          ...(existing.size !== undefined || file.size !== undefined
            ? { size: existing.size ?? file.size }
            : {}),
          ...(existing.blockMapSize !== undefined || file.blockMapSize !== undefined
            ? { blockMapSize: existing.blockMapSize ?? file.blockMapSize }
            : {}),
        })
      } else {
        merged.set(file.url, { ...file })
      }
    }
  }

  const ordered = [...merged.values()].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))
  const zipCandidates = ordered.filter((entry) => entry.url.toLowerCase().endsWith('.zip'))
  const candidates = zipCandidates.length > 0 ? zipCandidates : ordered
  const primary = candidates.find((entry) => entry.url.includes('-x64.')) ?? candidates[0]
  const releaseDate = selectDeterministicReleaseDate(releaseDates)

  const lines = [`version: ${version}`, 'files:']
  for (const entry of ordered) {
    lines.push(`  - url: ${entry.url}`)
    lines.push(`    sha512: ${entry.sha512}`)
    if (entry.size !== undefined) lines.push(`    size: ${entry.size}`)
    if (entry.blockMapSize !== undefined) lines.push(`    blockMapSize: ${entry.blockMapSize}`)
  }
  lines.push(`path: ${primary.url}`)
  lines.push(`sha512: ${primary.sha512}`)
  if (releaseDate !== undefined) {
    lines.push(`releaseDate: '${releaseDate.replaceAll("'", "''")}'`)
  }
  return `${lines.join('\n')}\n`
}

export function mergeUpdaterYamlFiles(destPath, incomingPaths, { expectedVersion } = {}) {
  const baseName = path.basename(destPath)
  if (!isMergeableUpdaterYamlFilename(baseName)) {
    throw new Error(
      `Refusing to merge non-updater file '${baseName}'. Expected ${UPDATER_YAML_FILENAME_RE}.`,
    )
  }
  if (!Array.isArray(incomingPaths) || incomingPaths.length === 0) {
    throw new Error('At least one incoming updater YAML path is required.')
  }
  for (const srcPath of incomingPaths) {
    if (path.basename(srcPath) !== baseName) {
      throw new Error(
        `Refusing to merge mismatched updater YAML filenames: '${baseName}' vs '${path.basename(srcPath)}'.`,
      )
    }
  }
  const texts = [
    fs.readFileSync(destPath, 'utf8'),
    ...incomingPaths.map((srcPath) => fs.readFileSync(srcPath, 'utf8')),
  ]
  const merged = mergeUpdaterYamls(texts, { expectedVersion })
  const tempPath = `${destPath}.${process.pid}.tmp`
  fs.writeFileSync(tempPath, merged, 'utf8')
  fs.renameSync(tempPath, destPath)
  return merged
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  let expectedVersion
  const files = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--version' && i + 1 < args.length) {
      expectedVersion = args[++i]
    } else if (args[i].startsWith('-')) {
      console.error(`Unknown option '${args[i]}'.`)
      process.exit(2)
    } else {
      files.push(args[i])
    }
  }
  if (files.length < 2) {
    console.error(
      'Usage: node scripts/release/merge-updater-yamls.mjs <dest.yml> <incoming.yml> [...more.yml] [--version <ver>]',
    )
    process.exit(2)
  }
  const [destPath, ...incomingPaths] = files
  mergeUpdaterYamlFiles(destPath, incomingPaths, { expectedVersion })
  console.log(`Merged ${files.length} updater manifests into ${destPath}.`)
}
