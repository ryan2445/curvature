/**
 * Script to generate pre-segmented 1x1 degree RoadCurvature tile files
 * from Geofabrik .osm.pbf extracts using osmium-tool.
 *
 * Usage:
 *   npm run generate:curvature:tiles -- --state nevada
 *   npm run generate:curvature:tiles -- --all-us
 *   npm run generate:curvature:tiles -- --input path/to/region.osm.pbf
 *
 * Options:
 *   --state <slug>         Geofabrik US state slug (e.g. delaware, nevada, california)
 *   --all-us               Download and process all-US extract (us-latest.osm.pbf)
 *   --input <path>         Local .osm.pbf or .geojsonl file
 *   --min-curvature <num>  Minimum road curvature score (default: 400)
 *   --tile-size <deg>      Tile size in degrees (default: 1)
 *   --out-dir <path>       Output directory (default: public/data/curvature)
 *   --keep-temp            Keep intermediate filtered PBF/geojsonl files
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import readline from 'node:readline'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  extractCurvaturePoints,
  segmentCoordinatesByCurvature,
} from '../src/services/curvatureMath.ts'

interface CompactTileSegment {
  l: number
  c: Array<[number, number]>
}

interface GeoJsonSeqFeature {
  type: 'Feature'
  properties?: Record<string, unknown>
  geometry?: {
    type: string
    coordinates: unknown
  }
}

function parseArgs(): Record<string, string | boolean> {
  const args = process.argv.slice(2)
  const options: Record<string, string | boolean> = {}

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg.startsWith('--')) {
      const key = arg.slice(2)
      if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        options[key] = args[i + 1]
        i++
      } else {
        options[key] = true
      }
    }
  }
  return options
}

function roundCoord(val: number): number {
  return Math.round(val * 1e5) / 1e5
}

async function fetchWithFallback(url: string): Promise<Response> {
  const headers = { 'User-Agent': 'curvature-tile-generator/1.0' }
  const res = await fetch(url, { headers })
  if (res.ok && res.body) return res

  // Geofabrik's *-latest.osm.pbf redirect can briefly 404/503 during daily UTC rotation.
  // Fall back to the directory listing (or us.html) and pick the newest available dated PBF.
  if ((res.status === 404 || res.status >= 500) && url.endsWith('-latest.osm.pbf')) {
    const dirUrl = url.slice(0, url.lastIndexOf('/') + 1)
    const base = path.basename(url, '-latest.osm.pbf')
    const listingUrls = [dirUrl, `${dirUrl.replace(/\/$/, '')}.html`]

    for (const listingUrl of listingUrls) {
      const dirRes = await fetch(listingUrl, { headers })
      if (!dirRes.ok) continue
      const html = await dirRes.text()
      const matches = Array.from(
        html.matchAll(new RegExp(`href="([^"]*${base}-\\d{6}\\.osm\\.pbf)"`, 'g'))
      ).map((m) => new URL(m[1], listingUrl).href)

      const unique = Array.from(new Set(matches))
      for (const candidate of unique.reverse()) {
        console.log(`-latest returned ${res.status}, trying ${candidate}...`)
        const candidateRes = await fetch(candidate, { headers })
        if (candidateRes.ok && candidateRes.body) return candidateRes
      }
    }
  }

  throw new Error(`Failed to download ${url}: ${res.status} ${res.statusText}`)
}

async function downloadFile(url: string, destPath: string): Promise<void> {
  if (fs.existsSync(destPath)) {
    const stat = fs.statSync(destPath)
    if (stat.size > 0) {
      console.log(`Using cached download: ${destPath} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`)
      return
    }
  }

  console.log(`Downloading ${url} -> ${destPath}...`)
  fs.mkdirSync(path.dirname(destPath), { recursive: true })

  const res = await fetchWithFallback(url)

  const tmpPath = `${destPath}.tmp`
  const fileStream = fs.createWriteStream(tmpPath)
  await pipeline(Readable.fromWeb(res.body as never), fileStream)
  fs.renameSync(tmpPath, destPath)

  const stat = fs.statSync(destPath)
  console.log(`Downloaded ${destPath} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`)
}

function runOsmium(args: string[]): void {
  console.log(`Running: osmium ${args.join(' ')}`)
  execFileSync('osmium', args, { stdio: 'inherit' })
}

async function processGeoJsonSeq(
  geojsonlPath: string,
  tilesDir: string,
  minCurvature: number,
  tileSizeDeg: number
): Promise<{
  tileKeys: string[]
  roadsScanned: number
  roadsMatched: number
  totalSegments: number
  totalBytes: number
}> {
  const FLUSH_THRESHOLD = 200000
  const bufferMap = new Map<string, string[]>()
  const tileKeysSet = new Set<string>()
  let bufferedCount = 0
  let roadsScanned = 0
  let roadsMatched = 0
  let totalSegments = 0

  function flushBuffers() {
    for (const [key, lines] of bufferMap.entries()) {
      const ndjsonPath = path.join(tilesDir, `${key}.ndjson`)
      fs.appendFileSync(ndjsonPath, lines.join('\n') + '\n')
    }
    bufferMap.clear()
    bufferedCount = 0
  }

  const rl = readline.createInterface({
    input: fs.createReadStream(geojsonlPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  })

  for await (const rawLine of rl) {
    // GeoJSONSeq (RFC 8142) prefixes records with 0x1E (RS)
    const line = (rawLine.startsWith('\u001e') ? rawLine.slice(1) : rawLine).trim()
    if (!line) continue

    roadsScanned++
    if (roadsScanned % 50000 === 0) {
      console.log(
        `Processed ${roadsScanned.toLocaleString()} roads (${roadsMatched.toLocaleString()} curvy, ${tileKeysSet.size} tiles)...`
      )
    }

    let feature: GeoJsonSeqFeature
    try {
      feature = JSON.parse(line) as GeoJsonSeqFeature
    } catch {
      continue
    }

    if (feature.geometry?.type !== 'LineString') continue
    const coords = feature.geometry.coordinates as number[][]
    if (!Array.isArray(coords) || coords.length < 3) continue

    const latLonCoords = coords.map(([lon, lat]) => ({ lat, lon }))
    const curvePoints = extractCurvaturePoints(latLonCoords)
    if (curvePoints.length === 0) continue

    const totalIntensity = curvePoints.reduce((acc, pt) => acc + pt.intensity, 0)
    const curvatureScore = Math.round(totalIntensity * 100)
    if (curvatureScore < minCurvature) continue

    roadsMatched++

    const knownPoints: Array<[number, number, number]> = curvePoints.map((pt) => [
      pt.lat,
      pt.lng,
      pt.intensity,
    ])
    const segments = segmentCoordinatesByCurvature(latLonCoords, knownPoints)

    for (const seg of segments) {
      if (seg.coords.length < 2) continue

      const midIdx = Math.floor(seg.coords.length / 2)
      const [midLat, midLng] = seg.coords[midIdx]
      const latIdx = Math.floor(midLat / tileSizeDeg)
      const lngIdx = Math.floor(midLng / tileSizeDeg)
      const tileKey = `${latIdx}_${lngIdx}`

      tileKeysSet.add(tileKey)
      let list = bufferMap.get(tileKey)
      if (!list) {
        list = []
        bufferMap.set(tileKey, list)
      }

      const compact: CompactTileSegment = {
        l: seg.level,
        c: seg.coords.map(([lat, lng]) => [roundCoord(lat), roundCoord(lng)]),
      }
      list.push(JSON.stringify(compact))
      bufferedCount++
      totalSegments++
    }

    if (bufferedCount >= FLUSH_THRESHOLD) {
      flushBuffers()
    }
  }

  flushBuffers()

  // Finalize each .ndjson tile into a compact JSON array file
  const tileKeys = Array.from(tileKeysSet).sort()
  let totalBytes = 0

  for (const key of tileKeys) {
    const ndjsonPath = path.join(tilesDir, `${key}.ndjson`)
    const jsonPath = path.join(tilesDir, `${key}.json`)
    const raw = fs.readFileSync(ndjsonPath, 'utf8').trim()
    const json = `[${raw.replaceAll('\n', ',')}]`
    fs.writeFileSync(jsonPath, json)
    fs.unlinkSync(ndjsonPath)
    totalBytes += Buffer.byteLength(json)
  }

  return { tileKeys, roadsScanned, roadsMatched, totalSegments, totalBytes }
}

async function main() {
  const options = parseArgs()

  if (options.help || (!options.state && !options['all-us'] && !options.input)) {
    console.log(`
Road Curvature Tile Generator (Geofabrik + Osmium)
===================================================
Usage:
  npm run generate:curvature:tiles -- [options]

Options:
  --state <slug>         Geofabrik US state slug (e.g. delaware, nevada, california)
  --all-us               Download and process full US extract (us-latest.osm.pbf)
  --input <path>         Use a local .osm.pbf or .geojsonl file
  --min-curvature <num>  Minimum curvature score (default: 400)
  --tile-size <deg>      Tile size in degrees (default: 1)
  --out-dir <path>       Output directory (default: public/data/curvature)
  --keep-temp            Keep intermediate filtered files in .cache/osm
`)
    return
  }

  const minCurvature = Object.hasOwn(options, 'min-curvature')
    ? parseInt(String(options['min-curvature']), 10)
    : 400
  const tileSizeDeg = options['tile-size'] ? parseFloat(String(options['tile-size'])) : 1
  const outDir = options['out-dir']
    ? path.resolve(String(options['out-dir']))
    : path.resolve('public/data/curvature')
  const keepTemp = Boolean(options['keep-temp'])

  const cacheDir = path.resolve('.cache/osm')
  fs.mkdirSync(cacheDir, { recursive: true })

  let inputPath: string
  if (options.input) {
    inputPath = path.resolve(String(options.input))
  } else if (options['all-us']) {
    inputPath = path.join(cacheDir, 'us-latest.osm.pbf')
    await downloadFile(
      'https://download.geofabrik.de/north-america/us/us-latest.osm.pbf',
      inputPath
    )
  } else {
    const slug = String(options.state).toLowerCase()
    inputPath = path.join(cacheDir, `${slug}-latest.osm.pbf`)
    await downloadFile(
      `https://download.geofabrik.de/north-america/us/${slug}/${slug}-latest.osm.pbf`,
      inputPath
    )
  }

  const tempFiles: string[] = []
  let geojsonlPath: string

  if (inputPath.endsWith('.geojsonl')) {
    geojsonlPath = inputPath
  } else {
    const baseName = path.basename(inputPath, path.extname(inputPath))
    const filteredPbf = path.join(cacheDir, `${baseName}.roads.osm.pbf`)
    geojsonlPath = path.join(cacheDir, `${baseName}.roads.geojsonl`)
    tempFiles.push(filteredPbf, geojsonlPath)

    runOsmium([
      'tags-filter',
      inputPath,
      'w/highway=motorway,trunk,primary,secondary,tertiary',
      '-o',
      filteredPbf,
      '--overwrite',
    ])

    runOsmium(['export', filteredPbf, '-f', 'geojsonseq', '-o', geojsonlPath, '--overwrite'])
  }

  const tilesDir = path.join(outDir, 'tiles')
  fs.rmSync(tilesDir, { recursive: true, force: true })
  fs.mkdirSync(tilesDir, { recursive: true })

  console.log('\nAnalyzing road curvature and bucketing into tiles...')
  const { tileKeys, roadsScanned, roadsMatched, totalSegments, totalBytes } =
    await processGeoJsonSeq(geojsonlPath, tilesDir, minCurvature, tileSizeDeg)

  const manifest = {
    version: Date.now(),
    tileSizeDeg,
    minCurvature,
    generatedAt: new Date().toISOString(),
    tileCount: tileKeys.length,
    tiles: tileKeys,
  }
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest))

  if (!keepTemp) {
    for (const f of tempFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f)
    }
  }

  console.log('\n============================================================')
  console.log(`Generated ${tileKeys.length} tiles in: ${tilesDir}`)
  console.log(`- Roads scanned:       ${roadsScanned.toLocaleString()}`)
  console.log(`- Curvy roads matched: ${roadsMatched.toLocaleString()}`)
  console.log(`- Total segments:      ${totalSegments.toLocaleString()}`)
  console.log(`- Total tile size:     ${(totalBytes / 1024 / 1024).toFixed(2)} MB`)
  console.log('============================================================\n')
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
