import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, session, shell, utilityProcess } from 'electron'
import { markCacheFolder, migrationJournalPath, readMigrationJournal } from '@tjalve/minnex-storage'
import {
  ABOUT_URL,
  COMPILED_COLD_ROOT_KEYS,
  CRASH_URL,
  DEFAULT_REVOCATIONS_URL,
  FOLDER_PICKER_CHANNEL,
  SHELL_SCHEME,
  UPDATE_INTERVAL_MS,
  UPDATE_JITTER_MAX_MS,
  UpdateController,
  aboutPageHtml,
  assertOutsideInstall,
  authorizeSignedDesktopUpdate,
  clearPendingMigrationUpdate,
  crashPageHtml,
  defaultSignedFeedManifestUrl,
  defaultTimestampUrl,
  defaultUpdateFeed,
  handlePickFolderRequest,
  isAllowedAppUrl,
  isAllowedExternalUrl,
  macPrevFallbackPath,
  mergePersistedPausedSurfaces,
  packagedInstallDirectory,
  parseNotices,
  parseUpdatePolicy,
  prevBinaryPath,
  prunePrevBinary,
  readPendingMigrationUpdate,
  readUpdateStateFile,
  resolveEffectiveUpdatePlan,
  restorePrevBinary,
  retainPrevBinary,
  updateSupport,
  verifyDownloadedArtifact,
  verifyFeed,
  verifyRevocationList,
  verifyUpdateTimestamp,
  writePendingMigrationUpdate,
  writeUpdateStateFile,
} from '@tjalve/minnex-desktop'
import {
  installServices,
  servicesAction,
  uninstallServices,
} from '@tjalve/minnex-desktop/build'

import { createDesktopUpdateManager, loadBakedUpdatePolicy } from './app-updates-manager.mjs'
import { buildServerEnvironment, studyElectronPaths, studyFolders } from './application-home.mjs'
import { createReadyLineReader } from './ready-line.mjs'
import { SERVER_STOP_UNCONFIRMED_CODE, createServerProcessLifecycle } from './server-lifecycle.mjs'
import {
  SMOKE_EXPECT_ENV,
  createSmokeEventHandler,
  createSmokeRecorder,
  smokeFolder,
} from './smoke.mjs'

const APP_ID = 'study'
const PRODUCT_NAME = 'Minnex Study'
const APP_LICENSE = 'AGPL-3.0-or-later'
const APP_COPYRIGHT = 'Copyright (c) 2026 Tjalve Aarflot'
const APP_HOMEPAGE = 'https://minnex.app/study'
const STARTING_URL = `${SHELL_SCHEME}://app/starting`
const SHELL_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"
const LOG_LIMIT = 5 * 1024 * 1024
// While a minnex-study CLI or MCP session holds the data folder, its server stops when it is idle (20 s without a
// call). Study waits this long for the folder before it shows who holds it.
const LOCKED_WAIT_MS = 30_000
const READY_TIMEOUT_MS = 60_000
const COOKIE_TIMEOUT_MS = 60_000

const developmentMode = process.argv.includes('--dev')
const desktopRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const repositoryRoot = resolve(desktopRoot, '..')
const SHELL_PRELOAD = join(
  dirname(fileURLToPath(import.meta.resolve('@tjalve/minnex-desktop'))),
  '..',
  'assets',
  'shell-preload.cjs',
)

function openLog(logsDir) {
  const file = join(logsDir, 'desktop.log')
  try {
    if (statSync(file).size > LOG_LIMIT) renameSync(file, join(logsDir, 'desktop.1.log'))
  } catch {
    // No previous log file.
  }
  return {
    file,
    write(line) {
      const text = `${new Date().toISOString()} [${process.pid}] ${line}\n`
      try {
        appendFileSync(file, text)
      } catch {
        // Logging is best effort.
      }
      if (!app.isPackaged) process.stdout.write(text)
    },
  }
}

