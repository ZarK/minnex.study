// Installed Minnex apps discovery and local one-time auth-code handoff (contracts/surfaces.md).
// Scans <apps>/*.json for interactive user apps (kind === 'app', skipping services node/user and
// corrupt files) and exchanges a one-time /auth?code= URL via POST <url>/api/v1/auth/code without
// ever exposing bearer launch tokens to the browser.
import { readdir } from 'node:fs/promises'
import { processCanHaveWritten } from '@tjalve/minnex-storage'
import { localRequest, readAppRecord, readTokenFile } from '@tjalve/minnex-surfaces'

import { normalizeLoopbackHttpOrigin } from './node-network-service.mjs'
import { STUDY_VERSION } from './surfaces/capabilities.mjs'

const APP_ID_RE = /^[a-z][a-z0-9]*$/u
const SKIPPED_SERVICES = new Set(['node', 'user'])
const PRIORITY_ORDER = new Map([
  ['study', 0],
  ['photos', 1],
])

function problem(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}

function defaultDisplayName(id) {
  return `Minnex ${id.charAt(0).toUpperCase()}${id.slice(1)}`
}

export class InstalledAppsService {
  constructor({
    appsDir,
    currentAppId = 'study',
    currentAppName = 'Minnex Study',
    currentAppVersion = STUDY_VERSION,
    isProcessAlive = processCanHaveWritten,
    requestImpl = localRequest,
    getComputerName = null,
    handoffTimeoutMs = 5_000,
  } = {}) {
    this.appsDir = appsDir
    this.currentAppId = currentAppId
    this.currentAppName = currentAppName
    this.currentAppVersion = currentAppVersion
    this.isProcessAlive = isProcessAlive
    this.requestImpl = requestImpl
    this.getComputerName = getComputerName
    this.handoffTimeoutMs = handoffTimeoutMs
  }

  async listApps({ viaGateway = false, remoteViewer = false } = {}) {
    const discovered = new Map()
    let entries = []
    if (this.appsDir) {
      try {
        entries = await readdir(this.appsDir)
      } catch (error) {
        if (error?.code !== 'ENOENT') entries = []
      }
    }

    const candidateIds = entries
      .filter((name) => /^[a-z][a-z0-9]*\.json$/u.test(name))
      .map((name) => name.slice(0, -5))
      .filter((id) => !SKIPPED_SERVICES.has(id))

    await Promise.all(candidateIds.map(async (id) => {
      let record
      try {
        record = await readAppRecord(id, { apps: this.appsDir })
      } catch {
        // Corrupt or non-conforming app records are ignored quietly.
        return
      }
      if (!record || record.kind !== 'app') return

      const current = id === this.currentAppId
      let running = current
      if (!current && record.running?.pid && record.running.url && record.running.tokenFile) {
        const origin = normalizeLoopbackHttpOrigin(record.running.url)
        if (origin) {
          running = Boolean(await this.isProcessAlive(record.running.pid, record.running.startedAt).catch(() => false))
        }
      }

      discovered.set(id, {
        id,
        name: record.name,
        version: record.version,
        running,
        current,
        gatewayPath: `/${id}/`,
        canOpenLocally: !viaGateway && !remoteViewer && !current && running,
      })
    }))

    if (!discovered.has(this.currentAppId)) {
      discovered.set(this.currentAppId, {
        id: this.currentAppId,
        name: this.currentAppName,
        version: this.currentAppVersion,
        running: true,
        current: true,
        gatewayPath: `/${this.currentAppId}/`,
        canOpenLocally: false,
      })
    } else {
      const currentEntry = discovered.get(this.currentAppId)
      currentEntry.running = true
      currentEntry.current = true
      currentEntry.gatewayPath = `/${this.currentAppId}/`
      currentEntry.canOpenLocally = false
    }

    const apps = [...discovered.values()].sort((left, right) => {
      const leftRank = PRIORITY_ORDER.get(left.id) ?? 2
      const rightRank = PRIORITY_ORDER.get(right.id) ?? 2
      if (leftRank !== rightRank) return leftRank - rightRank
      const nameCompare = left.name.localeCompare(right.name, 'en', { sensitivity: 'base' })
      if (nameCompare !== 0) return nameCompare
      return left.id.localeCompare(right.id, 'en')
    })

    const computerName = this.getComputerName
      ? await this.getComputerName().catch(() => undefined)
      : undefined

    return {
      currentApp: this.currentAppId,
      viaGateway: Boolean(viaGateway),
      remoteViewer: Boolean(remoteViewer),
      ...(computerName ? { computerName } : {}),
      apps,
    }
  }

  async openLocalApp(id) {
    if (typeof id !== 'string' || !APP_ID_RE.test(id) || SKIPPED_SERVICES.has(id)) {
      throw problem(400, 'invalid-app-id', 'Invalid Minnex app id.')
    }
    if (id === this.currentAppId) {
      throw problem(400, 'invalid-app-id', `${this.currentAppName} is already open.`)
    }

    let record
    try {
      record = await readAppRecord(id, { apps: this.appsDir })
    } catch {
      throw problem(502, 'invalid-app-record', `The installed record for Minnex app '${id}' could not be read.`)
    }
    if (!record) {
      throw problem(404, 'app-not-installed', `Minnex app '${id}' is not installed on this computer.`)
    }
    if (record.kind !== 'app') {
      throw problem(400, 'invalid-app-id', `${record.name} is not an interactive Minnex app.`)
    }

    const appName = record.name || defaultDisplayName(id)
    const notRunningMessage = `${appName} is installed but not currently running.`

    if (!record.running?.url || !record.running?.tokenFile) {
      throw problem(503, 'app-not-running', notRunningMessage)
    }

    const origin = normalizeLoopbackHttpOrigin(record.running.url)
    if (!origin) {
      throw problem(502, 'invalid-app-endpoint', `${appName} does not advertise a valid local loopback address.`)
    }

    const alive = await this.isProcessAlive(record.running.pid, record.running.startedAt).catch(() => false)
    if (!alive) {
      throw problem(503, 'app-not-running', notRunningMessage)
    }

    let token
    try {
      token = await readTokenFile(record.running.tokenFile)
    } catch {
      throw problem(503, 'app-not-running', notRunningMessage)
    }
    if (!token) {
      throw problem(503, 'app-not-running', notRunningMessage)
    }

    let answer
    try {
      answer = await this.requestImpl(`${origin}/api/v1/auth/code`, {
        method: 'POST',
        timeoutMs: this.handoffTimeoutMs,
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'content-length': '2',
        },
        body: '{}',
      })
    } catch {
      throw problem(503, 'app-not-running', notRunningMessage)
    }

    if (answer.status !== 200) {
      throw problem(502, 'app-handoff-failed', `Could not create a local sign-in link for ${appName}.`)
    }

    let parsed
    try {
      parsed = JSON.parse(answer.text)
    } catch {
      throw problem(502, 'app-handoff-failed', `Could not create a local sign-in link for ${appName}.`)
    }

    const code = typeof parsed?.code === 'string' ? parsed.code.trim() : ''
    if (!code || /[\r\n\s]/u.test(code)) {
      throw problem(502, 'app-handoff-failed', `Could not create a local sign-in link for ${appName}.`)
    }

    return { url: `${origin}/auth?code=${encodeURIComponent(code)}` }
  }
}
