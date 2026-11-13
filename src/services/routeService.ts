import L from 'leaflet'
import type { NominatimResult, OSRMRouteResponse, Waypoint } from '../types'

/**
 * Create a styled Leaflet DivIcon for a waypoint marker.
 */
export function createMarkerIcon(index: number, total: number): L.DivIcon {
  let colorClass = 'marker-waypoint'
  let label = index.toString()

  if (index === 0) {
    colorClass = 'marker-start'
    label = 'A'
  } else if (index === total - 1 && total > 1) {
    colorClass = 'marker-end'
    label = 'B'
  }

  return L.divIcon({
    className: 'custom-div-icon',
    html: `<div class="custom-marker ${colorClass} w-7 h-7">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  })
}

/**
 * Fetch a driving route from OSRM for the given waypoints.
 */
export async function fetchOsrmRoute(waypoints: Waypoint[]): Promise<{
  geometry: GeoJSON.Geometry
  distanceKm: number
  durationSec: number
}> {
  const coordinatesString = waypoints
    .map((wp) => `${wp.lng},${wp.lat}`)
    .join(';')

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordinatesString}?overview=full&geometries=geojson`
  const res = await fetch(osrmUrl)
  const data: OSRMRouteResponse = await res.json()

  if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
    throw new Error(`OSRM routing failed with code: ${data.code}`)
  }

  const route = data.routes[0]
  return {
    geometry: route.geometry,
    distanceKm: route.distance / 1000,
    durationSec: route.duration,
  }
}

/**
 * Search for a place using Nominatim geocoding.
 */
export async function searchNominatim(
  query: string
): Promise<NominatimResult | null> {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`
  )
  const results: NominatimResult[] = await res.json()
  return results.length > 0 ? results[0] : null
}

/**
 * Build an Apple Maps driving directions URL for the given waypoints.
 */
export function buildAppleMapsUrl(waypoints: Waypoint[]): string {
  if (waypoints.length < 2) return ''

  const start = waypoints[0]
  const remaining = waypoints.slice(1)
  const saddr = `${start.lat},${start.lng}`
  const daddr = remaining.map((w) => `${w.lat},${w.lng}`).join('+to:')

  return `https://maps.apple.com/?saddr=${encodeURIComponent(saddr)}&daddr=${encodeURIComponent(daddr)}&dirflg=d`
}

/**
 * Generate a GPX 1.1 XML string for the given waypoints.
 */
export function generateGpxString(waypoints: Waypoint[]): string {
  const points = waypoints
    .map(
      (wp, i) => `    <rtept lat="${wp.lat}" lon="${wp.lng}">
      <name>${wp.name || 'Stop ' + (i + 1)}</name>
    </rtept>`
    )
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Route Planner to Apple Maps" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Route Export</name></metadata>
  <rte>
    <name>Planned Driving Route</name>
${points}
  </rte>
</gpx>`
}

/**
 * Format duration in seconds into a human-readable string.
 */
export function formatDuration(durationSec: number): string {
  const hours = Math.floor(durationSec / 3600)
  const mins = Math.round((durationSec % 3600) / 60)
  return hours > 0 ? `${hours} hr ${mins} min` : `${mins} min`
}

/**
 * Format distance in kilometers into miles with one decimal place.
 */
export function formatMiles(distanceKm: number): string {
  return (distanceKm * 0.621371).toFixed(1)
}
