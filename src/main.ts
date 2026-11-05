import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import QRCode from 'qrcode';
import type { Waypoint, RouteState, OSRMRouteResponse, NominatimResult } from './types';

// App State
const state: RouteState = {
  waypoints: [],
  routeGeoJSON: null,
  routePolylineLayer: null,
  distanceKm: 0,
  durationSec: 0
};

// Map Initialization
const map = L.map('map', {
  zoomControl: false
}).setView([37.7749, -122.4194], 11);

// Bottom-right zoom control
L.control.zoom({ position: 'bottomright' }).addTo(map);

// OpenStreetMap Tile Layer
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

// DOM Elements
function getRequiredElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Required DOM element #${id} not found.`);
  }
  return el as T;
}

const emptyState = getRequiredElement<HTMLDivElement>('emptyState');
const waypointList = getRequiredElement<HTMLUListElement>('waypointList');
const routeStats = getRequiredElement<HTMLDivElement>('routeStats');
const undoBtn = getRequiredElement<HTMLButtonElement>('undoBtn');
const clearBtn = getRequiredElement<HTMLButtonElement>('clearBtn');
const openAppleMapsBtn = getRequiredElement<HTMLButtonElement>('openAppleMapsBtn');
const qrCodeBtn = getRequiredElement<HTMLButtonElement>('qrCodeBtn');
const copyLinkBtn = getRequiredElement<HTMLButtonElement>('copyLinkBtn');
const copyBtnText = getRequiredElement<HTMLSpanElement>('copyBtnText');
const exportGpxBtn = getRequiredElement<HTMLButtonElement>('exportGpxBtn');
const routingSpinner = getRequiredElement<HTMLDivElement>('routingSpinner');
const searchForm = getRequiredElement<HTMLFormElement>('searchForm');
const searchInput = getRequiredElement<HTMLInputElement>('searchInput');
const searchStatus = getRequiredElement<HTMLDivElement>('searchStatus');
const locateMeBtn = getRequiredElement<HTMLButtonElement>('locateMeBtn');
const qrModal = getRequiredElement<HTMLDivElement>('qrModal');
const closeQrModal = getRequiredElement<HTMLButtonElement>('closeQrModal');
const dismissQrModalBtn = getRequiredElement<HTMLButtonElement>('dismissQrModalBtn');
const qrContainer = getRequiredElement<HTMLDivElement>('qrContainer');

