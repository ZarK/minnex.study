// Wave G responsive orientation, phone landscape, iPad, and Surface Book 2 hybrid tablet tests.
// Covers the unified 4-state shell layout matrix (src/components/layout/shell-layout.ts),
// non-destructive tablet portrait auto-collapse, laptop >= 64rem (1024px) in-flow docked side
// panels without inert/scrim, non-blocking tablet/phone-landscape overlay, and phone-portrait sheet.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  DESKTOP_MIN_WIDTH_PX,
  DOCKED_PANEL_MIN_WIDTH_REM,
  PHONE_LANDSCAPE_MAX_HEIGHT_PX,
  TABLET_MIN_WIDTH_PX,
  resolveAtlasDetailsPresentation,
  resolveEffectiveRailCollapsed,
  resolveShellLayoutMode,
  shellLayoutFlags,
} from '../src/components/layout/shell-layout.ts'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('resolveShellLayoutMode maps real device viewports cleanly into the 4-state matrix', () => {
  assert.equal(TABLET_MIN_WIDTH_PX, 720)
  assert.equal(DESKTOP_MIN_WIDTH_PX, 1024)
  assert.equal(PHONE_LANDSCAPE_MAX_HEIGHT_PX, 500)
  assert.equal(DOCKED_PANEL_MIN_WIDTH_REM, 64)

  // Mode 1: Phone Portrait (width < 720 && not short landscape)
  assert.equal(resolveShellLayoutMode(390, 844), 'phone-portrait')
  assert.equal(resolveShellLayoutMode(375, 667), 'phone-portrait')
  assert.equal(resolveShellLayoutMode(430, 932), 'phone-portrait')
  assert.equal(resolveShellLayoutMode(719, 900), 'phone-portrait')
  assert.equal(resolveShellLayoutMode(480, 480), 'phone-portrait')

  // Mode 2: Phone Landscape (height <= 500 && width > height && width < 1024)
  assert.equal(resolveShellLayoutMode(844, 390), 'phone-landscape')
  assert.equal(resolveShellLayoutMode(667, 375), 'phone-landscape')
  assert.equal(resolveShellLayoutMode(932, 430), 'phone-landscape')
  assert.equal(resolveShellLayoutMode(1023, 500), 'phone-landscape')

  // Mode 3: Tablet & Surface Book 2 Portrait (720 <= width < 1024 && height > 500)
  assert.equal(resolveShellLayoutMode(720, 1024), 'tablet-portrait')
  assert.equal(resolveShellLayoutMode(768, 1024), 'tablet-portrait')
  assert.equal(resolveShellLayoutMode(820, 1180), 'tablet-portrait')
  assert.equal(resolveShellLayoutMode(1000, 1500), 'tablet-portrait')
  assert.equal(resolveShellLayoutMode(1023, 501), 'tablet-portrait')

  // Mode 4: Tablet Landscape, Surface Book 2 Landscape & Desktop (width >= 1024)
  assert.equal(resolveShellLayoutMode(1024, 768), 'desktop')
  assert.equal(resolveShellLayoutMode(1080, 1620), 'desktop')
  assert.equal(resolveShellLayoutMode(1440, 900), 'desktop')
  assert.equal(resolveShellLayoutMode(1500, 1000), 'desktop')
  assert.equal(resolveShellLayoutMode(1280, 480), 'desktop')
})

test('shellLayoutFlags gates phone chrome strictly to phone-portrait and enables rail everywhere else', () => {
  assert.deepEqual(shellLayoutFlags('phone-portrait'), {
    usesPhoneChrome: true,
    usesRail: false,
    compactRail: false,
    railCanToggle: false,
    railDefaultCollapsed: false,
  })
  assert.deepEqual(shellLayoutFlags('phone-landscape'), {
    usesPhoneChrome: false,
    usesRail: true,
    compactRail: true,
    railCanToggle: false,
    railDefaultCollapsed: true,
  })
  assert.deepEqual(shellLayoutFlags('tablet-portrait'), {
    usesPhoneChrome: false,
    usesRail: true,
    compactRail: false,
    railCanToggle: true,
    railDefaultCollapsed: true,
  })
  assert.deepEqual(shellLayoutFlags('desktop'), {
    usesPhoneChrome: false,
    usesRail: true,
    compactRail: false,
    railCanToggle: true,
    railDefaultCollapsed: false,
  })
})

test('resolveEffectiveRailCollapsed keeps tablet auto-collapse independent of desktop preference', () => {
  // Phone landscape stays compact 56px regardless of desktop preference.
  assert.equal(resolveEffectiveRailCollapsed('phone-landscape', false, true), true)
  assert.equal(resolveEffectiveRailCollapsed('phone-landscape', true, false), true)

  // Tablet portrait defaults collapsed (56px) unless explicitly expanded this session,
  // independent of whether desktop is expanded or collapsed.
  assert.equal(resolveEffectiveRailCollapsed('tablet-portrait', false, false), true)
  assert.equal(resolveEffectiveRailCollapsed('tablet-portrait', true, false), true)
  assert.equal(resolveEffectiveRailCollapsed('tablet-portrait', false, true), false)
  assert.equal(resolveEffectiveRailCollapsed('tablet-portrait', true, true), false)

  // Desktop respects the persisted preference.
  assert.equal(resolveEffectiveRailCollapsed('desktop', false, false), false)
  assert.equal(resolveEffectiveRailCollapsed('desktop', true, true), true)
})

