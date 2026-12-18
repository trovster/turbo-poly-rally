import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_')
  const site = (env.VITE_SITE_URL || 'https://trovster.github.io/endless-racer/').replace(/\/?$/, '/')
  return {
    // Works at a domain root or a GitHub Pages repository subpath.
    base: './',
    plugins: [{ name: 'site-metadata', transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', site) }],
    build: {
      rolldownOptions: {
        output: {
          entryFileNames: 'assets/ui/[name]-[hash].js',
          chunkFileNames: (chunk) => {
            const folder = /^(engine|render|ui|sound)(?:-|$)/.exec(chunk.name)?.[1]
              ?? (chunk.moduleIds.some(id => id.includes('@babylonjs')) ? 'engine' : 'ui')
            return `assets/${folder}/[name]-[hash].js`
          },
          assetFileNames: (asset) => {
            const name = asset.names[0] ?? ''
            const folder = /\.css$/.test(name) ? 'css' : /\.(png|jpe?g|webp|svg|ico)$/.test(name) ? 'img' : /\.(mp3|wav|ogg)$/.test(name) ? 'sound' : 'ui'
            return `assets/${folder}/[name]-[hash][extname]`
          },
          codeSplitting: {
            groups: [
              { name: 'render', test: /@babylonjs[\\/]core[\\/](?:Shaders|ShadersWGSL)[\\/]/, priority: 30 },
              { name: 'engine', test: /@babylonjs[\\/]core/, priority: 20 },
              { name: 'sound', test: /src[\\/]game[\\/]Sound\.ts/, priority: 10 },
              { name: 'ui', test: /src[\\/]ui[\\/]/, priority: 10 },
            ],
          },
        },
      },
    },
  }
})