function startingHtml() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SHELL_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${PRODUCT_NAME}</title>
<style>
:root { color-scheme: light dark; --bg: #faf8f3; --fg: #2a2118; --muted: #5c5247; }
@media (prefers-color-scheme: dark) { :root { --bg: #1e1b18; --fg: #ede6da; --muted: #a69c8e; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; display: grid; place-items: center; min-height: 100vh; }
main { text-align: center; padding: 24px; }
h1 { font-size: 20px; font-weight: 600; margin: 0 0 6px; }
p { margin: 0; color: var(--muted); }
</style></head>
<body><main><h1>${PRODUCT_NAME}</h1><p>Starting…</p></main></body></html>`
}

// Handle installer hooks (--minnex-services=install | --minnex-services=uninstall) with no window.
const hookAction = servicesAction(process.argv)
if (hookAction) {
  runServicesHook(hookAction)
} else {
  bootDesktopShell()
}

function runServicesHook(action) {
  let log = () => {}
  try {
    const folders = studyFolders({ env: process.env })
    mkdirSync(folders.logs, { recursive: true })
    log = openLog(folders.logs).write
  } catch {
    // Continue without log when folders cannot be resolved.
  }
  const resources = process.resourcesPath
  const client = {
    app: APP_ID,
    productName: PRODUCT_NAME,
    version: app.getVersion(),
    program: app.getPath('exe'),
  }
  log(`${PRODUCT_NAME} ${app.getVersion()}: ${action} the shared services.`)
  const task = action === 'install'
    ? installServices({ resources, client, log: (line) => log(`services (installer): ${line}`) })
    : uninstallServices({ app: APP_ID, log: (line) => log(`services (uninstaller): ${line}`) })
  task.then(
    (result) => {
      log(`services (${action}): ${JSON.stringify(result)}`)
      app.exit(0)
    },
    (error) => {
      log(`services (${action}) failed: ${error instanceof Error ? error.message : String(error)}`)
      app.exit(1)
    },
  )
}

function bootDesktopShell() {
  if (process.platform === 'darwin' && app.getName() !== PRODUCT_NAME) {
    app.setName(PRODUCT_NAME)
  }

  let folders = null
  let electronDirs = null
  let logger = { file: '', write: (line) => console.error(line) }
  let smoke = null
  try {
    const smokeAt = smokeFolder(process.env)
    if (smokeAt) {
      smoke = createSmokeRecorder(
        smokeAt,
        {
          app: APP_ID,
          productName: PRODUCT_NAME,
          version: app.getVersion(),
          platform: process.platform,
          arch: process.arch,
          electron: process.versions.electron ?? '',
        },
        { expect: process.env[SMOKE_EXPECT_ENV] || undefined },
      )
    }
    const installDir = packagedInstallDirectory({
      packaged: app.isPackaged,
      platform: process.platform,
      exePath: app.getPath('exe'),
    })
    folders = studyFolders({ env: process.env, installDirectory: installDir })
    assertOutsideInstall(folders, installDir)
    electronDirs = studyElectronPaths(folders)
    for (const dir of [electronDirs.userData, electronDirs.logs, electronDirs.crashDumps, electronDirs.diskCache]) {
      mkdirSync(dir, { recursive: true })
    }
    logger = openLog(electronDirs.logs)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(message)
    if (smoke) {
      smoke.event({ type: 'startup-error', reason: message })
      void smoke.finish(null, { ok: false, reason: message }).finally(() => app.exit(1))
      return
    }
    try {
      dialog.showErrorBox(`${PRODUCT_NAME} could not start`, message)
    } catch {
      // No display available.
    }
    app.exit(1)
    return
  }

  const log = logger.write
  let readyAnnouncement = null
  const handleSmokeEvent = smoke
    ? createSmokeEventHandler({
        recorder: smoke,
        isAllowedUrl: (url) => Boolean(readyAnnouncement && isAllowedAppUrl(url, readyAnnouncement.port)),
        onFinish: (result, recorder) => {
          log(`Smoke test ${result?.ok ? 'passed' : 'failed'}; the results are in ${recorder.folder}. Quitting.`)
          app.quit()
        },
      })
    : null
  const emitEvent = (event) => {
    if (handleSmokeEvent) void handleSmokeEvent(event)
  }
  markCacheFolder(folders.cache).catch((error) => {
    log(`The cache folder could not be marked: ${error instanceof Error ? error.message : String(error)}`)
  })

  // The single-instance lock lives in userData, so paths are configured before requesting it.
  app.setPath('userData', electronDirs.userData)
  app.setPath('sessionData', electronDirs.sessionData)
  app.setPath('logs', electronDirs.logs)
  app.setPath('crashDumps', electronDirs.crashDumps)

  if (!app.requestSingleInstanceLock()) {
    log('Another instance runs; handing over and quitting.')
    if (handleSmokeEvent) {
      void handleSmokeEvent({ type: 'single-instance-refused' })
    } else {
      app.quit()
    }
    return
  }

  app.commandLine.appendSwitch('disk-cache-dir', electronDirs.diskCache)
  protocol.registerSchemesAsPrivileged([{ scheme: SHELL_SCHEME, privileges: { standard: true, secure: true } }])
  app.enableSandbox()

  const iconPath = join(desktopRoot, 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon.png')
  const noticesFile = app.isPackaged
    ? join(process.resourcesPath, 'notices', 'notices.json')
    : join(desktopRoot, 'build', 'notices', 'notices.json')

  let mainWindow = null
  let aboutWindow = null
  const serverLifecycle = createServerProcessLifecycle({ log })
  let shuttingDown = false
  let quitReady = false
  let serverStopUnconfirmedOnQuit = false
  let firstShow = true
  let crashHtml = ''
  let aboutHtml = ''
  let lastTail = []
  let restarting = null
  let updateManager = null
  let prevPruneTimer = null

  const desktopUpdateApi = {
    COMPILED_COLD_ROOT_KEYS,
    DEFAULT_REVOCATIONS_URL,
    UPDATE_INTERVAL_MS,
    UPDATE_JITTER_MAX_MS,
    UpdateController,
    authorizeSignedDesktopUpdate,
    clearPendingMigrationUpdate,
    defaultSignedFeedManifestUrl,
    defaultTimestampUrl,
    defaultUpdateFeed,
    macPrevFallbackPath,
    mergePersistedPausedSurfaces,
    parseUpdatePolicy,
    prevBinaryPath,
    prunePrevBinary,
    readPendingMigrationUpdate,
    readUpdateStateFile,
    resolveEffectiveUpdatePlan,
    restorePrevBinary,
    retainPrevBinary,
    updateSupport,
    verifyDownloadedArtifact,
    verifyFeed,
    verifyRevocationList,
    verifyUpdateTimestamp,
    writePendingMigrationUpdate,
    writeUpdateStateFile,
  }

  function detectMacDeveloperIdSigned() {
    if (process.platform !== 'darwin' || !app.isPackaged) return false
    try {
      const exe = app.getPath('exe')
      const bundle = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/u.exec(exe)?.[1] ?? exe
      const out = execFileSync('codesign', ['-dv', bundle], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      return /^Authority=Developer ID Application:/mu.test(out)
    } catch (error) {
      const stderr = typeof error?.stderr === 'string' ? error.stderr : ''
      return /^Authority=Developer ID Application:/mu.test(stderr)
    }
  }

  async function initUpdateManager() {
    const bakedPolicy = loadBakedUpdatePolicy({ desktopApi: desktopUpdateApi })
    let updater = null
    if (app.isPackaged && !smoke) {
      try {
        const mod = await import('electron-updater')
        updater = mod.autoUpdater ?? mod.default?.autoUpdater ?? null
      } catch (error) {
        log(`electron-updater unavailable: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    updateManager = createDesktopUpdateManager({
      desktopApi: desktopUpdateApi,
      policy: bakedPolicy,
      updater,
      stateDir: folders.state,
      currentVersion: app.getVersion(),
      packaged: app.isPackaged,
      platform: process.platform,
      arch: process.arch,
      exePath: app.getPath('exe'),
      env: process.env,
      macSigned: detectMacDeveloperIdSigned(),
      beforeInstall: async () => {
        shuttingDown = true
        const stopResult = await stopServer()
        if (!stopResult.stopped) {
          shuttingDown = false
          const error = new Error(
            stopResult.message || 'The study server did not stop cleanly. Quit Minnex Study before installing updates.',
          )
          error.code = stopResult.code ?? SERVER_STOP_UNCONFIRMED_CODE
          throw error
        }
      },
      relaunchPrevious: () => {
        app.relaunch()
        app.quit()
      },
      log: (line) => log(`updates: ${line}`),
      onStateChange: (snapshot) => {
        try {
          serverLifecycle.getActiveServer()?.postMessage({ type: 'app-updates:state', snapshot })
        } catch {
          // Server may not be attached yet.
        }
      },
    })
    updateManager.start()

    // Prune retained `.prev` binary cleanly after 30 s of healthy uptime once migration-journal.json hits committed.
    prevPruneTimer = setTimeout(() => {
      prevPruneTimer = null
      void readMigrationJournal(migrationJournalPath(folders.state))
        .then((journal) => {
          if (journal?.phase === 'committed' && journal.prevBinaryPath) {
            if (prunePrevBinary(journal.prevBinaryPath)) {
              log(`Pruned retained previous binary after committed migration: ${journal.prevBinaryPath}`)
            }
            clearPendingMigrationUpdate(folders.state)
          }
        })
        .catch(() => undefined)
    }, 30_000)
    prevPruneTimer.unref?.()
  }

  const isShellPage = (url) => typeof url === 'string' && url.startsWith(`${SHELL_SCHEME}://app/`)
  const windowBackgroundColor = () => (nativeTheme.shouldUseDarkColors ? '#1e1b18' : '#faf8f3')

  nativeTheme.on('updated', () => {
    const color = windowBackgroundColor()
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(color)
    if (aboutWindow && !aboutWindow.isDestroyed()) aboutWindow.setBackgroundColor(color)
  })

  const focusMainWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  }

  app.on('second-instance', (_event, argv) => {
    log('Second instance detected; focusing existing window.')
    emitEvent({ type: 'second-instance', argv })
    focusMainWindow()
    if (process.platform === 'darwin') app.focus({ steal: true })
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    const guard = (event, url) => {
      if (readyAnnouncement && isAllowedAppUrl(url, readyAnnouncement.port)) return
      event.preventDefault()
      if (isAllowedExternalUrl(url)) void shell.openExternal(url)
    }
    contents.on('will-navigate', guard)
    contents.on('will-redirect', guard)
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })

  app.on('before-quit', (event) => {
    shuttingDown = true
    if (prevPruneTimer) {
      clearTimeout(prevPruneTimer)
      prevPruneTimer = null
    }
    updateManager?.stop()
    if (quitReady) {
      if (serverStopUnconfirmedOnQuit) {
        updateManager?.disarmAutoInstall()
      } else {
        updateManager?.handleBeforeQuit()
      }
      return
    }
    if (!serverLifecycle.hasActiveServer()) {
      updateManager?.handleBeforeQuit()
      return
    }
    event.preventDefault()
    log('Stopping the study server.')
    void stopServer()
      .then((result) => {
        if (!result.stopped) {
          serverStopUnconfirmedOnQuit = true
          log(`Study server exit remained unconfirmed on quit (${result.code}); disarming auto-install on quit.`)
          updateManager?.disarmAutoInstall()
        } else {
          updateManager?.handleBeforeQuit()
        }
      })
      .catch((error) => {
        serverStopUnconfirmedOnQuit = true
        log(`Study server shutdown failed on quit (${error instanceof Error ? error.message : String(error)}); disarming auto-install on quit.`)
        updateManager?.disarmAutoInstall()
      })
      .finally(() => {
        quitReady = true
        app.quit()
      })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      focusMainWindow()
      return
    }
    mainWindow = createMainWindow()
    if (readyAnnouncement) void mainWindow.loadURL(readyAnnouncement.url)
    else void mainWindow.loadURL(crashHtml ? CRASH_URL : STARTING_URL)
  })

  function createMainWindow() {
    const win = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 360,
      minHeight: 640,
      show: false,
      title: PRODUCT_NAME,
      autoHideMenuBar: true,
      backgroundColor: windowBackgroundColor(),
      icon: iconPath,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        preload: SHELL_PRELOAD,
        spellcheck: false,
      },
    })
    win.once('ready-to-show', () => {
      win.show()
      if (firstShow && process.platform === 'darwin') app.focus({ steal: true })
      firstShow = false
      log('The window is shown.')
      emitEvent({ type: 'window-shown', window: win })
    })
    // Track main-frame HTTP response status for smoke-test verification; <= 0 means no HTTP answer.
    let status = null
    win.webContents.on('did-navigate', (_event, _url, httpResponseCode) => {
      status = httpResponseCode > 0 ? httpResponseCode : null
    })
    win.webContents.on('did-finish-load', () => {
      const url = win.webContents.getURL()
      emitEvent({ type: 'page-loaded', url, status, window: win })
    })
    win.webContents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit') return
      log(`Renderer process stopped unexpectedly: ${details.reason}.`)
      void showCrash(`The window stopped (${details.reason}).`, details.exitCode, lastTail)
    })
    win.on('closed', () => {
      if (mainWindow === win) mainWindow = null
    })
    return win
  }

  async function showCrash(reason, code, output = []) {
    readyAnnouncement = null
    crashHtml = crashPageHtml({
      productName: PRODUCT_NAME,
      reason,
      code,
      output,
      logFile: logger.file,
    })
    log(`Crash screen: ${reason}${code === undefined || code === null ? '' : ` (exit code ${code})`}`)
    if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createMainWindow()
    await mainWindow.loadURL(CRASH_URL).catch((error) => {
      log(`Failed to load crash screen: ${error instanceof Error ? error.message : String(error)}`)
    })
    if (!mainWindow.isVisible()) mainWindow.show()
    emitEvent({ type: 'crash-screen', reason, code: code ?? null, window: mainWindow })
  }

  function readAboutInfo() {
    let notices = null
    let noticesError
    if (existsSync(noticesFile)) {
      try {
        notices = parseNotices(readFileSync(noticesFile, 'utf8'))
      } catch (error) {
        noticesError = `The notices could not be read: ${error instanceof Error ? error.message : String(error)}`
      }
    } else {
      noticesError = 'Open-source notices are available in Settings > About & licenses.'
    }
    return {
      productName: PRODUCT_NAME,
      version: app.getVersion(),
      license: APP_LICENSE,
      copyright: APP_COPYRIGHT,
      homepage: APP_HOMEPAGE,
      runtime: {
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
      },
      notices,
      noticesError,
      canOpenNotices: notices !== null,
    }
  }

  function showAbout() {
    if (aboutWindow && !aboutWindow.isDestroyed()) {
      aboutWindow.focus()
      return aboutWindow
    }
    aboutHtml = aboutPageHtml(readAboutInfo())
    const win = new BrowserWindow({
      width: 640,
      height: 720,
      title: `About ${PRODUCT_NAME}`,
      parent: mainWindow ?? undefined,
      autoHideMenuBar: true,
      backgroundColor: windowBackgroundColor(),
      show: false,
      icon: iconPath,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        preload: SHELL_PRELOAD,
        spellcheck: false,
      },
    })
    win.setMenu(null)
    win.once('ready-to-show', () => win.show())
    win.on('closed', () => {
      if (aboutWindow === win) aboutWindow = null
    })
    aboutWindow = win
    void win.loadURL(ABOUT_URL)
    return win
  }

  function buildMenu() {
    const about = { label: `About ${PRODUCT_NAME}`, click: () => showAbout() }
    const view = {
      label: 'View',
      submenu: [
        { role: 'reload' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    }
    const template = process.platform === 'darwin'
      ? [
          {
            label: PRODUCT_NAME,
            submenu: [
              about,
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { label: `Quit ${PRODUCT_NAME}`, accelerator: 'Cmd+Q', click: () => app.quit() },
            ],
          },
          { role: 'editMenu' },
          view,
          { role: 'windowMenu' },
        ]
      : [
          { label: 'File', submenu: [{ label: 'Quit', accelerator: 'Ctrl+Q', click: () => app.quit() }] },
          { role: 'editMenu' },
          view,
          { label: 'Help', submenu: [about] },
        ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  }

  async function ensureCarriedServices() {
    if (!app.isPackaged) return
    const servicesDir = join(process.resourcesPath, 'services')
    if (!existsSync(servicesDir)) return
    try {
      await installServices({
        resources: process.resourcesPath,
        client: {
          app: APP_ID,
          productName: PRODUCT_NAME,
          version: app.getVersion(),
          program: app.getPath('exe'),
        },
        log: (line) => log(`services: ${line}`),
      })
    } catch (error) {
      log(`services: shared services install skipped: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async function launchServer() {
    const deadline = Date.now() + LOCKED_WAIT_MS
    let announcement = null
    for (;;) {
      try {
        announcement = await startStudyServer()
        break
      } catch (error) {
        // 3: another Study holds the data folder. A CLI or MCP session releases it when idle.
        if (error?.exitCode !== 3 || Date.now() >= deadline || shuttingDown) throw error
        await new Promise((resolveWait) => setTimeout(resolveWait, 1_000))
      }
    }
    if (shuttingDown) return
    readyAnnouncement = announcement
    emitEvent({ type: 'server-ready', announcement: { app: APP_ID, url: announcement.url } })
    await setSessionCookieWithTimeout(announcement)
    if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createMainWindow()
    await mainWindow.loadURL(announcement.url)
  }

  async function setSessionCookieWithTimeout(announcement) {
    let timer
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The sign-in cookie was not stored in time.')), COOKIE_TIMEOUT_MS)
    })
    try {
      await Promise.race([
        session.defaultSession.cookies.set({
          url: announcement.url,
          name: announcement.cookie.name,
          value: announcement.cookie.value,
          httpOnly: true,
          sameSite: 'strict',
          path: '/',
        }),
        timeout,
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  async function restartApplication() {
    if (restarting) return restarting
    restarting = (async () => {
      readyAnnouncement = null
      crashHtml = ''
      const stopResult = await stopServer()
      if (!stopResult.stopped) {
        const reason = stopResult.message
          || 'The previous study server is still shutting down. Wait a moment or quit and reopen Minnex Study.'
        await showCrash(reason, null, lastTail)
        return
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        await mainWindow.loadURL(STARTING_URL).catch(() => undefined)
      }
      try {
        await launchServer()
      } catch (error) {
        if (shuttingDown) return
        const message = error instanceof Error ? error.message : String(error)
        await showCrash(message, error?.exitCode, lastTail)
      }
    })().finally(() => {
      restarting = null
    })
    return restarting
  }

  function startStudyServer() {
    const serverPath = app.isPackaged
      ? join(process.resourcesPath, 'server', 'study-server.mjs')
      : join(repositoryRoot, 'server', 'study-server.mjs')
    const args = developmentMode ? ['--dev'] : []
    log(`Starting study server (${serverPath}).`)
    const child = utilityProcess.fork(serverPath, args, {
      serviceName: 'minnex-study-server',
      stdio: 'pipe',
      env: buildServerEnvironment({ env: process.env }),
    })
    let announced = false
    const reader = createReadyLineReader({
      onLine: (line) => {
        log(`server stdout: ${line}`)
      },
    })
    const stderrTail = []
    let errors = ''
    return new Promise((resolveReady, rejectReady) => {
      let ready = null
      let cookie = null
      const captureTail = () => {
        lastTail = [...reader.tail(), ...stderrTail].slice(-40)
        return lastTail
      }
      const timer = setTimeout(() => {
        captureTail()
        void stopServer()
        rejectReady(new Error('The study server did not announce a loopback ready URL.'))
      }, smoke ? 180_000 : READY_TIMEOUT_MS)

      serverLifecycle.attach(child, {
        onUnexpectedExit: (code) => {
          clearTimeout(timer)
          captureTail()
          if (shuttingDown) return
          if (!announced) {
            const reason = errors.trim() || `The study server exited before it was ready (${code ?? 'unknown'}).`
            rejectReady(Object.assign(new Error(reason), { exitCode: code }))
            return
          }
          if (restarting) return
          void showCrash(`The ${PRODUCT_NAME} server stopped unexpectedly.`, code, lastTail)
        },
      })

      child.on('message', (message) => {
        if (!message || typeof message !== 'object') return
        if (message.type === 'page-cookie' && typeof message.name === 'string' && typeof message.value === 'string') {
          cookie = { name: message.name, value: message.value }
          if (ready) announce()
          return
        }
        if (message.type === 'app-updates:set-offline-only') {
          updateManager?.setOfflineOnly(Boolean(message.offlineOnly))
          return
        }
        if (message.type === 'app-updates:request' && typeof message.requestId === 'string') {
          const reply = (payload) => {
            try {
              child.postMessage({ type: 'app-updates:response', requestId: message.requestId, ...payload })
            } catch {
              // Child may have exited.
            }
          }
          if (!updateManager) {
            reply({ ok: false, status: 503, code: 'updater-unavailable', error: 'Desktop updater is still initializing.' })
            return
          }
          const runAction = async () => {
            switch (message.action) {
              case 'status':
                if (typeof message.payload?.offlineOnly === 'boolean') {
                  updateManager.setOfflineOnly(message.payload.offlineOnly)
                }
                return updateManager.getSnapshot()
              case 'set-settings':
                return updateManager.setSettings(message.payload ?? {})
              case 'check':
                if (typeof message.payload?.offlineOnly === 'boolean') {
                  updateManager.setOfflineOnly(message.payload.offlineOnly)
                }
                return updateManager.checkNow({ userInitiated: true })
              case 'install':
                return updateManager.installUpdate()
              case 'restore-prev':
                return updateManager.restorePreviousVersion()
              default:
                throw new Error(`Unknown update action: ${String(message.action)}`)
            }
          }
          runAction().then(
            (result) => reply({ ok: true, result }),
            (error) => reply({ ok: false, status: 400, code: error?.code ?? 'update-error', error: error instanceof Error ? error.message : String(error) }),
          )
        }
      })
      child.stdout?.on('data', (chunk) => {
        const line = reader.push(chunk)
        if (!line || ready) return
        ready = line
        if (cookie) announce()
      })
      child.stderr?.on('data', (chunk) => {
        const text = String(chunk)
        errors = (errors + text).slice(-4000)
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) {
            stderrTail.push(line.slice(0, 500))
            if (stderrTail.length > 40) stderrTail.shift()
            log(`server stderr: ${line}`)
          }
        }
        if (!app.isPackaged) process.stderr.write(chunk)
      })
      function announce() {
        if (announced) return
        announced = true
        clearTimeout(timer)
        resolveReady({ ...ready, cookie })
      }
    })
  }

  function stopServer() {
    return serverLifecycle.stopServer()
  }

  app.whenReady().then(async () => {
    const ses = session.defaultSession
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    ses.setPermissionCheckHandler(() => false)
    ses.protocol.handle(SHELL_SCHEME, (request) => {
      const { pathname } = new URL(request.url)
      const html = pathname === '/crash'
        ? crashHtml
        : pathname === '/about'
          ? aboutHtml
          : pathname === '/starting'
            ? startingHtml()
            : ''
      if (!html) return new Response('Not found', { status: 404 })
      return new Response(html, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': SHELL_CSP,
        },
      })
    })
    ipcMain.handle('minnex-shell:restart', (event) => {
      if (!isShellPage(event.senderFrame?.url) || event.sender !== mainWindow?.webContents) return false
      void restartApplication()
      return true
    })
    ipcMain.handle('minnex-shell:quit', (event) => {
      if (!isShellPage(event.senderFrame?.url)) return false
      app.quit()
      return true
    })
    ipcMain.handle('minnex-shell:open-notices', async (event) => {
      if (!isShellPage(event.senderFrame?.url) || !existsSync(noticesFile)) return false
      const problem = await shell.openPath(dirname(noticesFile))
      return problem === ''
    })
    ipcMain.handle(FOLDER_PICKER_CHANNEL, async (event, rawOptions) => handlePickFolderRequest(
      {
        localPort: readyAnnouncement?.port ?? null,
        window: mainWindow,
        windowDestroyed: mainWindow ? mainWindow.isDestroyed() : true,
        windowWebContents: mainWindow?.webContents ?? null,
        showOpenDialog: (win, dialogOptions) => dialog.showOpenDialog(win, dialogOptions),
      },
      {
        sender: event.sender,
        senderFrameUrl: event.senderFrame?.url,
        isMainFrame: event.senderFrame ? event.senderFrame.parent === null : false,
        options: rawOptions,
      },
    ))

    buildMenu()
    mainWindow = createMainWindow()
    await mainWindow.loadURL(STARTING_URL)
    await initUpdateManager()
    await ensureCarriedServices()
    try {
      await launchServer()
    } catch (error) {
      if (shuttingDown) return
      const message = error instanceof Error ? error.message : String(error)
      await showCrash(message, error?.exitCode, lastTail)
    }
  }).catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    log(`Start failed: ${message}`)
    void showCrash(message, undefined, lastTail)
  })
}
