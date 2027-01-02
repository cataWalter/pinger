import { playwright } from '@vitest/browser-playwright'
import { defineConfig, mergeConfig } from 'vitest/config'
import browserConfig from './vitest.browser.config'

const palettes = [
  ['#2b7389', '#e9c46a', '#f4a261'],
  ['#4c6ef5', '#b197fc', '#ffd8a8'],
  ['#2f9e44', '#a9e34b', '#fff3bf'],
  ['#c2255c', '#ffa8a8', '#ffe3e3'],
]

function mockPhoto(url: string) {
  const seed = [...url.split('?')[0]].reduce((total, char) => total + char.charCodeAt(0), 0)
  const [sky, sun, ground] = palettes[seed % palettes.length]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640"><rect width="960" height="640" fill="${sky}"/><circle cx="650" cy="230" r="110" fill="${sun}"/><path d="M0 470 260 300l190 150 170-110 340 210v90H0z" fill="${ground}"/></svg>`
}

// mergeConfig joins arrays, which would also run the regular browser tests.
const sharedConfig = { ...browserConfig, test: { ...browserConfig.test, include: undefined } }

// Screenshots differ per operating system font, so this suite is for local review and never runs in CI.
export default mergeConfig(sharedConfig, defineConfig({
  test: {
    include: ['src/visual/*.visual.tsx'],
    env: { VISUAL_LABEL: process.env.VISUAL_LABEL ?? 'current' },
    testTimeout: 30_000,
    browser: {
      commands: {
        async mockMedia({ context }) {
          await context.route('**/media/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: mockPhoto(route.request().url()) }))
        },
      },
      provider: playwright({ contextOptions: { deviceScaleFactor: Number(process.env.VISUAL_SCALE) || 1 } }),
    },
  },
}))
