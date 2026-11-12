/**
 * Controller for the Road Curvature Polyline Layer.
 * Renders crisp, zoom-adaptive polylines colored by curvature intensity using a purple heat scale.
 * Eliminates blurry heatmap washouts when zoomed out.
 */

import L from 'leaflet'
import {
  getGridKeysForBounds,
  getCachedTile,
  clearCurvatureCache,
  getCacheStats,
  type CurvatureRoadPolyline,
} from '../services/curvatureCache'
import {
  loadBundledCurvatureDataset,
  ingestCurvatureGeoJson,
  type CurvatureGeoJson,
} from '../services/precomputedCurvatureService'
import {
  segmentCoordinatesByCurvature,
  levelToLabel,
} from '../services/curvatureMath'

export type CurvatureStatus =
  'off' | 'zoom-required' | 'loading' | 'ready' | 'error'

export interface CurvatureStateListener {
  (status: CurvatureStatus, message: string, cachedCount: number): void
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
  private minZoom = 8
  private debounceTimer: number | null = null

  // Leaflet rendering layers
  private canvasRenderer: L.Canvas | null = null
  private containerGroup: L.LayerGroup | null = null
  private baseRoadsPolyline: L.Polyline | null = null
  private sweepingPolyline: L.Polyline | null = null
  private moderatePolyline: L.Polyline | null = null
  private twistyPolyline: L.Polyline | null = null
  private hairpinPolyline: L.Polyline | null = null
  private routeOverlayGroup: L.LayerGroup | null = null

  // Data caches
  private routeSegments: CurvatureRoadPolyline[] = []
  private loadedPolylines: CurvatureRoadPolyline[] = []
  private activeKeys = new Set<string>()
  private listeners: CurvatureStateListener[] = []

  constructor(map: L.Map) {
    this.map = map
    this.map.on('moveend', () => this.handleMapMove())
    this.map.on('zoomend', () => {
      this.updateZoomStyles()
      this.handleMapMove()
    })
    this.map.on('click', (e) => this.handleMapClick(e))
  }

