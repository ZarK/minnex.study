// Contract and unit tests for Wave E Study UI:
// - Typed API clients (src/resources/network-api.ts, src/resources/apps-api.ts) using apiUrl(...)
// - MinnexAppSwitcher canonical W1.27 iconography, pixel-identical #64 geometry, gateway vs local handoff
// - Presence across all 4 modalities (desktop expanded, desktop collapsed, mobile, first-run setup)
// - Settings -> Devices & sharing 6-tab layout, remoteViewer / Node-offline / active-pairing states,
//   and zero dangerouslySetInnerHTML across all switcher & settings components.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  FALLBACK_STUDY_APPS_RESPONSE,
  clearInstalledAppsCache,
  fetchInstalledApps,
  normalizeGatewayPath,
  normalizeInstalledAppsResponse,
  openInstalledApp,
  resolveAppSwitchAction,
} from '../src/resources/apps-api.ts'
import {
  appendStudyAppParam,
  closePairingSession,
  createPairingSession,
  deviceKindLabel,
  fetchNetworkStatus,
  formatCountdown,
  formatPairingCode,
  hasTailscaleSupport,
  normalizeNetworkStatus,
  remainingPairingSeconds,
  renamePairedDevice,
  revokePairedDevice,
  sortPairingAddresses,
  toSafeSvgDataUrl,
  updateComputerName,
  updateNetworkSettings,
} from '../src/resources/network-api.ts'
import { SETTINGS_TABS, parseAppRoute, serializeAppRoute } from '../src/screens/app-routes.ts'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

function fakeResponse(body, { status = 200, ok = status >= 200 && status < 300 } = {}) {
  return {
    ok,
    status,
    async json() {
      return body
    },
  }
}

function withBasePathMeta(basePath, fn) {
  const previousDocument = globalThis.document
  globalThis.document = {
    querySelector(selector) {
      if (selector === 'meta[name="minnex-base-path"]' && basePath !== null) {
        return { getAttribute: (name) => (name === 'content' ? basePath : null) }
      }
      return null
    },
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.document = previousDocument
    })
}

// --- pure helpers & XSS hygiene ---------------------------------------------------------

test('toSafeSvgDataUrl encodes valid QR SVG and rejects unsafe markup', () => {
  const cleanSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25"><rect width="25" height="25" fill="#fff"/><path d="M1 1h3v3H1z" fill="#000"/></svg>'
  const dataUrl = toSafeSvgDataUrl(cleanSvg)
  assert.ok(dataUrl?.startsWith('data:image/svg+xml;charset=utf-8,'))
  assert.ok(dataUrl.includes(encodeURIComponent('<rect')))

  assert.equal(toSafeSvgDataUrl(''), null)
  assert.equal(toSafeSvgDataUrl(null), null)
  assert.equal(toSafeSvgDataUrl('<div>not svg</div>'), null)
  assert.equal(toSafeSvgDataUrl('<svg><script>alert(1)</script></svg>'), null)
  assert.equal(toSafeSvgDataUrl('<svg onload="alert(1)"></svg>'), null)
  assert.equal(toSafeSvgDataUrl('<svg><a href="javascript:alert(1)"></a></svg>'), null)
  assert.equal(toSafeSvgDataUrl('<svg><foreignObject></foreignObject></svg>'), null)
})

