import { defineConfig } from 'vite'
import { resolve } from 'node:path'

const entry = process.env.KOMMANDO_ENTRY === 'boot' ? 'boot' : 'palette'

export default defineConfig({
	build: {
		outDir: 'js',
		emptyOutDir: false,
		target: 'es2020',
		minify: 'esbuild',
		lib: {
			entry: resolve(process.cwd(), 'src', `${entry}.ts`),
			formats: ['iife'],
			name: entry === 'boot' ? 'KommandoBoot' : 'KommandoPalette',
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