  public subscribe(listener: CurvatureStateListener): () => void {
    this.listeners.push(listener)
    this.notify()
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  /**
   * Updates curvature polylines directly from the planned route geometry.
   * Renders instant purple curve overlays along the active route.
   */
  public setRouteGeometry(geometry: GeoJSON.Geometry | null): void {
    this.routeSegments = []

    if (
      geometry &&
      geometry.type === 'LineString' &&
      Array.isArray(
        (geometry as unknown as { coordinates: number[][] }).coordinates
      )
    ) {
      const coords = (
        geometry as unknown as { coordinates: number[][] }
      ).coordinates.map(([lng, lat]) => ({ lat, lon: lng }))

      const segs = segmentCoordinatesByCurvature(coords)
      this.routeSegments = segs
        .filter((s) => s.level > 0)
        .map((s) => ({
          coords: s.coords,
          level: s.level,
          intensity: s.intensity,
          name: 'Planned Route Curve',
        }))
    }

    this.renderRouteCurves()
    if (this.isEnabled) {
      void this.notify()
    }
  }

  private async notify(status?: CurvatureStatus, msg?: string): Promise<void> {
    const stats = await getCacheStats()
    let currentStatus = status
    let currentMsg = msg

    const totalCurveSegments =
      this.loadedPolylines.filter((p) => p.level > 0).length +
      this.routeSegments.length

    if (!currentStatus) {
      if (!this.isEnabled) {
        currentStatus = 'off'
        currentMsg = 'Curvature overlay off'
      } else if (
        this.map.getZoom() < this.minZoom &&
        this.routeSegments.length === 0
      ) {
        currentStatus = 'zoom-required'
        currentMsg = `Zoom in (level ${this.minZoom}+) to view curves`
      } else {
        currentStatus = 'ready'
        currentMsg =
          totalCurveSegments > 0
            ? `${totalCurveSegments.toLocaleString()} curve segments active`
            : 'No curves in this area. Import .geojson or pan to Lake Tahoe / Sierra.'
      }
    }

    this.listeners.forEach((fn) =>
      fn(currentStatus!, currentMsg!, stats.tileCount)
    )
  }

  public toggle(): boolean {
    if (this.isEnabled) {
      this.disable()
      return false
    } else {
      void this.enable()
      return true
    }
  }

  public async enable(): Promise<void> {
    if (this.isEnabled) return
    this.isEnabled = true

    this.initLayers()

    // If cache is empty, automatically load bundled precomputed dataset
    const stats = await getCacheStats()
    if (stats.tileCount === 0) {
      void this.notify('loading', 'Loading precomputed curvature data...')
      await loadBundledCurvatureDataset()
    }

    this.handleMapMove()
  }

  private initLayers(): void {
    if (this.containerGroup) return

    this.canvasRenderer = L.canvas({ padding: 0.5 })
    this.containerGroup = L.layerGroup()
    this.routeOverlayGroup = L.layerGroup()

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
    this.containerGroup.addLayer(this.routeOverlayGroup)

    this.map.addLayer(this.containerGroup)
    this.updatePolylines()
    this.renderRouteCurves()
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

    this.renderRouteCurves()
  }

  private updatePolylines(): void {
    if (!this.baseRoadsPolyline) return

    const baseCoords: Array<Array<[number, number]>> = []
    const sweepingCoords: Array<Array<[number, number]>> = []
    const moderateCoords: Array<Array<[number, number]>> = []
    const twistyCoords: Array<Array<[number, number]>> = []
    const hairpinCoords: Array<Array<[number, number]>> = []

    for (const p of this.loadedPolylines) {
      if (p.coords.length < 2) continue
      switch (p.level) {
        case 4:
          hairpinCoords.push(p.coords)
          break
        case 3:
          twistyCoords.push(p.coords)
          break
        case 2:
          moderateCoords.push(p.coords)
          break
        case 1:
          sweepingCoords.push(p.coords)
          break
        default:
          baseCoords.push(p.coords)
          break
      }
    }

    this.baseRoadsPolyline.setLatLngs(baseCoords)
    this.sweepingPolyline?.setLatLngs(sweepingCoords)
    this.moderatePolyline?.setLatLngs(moderateCoords)
    this.twistyPolyline?.setLatLngs(twistyCoords)
    this.hairpinPolyline?.setLatLngs(hairpinCoords)
  }

  private renderRouteCurves(): void {
    if (!this.routeOverlayGroup) return
    this.routeOverlayGroup.clearLayers()

    if (!this.isEnabled || this.routeSegments.length === 0) return

    const zoom = this.map.getZoom()
    const styles = getStylesForZoom(zoom)

    for (const seg of this.routeSegments) {
      const color =
        PURPLE_CURVATURE_COLORS[
          seg.level as keyof typeof PURPLE_CURVATURE_COLORS
        ] || PURPLE_CURVATURE_COLORS[1]
      const weight =
        seg.level === 4
          ? styles.hairpinWeight + 2
          : seg.level === 3
            ? styles.twistyWeight + 1.5
            : styles.moderateWeight + 1

      const poly = L.polyline(seg.coords, {
        renderer: this.canvasRenderer || undefined,
        color,
        weight,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
      })
      this.routeOverlayGroup.addLayer(poly)
    }
  }

  public async loadBundledDataset(): Promise<boolean> {
    void this.notify('loading', 'Loading precomputed curvature data...')
    const ok = await loadBundledCurvatureDataset()
    if (ok) {
      this.loadedPolylines = []
      this.activeKeys.clear()
      this.handleMapMove()
    }
    return ok
  }

  public async loadPrecomputedFile(
    file: File
  ): Promise<{ tilesCreated: number; totalPoints: number }> {
    void this.notify('loading', `Importing ${file.name}...`)
    const text = await file.text()
    const geojson = JSON.parse(text) as CurvatureGeoJson
    const result = await ingestCurvatureGeoJson(geojson)
    this.loadedPolylines = []
    this.activeKeys.clear()
    this.handleMapMove()
    return result
  }

  public disable(): void {
    if (!this.isEnabled) return
    this.isEnabled = false

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }

    if (this.containerGroup) {
      this.map.removeLayer(this.containerGroup)
      this.containerGroup = null
      this.baseRoadsPolyline = null
      this.sweepingPolyline = null
      this.moderatePolyline = null
      this.twistyPolyline = null
      this.hairpinPolyline = null
      this.routeOverlayGroup = null
      this.canvasRenderer = null
    }

    void this.notify('off', 'Curvature overlay off')
  }

