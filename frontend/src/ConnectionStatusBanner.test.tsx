import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ConnectionStatusBanner } from './ConnectionStatusBanner'
import { i18n } from './i18n'

const connectionCopy = [
  {
    locale: 'en',
    browserOffline: 'No internet connection. Pinger will reconnect automatically.',
    serverUnreachable: "Can't reach the Matrix server. Retrying…",
  },
  {
    locale: 'it',
    browserOffline: 'Nessuna connessione a Internet. Pinger si riconnetterà automaticamente.',
    serverUnreachable: 'Impossibile raggiungere il server Matrix. Nuovo tentativo…',
  },
  {
    locale: 'es',
    browserOffline: 'No hay conexión a Internet. Pinger se reconectará automáticamente.',
    serverUnreachable: 'No se puede conectar con el servidor Matrix. Reintentando…',
  },
  {
    locale: 'de',
    browserOffline: 'Keine Internetverbindung. Pinger verbindet sich automatisch erneut.',
    serverUnreachable: 'Der Matrix-Server ist nicht erreichbar. Neuer Versuch…',
  },
  {
    locale: 'fr',
    browserOffline: 'Aucune connexion Internet. Pinger se reconnectera automatiquement.',
    serverUnreachable: 'Impossible de joindre le serveur Matrix. Nouvelle tentative…',
  },
]

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('ConnectionStatusBanner localization', () => {
  it('renders singular and plural queued-send states', async () => {
    const singular = render(<ConnectionStatusBanner problem="server-unreachable" pendingEvents={1} />)
    expect(screen.getByText('1 message queued, retrying…')).toBeTruthy()
    singular.unmount()

    render(<ConnectionStatusBanner problem="server-unreachable" pendingEvents={3} />)
    expect(screen.getByText('3 messages queued, retrying…')).toBeTruthy()
  })

  it.each(connectionCopy)('renders both connection states in $locale', async ({ locale, browserOffline, serverUnreachable }) => {
    await i18n.changeLanguage(locale)
    const offline = render(<ConnectionStatusBanner problem="browser-offline" />)
    expect(screen.getByText(browserOffline)).toBeTruthy()
    offline.unmount()

    render(<ConnectionStatusBanner problem="server-unreachable" />)
    expect(screen.getByText(serverUnreachable)).toBeTruthy()
  })
})