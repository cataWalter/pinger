import { useEffect } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import type { Snapshot } from '../bindings/mychat/desktop/models.js'

const nativeE2EDeviceID = 'PINGER_NATIVE_E2E'
const nativeE2EMarker = '__pinger_native_e2e__:'
let nativeE2EStarted = false

function waitFor<T>(read: () => T | null | false | undefined, timeout = 12_000): Promise<T> {
  const started = performance.now()
  return new Promise((resolve, reject) => {
    const poll = () => {
      const value = read()
      if (value) {
        resolve(value)
        return
      }
      if (performance.now() - started >= timeout) {
        reject(new Error('timed out waiting for the packaged UI'))
        return
      }
      window.setTimeout(poll, 40)
    }
    poll()
  })
}

async function completeNativeE2E(error?: unknown) {
  if (!error) {
    await AppService.SetActiveRoom(`${nativeE2EMarker}pass`)
    return
  }
  const detail = error instanceof Error ? error.message : String(error)
  await AppService.SetActiveRoom(`${nativeE2EMarker}fail:${encodeURIComponent(detail)}`)
}

export async function runNativePackagedE2E(snapshot: Snapshot) {
  const fixtureRooms = snapshot.rooms ?? []
  const fixtureRoom = fixtureRooms[0]
  const alternateRoom = fixtureRooms[1]
  if (!fixtureRoom || !alternateRoom) throw new Error('native fixture contains too few rooms')

  await waitFor(() => document.querySelector('.app-shell'))
  await waitFor(() => document.querySelector('.room-button'))
  await waitFor(() => document.querySelector('.message-row'))

  const history = await AppService.History(fixtureRoom.id, 0)
  if ((history.messages ?? []).length < 2) throw new Error('native history IPC returned too few messages')

  await AppService.SetActiveRoom(alternateRoom.id)
  await AppService.SendMessage(fixtureRoom.id, 'Packaged native E2E send')

  const notificationsSupported = await AppService.NativeNotificationsSupported()
  if (typeof notificationsSupported !== 'boolean') throw new Error('native notification capability IPC failed')
  if (typeof await AppService.NotificationPermission() !== 'string') throw new Error('native notification permission IPC failed')
}

export function useNativePackagedE2E(snapshot: Snapshot | null) {
  useEffect(() => {
    if (snapshot?.profile.deviceId !== nativeE2EDeviceID || nativeE2EStarted) return
    nativeE2EStarted = true
    void runNativePackagedE2E(snapshot)
      .then(() => completeNativeE2E())
      .catch((error: unknown) => completeNativeE2E(error))
  }, [snapshot])
}