  public async clearAllCache(): Promise<void> {
    await clearCurvatureCache()
    this.loadedPolylines = []
    this.activeKeys.clear()
    this.updatePolylines()
    if (this.isEnabled) {
      this.handleMapMove()
    } else {
      void this.notify()
    }
  }

  private handleMapMove(): void {
    if (!this.isEnabled) return

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }

    const zoom = this.map.getZoom()
    if (zoom < this.minZoom) {
      if (this.routeSegments.length > 0) {
        void this.notify(
          'ready',
          'Route curves active (zoom in for area roads)'
        )
      } else {
        void this.notify(
          'zoom-required',
          `Zoom in (level ${this.minZoom}+) to view curves`
        )
      }
      return
    }

    // Debounce slightly to smooth out fast pan/pinch
    this.debounceTimer = window.setTimeout(() => {
      void this.loadCurvatureForViewport()
    }, 250)
  }

  private async loadCurvatureForViewport(): Promise<void> {
    if (!this.isEnabled || this.map.getZoom() < this.minZoom) return

    const bounds = this.map.getBounds()
    const south = bounds.getSouth()
    const west = bounds.getWest()
    const north = bounds.getNorth()
    const east = bounds.getEast()

    const visibleKeys = getGridKeysForBounds(south, west, north, east)
    let newPolylinesLoaded = false

    for (const key of visibleKeys) {
      if (this.activeKeys.has(key)) continue

      const cached = await getCachedTile(key)
      if (cached !== null) {
        this.activeKeys.add(key)
        this.loadedPolylines.push(...cached)
        newPolylinesLoaded = true
      }
    }

    if (newPolylinesLoaded) {
      this.updatePolylines()
    }

    void this.notify()
  }

  /**
   * Click handler to inspect road curvature details on click.
   */
  private handleMapClick(e: L.LeafletMouseEvent): void {
    if (!this.isEnabled) return

    const clickLatLng = e.latlng
    const thresholdDeg = 0.003 // ~300 meters

    let closest: CurvatureRoadPolyline | null = null
    let minDistSq = Infinity

    for (const p of this.loadedPolylines) {
      if (p.level === 0) continue // Skip straight connectors
      for (const [lat, lng] of p.coords) {
        const dLat = lat - clickLatLng.lat
        const dLng = lng - clickLatLng.lng
        const distSq = dLat * dLat + dLng * dLng
        if (distSq < thresholdDeg * thresholdDeg && distSq < minDistSq) {
          minDistSq = distSq
          closest = p
        }
      }
    }

    if (closest) {
      const color =
        PURPLE_CURVATURE_COLORS[
          closest.level as keyof typeof PURPLE_CURVATURE_COLORS
        ] || '#a855f7'
      const label = levelToLabel(closest.level)
      const popupContent = `
        <div style="font-family: ui-sans-serif, system-ui, sans-serif; font-size: 12px; line-height: 1.4; color: #f8fafc; min-width: 170px;">
          <div style="font-weight: 700; font-size: 13px; color: #ffffff; margin-bottom: 3px;">
            ${closest.name || 'Curved Road Segment'}
          </div>
          <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px;">
            <span style="display: inline-block; width: 10px; height: 10px; border-radius: 9999px; background-color: ${color};"></span>
            <span style="font-weight: 600; color: #e9d5ff;">${label}</span>
          </div>
          ${
            closest.curvature
              ? `<div style="color: #94a3b8; font-size: 11px;">Curvature rating: <span style="color: #f1f5f9; font-family: monospace;">${closest.curvature}</span></div>`
              : ''
          }
          ${
            closest.highway
              ? `<div style="color: #94a3b8; font-size: 11px;">Type: <span style="color: #cbd5e1;">${closest.highway}</span></div>`
              : ''
          }
        </div>
      `
      L.popup({
        className: 'dark-curvature-popup',
        closeButton: true,
      })
        .setLatLng(clickLatLng)
        .setContent(popupContent)
        .openOn(this.map)
    }
  }
}

// Export alias for backwards compatibility
export { CurvatureHeatmapController as CurvaturePolylineController }