test('network helpers format codes, countdowns, studyPairUrl, addresses, and Tailscale support', () => {
  assert.equal(
    appendStudyAppParam('https://my-mac.ts.net:34500/pair?invite=inv_0123456789abcdef#code=ABCDEFGH'),
    'https://my-mac.ts.net:34500/pair?app=study&invite=inv_0123456789abcdef#code=ABCDEFGH',
  )
  assert.equal(
    appendStudyAppParam('https://my-mac.ts.net:34500/pair?code=ABCDEFGH'),
    'https://my-mac.ts.net:34500/pair?app=study#code=ABCDEFGH',
  )
  assert.equal(
    appendStudyAppParam('https://my-mac.ts.net:34500/pair?app=study&invite=inv_01#code=ABCDEFGH'),
    'https://my-mac.ts.net:34500/pair?app=study&invite=inv_01#code=ABCDEFGH',
  )
  assert.equal(appendStudyAppParam('http://192.168.1.20:34501/pair?code=ABCDEFGH'), '')
  assert.equal(formatPairingCode('abcdefgh'), 'ABCD-EFGH')
  assert.equal(formatPairingCode('ABCD-EFGH'), 'ABCD-EFGH')
  assert.equal(formatCountdown(599), '9:59')
  assert.equal(formatCountdown(5), '0:05')
  assert.equal(formatCountdown(-10), '0:00')
  assert.equal(remainingPairingSeconds('2026-12-26T10:10:00Z', Date.parse('2026-12-26T10:05:30Z')), 270)
  assert.equal(remainingPairingSeconds('2026-12-26T10:00:00Z', Date.parse('2026-12-26T10:05:30Z')), 0)
  assert.equal(deviceKindLabel('mobile-browser'), 'Mobile browser')
  assert.equal(deviceKindLabel('desktop'), 'Desktop app')
  assert.equal(deviceKindLabel('browser'), 'Web browser')

  const sorted = sortPairingAddresses([
    { address: 'my-mac.ts.net', kind: 'tailscale', label: 'Tailscale', isTailscale: true, gatewayUrl: '', pairUrl: '', studyPairUrl: '', qrSvg: '' },
    { address: '192.168.1.42', kind: 'lan', label: 'Local Wi-Fi', isTailscale: false, gatewayUrl: '', pairUrl: '', studyPairUrl: '', qrSvg: '' },
    { address: '10.0.0.12', kind: 'lan', label: 'Local Wi-Fi', isTailscale: false, gatewayUrl: '', pairUrl: '', studyPairUrl: '', qrSvg: '' },
  ])
  assert.deepEqual(
    sorted.map((item) => item.label),
    ['Local Wi-Fi (192.168.1.42)', 'Local Wi-Fi (10.0.0.12)', 'Tailscale'],
  )

  const statusWithTailscale = normalizeNetworkStatus({
    available: true,
    addresses: [{ address: 'my-mac.ts.net', kind: 'tailscale', label: 'Tailscale' }],
  })
  assert.equal(hasTailscaleSupport(statusWithTailscale), true)
  const statusWithoutTailscale = normalizeNetworkStatus({
    available: true,
    addresses: [{ address: '192.168.1.42', kind: 'lan', label: 'Local Wi-Fi' }],
  })
  assert.equal(hasTailscaleSupport(statusWithoutTailscale), false)
})

// --- network-api & apps-api under both "/" and "/study/" --------------------------------

