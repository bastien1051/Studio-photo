const DB = 'studio-photo'
const STORE = 'kv'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const request = run(tx.objectStore(STORE))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export interface AutosaveRecord {
  bytes: Uint8Array
  name: string
  savedAt: number
}

export async function writeAutosave(record: AutosaveRecord): Promise<void> {
  await withStore('readwrite', (store) => store.put(record, 'autosave'))
}

export async function readAutosave(): Promise<AutosaveRecord | null> {
  const value = await withStore<AutosaveRecord | undefined>('readonly', (store) => store.get('autosave'))
  return value ?? null
}

export async function clearAutosave(): Promise<void> {
  await withStore('readwrite', (store) => store.delete('autosave'))
}
