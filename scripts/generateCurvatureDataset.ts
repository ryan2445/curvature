/**
 * Script to generate pre-computed RoadCurvature GeoJSON datasets
 * for a customizable geographic radius around a center point (e.g. user location).
 *
 * Usage:
 *   node --experimental-strip-types scripts/generateCurvatureDataset.ts [options]
 *
 * Options:
 *   --lat <num>            Center latitude (auto-detected from IP if omitted)
 *   --lon <num>            Center longitude (auto-detected from IP if omitted)
 *   --radius <miles>       Distance in miles from center (default: 250 for 500x500 mi area)
 *   --min-curvature <num>  Minimum road curvature score to include (default: 300, 0 for all)
 *   --chunk-size <deg>     Sub-grid chunk size in degrees for Overpass queries (default: 0.8)
 *   --output <path>        Output GeoJSON path (default: public/data/curvature/default.geojson)
 *   --dry-run              Print bounding box, grid plan, and estimates without fetching
 */

import fs from 'node:fs'
import path from 'node:path'
import { extractCurvaturePoints } from '../src/services/curvatureMath.ts'
import process from 'node:process'

interface WayElement {
  type: 'way'
  id: number
  tags?: Record<string, string>
  geometry?: Array<{ lat: number; lon: number }>
}

interface OverpassResponse {
  elements: WayElement[]
}

const OVERPASS_ENDPOINTS = [
  'https://ovp.dresel.systems/api-na/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

// Parse command line arguments
function parseArgs() {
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

async function detectUserLocation(): Promise<{
  lat: number
  lon: number
  city?: string
}> {
  try {
    const res = await fetch('https://ipinfo.io/json', {
      signal: AbortSignal.timeout(3000),
    })
    if (res.ok) {
      const data = (await res.json()) as {
        loc?: string
        city?: string
        region?: string
      }
      if (data.loc) {
        const [latStr, lonStr] = data.loc.split(',')
        return {
          lat: parseFloat(latStr),
          lon: parseFloat(lonStr),
          city: `${data.city || ''}, ${data.region || ''}`.trim(),
        }
      }
    }
  } catch {
    // ignore
  }
  // Default fallback: Reno, NV
  return { lat: 39.44167, lon: -119.75231, city: 'Reno, NV (fallback)' }
}

async function queryOverpassWithRetry(
  query: string,
  retries = 3
): Promise<OverpassResponse> {
  let lastErr: unknown

  for (let attempt = 0; attempt < retries; attempt++) {
    const endpoint = OVERPASS_ENDPOINTS[attempt % OVERPASS_ENDPOINTS.length]
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(45000),
      })

      if (res.ok) {
        return (await res.json()) as OverpassResponse
      }
      console.warn(
        `[Overpass] ${endpoint} returned status ${res.status}, retrying...`
      )
    } catch (err) {
      lastErr = err
      console.warn(
        `[Overpass] Error contacting ${endpoint}:`,
        err instanceof Error ? err.message : err
      )
    }
    // Exponential backoff
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)))
  }

  throw new Error(
    `Failed to query Overpass after ${retries} attempts: ${String(lastErr)}`
  )
}