test('network-api routes every endpoint through apiUrl under both / and /study/', async () => {
  const sampleQr = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'

  for (const basePath of ['/', '/study/']) {
    const prefix = basePath === '/' ? '' : '/study'
    await withBasePathMeta(basePath, async () => {
      const calls = []
      const status = await fetchNetworkStatus({
        fetch: async (url, init) => {
          calls.push([init?.method ?? 'GET', url])
          return fakeResponse({
            available: true,
            remoteViewer: false,
            viaGateway: basePath === '/study/',
            computerName: 'Study Desk Mac',
            enabled: true,
            tlsMode: 'tailscale',
            tailscaleEnabled: true,
            tailscaleOnly: false,
            addresses: [
              { address: '192.168.1.20', kind: 'lan', label: 'Local Wi-Fi' },
              { address: 'study-desk.ts.net', kind: 'tailscale', label: 'Tailscale' },
            ],
            devices: [
              { id: 'dev_1', label: 'iPad Pro', kind: 'mobile-browser', createdAt: '2026-12-20T09:00:00Z', lastActiveAt: '2026-12-26T07:00:00Z' },
            ],
          })
        },
      })
      assert.equal(status.available, true)
      assert.equal(status.computerName, 'Study Desk Mac')
      assert.equal(status.devices.length, 1)
      assert.equal(status.devices[0].label, 'iPad Pro')

      await updateNetworkSettings(
        { enabled: true, tailscaleOnly: true },
        {
          fetch: async (url, init) => {
            calls.push([init.method, url])
            assert.deepEqual(JSON.parse(init.body), { enabled: true, tailscaleOnly: true })
            return fakeResponse({ available: true, enabled: true, tailscaleOnly: true })
          },
        },
      )

      const renamedHost = await updateComputerName('Study Desk', {
        fetch: async (url, init) => {
          calls.push([init.method, url])
          assert.deepEqual(JSON.parse(init.body), { computerName: 'Study Desk' })
          return fakeResponse({ computerName: 'Study Desk' })
        },
      })
      assert.equal(renamedHost.computerName, 'Study Desk')

      const session = await createPairingSession(undefined, {
        fetch: async (url, init) => {
          calls.push([init.method, url])
          return fakeResponse({
            inviteId: 'inv_0123456789abcdef',
            usageMode: 'single_use',
            code: 'ABCDEFGH',
            expiresAt: '2026-12-26T08:00:00Z',
            pairUrl: 'https://study-desk.ts.net:34500/pair?invite=inv_0123456789abcdef#code=ABCDEFGH',
            qrSvg: sampleQr,
            addresses: [
              {
                address: '192.168.1.20',
                kind: 'lan',
                label: 'Local Wi-Fi',
                pairUrl: 'https://192.168.1.20:34500/pair?invite=inv_0123456789abcdef#code=ABCDEFGH',
                studyPairUrl: 'https://192.168.1.20:34500/pair?app=study&invite=inv_0123456789abcdef#code=ABCDEFGH',
                viewerPairUrl: 'http://192.168.1.20:34501/pair?code=ABCDEFGH',
                qrSvg: sampleQr,
              },
            ],
          })
        },
      })
      assert.equal(session.formattedCode, 'ABCD-EFGH')
      assert.equal(session.inviteId, 'inv_0123456789abcdef')
      assert.equal(session.usageMode, 'single_use')
      assert.equal(session.requireHttps, true)
      assert.equal(session.studyPairUrl, 'https://study-desk.ts.net:34500/pair?app=study&invite=inv_0123456789abcdef#code=ABCDEFGH')
      assert.equal(session.addresses[0].studyPairUrl, 'https://192.168.1.20:34500/pair?app=study&invite=inv_0123456789abcdef#code=ABCDEFGH')

      await closePairingSession({
        fetch: async (url, init) => {
          calls.push([init.method, url])
          return fakeResponse({ active: false })
        },
      })

      const renamedDevice = await renamePairedDevice('dev_1', 'Reading iPad', {
        fetch: async (url, init) => {
          calls.push([init.method, url])
          assert.deepEqual(JSON.parse(init.body), { label: 'Reading iPad' })
          return fakeResponse({ id: 'dev_1', label: 'Reading iPad', kind: 'mobile-browser' })
        },
      })
      assert.equal(renamedDevice.label, 'Reading iPad')

      const revoked = await revokePairedDevice('dev_1', {
        fetch: async (url, init) => {
          calls.push([init.method, url])
          return fakeResponse({ revoked: true, id: 'dev_1' })
        },
      })
      assert.equal(revoked.revoked, true)

      assert.deepEqual(calls, [
        ['GET', `${prefix}/api/network/status`],
        ['PUT', `${prefix}/api/network/settings`],
        ['PUT', `${prefix}/api/network/computer-name`],
        ['POST', `${prefix}/api/network/pair`],
        ['DELETE', `${prefix}/api/network/pair`],
        ['PATCH', `${prefix}/api/network/devices/dev_1`],
        ['DELETE', `${prefix}/api/network/devices/dev_1`],
      ])
    })
  }
})

