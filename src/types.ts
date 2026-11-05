import type * as L from 'leaflet';

export interface Waypoint {
  id: string;
  lat: number;
  lng: number;
  name: string;
  marker: L.Marker;
}

export interface RouteState {
  waypoints: Waypoint[];
  routeGeoJSON: GeoJSON.Geometry | null;
  routePolylineLayer: L.Layer | null;
  distanceKm: number;
  durationSec: number;
}

export interface OSRMRouteResponse {
  code: string;
  routes?: Array<{
    geometry: GeoJSON.Geometry;
    distance: number; // in meters
    duration: number; // in seconds
  }>;
}

export interface NominatimResult {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
}
