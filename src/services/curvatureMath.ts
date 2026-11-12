/**
 * Curvature calculation algorithms for road geometry.
 */

export interface CurvePoint {
  lat: number
  lng: number
  intensity: number // 0 to 1
  radiusMeters: number
}

export interface CurvatureSegment {
  coords: Array<[number, number]> // [lat, lng]
  level: number // 0: straight, 1: sweeping, 2: moderate, 3: twisty, 4: hairpin
  intensity: number
  radiusMeters?: number
}

// Earth's radius in meters
const EARTH_RADIUS_METERS = 6371000

/**
 * Calculates distance in meters between two lat/lng coordinates (Haversine formula).
 */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return EARTH_RADIUS_METERS * c
}

/**
 * Calculates the radius of curvature (in meters) for three sequential points A, B, C.
 * Uses Menger curvature: R = (a * b * c) / (4 * Area)
 */
export function calculateMengerRadius(
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
  cLat: number,
  cLon: number
): number {
  const distAB = haversineDistanceMeters(aLat, aLon, bLat, bLon)
  const distBC = haversineDistanceMeters(bLat, bLon, cLat, cLon)
  const distAC = haversineDistanceMeters(aLat, aLon, cLat, cLon)

  // Avoid division by zero or jitter on collinear/tiny segments
  if (distAB < 3 || distBC < 3 || distAC < 3) {
    return Infinity
  }

  // Semi-perimeter
  const s = (distAB + distBC + distAC) / 2
  const areaSq = s * (s - distAB) * (s - distBC) * (s - distAC)

  if (areaSq <= 0.0001) {
    return Infinity // Straight line
  }

  const area = Math.sqrt(areaSq)
  const radius = (distAB * distBC * distAC) / (4 * area)
  return radius
}

/**
 * Converts radius of curvature into an intensity value between 0.0 and 1.0.
 * Lower radius = sharper curve = higher intensity.
 */
export function radiusToIntensity(radius: number): number {
  if (radius <= 0 || !isFinite(radius)) return 0
  if (radius > 450) return 0 // Straight / gentle curve (negligible)

  // Curve classifications:
  // <= 40m: Hairpin turn (intensity: 0.95 - 1.0)
  // 40m - 100m: Very sharp curve (intensity: 0.75 - 0.95)
  // 100m - 250m: Moderate twisty curve (intensity: 0.45 - 0.75)
  // 250m - 450m: Sweeping bend (intensity: 0.2 - 0.45)
  if (radius <= 40) {
    return 1.0
  } else if (radius <= 100) {
    return 0.75 + (1 - (radius - 40) / 60) * 0.2
  } else if (radius <= 250) {
    return 0.45 + (1 - (radius - 100) / 150) * 0.3
  } else {
    return 0.2 + (1 - (radius - 250) / 200) * 0.25
  }
}

/**
 * Maps curvature intensity to level index:
 * 0: Straight / gentle (< 0.2)
 * 1: Sweeping (0.2 - 0.45)
 * 2: Moderate (0.45 - 0.7)
 * 3: Twisty (0.7 - 0.9)
 * 4: Hairpin (0.9 - 1.0)
 */
export function intensityToLevel(intensity: number): number {
  if (intensity >= 0.9) return 4
  if (intensity >= 0.7) return 3
  if (intensity >= 0.45) return 2
  if (intensity >= 0.2) return 1
  return 0
}

export function levelToLabel(level: number): string {
  switch (level) {
    case 4:
      return 'Hairpin (< 40m radius)'
    case 3:
      return 'Twisty (40m - 100m radius)'
    case 2:
      return 'Moderate (100m - 250m radius)'
    case 1:
      return 'Sweeping (250m - 450m radius)'
    default:
      return 'Straight / Gentle'
  }
}

/**
 * Analyzes a sequence of [lat, lon] coordinates along a road and extracts curvature points.
 */
