export interface Waypoint {
  id: string
  lat: number
  lng: number
  name: string
}

export interface OSRMRouteResponse {
  code: string
  routes?: Array<{
    geometry: GeoJSON.Geometry
    distance: number // in meters
    duration: number // in seconds
  }>
}

export interface NominatimResult {
  place_id: number
  lat: string
  lon: string
  display_name: string
}