test('resolveAtlasDetailsPresentation always docks on desktop (>= 64rem / 1024px), overlays on tablet/phone-landscape, and sheets on phone-portrait', () => {
  assert.equal(resolveAtlasDetailsPresentation('desktop', true), 'docked')
  assert.equal(resolveAtlasDetailsPresentation('desktop', false), 'docked')
  assert.equal(resolveAtlasDetailsPresentation('tablet-portrait', false), 'drawer')
  assert.equal(resolveAtlasDetailsPresentation('phone-landscape', false), 'drawer')
  assert.equal(resolveAtlasDetailsPresentation('phone-portrait', false), 'sheet')
})

test('shell, navigation, screens, index.html, and styles wire all 4 responsive modes cleanly', async () => {
  const html = await read('index.html')
  assert.match(html, /viewport-fit=cover/)

  const shell = await read('src/components/layout/ApplicationShell.tsx')
  assert.match(shell, /useShellLayoutMode\(\)/)
  assert.match(shell, /data-shell-mode=\{layoutMode\}/)
  assert.match(shell, /const \[desktopRailCollapsed, setDesktopRailCollapsed\] = useCollapsePreference\('navigation-rail'\)/)
  assert.match(shell, /const \[tabletRailExpanded, setTabletRailExpanded\] = useState\(false\)/)
  assert.match(shell, /env\(safe-area-inset-left, 0px\)/)
  assert.match(shell, /env\(safe-area-inset-right, 0px\)/)
  assert.match(shell, /\{layout\.usesPhoneChrome \? <PhoneTopBar/)
  assert.match(shell, /\{layout\.usesPhoneChrome \? <PhoneTabBar \/> : null\}/)
  assert.match(shell, /\{layout\.usesRail \? \(/)
  assert.match(shell, /const wide = layoutMode === 'desktop' \|\| panelDocked\.current/)
  assert.match(shell, /const overlayIsModal = layout\.usesPhoneChrome/)
  assert.match(shell, /w-72 max-w-\[42vw\] xl:w-80 2xl:w-\[22rem\]/)
  assert.match(shell, /w-\[min\(92vw,24rem\)\]/)

  const rail = await read('src/components/layout/WorkspaceNavigation.tsx')
  assert.match(rail, /compact\?: boolean/)
  assert.match(rail, /canToggle\?: boolean/)
  assert.match(rail, /data-rail-compact=\{compact \? 'true' : undefined\}/)
  assert.match(rail, /h-\[56px\] shrink-0 items-center justify-center border-b panel-divider/)
  assert.match(rail, /nav-rail-item/)

  const phone = await read('src/components/layout/PhoneNavigation.tsx')
  assert.doesNotMatch(phone, /\blg:hidden\b/)
  assert.match(phone, /min-\[720px\]:hidden/)

  const toasts = await read('src/components/layout/ShellToasts.tsx')
  assert.doesNotMatch(toasts, /\bmax-lg:/)
  assert.match(toasts, /shellLayoutFlags\(useShellLayoutMode\(\)\)\.usesPhoneChrome/)

  const library = await read('src/screens/ResourceLibraryWorkspace.tsx')
  const settings = await read('src/screens/SettingsWorkspace.tsx')
  assert.doesNotMatch(library, /max-lg:sr-only/)
  assert.doesNotMatch(settings, /max-lg:sr-only/)

  const atlas = await read('src/screens/AtlasWorkspace.tsx')
  assert.match(atlas, /useScaledMinWidth\(DOCKED_PANEL_MIN_WIDTH_REM\)/)
  assert.match(atlas, /resolveAtlasDetailsPresentation\(layoutMode, wide\)/)
  assert.match(atlas, /min-h-\[min\(416px,100%\)\]/)
  assert.match(atlas, /<ShellBackChip className=\{shellLayout\.usesPhoneChrome \? 'hidden' : undefined\} \/>/)
  assert.doesNotMatch(atlas, /bg-study-scrim/, 'Atlas drawer must never render a click-blocking scrim over the map')

  const slot = await read('src/components/atlas/world/AtlasDetailsSlot.tsx')
  assert.match(slot, /data-atlas-panel-layout="drawer"/)
  assert.match(slot, /data-atlas-panel-layout="docked"/)
  assert.match(slot, /data-atlas-panel-layout="sheet"/)
  assert.match(slot, /w-72 max-w-\[42vw\] xl:w-80 2xl:w-\[22rem\]/)

  const styles = await read('src/styles.css')
  assert.match(styles, /@media \(max-height: 500px\)/)
  assert.match(styles, /\.atlas-timeline-bar/)
  assert.match(styles, /@media \(any-pointer: coarse\) and \(min-height: 501px\)/)
  assert.match(styles, /\.nav-rail-item/)
})
