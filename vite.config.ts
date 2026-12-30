import { defineConfig } from 'vite'
import { resolve } from 'node:path'

const entries = { boot: 'KommandoBoot', palette: 'KommandoPalette', orbit: 'KommandoOrbit', unpack: 'KommandoUnpack', tidy: 'KommandoTidy', fit: 'KommandoFit', doors: 'KommandoDoors' }
const entry = (process.env.KOMMANDO_ENTRY ?? 'palette') as keyof typeof entries

export default defineConfig({
	build: {
		outDir: 'js',
		emptyOutDir: false,
		target: 'es2020',
		minify: 'esbuild',
		lib: {
			entry: resolve(process.cwd(), 'src', `${entry}.ts`),
			formats: ['iife'],
			name: entries[entry],
			fileName: () => `kommando-${entry}.js`,
		},
		rollupOptions: {
			output: {
				extend: true,
			},
		},
	},
	define: {
		'process.env.NODE_ENV': JSON.stringify('production'),
	},
})