// Custom marker styling
export function createMarkerIcon(index: number, total: number): L.DivIcon {
  let colorClass = 'marker-waypoint';
  let label = index.toString();

  if (index === 0) {
    colorClass = 'marker-start';
    label = 'A';
  } else if (index === total - 1 && total > 1) {
    colorClass = 'marker-end';
    label = 'B';
  }

  return L.divIcon({
    className: 'custom-div-icon',
    html: `<div class="custom-marker ${colorClass} w-7 h-7">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });
}

// Refresh marker icons based on index
export function refreshMarkerIcons(): void {
  const total = state.waypoints.length;
  state.waypoints.forEach((wp, index) => {
    wp.marker.setIcon(createMarkerIcon(index, total));
  });
}

// Add Waypoint
export function addWaypoint(lat: number, lng: number, name: string | null = null): void {
  const id = Date.now().toString() + Math.random().toString(36).substring(2, 5);
  const index = state.waypoints.length;
  const marker = L.marker([lat, lng], {
    draggable: true,
    icon: createMarkerIcon(index, index + 1)
  }).addTo(map);

  const roundedLat = parseFloat(lat.toFixed(6));
  const roundedLng = parseFloat(lng.toFixed(6));

  const wp: Waypoint = {
    id,
    lat: roundedLat,
    lng: roundedLng,
    name: name || `Stop ${index + 1}`,
    marker
  };

  marker.on('dragend', async (e: L.DragEndEvent) => {
    const newPos = e.target.getLatLng();
    wp.lat = parseFloat(newPos.lat.toFixed(6));
    wp.lng = parseFloat(newPos.lng.toFixed(6));
    renderWaypointList();
    await updateRouting();
  });

  state.waypoints.push(wp);
  refreshMarkerIcons();
  renderWaypointList();
  void updateRouting();
}

// Remove Waypoint
export function removeWaypoint(id: string): void {
  const idx = state.waypoints.findIndex(w => w.id === id);
  if (idx !== -1) {
    map.removeLayer(state.waypoints[idx].marker);
    state.waypoints.splice(idx, 1);
    refreshMarkerIcons();
    renderWaypointList();
    void updateRouting();
  }
}

// Move Waypoint Up / Down
export function moveWaypoint(index: number, direction: number): void {
  const targetIndex = index + direction;
  if (targetIndex < 0 || targetIndex >= state.waypoints.length) return;
  const temp = state.waypoints[index];
  state.waypoints[index] = state.waypoints[targetIndex];
  state.waypoints[targetIndex] = temp;
  refreshMarkerIcons();
  renderWaypointList();
  void updateRouting();
}

// Clear all waypoints & route
export function clearAll(): void {
  state.waypoints.forEach(wp => map.removeLayer(wp.marker));
  state.waypoints = [];
  if (state.routePolylineLayer) {
    map.removeLayer(state.routePolylineLayer);
    state.routePolylineLayer = null;
  }
  state.routeGeoJSON = null;
  state.distanceKm = 0;
  state.durationSec = 0;
  renderWaypointList();
  updateButtons();
  routeStats.innerHTML = '<span>Click the map to place stops</span>';
}

// Render Waypoints Sidebar
export function renderWaypointList(): void {
  waypointList.innerHTML = '';
  const count = state.waypoints.length;

  if (count === 0) {
    emptyState.classList.remove('hidden');
  } else {
    emptyState.classList.add('hidden');
  }

  state.waypoints.forEach((wp, idx) => {
    const isStart = idx === 0;
    const isEnd = idx === count - 1 && count > 1;

    let badgeClass = 'bg-blue-600';
    let badgeLabel = idx.toString();
    if (isStart) {
      badgeClass = 'bg-emerald-600';
      badgeLabel = 'Start';
    } else if (isEnd) {
      badgeClass = 'bg-red-600';
      badgeLabel = 'End';
    }

    const li = document.createElement('li');
    li.className = 'bg-slate-800/80 border border-slate-700/60 rounded-lg p-2.5 flex items-center justify-between text-xs hover:border-slate-600 transition';
    li.innerHTML = `
      <div class="flex items-center gap-2 overflow-hidden mr-2">
        <span class="${badgeClass} text-[10px] font-bold px-1.5 py-0.5 rounded text-white shrink-0">${badgeLabel}</span>
        <div class="truncate">
          <div class="font-medium text-slate-200 truncate">${wp.name}</div>
          <div class="text-[10px] text-slate-400 font-mono">${wp.lat.toFixed(5)}, ${wp.lng.toFixed(5)}</div>
        </div>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        ${idx > 0 ? `<button data-action="move-up" data-index="${idx}" class="p-1 hover:text-white text-slate-400" title="Move Up"><i class="fa-solid fa-chevron-up"></i></button>` : ''}
        ${idx < count - 1 ? `<button data-action="move-down" data-index="${idx}" class="p-1 hover:text-white text-slate-400" title="Move Down"><i class="fa-solid fa-chevron-down"></i></button>` : ''}
        <button data-action="delete" data-id="${wp.id}" class="p-1 hover:text-red-400 text-slate-400 ml-1" title="Delete"><i class="fa-solid fa-xmark text-sm"></i></button>
      </div>
    `;
    waypointList.appendChild(li);
  });

  updateButtons();
}

// Update Action Button States
export function updateButtons(): void {
  const count = state.waypoints.length;
  const canRoute = count >= 2;
  undoBtn.disabled = count === 0;
  clearBtn.disabled = count === 0;
  openAppleMapsBtn.disabled = !canRoute;
  qrCodeBtn.disabled = !canRoute;
  copyLinkBtn.disabled = !canRoute;
  exportGpxBtn.disabled = !canRoute;
}

// Fetch OSRM Road Route
export async function updateRouting(): Promise<void> {
  const count = state.waypoints.length;
  if (count < 2) {
    if (state.routePolylineLayer) {
      map.removeLayer(state.routePolylineLayer);
      state.routePolylineLayer = null;
    }
    if (count === 1) {
      routeStats.innerHTML = '<span class="text-emerald-400 font-semibold">1 stop added.</span> Click map to set destination.';
    } else {
      routeStats.innerHTML = '<span>Click the map to place stops</span>';
    }
    return;
  }

  routingSpinner.classList.remove('hidden');

  // Format: {lng},{lat};{lng},{lat}...
  const coordinatesString = state.waypoints
    .map(wp => `${wp.lng},${wp.lat}`)
    .join(';');

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordinatesString}?overview=full&geometries=geojson`;

  try {
    const res = await fetch(osrmUrl);
    const data: OSRMRouteResponse = await res.json();

    if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
      const route = data.routes[0];
      state.routeGeoJSON = route.geometry;
      state.distanceKm = route.distance / 1000;
      state.durationSec = route.duration;

      // Render polyline on map
      if (state.routePolylineLayer) {
        map.removeLayer(state.routePolylineLayer);
      }

      state.routePolylineLayer = L.geoJSON(state.routeGeoJSON, {
        style: {
          color: '#3b82f6',
          weight: 5,
          opacity: 0.85
        }
      }).addTo(map);

      const miles = (state.distanceKm * 0.621371).toFixed(1);
      const hours = Math.floor(state.durationSec / 3600);
      const mins = Math.round((state.durationSec % 3600) / 60);
      const timeStr = hours > 0 ? `${hours} hr ${mins} min` : `${mins} min`;

      routeStats.innerHTML = `
        <span class="text-white font-semibold">${miles} mi</span>
        <span class="text-slate-400 mx-1">•</span>
        <span class="text-emerald-400 font-semibold">${timeStr}</span>
        <span class="text-slate-500 text-[11px] ml-1">(${count} stops)</span>
      `;
    }
  } catch (err) {
    console.error('Routing failed:', err);
    // Fallback: straight lines between points
    const latlngs = state.waypoints.map(w => [w.lat, w.lng] as [number, number]);
    if (state.routePolylineLayer) {
      map.removeLayer(state.routePolylineLayer);
    }
    state.routePolylineLayer = L.polyline(latlngs, {
      color: '#3b82f6',
      weight: 4,
      dashArray: '5, 8'
    }).addTo(map);
    routeStats.innerHTML = `<span class="text-amber-400">${count} stops ready</span>`;
  } finally {
    routingSpinner.classList.add('hidden');
  }
}

// Build Apple Maps URL
export function buildAppleMapsUrl(): string {
  if (state.waypoints.length < 2) return '';

  const start = state.waypoints[0];
  const remaining = state.waypoints.slice(1);

  const saddr = `${start.lat},${start.lng}`;
  const daddrParts = remaining.map(w => `${w.lat},${w.lng}`);
  const daddr = daddrParts.join('+to:');

  return `https://maps.apple.com/?saddr=${encodeURIComponent(saddr)}&daddr=${encodeURIComponent(daddr)}&dirflg=d`;
}

// Build Native macOS URL
export function buildAppleMapsAppUrl(): string {
  if (state.waypoints.length < 2) return '';
  const start = state.waypoints[0];
  const remaining = state.waypoints.slice(1);
  const saddr = `${start.lat},${start.lng}`;
  const daddr = remaining.map(w => `${w.lat},${w.lng}`).join('+to:');
  return `maps://?saddr=${encodeURIComponent(saddr)}&daddr=${encodeURIComponent(daddr)}&dirflg=d`;
}

// Generate GPX string
export function generateGpxString(): string {
  let gpx = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  gpx += `<gpx version="1.1" creator="Route Planner to Apple Maps" xmlns="http://www.topografix.com/GPX/1/1">\n`;
  gpx += `  <metadata><name>Route Export</name></metadata>\n`;
  gpx += `  <rte>\n`;
  gpx += `    <name>Planned Driving Route</name>\n`;
  state.waypoints.forEach((wp, i) => {
    gpx += `    <rtept lat="${wp.lat}" lon="${wp.lng}">\n`;
    gpx += `      <name>${wp.name || 'Stop ' + (i + 1)}</name>\n`;
    gpx += `    </rtept>\n`;
  });
  gpx += `  </rte>\n`;
  gpx += `</gpx>`;
  return gpx;
}

// Event Delegator for Waypoint List actions
waypointList.addEventListener('click', (e) => {
  const target = (e.target as HTMLElement).closest('button');
  if (!target) return;

  const action = target.dataset.action;
  if (action === 'move-up' || action === 'move-down') {
    const index = parseInt(target.dataset.index || '-1', 10);
    if (index >= 0) {
      moveWaypoint(index, action === 'move-up' ? -1 : 1);
    }
  } else if (action === 'delete') {
    const id = target.dataset.id;
    if (id) {
      removeWaypoint(id);
    }
  }
});

// Map click listener
map.on('click', (e: L.LeafletMouseEvent) => {
  addWaypoint(e.latlng.lat, e.latlng.lng);
});

// Undo
undoBtn.addEventListener('click', () => {
  if (state.waypoints.length > 0) {
    const last = state.waypoints[state.waypoints.length - 1];
    removeWaypoint(last.id);
  }
});

// Clear
clearBtn.addEventListener('click', clearAll);

// Open Apple Maps
openAppleMapsBtn.addEventListener('click', () => {
  const url = buildAppleMapsUrl();
  if (!url) return;
  window.open(url, '_blank');
});

// Copy Link
copyLinkBtn.addEventListener('click', async () => {
  const url = buildAppleMapsUrl();
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    copyBtnText.textContent = 'Copied!';
    setTimeout(() => {
      copyBtnText.textContent = 'Copy Link';
    }, 2000);
  } catch {
    window.prompt('Copy your Apple Maps link:', url);
  }
});