test('apps-api resolves gateway SSO vs local handoff and prefixes /api/apps calls cleanly', async () => {
  clearInstalledAppsCache()

  // Gateway mode navigates directly to gatewayPath; local mode calls /open or shows calm not-running note.
  const photosRunning = {
    id: 'photos',
    name: 'Minnex Photos',
    version: '0.8.0',
    running: true,
    current: false,
    gatewayPath: '/photos/',
    canOpenLocally: true,
  }
  const photosStopped = { ...photosRunning, running: false, canOpenLocally: false }
  const studyCurrent = FALLBACK_STUDY_APPS_RESPONSE.apps[0]

  assert.deepEqual(resolveAppSwitchAction(studyCurrent, { currentApp: 'study', viaGateway: false }), { kind: 'current' })
  assert.deepEqual(resolveAppSwitchAction(photosRunning, { currentApp: 'study', viaGateway: true }), {
    kind: 'navigate',
    url: '/photos/',
  })
  assert.deepEqual(resolveAppSwitchAction(photosStopped, { currentApp: 'study', viaGateway: true }), {
    kind: 'navigate',
    url: '/photos/',
  })
  assert.deepEqual(resolveAppSwitchAction(photosRunning, { currentApp: 'study', viaGateway: false }), {
    kind: 'open-local',
    appId: 'photos',
  })
  const stoppedAction = resolveAppSwitchAction(photosStopped, { currentApp: 'study', viaGateway: false })
  assert.equal(stoppedAction.kind, 'not-running')
  assert.match(stoppedAction.message, /Minnex Photos/)

  // Guard against open redirect paths.
  assert.equal(normalizeGatewayPath('//evil.example/photos', 'photos'), '/photos/')
  assert.equal(normalizeGatewayPath('/photos', 'photos'), '/photos/')

  // Ensure study is always present in normalized responses.
  const normalized = normalizeInstalledAppsResponse({ currentApp: 'study', apps: [photosRunning] })
  assert.equal(normalized.apps[0].id, 'study')
  assert.equal(normalized.apps[1].id, 'photos')

  await withBasePathMeta('/study/', async () => {
    const fetched = await fetchInstalledApps({
      fetch: async (url) => {
        assert.equal(url, '/study/api/apps')
        return fakeResponse({
          currentApp: 'study',
          viaGateway: true,
          remoteViewer: true,
          computerName: 'Home Studio',
          apps: [studyCurrent, photosRunning],
        })
      },
    })
    assert.equal(fetched.viaGateway, true)
    assert.equal(fetched.remoteViewer, true)
    assert.equal(fetched.computerName, 'Home Studio')
    assert.equal(fetched.apps.length, 2)

    const opened = await openInstalledApp('photos', {
      fetch: async (url, init) => {
        assert.equal(url, '/study/api/apps/photos/open')
        assert.equal(init.method, 'POST')
        return fakeResponse({ url: 'http://127.0.0.1:41234/auth?code=one-time-token' })
      },
    })
    assert.equal(opened.url, 'http://127.0.0.1:41234/auth?code=one-time-token')

    // Reject unsafe launch URLs and invalid app IDs.
    await assert.rejects(
      () => openInstalledApp('../etc', { fetch: async () => fakeResponse({}) }),
      /Invalid Minnex app identifier/,
    )
    await assert.rejects(
      () =>
        openInstalledApp('photos', {
          fetch: async () => fakeResponse({ url: 'javascript:alert(1)' }),
        }),
      /unsupported launch link/i,
    )
  })
})

// --- settings route & tab contracts -----------------------------------------------------

test('settings route includes devices tab and round-trips #/settings?tab=devices', () => {
  assert.deepEqual([...SETTINGS_TABS], ['storage', 'appearance', 'updates', 'devices', 'privacy', 'about'])
  assert.equal(serializeAppRoute({ view: 'settings', settingsTab: 'devices' }), '#/settings?tab=devices')
  assert.deepEqual(parseAppRoute('#/settings?tab=devices'), { view: 'settings', settingsTab: 'devices' })
})

// --- UI source contracts: switcher geometry, W1.27 icons, all 4 modalities, zero XSS ----

