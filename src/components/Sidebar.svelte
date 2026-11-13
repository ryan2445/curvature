<script lang="ts">
  import type { Waypoint } from '../types'
  import {
    formatDuration,
    formatMiles,
    searchNominatim,
  } from '../services/routeService'

  interface Props {
    waypoints: Waypoint[]
    distanceKm: number
    durationSec: number
    routingFailed: boolean
    isMobileSheetExpanded: boolean
    onToggleMobileSheet: () => void
    onLocateMe: () => void
    onFocusLocation: (lat: number, lng: number) => void
    onMoveWaypoint: (index: number, direction: -1 | 1) => void
    onRemoveWaypoint: (id: string) => void
    onUndo: () => void
    onClear: () => void
    onOpenAppleMaps: () => void
    onShowQrModal: () => void
    onCopyLink: () => Promise<boolean>
    onExportGpx: () => void
  }

  let {
    waypoints,
    distanceKm,
    durationSec,
    routingFailed,
    isMobileSheetExpanded,
    onToggleMobileSheet,
    onLocateMe,
    onFocusLocation,
    onMoveWaypoint,
    onRemoveWaypoint,
    onUndo,
    onClear,
    onOpenAppleMaps,
    onShowQrModal,
    onCopyLink,
    onExportGpx,
  }: Props = $props()

  let searchQuery = $state('')
  let searchStatus = $state('')
  let copied = $state(false)

  const count = $derived(waypoints.length)
  const canRoute = $derived(count >= 2)
  const miles = $derived(formatMiles(distanceKm))
  const timeStr = $derived(formatDuration(durationSec))

  const mobileRouteSummary = $derived.by(() => {
    if (count === 0) return 'Tap map to place stops'
    if (count === 1) return '1 stop added · Tap map for next'
    if (routingFailed) return `${count} stops ready`
    return `${miles} mi • ${timeStr} (${count} stops)`
  })

  async function handleSearchSubmit(e: SubmitEvent) {
    e.preventDefault()
    const query = searchQuery.trim()
    if (!query) return

    searchStatus = 'Searching...'

    try {
      const item = await searchNominatim(query)
      if (item) {
        const lat = parseFloat(item.lat)
        const lon = parseFloat(item.lon)
        onFocusLocation(lat, lon)
        searchStatus = `Found: ${item.display_name.split(',').slice(0, 2).join(',')}`
      } else {
        searchStatus = 'No matching places found.'
      }
    } catch (err) {
      console.error('Search failed:', err)
      searchStatus = 'Search failed.'
    }
  }

  async function handleCopyClick() {
    const ok = await onCopyLink()
    if (ok) {
      copied = true
      setTimeout(() => {
        copied = false
      }, 2000)
    }
  }
</script>

<aside
  class={`order-2 md:order-1 w-full md:w-96 bg-slate-950 border-t md:border-t-0 md:border-r border-slate-800 flex flex-col z-20 shadow-2xl md:h-full ${
    isMobileSheetExpanded ? 'h-[62dvh]' : ''
  }`}
