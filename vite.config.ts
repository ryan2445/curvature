import { defineConfig, loadEnv } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const cartoApiKey = env.CARTO_API_KEY

  return {
    plugins: [svelte(), tailwindcss()],
    envPrefix: ['VITE_'],
    server: {
      proxy: {
        '/tiles': {
          target: 'https://a.basemaps.cartocdn.com',
          changeOrigin: true,
          rewrite: (path) => {
            const stripped = path.replace(/^\/tiles/, '')
            return cartoApiKey ? `${stripped}?key=${encodeURIComponent(cartoApiKey)}` : stripped
          },
        },
      },
    },
  }
})
