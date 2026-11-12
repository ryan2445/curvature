/**
 * Persistent IndexedDB Spatial Grid Cache for Road Curvature Polylines.
 * Uses a 30-day TTL for spatial grid tile caching.
 */

export interface CurvatureRoadPolyline {
  coords: Array<[number, number]> // [lat, lng]
  level: number // 0: straight, 1: sweeping, 2: moderate, 3: twisty, 4: hairpin
  intensity: number
  name?: string
  curvature?: number
  highway?: string
}

export interface CachedGridCell {
  key: string
  timestamp: number
  polylines: CurvatureRoadPolyline[]
}

const DB_NAME = 'RoutePlannerCurvatureDB'
const DB_VERSION = 2
const STORE_NAME = 'grid_cells'

// 30 days in milliseconds
export const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000

// Grid size in degrees (~5.5km lat, ~4km lon at 40° latitude)
export const GRID_SIZE_DEG = 0.05

// In-memory cache for ultra-fast lookups during a session
const memoryCache = new Map<string, CurvatureRoadPolyline[]>()

let dbPromise: Promise<IDBDatabase> | null = null

function getDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result
      if (db.objectStoreNames.contains(STORE_NAME)) {
        db.deleteObjectStore(STORE_NAME)
      }
      db.createObjectStore(STORE_NAME, { keyPath: 'key' })
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      console.warn(
        'IndexedDB unavailable, falling back to in-memory cache only',
        request.error
      )
      reject(request.error)
    }
  })

  return dbPromise
}

/**
 * Generates a unique spatial grid key for a given coordinate.
 */
export function getGridKey(lat: number, lng: number): string {
  const latIdx = Math.floor(lat / GRID_SIZE_DEG)
  const lngIdx = Math.floor(lng / GRID_SIZE_DEG)
  return `grid_${latIdx}_${lngIdx}`
}

/**
 * Returns the bounding box [south, west, north, east] for a grid cell key.
 */
export function getGridBounds(key: string): [number, number, number, number] {
  const parts = key.split('_')
  const latIdx = parseInt(parts[1], 10)
  const lngIdx = parseInt(parts[2], 10)

  const south = parseFloat((latIdx * GRID_SIZE_DEG).toFixed(5))
  const west = parseFloat((lngIdx * GRID_SIZE_DEG).toFixed(5))
  const north = parseFloat(((latIdx + 1) * GRID_SIZE_DEG).toFixed(5))
  const east = parseFloat(((lngIdx + 1) * GRID_SIZE_DEG).toFixed(5))

  return [south, west, north, east]
}

/**
 * Identifies all grid keys covering a bounding box.
 */
export function getGridKeysForBounds(
  south: number,
  west: number,
  north: number,
  east: number
): string[] {
  const minLatIdx = Math.floor(south / GRID_SIZE_DEG)
  const maxLatIdx = Math.floor(north / GRID_SIZE_DEG)
  const minLngIdx = Math.floor(west / GRID_SIZE_DEG)
  const maxLngIdx = Math.floor(east / GRID_SIZE_DEG)

  const keys: string[] = []
  for (let lat = minLatIdx; lat <= maxLatIdx; lat++) {
    for (let lng = minLngIdx; lng <= maxLngIdx; lng++) {
      keys.push(`grid_${lat}_${lng}`)
    }
  }
  return keys
}

/**
 * Retrieves cached curvature polylines for a grid key if present and not expired.
 */
export async function getCachedTile(
  key: string
): Promise<CurvatureRoadPolyline[] | null> {
  // Check memory cache first
  if (memoryCache.has(key)) {
    return memoryCache.get(key)!
  }

  try {
    const db = await getDB()
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const request = store.get(key)

      request.onsuccess = () => {
        const result: CachedGridCell | undefined = request.result
        if (!result || !result.polylines) {
          resolve(null)
          return
        }

        const isExpired = Date.now() - result.timestamp > CACHE_TTL_MS
        if (isExpired) {
          resolve(null)
        } else {
          memoryCache.set(key, result.polylines)
          resolve(result.polylines)
        }
      }

      request.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

/**
 * Stores curvature polylines for a grid key in IndexedDB and memory cache.
 */
export async function setCachedTile(
  key: string,
  polylines: CurvatureRoadPolyline[]
): Promise<void> {
  memoryCache.set(key, polylines)

  try {
    const db = await getDB()
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const entry: CachedGridCell = {
      key,
      timestamp: Date.now(),
      polylines,
    }
    store.put(entry)
  } catch (err) {
    console.warn('Failed to persist tile to IndexedDB:', err)
  }
}

/**
 * Clears all cached curvature data from both memory and IndexedDB.
 */
export async function clearCurvatureCache(): Promise<void> {
  memoryCache.clear()
  try {
    const db = await getDB()
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    store.clear()
  } catch (err) {
    console.warn('Failed to clear IndexedDB:', err)
  }
}

/**
 * Returns cache statistics (total cached tiles).
 */
export async function getCacheStats(): Promise<{ tileCount: number }> {
  try {
    const db = await getDB()
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const countReq = store.count()
      countReq.onsuccess = () => resolve({ tileCount: countReq.result })
      countReq.onerror = () => resolve({ tileCount: memoryCache.size })
    })
  } catch {
    return { tileCount: memoryCache.size }
  }
}
