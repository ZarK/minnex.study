import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// The browser loads the application itself. The pipe is private to this process;
// there is no debug listener, shared browser profile, or separate image renderer.
export async function captureStudyView(base, { view, entityId, listId }) {
  const executable = process.env.MEMEX_STUDY_BROWSER
  if (!executable) throw new Error('Set MEMEX_STUDY_BROWSER to a reviewed Chrome headless executable to capture the application.')
  if (!['atlas', 'graph'].includes(view) || Number(Boolean(entityId)) + Number(Boolean(listId)) !== 1 || (view === 'graph' && !entityId)) throw new Error('Choose one person or Study List for this view.')
  const origin = new URL(base)
  if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Capture requires the local Study origin.')
  const params = new URLSearchParams(listId ? { list: listId } : { [view === 'atlas' ? 'entity' : 'node']: entityId })
  const url = new URL(`#/${view}?${params}`, origin).href
  const profile = await mkdtemp(join(tmpdir(), 'study-capture-'))
  const child = spawn(executable, ['--headless', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--window-size=1440,1000', 'about:blank'], { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
  let sequence = 0, buffer = '', sessionId, settledAt = Date.now()
  const requests = new Map(), network = new Map(), failed = [], warnings = []
  const rejectAll = error => { for (const request of requests.values()) { clearTimeout(request.timer); request.reject(error) }; requests.clear() }
  const exited = new Promise(resolve => child.once('exit', resolve))
  child.on('error', () => rejectAll(new Error('The configured capture browser could not start.')))
  child.once('exit', () => rejectAll(new Error('The capture browser exited before capture completed.')))
  child.stderr.resume()
  child.stdio[3].on('error', rejectAll)
  const call = (method, params = {}, scoped = true) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { requests.delete(id); reject(new Error(`Capture timed out during ${method}.`)) }, 45_000)
    requests.set(id, { resolve, reject, timer })
    child.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && sessionId ? { sessionId } : {}) }) + '\0')
  })
  child.stdio[4].setEncoding('utf8')
  child.stdio[4].on('data', chunk => {
    buffer += chunk
    if (buffer.length > 16 * 1024 * 1024) { rejectAll(new Error('The capture browser response exceeds the size limit.')); child.kill(); return }
    let boundary
    while ((boundary = buffer.indexOf('\0')) >= 0) {
      const line = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 1)
      if (!line) continue
      let message
      try { message = JSON.parse(line) } catch { rejectAll(new Error('The capture browser returned an invalid response.')); continue }
      if (message.id) {
        const request = requests.get(message.id)
        if (!request) continue
        clearTimeout(request.timer); requests.delete(message.id)
        if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result)
      } else if (message.sessionId === sessionId) {
        // Chrome transfers worker requests to another target without finishing
        // them on this page session. Readiness and the rendered canvas cover it.
        if (message.method === 'Network.requestWillBeSent') {
          const requestUrl = new URL(message.params.request.url)
          const worker = /^\/assets\/maplibre-gl-csp-worker-[^/]+\.js$/.test(requestUrl.pathname)
          if (requestUrl.origin === origin.origin && !worker) { network.set(message.params.requestId, requestUrl.pathname); settledAt = Date.now() }
        }
        if (['Network.loadingFinished', 'Network.loadingFailed'].includes(message.method) && network.delete(message.params.requestId)) {
          settledAt = Date.now()
          if (message.method === 'Network.loadingFailed' && !message.params.canceled) failed.push(message.params.errorText)
        }
        if (message.method === 'Network.responseReceived' && message.params.response.url.startsWith(origin.origin) && message.params.response.status >= 400) {
          const { status, url } = message.params.response
          const pathname = new URL(url).pathname
          // Installed fonts have bounded Unicode coverage. Report missing ranges;
          // missing data, tiles, or application assets still prevent capture.
          if (status === 404 && /^\/api\/atlas\/world\/glyphs\/[^/]+\/\d+-\d+\.pbf$/.test(pathname)) warnings.push(`Some map label characters are unavailable in the installed font (${pathname.split('/').at(-1)}).`)
          else failed.push(`HTTP ${status} ${pathname}`)
        }
      }
    }
  })
  try {
    const target = await call('Target.createTarget', { url: 'about:blank' }, false)
    ;({ sessionId } = await call('Target.attachToTarget', { targetId: target.targetId, flatten: true }, false))
    await call('Network.enable')
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    // The capture is of installed local content. Live map requests are unnecessary.
    await call('Network.setBlockedURLs', { urls: ['https://*'] })
    await call('Page.navigate', { url })
    const deadline = Date.now() + 45_000
    let ready = false, description = '', lastState
    while (Date.now() < deadline) {
      const state = await call('Runtime.evaluate', { expression: `(() => {
        const root = document.querySelector('[data-study-view="${view}"]');
        const canvas = [...document.querySelectorAll('canvas')].some(c => c.width > 0 && c.height > 0 && c.getBoundingClientRect().width > 0);
        return {marker: root?.dataset.studyReady, canvas, fonts: document.fonts.status, ready: root?.dataset.studyReady === 'true' && canvas && document.fonts.status === 'loaded', text: root?.innerText.slice(0, 6000), hash: location.hash};
      })()`, returnByValue: true })
      const value = state.result.value
      lastState = value
      if (value?.ready && network.size === 0 && Date.now() - settledAt > 1200) { ready = true; description = value.text; break }
      await delay(200)
    }
    if (!ready || failed.length) throw new Error(`The ${view} view did not load completely. No image was captured. ${!ready ? JSON.stringify({marker:lastState?.marker, canvas:lastState?.canvas, fonts:lastState?.fonts, pending:[...network.values()]}) : ''}${failed.length ? ` Local requests failed: ${[...new Set(failed)].join(', ')}.` : ''}`)
    const result = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    const bytes = Buffer.from(result.data, 'base64')
    if (bytes.length > 8 * 1024 * 1024 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('The screenshot is invalid or too large.')
    return { image: bytes, description, url, warnings: [...new Set(warnings)] }
  } finally {
    rejectAll(new Error('Capture closed.'))
    child.kill()
    await Promise.race([exited, delay(3000)])
    if (child.pid && child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited }
    await rm(profile, { recursive: true, force: true })
  }
}
