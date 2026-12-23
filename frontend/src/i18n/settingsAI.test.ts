import { describe, expect, it } from 'vitest'
import { settingsAI } from './settingsAI'
import { aiPanels } from './aiPanels'

function paths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value).flatMap(([key, child]) => paths(child, prefix ? `${prefix}.${key}` : key)).sort()
}

describe('AI settings localization', () => {
  const englishPaths = paths(settingsAI.en.settingsAI)
  const englishPanelPaths = paths(aiPanels.en.aiPanels)

  it.each(['it', 'es', 'de', 'fr'] as const)('%s keeps every AI settings key present', (locale) => {
    expect(paths(settingsAI[locale].settingsAI)).toEqual(englishPaths)
    expect(paths(aiPanels[locale].aiPanels)).toEqual(englishPanelPaths)
  })

  it('keeps localized values distinct for the main controls', () => {
    const values = new Set(Object.values(settingsAI).map((locale) => locale.settingsAI.local.title))
    expect(values.size).toBe(5)
  })
})