export function extractCurvaturePoints(
  coords: Array<{ lat: number; lon: number }>
): CurvePoint[] {
  const points: CurvePoint[] = []
  if (coords.length < 3) return points

  // Filter out points that are too close (< 4 meters) to prevent GPS noise jitter
  const filtered: Array<{ lat: number; lon: number }> = [coords[0]]
  for (let i = 1; i < coords.length; i++) {
    const prev = filtered[filtered.length - 1]
    const curr = coords[i]
    if (haversineDistanceMeters(prev.lat, prev.lon, curr.lat, curr.lon) >= 4) {
      filtered.push(curr)
    }
  }

  if (filtered.length < 3) return points

  for (let i = 1; i < filtered.length - 1; i++) {
    const a = filtered[i - 1]
    const b = filtered[i]
    const c = filtered[i + 1]

    const radius = calculateMengerRadius(
      a.lat,
      a.lon,
      b.lat,
      b.lon,
      c.lat,
      c.lon
    )
    const intensity = radiusToIntensity(radius)

    if (intensity >= 0.2) {
      points.push({
        lat: b.lat,
        lng: b.lon,
        intensity: parseFloat(intensity.toFixed(3)),
        radiusMeters: Math.round(radius),
      })
    }
  }

  return points
}

/**
 * Segments an array of coordinates into polylines grouped by curvature level.
 * Optionally uses pre-calculated curve points for instant lookups.
 */
export function segmentCoordinatesByCurvature(
  coords: Array<{ lat: number; lon: number }>,
  knownCurvePoints?: Array<[number, number, number]>
): CurvatureSegment[] {
  if (coords.length < 2) return []

  const curveMap = new Map<string, number>()
  if (knownCurvePoints && knownCurvePoints.length > 0) {
    for (const [lat, lng, int] of knownCurvePoints) {
      curveMap.set(`${lat.toFixed(5)},${lng.toFixed(5)}`, int)
    }
  }

  // Calculate or lookup intensity at each vertex
  const vertexIntensities: number[] = new Array(coords.length).fill(0)
  for (let i = 0; i < coords.length; i++) {
    const c = coords[i]
    const key = `${c.lat.toFixed(5)},${c.lon.toFixed(5)}`
    if (curveMap.has(key)) {
      vertexIntensities[i] = curveMap.get(key)!
    } else if (
      i > 0 &&
      i < coords.length - 1 &&
      (!knownCurvePoints || knownCurvePoints.length === 0)
    ) {
      const a = coords[i - 1]
      const b = coords[i]
      const next = coords[i + 1]
      const radius = calculateMengerRadius(
        a.lat,
        a.lon,
        b.lat,
        b.lon,
        next.lat,
        next.lon
      )
      vertexIntensities[i] = radiusToIntensity(radius)
    }
  }

  const segments: CurvatureSegment[] = []
  let currentLevel = -1
  let currentCoords: Array<[number, number]> | null = null
  let currentMaxIntensity = 0

  for (let i = 0; i < coords.length - 1; i++) {
    const c1 = coords[i]
    const c2 = coords[i + 1]
    const segIntensity = Math.max(
      vertexIntensities[i],
      vertexIntensities[i + 1]
    )
    const level = intensityToLevel(segIntensity)

    if (level === currentLevel && currentCoords) {
      currentCoords.push([c2.lat, c2.lon])
      if (segIntensity > currentMaxIntensity) {
        currentMaxIntensity = segIntensity
      }
    } else {
      if (currentCoords && currentLevel !== -1) {
        segments.push({
          coords: currentCoords,
          level: currentLevel,
          intensity: parseFloat(currentMaxIntensity.toFixed(3)),
        })
      }
      currentLevel = level
      currentCoords = [
        [c1.lat, c1.lon],
        [c2.lat, c2.lon],
      ]
      currentMaxIntensity = segIntensity
    }
  }

  if (currentCoords && currentLevel !== -1) {
    segments.push({
      coords: currentCoords,
      level: currentLevel,
      intensity: parseFloat(currentMaxIntensity.toFixed(3)),
    })
  }

  return segments
}
