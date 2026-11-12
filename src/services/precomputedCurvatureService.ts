/**
 * Service for ingesting pre-computed RoadCurvature GeoJSON datasets
 * directly into the spatial IndexedDB cache as polyline segments.
 */

import {
  getGridKey,
  setCachedTile,
  type CurvatureRoadPolyline,
} from './curvatureCache'
import { segmentCoordinatesByCurvature } from './curvatureMath'

export interface PrecomputedDatasetMetadata {
  region?: string
  featureCount?: number
  totalCurvePoints?: number
  generatedAt?: string
}

export interface CurvatureGeoJsonFeature {
  type: 'Feature'
  id?: string | number
  properties?: {
    osm_id?: number | string
    name?: string
    curvature?: number
    highway?: string
    surface?: string
    curve_points?: Array<[number, number, number]> // [lat, lng, intensity]
    [key: string]: unknown
  }
  geometry: {
    type: 'LineString' | 'MultiLineString'
    coordinates: number[][] | number[][][] // [lon, lat]
  }
}

export interface CurvatureGeoJson {
  type: 'FeatureCollection'
  metadata?: PrecomputedDatasetMetadata
  features: CurvatureGeoJsonFeature[]
}

/**
 * Ingests a RoadCurvature GeoJSON FeatureCollection into spatial tiles of polylines
 * and saves them into the persistent IndexedDB cache.
 */
export async function ingestCurvatureGeoJson(
  geojson: CurvatureGeoJson
): Promise<{ tilesCreated: number; totalPoints: number }> {
  const tileMap = new Map<string, CurvatureRoadPolyline[]>()
  let totalSegments = 0

  for (const feature of geojson.features) {
    if (!feature.geometry) continue

    let lineStrings: number[][][] = []
    if (feature.geometry.type === 'LineString') {
      lineStrings = [feature.geometry.coordinates as number[][]]
    } else if (feature.geometry.type === 'MultiLineString') {
      lineStrings = feature.geometry.coordinates as number[][][]
    }

    const name = feature.properties?.name
    const curvature = feature.properties?.curvature
    const highway = feature.properties?.highway
    const curvePoints = feature.properties?.curve_points

    for (const coords of lineStrings) {
      if (coords.length < 2) continue

      const latLonCoords = coords.map(([lon, lat]) => ({ lat, lon }))
      const segments = segmentCoordinatesByCurvature(latLonCoords, curvePoints)

      for (const seg of segments) {
        // Group each segment into a tile based on its midpoint
        const midIdx = Math.floor(seg.coords.length / 2)
        const [midLat, midLng] = seg.coords[midIdx]
        const key = getGridKey(midLat, midLng)

        if (!tileMap.has(key)) {
          tileMap.set(key, [])
        }

        tileMap.get(key)!.push({
          coords: seg.coords,
          level: seg.level,
          intensity: seg.intensity,
          name,
          curvature,
          highway,
        })
        totalSegments++
      }
    }
  }

  // Persist each grid cell into IndexedDB
  for (const [key, polylines] of tileMap.entries()) {
    await setCachedTile(key, polylines)
  }

  return {
    tilesCreated: tileMap.size,
    totalPoints: totalSegments,
  }
}

/**
 * Loads the bundled default pre-computed curvature dataset (Reno / Lake Tahoe / Sierra Nevada)
 * if available in public/data/curvature/.
 */
export async function loadBundledCurvatureDataset(): Promise<boolean> {
  try {
    const res = await fetch('/data/curvature/default.geojson')
    if (!res.ok) {
      console.warn('Bundled curvature dataset not found:', res.statusText)
      return false
    }

    const geojson = (await res.json()) as CurvatureGeoJson
    const result = await ingestCurvatureGeoJson(geojson)
    console.info(
      `Loaded bundled curvature dataset: ${result.totalPoints.toLocaleString()} polyline segments across ${result.tilesCreated} tiles.`
    )
    return true
  } catch (err) {
    console.warn('Failed to load bundled curvature dataset:', err)
    return false
  }
}
