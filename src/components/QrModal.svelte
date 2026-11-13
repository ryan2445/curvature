<script lang="ts">
  import QRCode from 'qrcode'

  interface Props {
    open: boolean
    url: string
    onClose: () => void
  }

  let { open, url, onClose }: Props = $props()
  let canvasEl = $state<HTMLCanvasElement | null>(null)

  $effect(() => {
    if (!open || !url || !canvasEl) return

    QRCode.toCanvas(canvasEl, url, {
      width: 220,
      margin: 1,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    }).catch((err) => {
      console.error('QR code generation failed:', err)
    })
  })

  function handleKeydown(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      onClose()
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <div
    class="fixed inset-0 z-[1000] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    role="dialog"
    aria-modal="true"
    aria-labelledby="qr-modal-title"
  >
    <div
      class="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full shadow-2xl text-center space-y-4"
    >
      <div
        class="flex items-center justify-between pb-2 border-b border-slate-800"
      >
        <h3
          id="qr-modal-title"
          class="font-semibold text-white flex items-center gap-2 text-base"
        >
          <i class="fa-brands fa-apple text-emerald-400"></i> Open on iPhone
        </h3>
        <button
          type="button"
          onclick={onClose}
          class="text-slate-400 hover:text-white p-1"
          aria-label="Close QR modal"
        >
          <i class="fa-solid fa-xmark text-lg"></i>
        </button>
      </div>

      <p class="text-xs text-slate-300">
        Scan this QR code with your iPhone camera to instantly start driving
        navigation in Apple Maps or CarPlay.
      </p>

      <div
        class="bg-white p-4 rounded-xl flex items-center justify-center shadow-inner mx-auto w-fit"
      >
        <canvas bind:this={canvasEl}></canvas>
      </div>

      <div class="pt-2">
        <button
          type="button"
          onclick={onClose}
          class="w-full py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-sm transition"
        >
          Done
        </button>
      </div>
    </div>
  </div>
{/if}
