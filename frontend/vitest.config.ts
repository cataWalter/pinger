import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    cache: false,
    fsModuleCache: false,
    environment: 'jsdom',
    setupFiles: ['./src/testSetupDeferredLocales.ts'],
    testTimeout: 15000,
    clearMocks: true,
    exclude: [...configDefaults.exclude, 'src/**/*.browser.test.tsx'],
    coverage: {
      thresholds: {
        lines: 79.4,
      },
    },
  },
})
