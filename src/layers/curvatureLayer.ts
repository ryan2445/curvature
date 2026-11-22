/**
 * Controller for the Road Curvature Polyline Layer.
 * Fetches pre-segmented 1x1 degree tiles on demand, relies on browser HTTP caching,
 * and bounds active rendered polylines and in-memory tiles.
 */

import L from 'leaflet'
import {
  DEFAULT_TILE_SIZE_DEG,
  getCachedTile,
  getMemoryCacheCount,
  getTileKeysForBounds,
  type CurvatureRoadPolyline,
} from '../services/curvatureCache'
import { fetchCurvatureTile, loadCurvatureManifest } from '../services/precomputedCurvatureService'

export type CurvatureStatus = 'off' | 'zoom-required' | 'loading' | 'ready' | 'error'

export interface CurvatureStateListener {
  (status: CurvatureStatus, message: string, cachedCount: number): void
}

const MAX_ACTIVE_TILES = 120
const MAX_RENDERED_POLYLINES = 80000
const RENDER_BOUNDS_PAD = 0.15
const TILE_FETCH_CONCURRENCY = 4
const INCREMENTAL_RENDER_INTERVAL_MS = 100

function parseTileCoords(key: string): [number, number] | null {
  const sep = key.indexOf('_')
  if (sep === -1) return null
  const lat = Number(key.slice(0, sep))
  const lng = Number(key.slice(sep + 1))
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return [lat, lng]
}

function sortKeysByDistanceToCenter(
  keys: string[],
  centerLat: number,
  centerLng: number,
  tileSizeDeg: number
): string[] {
  return keys.slice().sort((a, b) => {
    const ca = parseTileCoords(a)
    const cb = parseTileCoords(b)
    if (!ca || !cb) return 0
    const daLat = (ca[0] + 0.5) * tileSizeDeg - centerLat
    const daLng = (ca[1] + 0.5) * tileSizeDeg - centerLng
    const dbLat = (cb[0] + 0.5) * tileSizeDeg - centerLat
    const dbLng = (cb[1] + 0.5) * tileSizeDeg - centerLng
    return daLat * daLat + daLng * daLng - (dbLat * dbLat + dbLng * dbLng)
  })
}

/**
 * Deterministically samples `targetCount` items evenly across `items` (Bresenham stride),
 * preserving uniform spatial coverage across all tiles when a curvature level exceeds budget.
 */
function downsampleUniform<T>(items: T[], targetCount: number): T[] {
  const total = items.length
  if (targetCount >= total) return items
  if (targetCount <= 0) return []

  const sampled: T[] = []
  let acc = 0
  for (let i = 0; i < total; i++) {
    acc += targetCount
    if (acc >= total) {
      acc -= total
      sampled.push(items[i])
    }
  }
  return sampled
}

/**
 * Purple Curvature Color Palette
 * Designed for maximum contrast, legibility, and beauty on dark basemaps.
 */
export const PURPLE_CURVATURE_COLORS = {
  // Level 0: Straight / subtle base connectors
  0: '#3b2d54',
  // Level 1: Sweeping curves (lowest heat, 250m - 450m radius)
  1: '#7c3aed', // Rich violet
  // Level 2: Moderate twisty curves (100m - 250m radius)
  2: '#a855f7', // Vibrant purple
  // Level 3: Twisty / sharp curves (40m - 100m radius)
  3: '#d946ef', // Electric fuchsia-purple
  // Level 4: Hairpins / switchbacks (highest heat, < 40m radius)
  4: '#fae8ff', // Luminous lilac-white glow
} as const

interface ZoomStyle {
  baseWeight: number
  baseOpacity: number
  sweepingWeight: number
  sweepingOpacity: number
  moderateWeight: number
  moderateOpacity: number
  twistyWeight: number
  twistyOpacity: number
  hairpinWeight: number
  hairpinOpacity: number
}

