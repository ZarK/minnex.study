#!/usr/bin/env node
/**
 * Deterministic Arch / Omarchy PKGBUILD generator for minnex-study-bin
 * across x86_64 and aarch64.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const SHA256_RE = /^[0-9a-f]{64}$/i

function assertSha(value, label) {
  if (typeof value !== 'string' || !SHA256_RE.test(value.trim())) {
    throw new Error(`Invalid SHA-256 digest for ${label}: must be 64 hex characters.`)
  }
  return value.trim().toLowerCase()
}

export function buildDesktopPkgbuild({
  version,
  releaseBaseUrl,
  sha256X64,
  sha256Arm64,
}) {
  const pkgver = version.replace(/-/g, '_')
  const x64Hash = assertSha(sha256X64, 'desktop linux-x64')
  const armHash = assertSha(sha256Arm64, 'desktop linux-arm64')
  const base = releaseBaseUrl.replace(/\/+$/, '')

  return [
    '# Maintainer: Tjalve Aarflot',
    'pkgname=minnex-study-bin',
    `pkgver=${pkgver}`,
    'pkgrel=1',
    'pkgdesc="Local-first historical reading, notes, lineage, and world atlas (desktop)"',
    "arch=('x86_64' 'aarch64')",
    'url="https://minnex.app/study"',
    "license=('AGPL-3.0-or-later')",
    "depends=('gtk3' 'nss' 'libxss' 'libnotify' 'xdg-utils' 'at-spi2-core' 'libsecret' 'libssl.so=3-64' 'icu')",
    "provides=('minnex-study')",
    "conflicts=('minnex-study')",
    `source_x86_64=("${base}/Minnex.Study-${version}-linux-x64.pkg.tar.zst")`,
    `source_aarch64=("${base}/Minnex.Study-${version}-linux-arm64.pkg.tar.zst")`,
    `sha256sums_x86_64=('${x64Hash}')`,
    `sha256sums_aarch64=('${armHash}')`,
    "options=('!strip')",
    '',
    'package() {',
    '  cp -a "$srcdir/opt" "$pkgdir/opt"',
    '  cp -a "$srcdir/usr" "$pkgdir/usr"',
    '}',
    '',
  ].join('\n')
}

export function writePkgbuilds({ outDir, version, releaseBaseUrl, checksums }) {
  fs.mkdirSync(outDir, { recursive: true })
  const desktopText = buildDesktopPkgbuild({
    version,
    releaseBaseUrl,
    sha256X64: checksums[`Minnex.Study-${version}-linux-x64.pkg.tar.zst`],
    sha256Arm64: checksums[`Minnex.Study-${version}-linux-arm64.pkg.tar.zst`],
  })

  const desktopFile = path.join(outDir, 'minnex-study-bin.PKGBUILD')
  fs.writeFileSync(desktopFile, desktopText, 'utf8')
  return { desktopFile, desktopText }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  let outDir = null
  let version = null
  let releaseBaseUrl = null
  let sumsFile = null
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--out' && i + 1 < args.length) outDir = args[++i]
    else if (args[i] === '--version' && i + 1 < args.length) version = args[++i]
    else if (args[i] === '--base-url' && i + 1 < args.length) releaseBaseUrl = args[++i]
    else if (args[i] === '--sums' && i + 1 < args.length) sumsFile = args[++i]
  }
  if (!outDir || !version || !releaseBaseUrl || !sumsFile) {
    console.error(
      'Usage: node scripts/release/generate-pkgbuilds.mjs --out <dir> --version <ver> --base-url <url> --sums <SHA256SUMS.txt>',
    )
    process.exit(2)
  }
  const checksums = {}
  for (const line of fs.readFileSync(sumsFile, 'utf8').split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim())
    if (m) checksums[m[2].trim()] = m[1].toLowerCase()
  }
  const res = writePkgbuilds({ outDir, version, releaseBaseUrl, checksums })
  console.log(`Wrote PKGBUILD: ${path.basename(res.desktopFile)}`)
}
