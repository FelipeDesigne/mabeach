import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * WhatsApp e redes sociais leem só o HTML (não rodam o app). Gera `quadras.html`, igual ao `index.html`
 * mas com título e descrição das quadras; o `firebase.json` entrega ele em /quadras.
 */
function courtsPage(): Plugin {
  const swaps: [RegExp, string][] = [
    [/<title>[^<]*<\/title>/, '<title>Quadras | MA Beach</title>'],
    [/(<meta name="description" content=")[^"]*/, '$1Agende seu horário nas quadras de areia do MA Beach.'],
    [/(<meta property="og:title" content=")[^"]*/, '$1Quadras de areia | MA Beach'],
    [/(<meta property="og:description" content=")[^"]*/, '$1Agende seu horário nas quadras de areia do MA Beach.'],
    [/(<meta property="og:url" content=")[^"]*/, '$1https://mabeach.com.br/quadras'],
    // Imagem com "AGENDAMENTO DE QUADRAS" em cima da logo (gerada por scripts/make-og-quadras.py).
    [/(<meta property="og:image" content=")[^"]*/, '$1https://mabeach.com.br/og-quadras.jpg'],
    [/(<meta property="og:image:secure_url" content=")[^"]*/, '$1https://mabeach.com.br/og-quadras.jpg'],
    [/(<meta property="og:image:alt" content=")[^"]*/, '$1Agendamento de quadras do MA Beach'],
    [/(<meta name="twitter:image" content=")[^"]*/, '$1https://mabeach.com.br/og-quadras.jpg'],
    [/<noscript>[^<]*<\/noscript>/, '<noscript>Ative o JavaScript para agendar sua quadra no MA Beach.</noscript>'],
  ]
  return {
    name: 'mab-courts-page',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const index = bundle['index.html']
      if (!index || index.type !== 'asset') throw new Error('index.html não foi gerado')
      let html = String(index.source)
      for (const [from, to] of swaps) {
        if (!from.test(html)) throw new Error(`quadras.html: não achei ${from}`)
        html = html.replace(from, to)
      }
      this.emitFile({ type: 'asset', fileName: 'quadras.html', source: html })
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    courtsPage(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      // O manifesto fica em public/manifest.webmanifest e só é ligado nas telas da equipe
      // (o cliente que abre o cardápio pelo QR não recebe convite para instalar o app).
      manifest: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,woff2,png,svg,webp}'],
        // Pisos e mesas do mapa só são usados pela equipe: o cliente do cardápio não baixa.
        globIgnores: ['**/*-{vietnamese,cyrillic,cyrillic-ext,greek,greek-ext}-*.woff2', '**/img/pisos/**', '**/img/mesas/**'],
      },
      devOptions: { enabled: false, type: 'module' },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(@firebase\/(app|app-check|auth|firestore|util|component|logger|webchannel-wrapper)|firebase\/(app|app-check|auth|firestore))\//.test(id))
            return 'firebase'
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react'
        },
      },
    },
  },
})