async function main() {
  const options = parseArgs()

  if (options.help) {
    console.log(`
Road Curvature GeoJSON Dataset Generator
=======================================
Usage:
  npm run generate:curvature -- [options]

Options:
  --lat <number>           Center latitude (defaults to auto-detected IP location)
  --lon <number>           Center longitude (defaults to auto-detected IP location)
  --radius <miles>         Radius in miles (default: 250 for a 500x500 mi square)
  --min-curvature <number> Minimum road curvature score (default: 300, 0 for all)
  --chunk-size <degrees>   Chunk tile width in degrees (default: 0.8)
  --output <path>          Output file path (default: public/data/curvature/default.geojson)
  --dry-run                Show coordinates, bounds, and chunk plan without querying
`)
    return
  }

  let centerLat: number
  let centerLon: number
  let locationLabel: string

  if (options.lat && options.lon) {
    centerLat = parseFloat(String(options.lat))
    centerLon = parseFloat(String(options.lon))
    locationLabel = `${centerLat.toFixed(4)}, ${centerLon.toFixed(4)}`
  } else {
    console.log('Detecting your location via IP...')
    const detected = await detectUserLocation()
    centerLat = detected.lat
    centerLon = detected.lon
    locationLabel = `${detected.city || 'Detected'} (${centerLat.toFixed(4)}, ${centerLon.toFixed(4)})`
  }

  const radiusMiles = options.radius ? parseFloat(String(options.radius)) : 250
  const minCurvature = Object.hasOwn(options, 'min-curvature')
    ? parseInt(String(options['min-curvature']), 10)
    : 400
  const chunkSize = options['chunk-size']
    ? parseFloat(String(options['chunk-size']))
    : 1.2
  const outFile = options.output
    ? String(options.output)
    : path.resolve('public/data/curvature/default.geojson')

  // Earth distance conversions
  // 1 degree latitude ≈ 69 miles
  const deltaLat = radiusMiles / 69.0
  // 1 degree longitude ≈ 69 miles * cos(lat)
  const deltaLon = radiusMiles / (69.0 * Math.cos((centerLat * Math.PI) / 180))

  const south = Math.max(-90, centerLat - deltaLat)
  const north = Math.min(90, centerLat + deltaLat)
  const west = Math.max(-180, centerLon - deltaLon)
  const east = Math.min(180, centerLon + deltaLon)

  const widthMiles = Math.round(radiusMiles * 2)
  const heightMiles = Math.round(radiusMiles * 2)

  console.log('\n------------------------------------------------------------')
  console.log(`Region Center:      ${locationLabel}`)
  console.log(
    `Coverage Area:      ${widthMiles} x ${heightMiles} miles (±${radiusMiles} mi radius)`
  )
  console.log(
    `Bounding Box:       [${west.toFixed(3)}, ${south.toFixed(3)}, ${east.toFixed(3)}, ${north.toFixed(3)}]`
  )
  console.log(`Min Curvature:      ${minCurvature}`)
  console.log(`Target Output:      ${outFile}`)
  console.log('------------------------------------------------------------\n')

  // Generate grid chunks
  const chunks: Array<{ s: number; w: number; n: number; e: number }> = []
  for (let lat = south; lat < north; lat += chunkSize) {
    const nextLat = Math.min(north, lat + chunkSize)
    for (let lon = west; lon < east; lon += chunkSize) {
      const nextLon = Math.min(east, lon + chunkSize)
      chunks.push({
        s: parseFloat(lat.toFixed(4)),
        w: parseFloat(lon.toFixed(4)),
        n: parseFloat(nextLat.toFixed(4)),
        e: parseFloat(nextLon.toFixed(4)),
      })
    }
  }

  console.log(
    `Divided region into ${chunks.length} sub-queries (${chunkSize}° x ${chunkSize}° chunks).`
  )

  if (options['dry-run']) {
    console.log('\n[Dry Run] Done. No network requests made.')
    return
  }

  const concurrency = options.concurrency
    ? parseInt(String(options.concurrency), 10)
    : 2
  console.log(`Starting download with concurrency = ${concurrency}...\n`)

  const seenWayIds = new Set<number>()
  const features: Array<{
    type: 'Feature'
    id: string
    properties: {
      osm_id: number
      name: string
      highway?: string
      surface: string
      curvature: number
      curve_points: Array<[number, number, number]>
    }
    geometry: {
      type: 'LineString'
      coordinates: number[][]
    }
  }> = []

  let totalCurvePoints = 0
  let completedCount = 0

  async function processChunk(
    chunk: { s: number; w: number; n: number; e: number },
    index: number
  ) {
    const query = `
[out:json][timeout:45];
way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"](${chunk.s},${chunk.w},${chunk.n},${chunk.e});
out geom;
`
    try {
      const data = await queryOverpassWithRetry(query)
      let addedInChunk = 0

      for (const way of data.elements || []) {
        if (!way.geometry || way.geometry.length < 3) continue
        if (seenWayIds.has(way.id)) continue
        seenWayIds.add(way.id)

        const curvePoints = extractCurvaturePoints(way.geometry)
        if (curvePoints.length === 0) continue

        const totalIntensity = curvePoints.reduce(
          (acc, pt) => acc + pt.intensity,
          0
        )
        const curvatureScore = Math.round(totalIntensity * 100)

        if (curvatureScore < minCurvature) continue

        totalCurvePoints += curvePoints.length
        addedInChunk++

        features.push({
          type: 'Feature',
          id: `way/${way.id}`,
          properties: {
            osm_id: way.id,
            name: way.tags?.name || way.tags?.ref || 'Road',
            highway: way.tags?.highway,
            surface: way.tags?.surface || 'paved',
            curvature: curvatureScore,
            curve_points: curvePoints.map((pt) => [
              pt.lat,
              pt.lng,
              pt.intensity,
            ]),
          },
          geometry: {
            type: 'LineString',
            coordinates: way.geometry.map((pt) => [pt.lon, pt.lat]),
          },
        })
      }

      completedCount++
      const pct = Math.round((completedCount / chunks.length) * 100)
      console.log(
        `[${completedCount}/${chunks.length} - ${pct}%] Chunk ${index + 1}: +${addedInChunk} curvy roads (${features.length} total, ${totalCurvePoints} pts)`
      )
    } catch (err) {
      completedCount++
      console.warn(
        `[${completedCount}/${chunks.length}] Chunk ${index + 1} skipped due to error:`,
        err instanceof Error ? err.message : err
      )
    }
  }

  // Worker pool
  let nextChunkIdx = 0
  async function worker() {
    while (nextChunkIdx < chunks.length) {
      const idx = nextChunkIdx++
      await processChunk(chunks[idx], idx)
      await new Promise((r) => setTimeout(r, 400))
    }
  }

  const workers = Array.from({ length: concurrency }, () => worker())
  await Promise.all(workers)

  const geojson = {
    type: 'FeatureCollection',
    metadata: {
      generator: 'route-to-apple-maps precomputed curvature',
      region: `Radius ${radiusMiles}mi around ${centerLat.toFixed(3)},${centerLon.toFixed(3)}`,
      bbox: [west, south, east, north],
      featureCount: features.length,
      totalCurvePoints,
      generatedAt: new Date().toISOString(),
    },
    features,
  }

  const outDir = path.dirname(outFile)
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(outFile, JSON.stringify(geojson))

  const stat = fs.statSync(outFile)
  console.log('\n============================================================')
  console.log(`Successfully generated: ${outFile}`)
  console.log(`- Roads with curves:   ${features.length.toLocaleString()}`)
  console.log(`- Total curve points:  ${totalCurvePoints.toLocaleString()}`)
  console.log(
    `- Final File Size:     ${(stat.size / 1024 / 1024).toFixed(2)} MB`
  )
  console.log('============================================================\n')
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
