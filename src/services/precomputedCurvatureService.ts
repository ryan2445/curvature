/**
 * Service for fetching pre-segmented RoadCurvature tile files and manifest.
 * Relies on browser HTTP caching for disk persistence.
 */

import { getCachedTile, setCachedTile, type CurvatureRoadPolyline } from './curvatureCache'

export interface CurvatureManifest {
  version: number
  tileSizeDeg: number
  minCurvature: number
  generatedAt: string
  tileCount: number
  tiles: string[]
}

interface CompactTileSegment {
  l: number
  c: Array<[number, number]>
}

let cachedManifest: CurvatureManifest | null = null
let availableTileSet: Set<string> | null = null
let manifestPromise: Promise<CurvatureManifest | null> | null = null

/**
 * Loads the curvature tile manifest once per session.
 */
export async function loadCurvatureManifest(): Promise<{
  manifest: CurvatureManifest
  availableTiles: Set<string>
} | null> {
  if (cachedManifest && availableTileSet) {
    return { manifest: cachedManifest, availableTiles: availableTileSet }
  }

  if (!manifestPromise) {
    manifestPromise = (async () => {
      try {
        const res = await fetch('/data/curvature/manifest.json')
        if (!res.ok) {
          console.warn('Curvature manifest not found:', res.statusText)
          return null
        }
        const data = (await res.json()) as CurvatureManifest
        cachedManifest = data
        availableTileSet = new Set(data.tiles)
        return data
      } catch (err) {
        console.warn('Failed to load curvature manifest:', err)
        return null
      } finally {
        manifestPromise = null
      }
    })()
  }

  const manifest = await manifestPromise
  if (!manifest || !availableTileSet) return null
  return { manifest, availableTiles: availableTileSet }
}

/**
 * Fetches a single pre-segmented curvature tile and stores it in the bounded LRU cache.
 */
export async function fetchCurvatureTile(
  key: string,
  version: number,
  signal?: AbortSignal
): Promise<CurvatureRoadPolyline[] | null> {
  const memHit = getCachedTile(key)
  if (memHit) return memHit

  const res = await fetch(`/data/curvature/tiles/${key}.json?v=${version}`, {
    signal,
  })
  if (!res.ok) {
    if (res.status !== 404) {
      console.warn(`Failed to fetch curvature tile ${key}: ${res.status}`)
    }
    return null
  }

  const raw = (await res.json()) as CompactTileSegment[]
  const polylines: CurvatureRoadPolyline[] = raw.map((seg) => ({
    level: seg.l,
    coords: seg.c,
  }))

  setCachedTile(key, polylines)
  return polylines
}
