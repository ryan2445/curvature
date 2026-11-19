<script lang="ts">
  import { onMount } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import L from 'leaflet'
  import type { Waypoint } from './types'
  import { CurvatureHeatmapController } from './layers/curvatureLayer'
  import {
    buildAppleMapsUrl,
    createMarkerIcon,
    fetchOsrmRoute,
    generateGpxString,
  } from './services/routeService'
  import Sidebar from './components/Sidebar.svelte'
  import CurvatureControl from './components/CurvatureControl.svelte'
  import QrModal from './components/QrModal.svelte'

  let mapEl: HTMLDivElement
  let map: L.Map | null = null
  let routePolylineLayer: L.Layer | null = null
  const markers = new SvelteMap<string, L.Marker>()

  let waypoints = $state<Waypoint[]>([])
  let distanceKm = $state(0)
  let durationSec = $state(0)
  let isRouting = $state(false)
  let routingFailed = $state(false)
  let isMobileSheetExpanded = $state(false)
  let isQrModalOpen = $state(false)
  let curvatureController = $state<CurvatureHeatmapController | null>(null)

  const appleMapsUrl = $derived(buildAppleMapsUrl(waypoints))

  onMount(() => {
    const leafletMap = L.map(mapEl, {
      zoomControl: false,
    }).setView([39.441673, -119.752311], 11)

    L.control.zoom({ position: 'bottomright' }).addTo(leafletMap)

    const cartoApiKey = import.meta.env.VITE_CARTO_API_KEY
    const tileUrl = cartoApiKey
      ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${cartoApiKey}`
      : 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'

    L.tileLayer(tileUrl, {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
      subdomains: 'abcd',
      maxZoom: 20,
    }).addTo(leafletMap)

    leafletMap.on('click', (e: L.LeafletMouseEvent) => {
      addWaypoint(e.latlng.lat, e.latlng.lng)
    })

    map = leafletMap
    curvatureController = new CurvatureHeatmapController(leafletMap)

    const handleResize = () => leafletMap.invalidateSize()
    window.addEventListener('resize', handleResize)

    return () => {
      window.removeEventListener('resize', handleResize)
      leafletMap.remove()
      map = null
    }
  })

  function refreshMarkerIcons() {
    const total = waypoints.length
    waypoints.forEach((wp, index) => {
      markers.get(wp.id)?.setIcon(createMarkerIcon(index, total))
    })
  }

  function addWaypoint(lat: number, lng: number, name: string | null = null) {
    if (!map) return

    const id = Date.now().toString() + Math.random().toString(36).substring(2, 5)
    const index = waypoints.length
    const marker = L.marker([lat, lng], {
      draggable: true,
      icon: createMarkerIcon(index, index + 1),
    }).addTo(map)

    marker.on('dragend', async (e: L.DragEndEvent) => {
      const newPos = e.target.getLatLng()
      const target = waypoints.find((w) => w.id === id)
      if (target) {
        target.lat = parseFloat(newPos.lat.toFixed(6))
        target.lng = parseFloat(newPos.lng.toFixed(6))
        await updateRouting()
      }
    })

    markers.set(id, marker)
    waypoints.push({
      id,
      lat: parseFloat(lat.toFixed(6)),
      lng: parseFloat(lng.toFixed(6)),
      name: name || `Stop ${index + 1}`,
    })

    refreshMarkerIcons()
    void updateRouting()
  }

  function removeWaypoint(id: string) {
    const idx = waypoints.findIndex((w) => w.id === id)
    if (idx === -1) return

    const marker = markers.get(id)
    if (marker && map) {
      map.removeLayer(marker)
    }
    markers.delete(id)
    waypoints.splice(idx, 1)

    refreshMarkerIcons()
    void updateRouting()
  }

  function moveWaypoint(index: number, direction: -1 | 1) {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= waypoints.length) return

    const temp = waypoints[index]
    waypoints[index] = waypoints[targetIndex]
    waypoints[targetIndex] = temp

    refreshMarkerIcons()
    void updateRouting()
  }

  function handleUndo() {
    if (waypoints.length > 0) {
      removeWaypoint(waypoints[waypoints.length - 1].id)
    }
  }

  function handleClear() {
    if (map) {
      markers.forEach((marker) => map?.removeLayer(marker))
      if (routePolylineLayer) {
        map.removeLayer(routePolylineLayer)
        routePolylineLayer = null
      }
    }
    markers.clear()
    waypoints = []
    distanceKm = 0
    durationSec = 0
    routingFailed = false
  }

  async function updateRouting() {
    if (!map) return

    if (waypoints.length < 2) {
      if (routePolylineLayer) {
        map.removeLayer(routePolylineLayer)
        routePolylineLayer = null
      }
      distanceKm = 0
      durationSec = 0
      routingFailed = false
      return
    }

    isRouting = true
    routingFailed = false

    try {
      const result = await fetchOsrmRoute(waypoints)
      if (routePolylineLayer) {
        map.removeLayer(routePolylineLayer)
      }
      routePolylineLayer = L.geoJSON(result.geometry, {
        style: {
          color: '#38bdf8',
          weight: 5,
          opacity: 0.9,
          lineCap: 'round',
          lineJoin: 'round',
        },
      }).addTo(map)

      distanceKm = result.distanceKm
      durationSec = result.durationSec
    } catch (err) {
      console.error('Routing failed:', err)
      routingFailed = true
      const latlngs = waypoints.map((w) => [w.lat, w.lng] as [number, number])
      if (routePolylineLayer) {
        map.removeLayer(routePolylineLayer)
      }
      routePolylineLayer = L.polyline(latlngs, {
        color: '#38bdf8',
        weight: 4,
        dashArray: '5, 8',
      }).addTo(map)
    } finally {
      isRouting = false
    }
  }

  function handleToggleMobileSheet() {
    if (window.innerWidth >= 768) return
    isMobileSheetExpanded = !isMobileSheetExpanded
    requestAnimationFrame(() => {
      map?.invalidateSize()
    })
  }

  function handleFocusLocation(lat: number, lng: number) {
    map?.setView([lat, lng], 13)
  }

  function handleLocateMe() {
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        map?.setView([pos.coords.latitude, pos.coords.longitude], 13)
      },
      (err) => {
        window.alert('Unable to retrieve location: ' + err.message)
      }
    )
  }

  function handleOpenAppleMaps() {
    if (!appleMapsUrl) return
    window.open(appleMapsUrl, '_blank')
  }

  async function handleCopyLink(): Promise<boolean> {
    if (!appleMapsUrl) return false
    try {
      await navigator.clipboard.writeText(appleMapsUrl)
      return true
    } catch {
      window.prompt('Copy your Apple Maps link:', appleMapsUrl)
      return false
    }
  }

  function handleExportGpx() {
    if (waypoints.length < 2) return
    const gpx = generateGpxString(waypoints)
    const blob = new Blob([gpx], { type: 'application/gpx+xml' })
    const dlLink = document.createElement('a')
    dlLink.href = URL.createObjectURL(blob)
    dlLink.download = `route-${Date.now()}.gpx`
    dlLink.click()
    URL.revokeObjectURL(dlLink.href)
  }
</script>

<div class="h-dvh w-full flex flex-col md:flex-row overflow-hidden">
  <Sidebar
    {waypoints}
    {distanceKm}
    {durationSec}
    {routingFailed}
    {isMobileSheetExpanded}
    onToggleMobileSheet={handleToggleMobileSheet}
    onLocateMe={handleLocateMe}
    onFocusLocation={handleFocusLocation}
    onMoveWaypoint={moveWaypoint}
    onRemoveWaypoint={removeWaypoint}
    onUndo={handleUndo}
    onClear={handleClear}
    onOpenAppleMaps={handleOpenAppleMaps}
    onShowQrModal={() => (isQrModalOpen = true)}
    onCopyLink={handleCopyLink}
    onExportGpx={handleExportGpx}
  />

  <!-- Main Map Container -->
  <main class="order-1 md:order-2 flex-1 relative min-h-0 md:h-full">
    <div id="map" bind:this={mapEl}></div>

    <CurvatureControl controller={curvatureController} />

    <!-- Routing Loading Spinner Overlay -->
    {#if isRouting}
      <div
        class="absolute bottom-3 left-1/2 -translate-x-1/2 md:bottom-auto md:left-auto md:translate-x-0 md:top-4 md:right-4 z-[500] bg-slate-900/90 border border-slate-700 text-white px-3 py-1.5 rounded-full shadow-lg flex items-center gap-2 text-xs whitespace-nowrap"
      >
        <i class="fa-solid fa-circle-notch fa-spin text-emerald-400"></i>
        <span>Snapping to roads...</span>
      </div>
    {/if}
  </main>

  <QrModal
    open={isQrModalOpen}
    url={appleMapsUrl}
    onClose={() => (isQrModalOpen = false)}
  />
</div>
