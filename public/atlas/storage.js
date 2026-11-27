function database() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('resolution-atlas-areas', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('areas');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function storeArea(data) {
  const db = await database();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('areas', 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || Error('Area storage was interrupted.'));
      tx.objectStore('areas').put(data, data.provenance.snapshot);
    });
  } finally {
    db.close();
  }
}
export async function readArea(id) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const r = db.transaction('areas').objectStore('areas').get(id);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}