function getStylesForZoom(zoom: number): ZoomStyle {
  if (zoom <= 8) {
    return {
      baseWeight: 1,
      baseOpacity: 0.25,
      sweepingWeight: 1.5,
      sweepingOpacity: 0.8,
      moderateWeight: 2.0,
      moderateOpacity: 0.85,
      twistyWeight: 2.5,
      twistyOpacity: 0.95,
      hairpinWeight: 3.2,
      hairpinOpacity: 1.0,
    }
  } else if (zoom <= 10) {
    return {
      baseWeight: 1.5,
      baseOpacity: 0.35,
      sweepingWeight: 2.5,
      sweepingOpacity: 0.85,
      moderateWeight: 3.2,
      moderateOpacity: 0.9,
      twistyWeight: 3.8,
      twistyOpacity: 0.95,
      hairpinWeight: 4.5,
      hairpinOpacity: 1.0,
    }
  } else if (zoom <= 13) {
    return {
      baseWeight: 2.0,
      baseOpacity: 0.45,
      sweepingWeight: 3.5,
      sweepingOpacity: 0.9,
      moderateWeight: 4.2,
      moderateOpacity: 0.95,
      twistyWeight: 5.0,
      twistyOpacity: 1.0,
      hairpinWeight: 6.0,
      hairpinOpacity: 1.0,
    }
  } else {
    return {
      baseWeight: 2.5,
      baseOpacity: 0.5,
      sweepingWeight: 4.5,
      sweepingOpacity: 0.9,
      moderateWeight: 5.5,
      moderateOpacity: 0.95,
      twistyWeight: 6.5,
      twistyOpacity: 1.0,
      hairpinWeight: 7.5,
      hairpinOpacity: 1.0,
    }
  }
}

export class CurvatureHeatmapController {
  private map: L.Map
  private isEnabled = false
  private minZoom = 10
  private debounceTimer: number | null = null
  private fetchAbortController: AbortController | null = null

  // Leaflet rendering layers
  private canvasRenderer: L.Canvas | null = null
  private containerGroup: L.LayerGroup | null = null
  private baseRoadsPolyline: L.Polyline | null = null
  private sweepingPolyline: L.Polyline | null = null
  private moderatePolyline: L.Polyline | null = null
  private twistyPolyline: L.Polyline | null = null
  private hairpinPolyline: L.Polyline | null = null

  // Bounded active tiles currently visible in the viewport
  private activeTiles = new Map<string, CurvatureRoadPolyline[]>()
  private tileSizeDeg = DEFAULT_TILE_SIZE_DEG
  private renderedCurveCount = 0
  private listeners: CurvatureStateListener[] = []

  constructor(map: L.Map) {
    this.map = map
    this.map.on('moveend', () => this.handleMapMove())
    this.map.on('zoomend', () => {
      this.updateZoomStyles()
      this.handleMapMove()
    })
  }

