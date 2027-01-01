import { appendFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * MINNEX_DESKTOP_SMOKE=<folder> starts Minnex Study in smoke-test mode for the release workflow:
 * the shell records its events in <folder>/events.jsonl, and when the first app page has loaded
 * it captures <folder>/window.txt, <folder>/window.png, and <folder>/result.json, then quits.
 * When the crash screen shows instead, result.json records ok: false and the reason.
 */
export const SMOKE_ENV = 'MINNEX_DESKTOP_SMOKE'

/** Text that the first page must show; the shell waits for it up to SmokeSettings.waitMs. */
export const SMOKE_EXPECT_ENV = 'MINNEX_DESKTOP_SMOKE_EXPECT'

/** Optional override for how long to wait for expected text after load (e.g. Rosetta 2 emulation). */
export const SMOKE_WAIT_MS_ENV = 'MINNEX_DESKTOP_SMOKE_WAIT_MS'

function defaultSmokeWaitMs(env = process.env) {
  const raw = Number(env[SMOKE_WAIT_MS_ENV])
  if (Number.isFinite(raw) && raw > 0) return raw
  return 90_000
}

/**
 * The outcome of the first app page: passes only with an HTTP 2xx response.
 * A null status means the shell saw no HTTP response.
 */
export function pageOutcome(status) {
  if (status === null || status === undefined) {
    return { ok: false, reason: 'The first page loaded without an HTTP answer.' }
  }
  if (status >= 200 && status < 300) return { ok: true, status }
  return { ok: false, reason: `The first page answered HTTP ${status}.`, status }
}

/** Returns the absolute smoke folder from env, or null when smoke mode is not enabled. */
export function smokeFolder(env = process.env) {
  const value = env[SMOKE_ENV]
  if (value === undefined || value === '') return null
  if (!path.isAbsolute(value)) throw new Error(`${SMOKE_ENV} must be an absolute path.`)
  return value
}

/** Formats one plain-value JSONL event line without windows, cookies, or tokens. */
export function smokeEventLine(event, at = new Date()) {
  const plain = { at: at.toISOString() }
  for (const [key, value] of Object.entries(event)) {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      plain[key] = value
    } else if (key === 'announcement' && value && typeof value === 'object') {
      const { app, url } = value
      plain[key] = { app, url }
    }
  }
  return `${JSON.stringify(plain)}\n`
}

function writeJsonAtomic(filePath, payload) {
  const tempPath = `${filePath}.tmp-${process.pid}`
  writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  renameSync(tempPath, filePath)
}

export function createSmokeRecorder(folder, info, settings = {}) {
  mkdirSync(folder, { recursive: true })
  const started = Date.now()
  const waitMs = settings.waitMs ?? defaultSmokeWaitMs()
  const pollMs = settings.pollMs ?? 200
  const captureAttempts = settings.captureAttempts ?? 5
  const captureRetryDelayMs = settings.captureRetryDelayMs ?? 500
  let finished = null

  return {
    folder,
    event(event) {
      try {
        appendFileSync(path.join(folder, 'events.jsonl'), smokeEventLine(event), 'utf8')
      } catch {
        // Best-effort event trace; result.json decides the smoke test.
      }
    },
    finish(win, outcome) {
      if (finished) return finished
      finished = (async () => {
        const result = {
          ...info,
          ok: Boolean(outcome.ok),
          elapsedMs: Date.now() - started,
        }
        if (outcome.status !== undefined) result.status = outcome.status
        const fail = (reason) => {
          result.ok = false
          result.reason = `${result.reason ? `${result.reason}; ` : ''}${reason}`
        }
        if (!outcome.ok) fail(outcome.reason ?? 'Smoke test failed.')

        // A passing page must also show text and a screenshot: an empty page or failed capture fails the test.
        if (win && !win.isDestroyed()) {
          try {
            const readText = async () => String(
              await win.webContents.executeJavaScript("document.body ? document.body.innerText : ''"),
            )
            let text = await readText()
            const expected = outcome.ok ? settings.expect : undefined
            if (expected) {
              const until = Date.now() + waitMs
              while (!text.includes(expected) && Date.now() < until && !win.isDestroyed()) {
                await new Promise((resolveWait) => setTimeout(resolveWait, pollMs))
                text = await readText()
              }
              if (!text.includes(expected)) fail(`The first page does not show "${expected}".`)
            }
            writeFileSync(path.join(folder, 'window.txt'), text, 'utf8')
            result.title = win.getTitle()
            result.textLength = text.length
            if (outcome.ok && text.trim() === '') fail('The first page shows no text.')

            let picture = null
            for (let attempt = 1; picture === null; attempt += 1) {
              try {
                picture = (await win.webContents.capturePage()).toPNG()
              } catch (error) {
                if (attempt >= captureAttempts || win.isDestroyed()) throw error
                await new Promise((resolveWait) => setTimeout(resolveWait, captureRetryDelayMs))
              }
            }
            writeFileSync(path.join(folder, 'window.png'), picture)
          } catch (error) {
            fail(`the window could not be captured: ${error instanceof Error ? error.message : String(error)}`)
          }
        } else if (outcome.ok) {
          fail('The window was gone before it could be captured.')
        }

        writeJsonAtomic(path.join(folder, 'result.json'), result)
        return result
      })()
      return finished
    },
  }
}

/**
 * Connects shell lifecycle events to a SmokeRecorder.
 * The first allowed app page load, crash screen, or single-instance refusal ends the smoke run.
 */
export function createSmokeEventHandler({ recorder, isAllowedUrl, onFinish }) {
  return (event) => {
    recorder.event(event)
    let outcome = null
    if (event.type === 'page-loaded' && isAllowedUrl(event.url)) {
      outcome = pageOutcome(event.status)
    } else if (event.type === 'crash-screen') {
      outcome = { ok: false, reason: event.reason }
    } else if (event.type === 'single-instance-refused') {
      outcome = { ok: false, reason: 'Another instance of the app runs.' }
    }
    if (!outcome) return null
    const win = 'window' in event ? event.window : null
    return recorder.finish(win, outcome).then((result) => {
      onFinish?.(result, recorder)
      return result
    })
  }
}
