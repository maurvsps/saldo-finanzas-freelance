// Compila los controles de cristal a glass.js y glass.css en la raíz (la app los carga tal cual).
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: '..',
    emptyOutDir: false,
    copyPublicDir: false,
    lib: { entry: 'src/main.jsx', formats: ['iife'], name: 'SaldoGlass', fileName: () => 'glass.js', cssFileName: 'glass' },
  },
})
