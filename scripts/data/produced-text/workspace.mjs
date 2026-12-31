// The working folder of one produced text: its description (work.json), page images, readings,
// disagreements, decisions and results. Nothing here is committed; the committed result is the
// produced text with its measurement record.

import { mkdir, readFile, readdir, rmdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { useConventions } from './text-compare.mjs'

export function argument(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`)
  if (index < 0) return fallback
  const value = process.argv[index + 1]
  return value === undefined || value.startsWith('--') ? true : value
}

export async function openWorkspace() {
  const directory = argument('work')
  if (!directory || directory === true) throw new Error('Give the working folder of the text with --work <folder>. It holds work.json.')
  const root = path.resolve(directory)
  let work
  try {
    work = JSON.parse(await readFile(path.join(root, 'work.json'), 'utf8'))
  } catch (error) {
    throw new Error(`Could not read ${path.join(root, 'work.json')}: ${error.message}`)
  }
  useConventions(work.conventions)
  for (const folder of ['pages', 'a', 'b', 'compare', 'crops', 'text', 'checked', 'out', 'dl', 'sheets']) await mkdir(path.join(root, folder), { recursive: true })
  return { root, work, file: (...parts) => path.join(root, ...parts) }
}

/** "12,13,60-62" as [12, 13, 60, 61, 62]. */
export function pageNumbers(list) {
  const numbers = []
  for (const part of String(list).split(',')) {
    const range = part.trim().match(/^(\d+)(?:-(\d+))?$/u)
    if (!range) throw new Error(`"${part}" is not a page number or a range of page numbers.`)
    for (let number = Number(range[1]); number <= Number(range[2] ?? range[1]); number += 1) numbers.push(number)
  }
  return numbers
}

export function pageId(source, number) {
  return `${source.id}-${String(number).padStart(4, '0')}`
}

/** The page ids asked for on the command line, or every page that has the given kind of file. */
export async function selectedPages(workspace, folder, extension) {
  const source = sourceOf(workspace)
  const list = argument('pages')
  if (list && list !== true) return pageNumbers(list).map((number) => pageId(source, number))
  const prefix = argument('source') ? `${source.id}-` : ''
  return (await readdir(workspace.file(folder))).filter((name) => name.endsWith(extension) && name.startsWith(prefix)).map((name) => name.slice(0, -extension.length)).sort()
}

export function sourceOf(workspace) {
  const id = argument('source')
  const source = id && id !== true ? workspace.work.sources.find((candidate) => candidate.id === id) : workspace.work.sources[0]
  if (!source) throw new Error(`work.json has no source "${id}". Its sources are: ${workspace.work.sources.map((candidate) => candidate.id).join(', ')}.`)
  return source
}

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (fallback !== undefined && error.code === 'ENOENT') return fallback
    throw error
  }
}

export async function writeJson(file, value) {
  await writeFile(file, `${JSON.stringify(value, null, 1)}\n`)
}

export async function readLines(file) {
  return (await readFile(file, 'utf8')).replace(/\r\n/gu, '\n').split('\n').filter((line) => line.trim().length > 0)
}

const GPU_LOCK = process.env.GPU_LANE_LOCK ?? 'F:/code/_tmp/gpu-lane.lock'

/**
 * Runs work that uses the graphics card while holding the lane lock: a folder that exists while
 * a lane uses the card. Waits for another lane to finish; never removes a lock it did not take.
 */
export async function withGpuLock(task) {
  // A batch that already holds the lock (gpu-batch.mjs) says so to the steps it starts.
  if (process.env.GPU_LANE_HELD === '1') return task()
  let waited = false
  for (;;) {
    try {
      await mkdir(GPU_LOCK)
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (!waited) console.error(`Waiting for the graphics card: ${GPU_LOCK} is held by another lane.`)
      waited = true
      await new Promise((resolve) => setTimeout(resolve, 20000))
    }
  }
  try {
    return await task()
  } finally {
    await rmdir(GPU_LOCK).catch((error) => console.error(`Could not remove ${GPU_LOCK}: ${error.message}`))
  }
}
