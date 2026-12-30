import { playwright } from '@vitest/browser-playwright'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  cacheDir: process.env.PINGER_TEST_CACHE_DIR,
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      'react-virtuoso',
      'react-i18next',
      'i18next',
      'lucide-react',
      'react-markdown',
      'remark-gfm',
      'remark-math',
      'rehype-katex',
      'rehype-highlight',
      'emoji-picker-react',
      '@testing-library/react',
      '@testing-library/user-event',
    ],
  },
  test: {
    cache: false,
    fsModuleCache: false,
    setupFiles: ['./src/testSetupDeferredLocales.ts'],
    include: ['src/App.*.browser.test.tsx'],
    browser: {
      commands: {
        async setReducedMotion({ page }, reduced: boolean) {
          await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
        },
      },
      enabled: true,
      headless: true,
      screenshotFailures: false,
      trace: 'off',
      viewport: { width: 1100, height: 780 },
      provider: playwright(),
      instances: [{ browser: 'chromium' }, { browser: 'webkit' }],
    },
  },
})
