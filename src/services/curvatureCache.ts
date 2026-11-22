/**
 * Bounded In-Memory LRU Tile Cache for Road Curvature Polylines.
 * Disk persistence is handled by the browser's HTTP cache for static tile files.
 */

export interface CurvatureRoadPolyline {
  coords: Array<[number, number]> // [lat, lng]
  level: number // 0: straight, 1: sweeping, 2: moderate, 3: twisty, 4: hairpin
}

export const DEFAULT_TILE_SIZE_DEG = 1
export const MAX_MEMORY_TILES = 150

// Bounded LRU cache (Map preserves insertion order; most-recently-used at the end)
const memoryCache = new Map<string, CurvatureRoadPolyline[]>()

/**
 * Generates a unique tile key for a given coordinate.
 */
export function getTileKey(lat: number, lng: number, tileSizeDeg = DEFAULT_TILE_SIZE_DEG): string {
  const latIdx = Math.floor(lat / tileSizeDeg)
  const lngIdx = Math.floor(lng / tileSizeDeg)
  return `${latIdx}_${lngIdx}`
}

/**
 * Identifies all tile keys covering a bounding box.
 */
export function getTileKeysForBounds(
  south: number,
  west: number,
  north: number,
  east: number,
  tileSizeDeg = DEFAULT_TILE_SIZE_DEG
): string[] {
  const minLatIdx = Math.floor(south / tileSizeDeg)
  const maxLatIdx = Math.floor(north / tileSizeDeg)
  const minLngIdx = Math.floor(west / tileSizeDeg)
  const maxLngIdx = Math.floor(east / tileSizeDeg)

  const keys: string[] = []
  for (let lat = minLatIdx; lat <= maxLatIdx; lat++) {
    for (let lng = minLngIdx; lng <= maxLngIdx; lng++) {
      keys.push(`${lat}_${lng}`)
    }
  }
  return keys
}

/**
 * Retrieves cached curvature polylines for a tile key, refreshing LRU order.
 */
export function getCachedTile(key: string): CurvatureRoadPolyline[] | null {
  const hit = memoryCache.get(key)
  if (!hit) return null

  // Refresh LRU position
  memoryCache.delete(key)
  memoryCache.set(key, hit)
  return hit
}

/**
 * Stores curvature polylines for a tile key in the bounded LRU cache.
 */
export function setCachedTile(key: string, polylines: CurvatureRoadPolyline[]): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key)
  }
  memoryCache.set(key, polylines)

  while (memoryCache.size > MAX_MEMORY_TILES) {
    const oldestKey = memoryCache.keys().next().value
    if (oldestKey === undefined) break
    memoryCache.delete(oldestKey)
  }
}

/**
 * Clears all cached curvature tiles from memory.
 */
export function clearMemoryCache(): void {
  memoryCache.clear()
}

/**
 * Returns the number of tiles currently held in the in-memory LRU cache.
 */
export function getMemoryCacheCount(): number {
  return memoryCache.size
}
