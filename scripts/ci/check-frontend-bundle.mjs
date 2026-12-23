import { readdir, readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

const rawBudget = 2_230_000
// Node 22 (CI) gzips about 0.5 kB larger than newer Node versions, so this leaves room for that difference.
const gzipBudget = 631_000
// Lazy Ogg Opus decoder (without unused ML speech enhancement WASM); loads only for voice notes that need it.
const oggOpusRawBudget = 200_000
const oggOpusGzipBudget = 120_000
const aiLocaleRawBudget = 60_000
const aiLocaleGzipBudget = 20_000
const assetsDirectory = new URL('../../frontend/dist/assets/', import.meta.url)
const entries = await readdir(assetsDirectory, { withFileTypes: true })
const bundleFiles = entries.filter((entry) => entry.isFile() && /\.(?:css|js)$/.test(entry.name))

if (bundleFiles.length === 0) throw new Error('No JavaScript or CSS assets found; run the frontend production build first.')

let rawBytes = 0
let gzipBytes = 0
let oggOpusRawBytes = 0
let oggOpusGzipBytes = 0
let aiLocaleRawBytes = 0
let aiLocaleGzipBytes = 0
for (const file of bundleFiles) {
  const contents = await readFile(new URL(file.name, assetsDirectory))
  const gzipSize = gzipSync(contents).byteLength
  if (file.name.startsWith('ogg-opus-')) {
    oggOpusRawBytes += contents.byteLength
    oggOpusGzipBytes += gzipSize
    continue
  }
  if (/^(?:settingsAI|aiPanels)-/.test(file.name)) {
    aiLocaleRawBytes += contents.byteLength
    aiLocaleGzipBytes += gzipSize
    continue
  }
  rawBytes += contents.byteLength
  gzipBytes += gzipSize
}

const formatSize = (bytes) => `${(bytes / 1_000).toFixed(1)} kB`
console.log(`Frontend JS/CSS: ${formatSize(rawBytes)} raw / ${formatSize(gzipBytes)} gzip (budgets ${formatSize(rawBudget)} / ${formatSize(gzipBudget)}).`)

console.log(`Ogg Opus decoder: ${formatSize(oggOpusRawBytes)} raw / ${formatSize(oggOpusGzipBytes)} gzip (budgets ${formatSize(oggOpusRawBudget)} / ${formatSize(oggOpusGzipBudget)}).`)
console.log(`Async AI locales: ${formatSize(aiLocaleRawBytes)} raw / ${formatSize(aiLocaleGzipBytes)} gzip (budgets ${formatSize(aiLocaleRawBudget)} / ${formatSize(aiLocaleGzipBudget)}).`)

if (rawBytes > rawBudget || gzipBytes > gzipBudget || oggOpusRawBytes > oggOpusRawBudget || oggOpusGzipBytes > oggOpusGzipBudget || aiLocaleRawBytes > aiLocaleRawBudget || aiLocaleGzipBytes > aiLocaleGzipBudget) {
  throw new Error('Frontend bundle exceeds its raw or gzip size budget.')
}