  public subscribe(listener: CurvatureStateListener): () => void {
    this.listeners.push(listener)
    this.notify()
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  private getActiveCurveCount(): number {
    return this.renderedCurveCount
  }

  private notify(status?: CurvatureStatus, msg?: string): void {
    let currentStatus = status
    let currentMsg = msg

    if (!currentStatus) {
      if (!this.isEnabled) {
        currentStatus = 'off'
        currentMsg = 'Curvature overlay off'
      } else if (this.map.getZoom() < this.minZoom) {
        currentStatus = 'zoom-required'
        currentMsg = `Zoom in (level ${this.minZoom}+) to view curves`
      } else {
        const totalCurveSegments = this.getActiveCurveCount()
        currentStatus = 'ready'
        currentMsg =
          totalCurveSegments > 0
            ? `${totalCurveSegments.toLocaleString()} curve segments active`
            : 'No curvature data in this area'
      }
    }

    const memCount = getMemoryCacheCount()
    this.listeners.forEach((fn) => fn(currentStatus!, currentMsg!, memCount))
  }

  public toggle(): boolean {
    if (this.isEnabled) {
      this.disable()
      return false
    } else {
      this.enable()
      return true
    }
  }

  public enable(): void {
    if (this.isEnabled) return
    this.isEnabled = true

    this.initLayers()
    this.handleMapMove()
  }

  private initLayers(): void {
    if (this.containerGroup) return

    this.canvasRenderer = L.canvas({ padding: 0.5 })
    this.containerGroup = L.layerGroup()

    const zoom = this.map.getZoom()
    const styles = getStylesForZoom(zoom)

    // Base connector lines (Level 0)
    this.baseRoadsPolyline = L.polyline([], {
      renderer: this.canvasRenderer,
      color: PURPLE_CURVATURE_COLORS[0],
      weight: styles.baseWeight,
      opacity: styles.baseOpacity,
      lineCap: 'round',
      lineJoin: 'round',
    })

    // Level 1: Sweeping curves
    this.sweepingPolyline = L.polyline([], {
      renderer: this.canvasRenderer,
      color: PURPLE_CURVATURE_COLORS[1],
      weight: styles.sweepingWeight,
      opacity: styles.sweepingOpacity,
      lineCap: 'round',
      lineJoin: 'round',
    })

    // Level 2: Moderate twisty curves
    this.moderatePolyline = L.polyline([], {
      renderer: this.canvasRenderer,
      color: PURPLE_CURVATURE_COLORS[2],
      weight: styles.moderateWeight,
      opacity: styles.moderateOpacity,
      lineCap: 'round',
      lineJoin: 'round',
    })

    // Level 3: Twisty / sharp curves
    this.twistyPolyline = L.polyline([], {
      renderer: this.canvasRenderer,
      color: PURPLE_CURVATURE_COLORS[3],
      weight: styles.twistyWeight,
      opacity: styles.twistyOpacity,
      lineCap: 'round',
      lineJoin: 'round',
    })

    // Level 4: Hairpins / switchbacks
    this.hairpinPolyline = L.polyline([], {
      renderer: this.canvasRenderer,
      color: PURPLE_CURVATURE_COLORS[4],
      weight: styles.hairpinWeight,
      opacity: styles.hairpinOpacity,
      lineCap: 'round',
      lineJoin: 'round',
    })

    this.containerGroup.addLayer(this.baseRoadsPolyline)
    this.containerGroup.addLayer(this.sweepingPolyline)
    this.containerGroup.addLayer(this.moderatePolyline)
    this.containerGroup.addLayer(this.twistyPolyline)
    this.containerGroup.addLayer(this.hairpinPolyline)

    this.map.addLayer(this.containerGroup)
    this.updatePolylines()
  }

  private updateZoomStyles(): void {
    if (!this.isEnabled) return
    const zoom = this.map.getZoom()
    const styles = getStylesForZoom(zoom)

    this.baseRoadsPolyline?.setStyle({
      weight: styles.baseWeight,
      opacity: styles.baseOpacity,
    })
    this.sweepingPolyline?.setStyle({
      weight: styles.sweepingWeight,
      opacity: styles.sweepingOpacity,
    })
    this.moderatePolyline?.setStyle({
      weight: styles.moderateWeight,
      opacity: styles.moderateOpacity,
    })
    this.twistyPolyline?.setStyle({
      weight: styles.twistyWeight,
      opacity: styles.twistyOpacity,
    })
    this.hairpinPolyline?.setStyle({
      weight: styles.hairpinWeight,
      opacity: styles.hairpinOpacity,
    })
  }

  private updatePolylines(): void {
    if (!this.baseRoadsPolyline) return

    const renderBounds = this.map.getBounds().pad(RENDER_BOUNDS_PAD)
    const south = renderBounds.getSouth()
    const west = renderBounds.getWest()
    const north = renderBounds.getNorth()
    const east = renderBounds.getEast()
    const tileSizeDeg = this.tileSizeDeg

    const buckets: [
      Array<Array<[number, number]>>,
      Array<Array<[number, number]>>,
      Array<Array<[number, number]>>,
      Array<Array<[number, number]>>,
      Array<Array<[number, number]>>,
    ] = [[], [], [], [], []]

    for (const [key, polylines] of this.activeTiles.entries()) {
      const tileCoords = parseTileCoords(key)
      const fullyInside =
        tileCoords !== null &&
        tileCoords[0] * tileSizeDeg >= south &&
        (tileCoords[0] + 1) * tileSizeDeg <= north &&
        tileCoords[1] * tileSizeDeg >= west &&
        (tileCoords[1] + 1) * tileSizeDeg <= east

      for (let i = 0; i < polylines.length; i++) {
        const p = polylines[i]
        const coords = p.coords
        if (coords.length < 2) continue

        if (!fullyInside) {
          let minLat = Infinity
          let maxLat = -Infinity
          let minLng = Infinity
          let maxLng = -Infinity
          for (let j = 0; j < coords.length; j++) {
            const lat = coords[j][0]
            const lng = coords[j][1]
            if (lat < minLat) minLat = lat
            if (lat > maxLat) maxLat = lat
            if (lng < minLng) minLng = lng
            if (lng > maxLng) maxLng = lng
          }
          if (maxLat < south || minLat > north || maxLng < west || minLng > east) {
            continue
          }
        }

        const level = p.level >= 1 && p.level <= 4 ? p.level : 0
        buckets[level].push(coords)
      }
    }

    // Allocate the polyline budget from highest curvature (hairpins) down to base connectors,
    // uniformly downsampling any overflowing level across all tiles so no map section blanks out.
    const selected: [
      Array<Array<[number, number]>>,
      Array<Array<[number, number]>>,
      Array<Array<[number, number]>>,
      Array<Array<[number, number]>>,
      Array<Array<[number, number]>>,
    ] = [[], [], [], [], []]

    let remaining = MAX_RENDERED_POLYLINES
    for (let level = 4; level >= 0; level--) {
      if (remaining <= 0) break
      const bucket = buckets[level]
      if (bucket.length <= remaining) {
        selected[level] = bucket
        remaining -= bucket.length
      } else {
        selected[level] = downsampleUniform(bucket, remaining)
        remaining = 0
      }
    }

    this.renderedCurveCount =
      selected[1].length + selected[2].length + selected[3].length + selected[4].length

    this.baseRoadsPolyline.setLatLngs(selected[0])
    this.sweepingPolyline?.setLatLngs(selected[1])
    this.moderatePolyline?.setLatLngs(selected[2])
    this.twistyPolyline?.setLatLngs(selected[3])
    this.hairpinPolyline?.setLatLngs(selected[4])
  }

  public disable(): void {
    if (!this.isEnabled) return
    this.isEnabled = false

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }

    if (this.fetchAbortController) {
      this.fetchAbortController.abort()
      this.fetchAbortController = null
    }

    this.activeTiles.clear()
    this.renderedCurveCount = 0

    if (this.containerGroup) {
      this.map.removeLayer(this.containerGroup)
      this.containerGroup = null
      this.baseRoadsPolyline = null
      this.sweepingPolyline = null
      this.moderatePolyline = null
      this.twistyPolyline = null
      this.hairpinPolyline = null
      this.canvasRenderer = null
    }

    this.notify('off', 'Curvature overlay off')
  }

