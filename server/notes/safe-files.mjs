// Atomic, bounded filesystem primitives for the Notes store. Mirrors the discipline in
// server/library-store.mjs (temp file + rename writes, O_NOFOLLOW bounded reads that reject
// symlinks and hard links) rather than importing that module's private helpers.

import { randomUUID } from 'node:crypto'
import { constants as fileConstants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export class NotesStoreError extends Error {
  constructor(code, message, detail) {
    super(message)
    this.name = 'NotesStoreError'
    this.code = code
    if (detail !== undefined) this.detail = detail
  }
}

export async function atomicWriteText(filePath, content) {
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryPath, filePath)
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

export function atomicWriteJson(filePath, value) {
  return atomicWriteText(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

// ENOENT propagates untouched so callers can treat "missing" as its own case.
export async function readBoundedTextFile(filePath, maximumBytes) {
  const pathStatus = await lstat(filePath)
  if (!pathStatus.isFile() || pathStatus.isSymbolicLink()) {
    throw new NotesStoreError('unsafe-path', 'The persisted file path is not a regular file.')
  }
  const handle = await open(filePath, fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0))
  try {
    const handleStatus = await handle.stat()
    if (!handleStatus.isFile() || handleStatus.nlink !== 1 || handleStatus.size > maximumBytes) {
      throw new NotesStoreError('unsafe-path', 'The persisted file exceeds its bounded regular-file contract.')
    }
    return await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
}

// Creates `name` beneath `parent` when absent and verifies it is a real directory that stays
// inside the parent, so a planted junction or symlink is rejected rather than followed.
export async function ensureContainedDirectory(parent, name) {
  const directoryPath = join(parent, name)
  await mkdir(directoryPath, { recursive: true })
  const status = await lstat(directoryPath)
  if (!status.isDirectory() || status.isSymbolicLink()) {
    throw new NotesStoreError('unsafe-path', `The managed ${name} directory is not a regular directory.`)
  }
  const actualParent = await realpath(parent)
  const actualDirectory = await realpath(directoryPath)
  if (dirname(actualDirectory) !== actualParent) {
    throw new NotesStoreError('unsafe-path', `The managed ${name} directory escapes its parent.`)
  }
  return actualDirectory
}
