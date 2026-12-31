const { app, BrowserWindow } = require('electron')
const { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve, sep } = require('node:path')
const { pathToFileURL } = require('node:url')

const repoRoot = resolve(join(__dirname, '..', '..'))

function assertInsideRepository(candidate) {
  const resolved = resolve(candidate)
  const rootPrefix = repoRoot.endsWith(sep) ? repoRoot : `${repoRoot}${sep}`
  if (resolved !== repoRoot && !resolved.startsWith(rootPrefix)) {
    throw new Error(`Raster path escaped the repository: ${candidate}`)
  }
  let current = resolved
  while (true) {
    try {
      if (lstatSync(current).isSymbolicLink()) {
        throw new Error('Raster path must not be a symbolic link or junction.')
      }
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error
    }
    if (current === repoRoot) break
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
}

app.disableHardwareAcceleration()
app.on('window-all-closed', (event) => {
  event.preventDefault()
})
app.whenReady().then(rasterize).catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`)
  app.exit(1)
})

async function rasterize() {
  const jobPath = process.env.MEMEX_RASTER_JOB
  if (!jobPath) throw new Error('MEMEX_RASTER_JOB is required.')
  const job = JSON.parse(readFileSync(jobPath, 'utf8'))
  const items = Array.isArray(job.jobs) ? job.jobs : []
  if (items.length === 0) throw new Error('Raster job has no items.')

  const window = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    webPreferences: { sandbox: false, contextIsolation: true },
  })
  const html = `<!doctype html><html><body><script>
    async function rasterizeItem(svg, size) {
      const image = new Image();
      const loaded = new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('svg load failed'));
      });
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await loaded;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      canvas.getContext('2d').drawImage(image, 0, 0, size, size);
      return canvas.toDataURL('image/png');
    }
    window.rasterizeItem = rasterizeItem;
  </script></body></html>`
  const tempRoot = mkdtempSync(join(tmpdir(), 'memex-raster-'))
  try {
    const htmlPath = join(tempRoot, 'raster.html')
    writeFileSync(htmlPath, html)
    await window.loadURL(pathToFileURL(htmlPath).href)
    for (const item of items) {
      assertInsideRepository(item.svg)
      assertInsideRepository(item.png)
      const svg = readFileSync(item.svg, 'utf8')
      const dataUrl = await window.webContents.executeJavaScript(
        `window.rasterizeItem(${JSON.stringify(svg)}, ${Number(item.size)})`,
      )
      const png = Buffer.from(String(dataUrl).split(',', 2)[1], 'base64')
      writeFileSync(item.png, png)
    }
  } finally {
    window.destroy()
    rmSync(tempRoot, { recursive: true, force: true })
  }
  app.exit(0)
}