>
  <!-- Mobile Drag Handle -->
  <div class="md:hidden pt-2 pb-0.5 flex justify-center">
    <div class="w-10 h-1 rounded-full bg-slate-700"></div>
  </div>

  <!-- Header -->
  <div
    class="px-4 py-2.5 md:p-4 border-b border-slate-800 flex items-center justify-between gap-2"
  >
    <button
      type="button"
      onclick={onToggleMobileSheet}
      class="flex items-center space-x-2 text-left flex-1 min-w-0 md:pointer-events-none"
      aria-expanded={isMobileSheetExpanded}
      aria-controls="sheetBody"
    >
      <i class="fa-solid fa-route text-emerald-400 text-xl shrink-0"></i>
      <div class="min-w-0">
        <h1 class="font-bold text-base tracking-tight text-white leading-tight">
          Route Planner
        </h1>
        <p class="hidden md:block text-xs text-slate-400">
          Click map to route & export to Apple Maps
        </p>
        <p class="md:hidden text-xs text-slate-400 truncate">
          {mobileRouteSummary}
        </p>
      </div>
    </button>

    <div class="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onclick={onLocateMe}
        title="Zoom to my location"
        class="p-2.5 md:p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg transition text-sm"
      >
        <i class="fa-solid fa-location-crosshairs"></i>
      </button>
      <button
        type="button"
        onclick={onToggleMobileSheet}
        title="Expand or collapse route panel"
        class="md:hidden p-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg transition text-sm"
        aria-expanded={isMobileSheetExpanded}
        aria-controls="sheetBody"
      >
        <i
          class={`fa-solid ${isMobileSheetExpanded ? 'fa-chevron-down' : 'fa-chevron-up'}`}
        ></i>
      </button>
    </div>
  </div>

  <!-- Collapsible Body (Always visible on desktop, toggled on mobile) -->
  <div
    id="sheetBody"
    class={`${isMobileSheetExpanded ? 'flex' : 'hidden'} md:flex flex-1 flex-col min-h-0`}
  >
    <!-- Search / Geocode Box -->
    <div class="p-3 border-b border-slate-800 bg-slate-900/50">
      <form onsubmit={handleSearchSubmit} class="flex gap-1.5">
        <input
          bind:value={searchQuery}
          type="text"
          placeholder="Search city, address, or landmark..."
          class="flex-1 bg-slate-800 border border-slate-700 px-3 py-2 md:py-1.5 rounded-lg text-base md:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500"
        />
        <button
          type="submit"
          aria-label="Search location"
          class="px-3.5 md:px-3 py-2 md:py-1.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-sm transition"
        >
          <i class="fa-solid fa-magnifying-glass"></i>
        </button>
      </form>
      {#if searchStatus}
        <div class="text-xs text-slate-400 mt-1">{searchStatus}</div>
      {/if}
    </div>

    <!-- Instructions / Stats Bar -->
    <div
      class="px-4 py-2 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between text-xs"
    >
      <div class="text-slate-300 font-medium">
        {#if count === 0}
          <span>Click the map to place stops</span>
        {:else if count === 1}
          <span class="text-emerald-400 font-semibold">1 stop added.</span>
          Click map to set destination.
        {:else if routingFailed}
          <span class="text-amber-400">{count} stops ready</span>
        {:else}
          <span class="text-white font-semibold">{miles} mi</span>
          <span class="text-slate-400 mx-1">•</span>
          <span class="text-emerald-400 font-semibold">{timeStr}</span>
          <span class="text-slate-500 text-[11px] ml-1">({count} stops)</span>
        {/if}
      </div>

      <div class="flex items-center gap-1">
        <button
          type="button"
          onclick={onUndo}
          title="Undo last point"
          disabled={count === 0}
          class="px-2.5 py-1.5 md:px-2 md:py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-slate-800 rounded text-slate-300 text-xs transition"
        >
          <i class="fa-solid fa-rotate-left mr-1"></i>Undo
        </button>
        <button
          type="button"
          onclick={onClear}
          title="Clear all points"
          disabled={count === 0}
          class="px-2.5 py-1.5 md:px-2 md:py-1 bg-slate-800 hover:bg-red-950 hover:text-red-300 disabled:opacity-40 disabled:hover:bg-slate-800 rounded text-slate-300 text-xs transition"
        >
          <i class="fa-solid fa-trash-can mr-1"></i>Clear
        </button>
      </div>
    </div>

    <!-- Waypoints List (Scrollable) -->
    <div class="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
      {#if count === 0}
        <div class="text-center py-6 md:py-10 px-4 text-slate-500 text-sm">
          <i class="fa-solid fa-map-pin text-3xl mb-2 text-slate-600"></i>
          <p>No waypoints yet.</p>
          <p class="text-xs text-slate-500 mt-1">
            Tap anywhere on the map to add your start location and stops.
          </p>
        </div>
      {:else}
        <ul class="space-y-1.5">
          {#each waypoints as wp, idx (wp.id)}
            {@const isStart = idx === 0}
            {@const isEnd = idx === count - 1 && count > 1}
            {@const badgeClass = isStart
              ? 'bg-emerald-600'
              : isEnd
                ? 'bg-red-600'
                : 'bg-blue-600'}
            {@const badgeLabel = isStart
              ? 'Start'
              : isEnd
                ? 'End'
                : idx.toString()}

            <li
              class="bg-slate-800/80 border border-slate-700/60 rounded-lg p-2.5 flex items-center justify-between text-xs hover:border-slate-600 transition"
            >
              <div class="flex items-center gap-2 overflow-hidden mr-2">
                <span
                  class="{badgeClass} text-[10px] font-bold px-1.5 py-0.5 rounded text-white shrink-0"
                >
                  {badgeLabel}
                </span>
                <div class="truncate">
                  <div class="font-medium text-slate-200 truncate">
                    {wp.name}
                  </div>
                  <div class="text-[10px] text-slate-400 font-mono">
                    {wp.lat.toFixed(5)}, {wp.lng.toFixed(5)}
                  </div>
                </div>
              </div>

              <div class="flex items-center gap-0.5 md:gap-1 shrink-0">
                {#if idx > 0}
                  <button
                    type="button"
                    onclick={() => onMoveWaypoint(idx, -1)}
                    class="p-2 md:p-1 hover:text-white text-slate-400"
                    title="Move Up"
                  >
                    <i class="fa-solid fa-chevron-up"></i>
                  </button>
                {/if}
                {#if idx < count - 1}
                  <button
                    type="button"
                    onclick={() => onMoveWaypoint(idx, 1)}
                    class="p-2 md:p-1 hover:text-white text-slate-400"
                    title="Move Down"
                  >
                    <i class="fa-solid fa-chevron-down"></i>
                  </button>
                {/if}
                <button
                  type="button"
                  onclick={() => onRemoveWaypoint(wp.id)}
                  class="p-2 md:p-1 hover:text-red-400 text-slate-400 ml-0.5 md:ml-1"
                  title="Delete"
                >
                  <i class="fa-solid fa-xmark text-sm"></i>
                </button>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>

  <!-- Actions / Export Panel -->
  <div
    class="p-3 md:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-4 bg-slate-900 border-t border-slate-800 space-y-2.5"
  >
    <!-- Primary Open Apple Maps Button -->
    <button
      type="button"
      onclick={onOpenAppleMaps}
      disabled={!canRoute}
      class="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-medium rounded-lg shadow-lg flex items-center justify-center gap-2 transition"
    >
      <i class="fa-brands fa-apple text-lg"></i>
      <span>Open in Apple Maps</span>
    </button>

    <!-- Secondary Export Row -->
    <div
      class={`${isMobileSheetExpanded ? 'grid' : 'hidden'} md:grid grid-cols-2 md:grid-cols-3 gap-2`}
    >
      <button
        type="button"
        onclick={onShowQrModal}
        disabled={!canRoute}
        title="Show QR Code for iPhone"
        class="hidden md:flex py-2 px-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-xs rounded-lg flex-col items-center justify-center gap-1 transition"
      >
        <i class="fa-solid fa-qrcode text-sm"></i>
        <span>QR Code</span>
      </button>

      <button
        type="button"
        onclick={handleCopyClick}
        disabled={!canRoute}
        title="Copy Apple Maps Link"
        class="py-2 px-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-xs rounded-lg flex-col items-center justify-center gap-1 flex transition"
      >
        <i class="fa-regular fa-copy text-sm"></i>
        <span>{copied ? 'Copied!' : 'Copy Link'}</span>
      </button>

      <button
        type="button"
        onclick={onExportGpx}
        disabled={!canRoute}
        title="Download GPX file"
        class="py-2 px-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-xs rounded-lg flex flex-col items-center justify-center gap-1 transition"
      >
        <i class="fa-solid fa-file-export text-sm"></i>
        <span>Save GPX</span>
      </button>
    </div>

    <div class="hidden md:block text-[11px] text-slate-500 text-center">
      Tip: Drag pins on map to adjust position
    </div>
  </div>
</aside>
