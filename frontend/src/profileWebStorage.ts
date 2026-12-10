export type ProfileWebStorageService = {
  PendingProfileWebStorage: () => unknown
  CompleteProfileWebStorageRestore: () => unknown
}

export function snapshotProfileWebStorage(storage: Storage): Record<string, string> {
  const snapshot: Record<string, string> = {}
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null) snapshot[key] = storage.getItem(key) ?? ''
  }
  return snapshot
}

export async function restorePendingProfileWebStorage(storage: Storage, service: ProfileWebStorageService): Promise<boolean> {
  const pending: unknown = await service.PendingProfileWebStorage()
  if (pending === null || pending === undefined) return false
  if (typeof pending !== 'object' || Array.isArray(pending)) {
    throw new Error('Restored browser storage has an invalid format')
  }
  storage.clear()
  for (const [key, value] of Object.entries(pending)) {
    if (typeof value !== 'string') throw new Error('Restored browser storage contains a non-string value')
    storage.setItem(key, value)
  }
  await service.CompleteProfileWebStorageRestore()
  return true
}
