// A small promise wrapper around IndexedDB for what RackLog keeps on the
// device: answers of the API to read without a connection, the gear of each
// organization, and inspections that still have to reach the server.
//
// Where IndexedDB is missing or blocked (some private windows), reads find
// nothing and writes are dropped, so the app works as it does online only.

const NAME = 'racklog-offline'
const VERSION = 2

/** API answers by request, see api.ts. */
export const RESPONSES = 'responses'
/** The gear list of an organization, by organization ID. */
export const GEAR = 'gear'
/** Inspections recorded without a connection, by their client ID. */
export const OUTBOX = 'outbox'
/** Single values such as the user the stored data belongs to. */
export const META = 'meta'
/** Photos of inspections that still have to reach the server, by the inspection's client ID. */
export const PHOTOS = 'photos'

/** What is dropped when the user signs out. Outbox and photos stay: they are unsent work. */
export const CLEARABLE = [RESPONSES, GEAR, META] as const

type Store = typeof RESPONSES | typeof GEAR | typeof OUTBOX | typeof META | typeof PHOTOS

let opening: Promise<IDBDatabase | null> | null = null

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null)
      return
    }
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(NAME, VERSION)
    } catch {
      resolve(null)
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      for (const store of [RESPONSES, GEAR, META]) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store)
      }
      for (const store of [OUTBOX, PHOTOS]) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'client_id' })
      }
    }
    request.onsuccess = () => {
      const db = request.result
      // A newer version in another tab waits for this one to let go.
      db.onversionchange = () => {
        db.close()
        opening = null
      }
      resolve(db)
    }
    request.onerror = () => resolve(null)
    request.onblocked = () => resolve(null)
  })
  return opening
}

function run<T>(
  store: Store,
  mode: IDBTransactionMode,
  work: (objects: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) {
          resolve(undefined)
          return
        }
        try {
          const tx = db.transaction(store, mode)
          const request = work(tx.objectStore(store))
          // A write counts once the transaction is through, not when the
          // request was merely accepted.
          tx.oncomplete = () => resolve(request.result)
          tx.onerror = () => resolve(undefined)
          tx.onabort = () => resolve(undefined)
        } catch {
          resolve(undefined)
        }
      }),
  )
}

export const read = <T>(store: Store, key: IDBValidKey): Promise<T | undefined> =>
  run<T>(store, 'readonly', (objects) => objects.get(key) as IDBRequest<T>)

export const readAll = async <T>(store: Store): Promise<T[]> =>
  (await run<T[]>(store, 'readonly', (objects) => objects.getAll() as IDBRequest<T[]>)) ?? []

/** Stores a value. Stores with a key path (outbox, photos) take the key from the value. */
export async function write(store: Store, value: unknown, key?: IDBValidKey): Promise<boolean> {
  const stored = await run(store, 'readwrite', (objects) => objects.put(value, key))
  return stored !== undefined
}

export const remove = (store: Store, key: IDBValidKey): Promise<unknown> =>
  run(store, 'readwrite', (objects) => objects.delete(key))

export const clear = (store: Store): Promise<unknown> =>
  run(store, 'readwrite', (objects) => objects.clear())
