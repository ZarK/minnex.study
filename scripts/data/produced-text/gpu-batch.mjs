#!/usr/bin/env node
// Runs several steps that use the graphics card under one hold of the lane lock, so that a
// work does not queue behind other lanes once for every step.
//
//   node scripts/data/produced-text/gpu-batch.mjs <steps.txt>
//
// steps.txt holds one step per line: the script name and its arguments, for example
//   read-scan.mjs --work F:/code/_tmp/study-m7/ocr/kransen
//   compare-readings.mjs --work F:/code/_tmp/study-m7/ocr/kransen
//   resolve-disagreements.mjs --work F:/code/_tmp/study-m7/ocr/kransen
// Only scripts of this folder can be named. A failing step stops the batch.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuLock } from './workspace.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const steps = readFileSync(process.argv[2], 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
for (const step of steps) if (!/^[a-z-]+\.mjs(?: |$)/u.test(step)) throw new Error(`"${step}" does not start with the name of a script of this folder.`)
await withGpuLock(async () => {
  for (const step of steps) {
    const [script, ...rest] = step.split(' ').filter(Boolean)
    console.log(`\n== ${step}`)
    const result = spawnSync(process.execPath, [path.join(here, script), ...rest], { stdio: 'inherit', windowsHide: true, env: { ...process.env, GPU_LANE_HELD: '1' } })
    if (result.status !== 0) throw new Error(`The step "${step}" ended with status ${result.status}.`)
  }
})