  private handleMapMove(): void {
    if (!this.isEnabled) return

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }

    const zoom = this.map.getZoom()
    if (zoom < this.minZoom) {
      if (this.fetchAbortController) {
        this.fetchAbortController.abort()
        this.fetchAbortController = null
      }
      this.notify('zoom-required', `Zoom in (level ${this.minZoom}+) to view curves`)
      return
    }

    // Debounce slightly to smooth out fast pan/pinch
    this.debounceTimer = window.setTimeout(() => {
      void this.loadCurvatureForViewport()
    }, 200)
  }

  private async loadCurvatureForViewport(): Promise<void> {
    if (!this.isEnabled || this.map.getZoom() < this.minZoom) return

    if (this.fetchAbortController) {
      this.fetchAbortController.abort()
    }
    const abortController = new AbortController()
    this.fetchAbortController = abortController

    const manifestResult = await loadCurvatureManifest()
    if (abortController.signal.aborted || !this.isEnabled) return

    if (!manifestResult) {
      this.notify('error', 'Curvature dataset manifest unavailable')
      return
    }

    const { manifest, availableTiles } = manifestResult
    const tileSizeDeg = manifest.tileSizeDeg || DEFAULT_TILE_SIZE_DEG
    this.tileSizeDeg = tileSizeDeg

    const bounds = this.map.getBounds()
    const center = bounds.getCenter()
    const allVisibleKeys = getTileKeysForBounds(
      bounds.getSouth(),
      bounds.getWest(),
      bounds.getNorth(),
      bounds.getEast(),
      tileSizeDeg
    ).filter((key) => availableTiles.has(key))

    // Prioritize tiles closest to the viewport center and bound total active tiles
    const visibleKeys = sortKeysByDistanceToCenter(
      allVisibleKeys,
      center.lat,
      center.lng,
      tileSizeDeg
    ).slice(0, MAX_ACTIVE_TILES)
    const visibleKeySet = new Set(visibleKeys)

    // Keep only currently visible tiles active for rendering; off-screen tiles stay warm
    // in curvatureCache's bounded in-memory LRU cache so zooming/panning back is instant.
    for (const key of Array.from(this.activeTiles.keys())) {
      if (!visibleKeySet.has(key)) {
        this.activeTiles.delete(key)
      }
    }

    // Attach any visible tiles already in the in-memory LRU cache
    const tilesToFetch: string[] = []
    for (const key of visibleKeys) {
      if (this.activeTiles.has(key)) continue

      const memHit = getCachedTile(key)
      if (memHit) {
        this.activeTiles.set(key, memHit)
      } else {
        tilesToFetch.push(key)
      }
    }

    // Always re-clip and re-render for the current viewport bounds
    this.updatePolylines()

    if (tilesToFetch.length === 0) {
      this.notify()
      return
    }

    this.notify(
      'loading',
      `Loading ${tilesToFetch.length} ${tilesToFetch.length === 1 ? 'tile' : 'tiles'}...`
    )

    // Fetch missing tiles concurrently and render incrementally as tiles arrive
    let nextIdx = 0
    let dirty = false
    let lastRenderTime = performance.now()
    const worker = async () => {
      while (nextIdx < tilesToFetch.length) {
        if (abortController.signal.aborted || !this.isEnabled) return
        const key = tilesToFetch[nextIdx++]
        try {
          const polylines = await fetchCurvatureTile(key, manifest.version, abortController.signal)
          if (abortController.signal.aborted || !this.isEnabled) return
          if (polylines) {
            this.activeTiles.set(key, polylines)
            dirty = true
            const now = performance.now()
            if (now - lastRenderTime >= INCREMENTAL_RENDER_INTERVAL_MS) {
              this.updatePolylines()
              dirty = false
              lastRenderTime = now
              this.notify(
                'loading',
                `${this.getActiveCurveCount().toLocaleString()} curve segments active...`
              )
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return
          console.warn(`Error loading tile ${key}:`, err)
        }
      }
    }

    const workers = Array.from(
      { length: Math.min(TILE_FETCH_CONCURRENCY, tilesToFetch.length) },
      () => worker()
    )
    await Promise.all(workers)

    if (!abortController.signal.aborted && this.isEnabled) {
      if (dirty) {
        this.updatePolylines()
      }
      this.notify()
    }
  }
}

// Export alias for backwards compatibility
export { CurvatureHeatmapController as CurvaturePolylineController }
