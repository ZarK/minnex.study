const { app, utilityProcess } = require('electron')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const script = join(mkdtempSync(join(tmpdir(), 'memex-electron-probe-')), 'probe.mjs')
writeFileSync(script, `
import { DatabaseSync } from 'node:sqlite'
import { Worker, isMainThread } from 'node:worker_threads'
const db = new DatabaseSync(':memory:')
db.exec('CREATE TABLE probe (id INTEGER)')
process.stdout.write(JSON.stringify({
  node: process.version,
  sqlite: true,
  workerThreads: isMainThread && typeof Worker === 'function',
}) + '\\n')
process.exit(0)
`)

app.whenReady().then(() => {
  const child = utilityProcess.fork(script, [], { stdio: 'pipe' })
  let output = ''
  child.stdout?.on('data', (chunk) => { output += String(chunk) })
  child.stderr?.on('data', (chunk) => { process.stderr.write(chunk) })
  child.once('exit', (code) => {
    process.stdout.write(output || `PROBE_EXIT ${code}\n`)
    app.exit(code === 0 ? 0 : 1)
  })
})
