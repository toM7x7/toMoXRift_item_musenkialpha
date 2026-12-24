import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import federation from '@originjs/vite-plugin-federation'

// Shared modules always come from the host (same setup as the other items in this workspace).
const shared = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  'three',
  '@react-three/fiber',
  '@react-three/drei',
  '@react-three/rapier',
  '@xrift/world-components',
]

// 本番ビルドで、remoteEntry.js からたどれないチャンクを捨てる（items/kaleidoscope と同じ）。
// federation は共有パッケージを入口として読むので、どこからも読まれない world-components の中身（rapier・hls・字形など、約 5MB）が
// dist に出る。読まれない物なので消しても動きは変わらず、上げる量だけが減る
function dropUnreachable() {
  return {
    name: 'drop-unreachable-chunks',
    apply: 'build' as const,
    generateBundle(
      _: unknown,
      bundle: Record<string, { type: string; imports?: string[]; dynamicImports?: string[] }>,
    ) {
      const keep = new Set<string>()
      const walk = (f: string) => {
        if (keep.has(f) || !bundle[f]) return
        keep.add(f)
        const c = bundle[f]
        for (const x of [...(c.imports ?? []), ...(c.dynamicImports ?? [])]) walk(x)
      }
      walk('remoteEntry.js')
      for (const f of Object.keys(bundle)) if (f.endsWith('.js') && /^__federation_expose_/.test(f)) walk(f)
      for (const f of Object.keys(bundle)) if (f.endsWith('.js') && !keep.has(f)) delete bundle[f]
    },
  }
}

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [
    react(),
    ...(mode === 'item' ? [dropUnreachable()] : []),
    federation({
      name: 'xrift_relay_radio',
      filename: 'remoteEntry.js',
      exposes: { './Item': './src/index.tsx' },
      shared: Object.fromEntries(
        shared.map((name) => [
          name,
          { requiredVersion: '*', ...(mode === 'item' ? { import: false, generate: false } : {}) },
        ]),
      ),
    }),
  ],
  resolve: {
    dedupe: [
      'react',
      'react-dom',
      'three',
      '@react-three/fiber',
      '@react-three/drei',
      '@react-three/rapier',
      '@xrift/world-components',
    ],
  },
  build: {
    target: 'esnext',
    minify: false,
    assetsDir: '',
    ...(mode === 'item' ? { rollupOptions: { input: './src/item-entry.ts' } } : {}),
  },
  define: { global: 'globalThis' },
}))
