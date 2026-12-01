import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { version } from './package.json'

export default defineConfig({
  main: {
    build: {
      externalizeDeps: true
    }
  },
  preload: {
    build: {
      externalizeDeps: true,
      // The wake listener's window gets a preload of its own (src/main/wake.ts), and so do the pages
      // that may sign in to Google (src/main/sharedBrowser.ts, src/main/browserSignIn.ts).
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          wake: resolve(__dirname, 'src/preload/wake.ts'),
          googleSignIn: resolve(__dirname, 'src/preload/googleSignIn.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: { '@shared': resolve(__dirname, 'src/shared') }
    },
    plugins: [react()],
    // package.json's version, for what the renderer tells the plugin it is.
    define: { __APP_VERSION__: JSON.stringify(version) },
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html'), wake: resolve(__dirname, 'src/renderer/wake.html') }
      }
    }
  }
})
