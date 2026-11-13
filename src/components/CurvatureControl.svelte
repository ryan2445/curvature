<script lang="ts">
  import type {
    CurvatureHeatmapController,
    CurvatureStatus,
  } from '../layers/curvatureLayer'

  interface Props {
    controller: CurvatureHeatmapController | null
  }

  let { controller }: Props = $props()

  let active = $state(false)
  let status = $state<CurvatureStatus>('off')
  let message = $state('Curvature polylines active across zoom levels.')
  let cachedCount = $state(0)
  let fileInput = $state<HTMLInputElement | null>(null)

  $effect(() => {
    if (!controller) return
    return controller.subscribe((nextStatus, nextMessage, nextCount) => {
      status = nextStatus
      message = nextMessage
      cachedCount = nextCount
    })
  })

  const badgeText = $derived.by(() => {
    if (status === 'loading') return 'Loading'
    if (status === 'zoom-required') return 'Zoom in'
    if (status === 'error') return 'Error'
    if (status === 'ready') return 'Active'
    return 'Off'
  })

  const badgeClasses = $derived(
    status === 'error'
      ? 'text-[11px] text-red-400 font-medium px-2 py-0.5 rounded bg-red-950/50 border border-red-800/60'
      : 'text-[11px] text-purple-300 font-medium px-2 py-0.5 rounded bg-purple-950/50 border border-purple-800/60'
  )

  function handleToggle() {
    if (!controller) return
    active = controller.toggle()
  }

  async function handleClearCache() {
    if (!controller) return
    if (
      window.confirm(
        'Clear all cached road curvature tiles from this device? New data will be fetched on demand.'
      )
    ) {
      await controller.clearAllCache()
    }
  }

  async function handleFileChange(e: Event) {
    if (!controller) return
    const target = e.target as HTMLInputElement
    const file = target.files?.[0]
    if (!file) return

    try {
      const res = await controller.loadPrecomputedFile(file)
      alert(
        `Successfully imported ${file.name}!\n${res.totalPoints.toLocaleString()} curve segments across ${res.tilesCreated} tiles loaded.`
      )
    } catch (err) {
      console.error('Import failed:', err)
      alert(
        `Failed to parse GeoJSON file: ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      target.value = ''
    }
  }

  async function handleReloadBundled() {
    if (!controller) return
    const ok = await controller.loadBundledDataset()
    if (ok) {
      alert('Precomputed default dataset loaded!')
    } else {
      alert('Failed to load bundled dataset. Check console for details.')
    }
  }
</script>

<div
  class="absolute top-3 left-3 md:top-4 md:left-4 z-[500] flex flex-col gap-2 max-w-[calc(100vw-1.5rem)] sm:max-w-xs"
>
  <div
    class="bg-slate-900/95 border border-slate-700/80 rounded-xl shadow-xl backdrop-blur-md p-1.5 flex items-center gap-1.5"
  >
    <button
      type="button"
      onclick={handleToggle}
      class={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition border ${
        active
          ? 'bg-purple-500/20 border-purple-500/60 text-purple-300'
          : 'bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 border-slate-700/60'
      }`}
      title="Toggle Road Curvature Polylines"
    >
      <i class="fa-solid fa-bezier-curve text-purple-400"></i>
      <span>Curvature</span>
    </button>

    {#if active}
      <div class={badgeClasses}>
        {#if status === 'loading'}
          <i class="fa-solid fa-circle-notch fa-spin text-purple-400 mr-1"></i>
        {/if}
        {badgeText}
      </div>

      <button
        type="button"
        onclick={handleClearCache}
        class="p-1.5 text-slate-400 hover:text-red-400 text-xs rounded transition"
        title="Clear cached curvature data from device"
      >
        <i class="fa-solid fa-trash-can"></i>
      </button>
    {/if}
  </div>

  {#if active}
    <div
      class="bg-slate-900/95 border border-slate-700/80 rounded-xl shadow-xl backdrop-blur-md p-2.5 text-xs text-slate-200"
    >
      <div
        class="flex items-center justify-between gap-2 font-semibold text-[11px] text-slate-300 mb-1.5"
      >
        <span class="flex items-center gap-1">
          <i class="fa-solid fa-route text-purple-400"></i>
          Road Curvature
        </span>
        <span class="text-[10px] text-slate-500 font-mono font-normal">
          {cachedCount} {cachedCount === 1 ? 'tile' : 'tiles'} cached
        </span>
      </div>

      <div
        class="h-2 rounded-full w-full bg-gradient-to-r from-[#7c3aed] via-[#a855f7] via-[#d946ef] to-[#fae8ff] shadow-inner"
      ></div>

      <div class="flex justify-between text-[10px] mt-1 font-medium">
        <span class="text-violet-400">Sweeping</span>
        <span class="text-purple-300">Moderate</span>
        <span class="text-fuchsia-300">Twisty</span>
        <span class="text-purple-100 font-bold">Hairpin</span>
      </div>

      <div class="text-[10px] text-slate-400 mt-1.5 border-t border-slate-800 pt-1">
        {message}
      </div>

      <div
        class="mt-2 pt-1.5 border-t border-slate-800/80 flex items-center justify-between text-[10px]"
      >
        <button
          type="button"
          onclick={() => fileInput?.click()}
          class="text-purple-400 hover:text-purple-300 flex items-center gap-1 transition"
          title="Import RoadCurvature .geojson dataset"
        >
          <i class="fa-solid fa-file-arrow-up"></i>
          <span>Import .geojson</span>
        </button>

        <input
          bind:this={fileInput}
          type="file"
          accept=".geojson,.json"
          onchange={handleFileChange}
          class="hidden"
        />

        <button
          type="button"
          onclick={handleReloadBundled}
          class="text-slate-400 hover:text-slate-200 flex items-center gap-1 transition"
          title="Load default dataset"
        >
          <i class="fa-solid fa-cloud-arrow-down"></i>
          <span>Load Default Data</span>
        </button>
      </div>
    </div>
  {/if}
</div>
