/** Tiny IndexedDB wrapper. Works in the page and in web workers. */
const NAME = 'gps-art';
const VERSION = 2;

export type StoreName = 'gallery' | 'roads' | 'meta' | 'fixes' | 'goals' | 'activity' | 'parts';

let opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('gallery')) db.createObjectStore('gallery', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('roads')) db.createObjectStore('roads');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('fixes')) db.createObjectStore('fixes', { autoIncrement: true }).createIndex('sid', 'sid');
      // version 2: multi-day goals, a log of every recording (scores, health), collected parts
      for (const name of ['goals', 'activity', 'parts']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab or the road worker needs a newer version: let it upgrade.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

async function request<T>(store: StoreName, mode: IDBTransactionMode, make: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = make(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? req.error);
    tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted'));
  });
}

export const idbGet = <T>(store: StoreName, key: IDBValidKey) =>
  request<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);

export const idbPut = (store: StoreName, value: unknown, key?: IDBValidKey) =>
  request(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined);

export const idbDelete = (store: StoreName, key: IDBValidKey) => request(store, 'readwrite', (s) => s.delete(key));

export const idbAll = <T>(store: StoreName) => request<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);

export const idbByIndex = <T>(store: StoreName, index: string, key: IDBValidKey) =>
  request<T[]>(store, 'readonly', (s) => s.index(index).getAll(key) as IDBRequest<T[]>);

/** Delete every record whose `index` equals `key`. */
export async function idbDeleteByIndex(store: StoreName, index: string, key: IDBValidKey): Promise<void> {
  const keys = await request<IDBValidKey[]>(store, 'readonly', (s) => s.index(index).getAllKeys(key));
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const s = tx.objectStore(store);
    for (const k of keys) s.delete(k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
