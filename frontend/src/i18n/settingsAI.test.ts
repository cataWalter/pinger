import { describe, expect, it } from 'vitest'
import { settingsAI } from './settingsAI'
import { aiPanels } from './aiPanels'
import { settingsExtra } from './settingsExtra'
import { settingsLabels } from './settingsLabels'
import { uiPolish } from './uiPolish'

function paths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value).flatMap(([key, child]) => paths(child, prefix ? `${prefix}.${key}` : key)).sort()
}

function leafEntries(value: unknown, prefix = ''): Array<[string, string]> {
  if (typeof value !== 'object' || value === null) return [[prefix, String(value)]]
  return Object.entries(value).flatMap(([key, child]) => leafEntries(child, prefix ? `${prefix}.${key}` : key))
}

function placeholders(text: string): string[] {
  return Array.from(text.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g), (match) => match[1]).sort()
}

describe('AI and extra settings localization', () => {
  const englishPaths = paths(settingsAI.en.settingsAI)
  const englishPanelPaths = paths(aiPanels.en.aiPanels)
  const englishExtraEntries = new Map(leafEntries(settingsExtra.en.settingsExtra))
  const englishExtraPaths = Array.from(englishExtraEntries.keys()).sort()
  const englishPolishEntries = new Map(leafEntries(uiPolish.en.uiPolish))
  const englishPolishPaths = Array.from(englishPolishEntries.keys()).sort()
  const englishSettingsLabelEntries = new Map(leafEntries(settingsLabels.en.settingsLabels))
  const englishSettingsLabelPaths = Array.from(englishSettingsLabelEntries.keys()).sort()

  it.each(['it', 'es', 'de', 'fr'] as const)('%s keeps every settings key and placeholder present', (locale) => {
    expect(paths(settingsAI[locale].settingsAI)).toEqual(englishPaths)
    expect(paths(aiPanels[locale].aiPanels)).toEqual(englishPanelPaths)
    const localeExtra = leafEntries(settingsExtra[locale].settingsExtra)
    expect(localeExtra.map(([key]) => key).sort()).toEqual(englishExtraPaths)
    for (const [key, value] of localeExtra) {
      expect(value.trim().length, `${locale}.${key}`).toBeGreaterThan(0)
      expect(placeholders(value), `${locale}.${key} placeholders`).toEqual(placeholders(englishExtraEntries.get(key) ?? ''))
    }
    const localePolish = leafEntries(uiPolish[locale].uiPolish)
    expect(localePolish.map(([key]) => key).sort()).toEqual(englishPolishPaths)
    for (const [key, value] of localePolish) {
      expect(value.trim().length, `${locale}.${key}`).toBeGreaterThan(0)
      expect(placeholders(value), `${locale}.${key} placeholders`).toEqual(placeholders(englishPolishEntries.get(key) ?? ''))
    }
    const localeSettingsLabels = leafEntries(settingsLabels[locale].settingsLabels)
    expect(localeSettingsLabels.map(([key]) => key).sort()).toEqual(englishSettingsLabelPaths)
    for (const [key, value] of localeSettingsLabels) {
      expect(value.trim().length, `${locale}.${key}`).toBeGreaterThan(0)
      expect(placeholders(value), `${locale}.${key} placeholders`).toEqual(placeholders(englishSettingsLabelEntries.get(key) ?? ''))
    }
  })

  it('keeps localized values distinct for the main controls', () => {
    const values = new Set(Object.values(settingsAI).map((locale) => locale.settingsAI.local.title))
    expect(values.size).toBe(5)
    const exportTitles = new Set(Object.values(settingsExtra).map((locale) => locale.settingsExtra.recentExport.title))
    expect(exportTitles.size).toBe(5)
  })
})