test('MinnexAppSwitcher implements canonical W1.27 Study trigger mark, drawer M brand footer, pixel-identical #64 geometry, and accessible menu controls', async () => {
  const switcher = await read('src/components/layout/MinnexAppSwitcher.tsx')

  // Canonical W1.27 Study open-book app mark in the top-left trigger (24x24, optically padded viewBox,
  // stroke-width 1.25, terracotta light/dark dot #95421d / #d47a52 with zero right-edge clipping).
  assert.match(switcher, /export function MinnexStudyMarkSvg/)
  assert.match(switcher, /viewBox="-0\.8 -0\.5 26 26"/)
  assert.match(switcher, /M12\.13 4\.31 V19\.28 M12\.13 4\.31 C13\.7 2\.9 16\.6 2\.2 19\.2 2\.3 C21\.3 2\.4 23 2\.8 23\.3 3\.6 V15\.2 M12\.13 4\.31 C10\.6 2\.9 7\.6 2\.2 5\.2 2\.3 C2\.9 2\.4 1 3 0\.5 3\.9 V17\.68 C4\.6 17\.3 9\.6 17\.8 12\.13 19\.28 C14\.5 20\.2 14\.4 22\.7 12\.13 22\.7 C9\.9 22\.7 9\.8 20\.2 12\.13 19\.28 C14\.4 17\.8 18\.2 17\.4 20\.38 17\.81/)
  assert.match(switcher, /cx="23\.03" cy="18\.34" r="1\.4" fill=\{dotColor\}/)
  assert.match(switcher, /strokeWidth="1\.25"/)
  assert.match(
    switcher,
    /data-app-switcher=\{placement\}[\s\S]*?<MinnexStudyMarkSvg size=\{24\} dotColor=\{light \? '#95421d' : '#d47a52'\} className="shrink-0" \/>/,
  )
  assert.doesNotMatch(
    switcher,
    /data-app-switcher=\{placement\}[\s\S]{0,1200}<MinnexMarkSvg/,
  )

  // Canonical Master M trail mark geometry & terracotta light/dark waypoints.
  assert.match(switcher, /viewBox="0 0 24 24"/)
  assert.match(switcher, /M5 19\.5 V7\.2 C5 5\.4 6\.2 4\.6 7\.4 6 L13\.6 14 C14\.6 15\.5 14\.05 17 12 17 C9\.95 17 9\.4 15\.5 10\.4 14 L16\.6 6 C17\.8 4\.6 19 5\.4 19 7\.2 V16/)
  assert.match(switcher, /cx="19" cy="18\.48" r="1\.35"/)
  assert.match(switcher, /#95421d/)
  assert.match(switcher, /#d47a52/)

  // Bottom drawer footer ALWAYS renders the canonical Master M mark (18x18, strokeWidth 1.35) + muted "minnex"
  // on the left (host, remoteViewer, and Setup), while gating "Devices & sharing" on showSharingFooter.
  const footerStart = switcher.indexOf('data-switcher-footer=""')
  assert.ok(footerStart > 0, 'missing always-rendered drawer footer')
  const footerBlock = switcher.slice(footerStart)
  const brandIndex = footerBlock.indexOf('data-switcher-brand=""')
  const sharingGateIndex = footerBlock.indexOf('{showSharingFooter ?')
  assert.ok(brandIndex > 0, 'missing Minnex brand lockup in drawer footer')
  assert.ok(sharingGateIndex > brandIndex, 'Minnex M brand lockup must render unconditionally before showSharingFooter gate')
  assert.match(footerBlock, /mt-\[4px\] flex items-center justify-between gap-\[8px\] border-t pt-\[8px\] pr-\[10px\] pb-\[4px\] pl-\[10px\]/)
  assert.match(footerBlock, /<MinnexMarkSvg[\s\S]*?size=\{18\}[\s\S]*?strokeWidth=\{1\.35\}[\s\S]*?dotColor=\{light \? '#95421d' : '#d47a52'\}/)
  assert.match(footerBlock, /text-reading text-\[12px\] leading-none font-medium tracking-\[-0\.01em\][\s\S]*?>\s*minnex\s*</)
  assert.match(footerBlock, /Devices &amp; sharing/)

  // All 8 canonical W1.27 suite pigments.
  for (const hex of ['#a9761b', '#95421d', '#a53f5b', '#1f5b73', '#3f7059', '#6a7043', '#3f4e8c', '#3b6a9a']) {
    assert.ok(switcher.includes(hex), `missing canonical suite pigment ${hex}`)
  }

  // Exact pixel-identical #64 button & drawer metrics.
  assert.match(switcher, /h-\[36px\] w-\[36px\]/)
  assert.match(switcher, /rounded-\[10px\]/)
  assert.match(switcher, /after:-inset-\[4px\]/)
  assert.match(switcher, /fixed top-\[52px\] left-\[12px\] z-\[60\]/)
  assert.match(switcher, /w-\[272px\] max-w-\[calc\(100vw-24px\)\]/)
  assert.match(switcher, /rounded-\[14px\] border p-\[8px\]/)
  assert.match(switcher, /min-h-\[48px\]/)
  assert.match(switcher, /h-\[32px\] w-\[32px\]/)
  assert.match(switcher, /h-\[6px\] w-\[6px\]/)
  assert.match(switcher, /fixed top-\[10px\] left-\[12px\] z-40/)

  // Accessibility, keyboard handling, single-app hint, and Devices & sharing footer gate.
  assert.match(switcher, /aria-label="Minnex apps"/)
  assert.match(switcher, /aria-haspopup="menu"/)
  assert.match(switcher, /aria-expanded=\{open\}/)
  assert.match(switcher, /role="menu"/)
  assert.match(switcher, /role="menuitem"/)
  assert.match(switcher, /ArrowDown/)
  assert.match(switcher, /ArrowUp/)
  assert.match(switcher, /Escape/)
  assert.match(switcher, /Other installed Minnex apps on this computer appear here\./)
  assert.match(switcher, /Devices &amp; sharing/)
  assert.match(switcher, /settingsTab: 'devices'/)
  assert.match(switcher, /!hideSharingLink && !effectiveState\.remoteViewer/)

  // Gateway vs local open behavior (semantic <a href> SSO link when viaGateway).
  assert.match(switcher, /href=\{gatewayHref\}/)
  assert.match(switcher, /window\.location\.assign\(action\.url\)/)
  assert.match(switcher, /openInstalledApp\(app\.id\)/)
  assert.match(switcher, /window\.open\(result\.url, '_blank', 'noopener,noreferrer'\)/)
})

test('MinnexAppSwitcher is mounted on all four modalities with exact #64 corner placement', async () => {
  const rail = await read('src/components/layout/WorkspaceNavigation.tsx')
  assert.match(rail, /<MinnexAppSwitcher placement="rail-collapsed" \/>/)
  assert.match(rail, /<MinnexAppSwitcher placement="rail-expanded" \/>/)
  assert.match(rail, /h-\[56px\] shrink-0 items-center gap-\[6px\] border-b panel-divider px-\[12px\]/)

  const phone = await read('src/components/layout/PhoneNavigation.tsx')
  assert.match(phone, /<MinnexAppSwitcher placement="mobile" \/>/)
  assert.match(phone, /min-h-\[56px\] items-center gap-\[6px\] px-\[12px\]/)

  const shell = await read('src/components/layout/ApplicationShell.tsx')
  assert.match(shell, /railCollapsed \? 'w-\[56px\]' :/)

  const setup = await read('src/screens/FirstRunSetupWorkspace.tsx')
  assert.match(setup, /<MinnexAppSwitcher placement="setup" hideSharingLink \/>/)
})

test('SettingsWorkspace has all 6 tabs, Devices & sharing states, apiUrl clients, and zero dangerouslySetInnerHTML', async () => {
  const settings = await read('src/screens/SettingsWorkspace.tsx')
  const switcher = await read('src/components/layout/MinnexAppSwitcher.tsx')
  const networkApi = await read('src/resources/network-api.ts')
  const appsApi = await read('src/resources/apps-api.ts')

  // All 6 tabs in exact order and widened single-row pill layout.
  const tabLabels = [
    'Library & storage',
    'Reading & appearance',
    'Packs & updates',
    'Devices & sharing',
    'Online & privacy',
    'About & licenses',
  ]
  let previousIndex = -1
  for (const label of tabLabels) {
    const idx = settings.indexOf(`label: '${label}'`)
    assert.ok(idx > previousIndex, `expected tab "${label}" in order`)
    previousIndex = idx
  }
  assert.match(settings, /max-w-\[58rem\]/)
  assert.match(settings, /px-2\.5 py-1\.5 text-\[13px\].*sm:px-3/)

  // Remote viewer, Node-offline, and host pairing/device management states.
  assert.match(settings, /You are viewing Study from a paired device/)
  assert.match(settings, /Minnex Node is not running on this computer/)
  assert.match(settings, /Check again/)
  assert.match(settings, /Allow access from other devices/)
  assert.match(settings, /Tailscale only/)
  assert.match(settings, /Create pairing QR code/)
  assert.match(settings, /Close pairing window/)
  assert.match(settings, /Close invite/)
  assert.match(settings, /data-testid="pairing-usage-mode-selector"/)
  assert.match(settings, /data-testid="pairing-usage-mode"/)
  assert.match(settings, /One device/)
  assert.match(settings, /Multiple devices until closed/)
  assert.match(settings, /Closes automatically after one device joins\./)
  assert.match(settings, /Multiple devices can join until you close this code\./)
  assert.match(settings, /createPairingSession\(\{ usageMode: mode \}\)/)
  assert.match(settings, /Copy link/)
  assert.match(settings, /Paired devices/)
  assert.match(settings, /Confirm revoke/)
  assert.match(settings, /toSafeSvgDataUrl\(/)
  assert.match(settings, /<img[\s\S]{0,120}src=\{qrDataUrl\}/)

  // Zero dangerouslySetInnerHTML anywhere in our components.
  assert.doesNotMatch(settings, /dangerouslySetInnerHTML/)
  assert.doesNotMatch(switcher, /dangerouslySetInnerHTML/)

  // Every API fetch in network-api.ts and apps-api.ts goes through apiUrl(...).
  assert.match(networkApi, /import \{ apiUrl \} from '\.\/api-url\.ts'/)
  assert.match(appsApi, /import \{ apiUrl \} from '\.\/api-url\.ts'/)
  assert.doesNotMatch(networkApi, /fetch(?:er)?\(\s*['"`]\/api\//)
  assert.doesNotMatch(appsApi, /fetch(?:er)?\(\s*['"`]\/api\//)
})