// QR Code Modal
qrCodeBtn.addEventListener('click', async () => {
  const url = buildAppleMapsUrl();
  if (!url) return;
  qrContainer.innerHTML = '';

  const canvas = document.createElement('canvas');
  qrContainer.appendChild(canvas);

  try {
    await QRCode.toCanvas(canvas, url, {
      width: 220,
      margin: 1,
      color: {
        dark: '#0f172a',
        light: '#ffffff'
      },
      errorCorrectionLevel: 'M'
    });
    qrModal.classList.remove('hidden');
  } catch (err) {
    console.error('QR code generation failed:', err);
  }
});

closeQrModal.addEventListener('click', () => qrModal.classList.add('hidden'));
dismissQrModalBtn.addEventListener('click', () => qrModal.classList.add('hidden'));

// Export GPX File
exportGpxBtn.addEventListener('click', () => {
  if (state.waypoints.length < 2) return;
  const gpx = generateGpxString();
  const blob = new Blob([gpx], { type: 'application/gpx+xml' });
  const dlLink = document.createElement('a');
  dlLink.href = URL.createObjectURL(blob);
  dlLink.download = `route-${Date.now()}.gpx`;
  dlLink.click();
  URL.revokeObjectURL(dlLink.href);
});

// Nominatim Search
searchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;

  searchStatus.textContent = 'Searching...';
  searchStatus.classList.remove('hidden');

  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`);
    const results: NominatimResult[] = await res.json();
    if (results && results.length > 0) {
      const item = results[0];
      const lat = parseFloat(item.lat);
      const lon = parseFloat(item.lon);
      map.setView([lat, lon], 13);
      searchStatus.textContent = `Found: ${item.display_name.split(',').slice(0, 2).join(',')}`;
    } else {
      searchStatus.textContent = 'No matching places found.';
    }
  } catch (err) {
    console.error('Search failed:', err);
    searchStatus.textContent = 'Search failed.';
  }
});

// Geolocation
locateMeBtn.addEventListener('click', () => {
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        map.setView([lat, lng], 13);
      },
      (err) => {
        window.alert('Unable to retrieve location: ' + err.message);
      }
    );
  }
});

// Global attachments for backward compatibility
declare global {
  interface Window {
    removeWaypoint: typeof removeWaypoint;
    moveWaypoint: typeof moveWaypoint;
    state: RouteState;
  }
}
window.removeWaypoint = removeWaypoint;
window.moveWaypoint = moveWaypoint;
window.state = state;
