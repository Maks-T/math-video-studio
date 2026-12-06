import type { VideoProject } from '../types/algebra';

const DB_NAME = 'algebra-video-studio-db';
const STORE_NAME = 'projects';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB недоступна в этом браузере.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function stripEphemeralUrls(project: VideoProject): VideoProject {
  return {
    ...project,
    updatedAt: new Date().toISOString(),
    audio: {
      ...project.audio,
      singleAudioUrl: undefined,
      bgmUrl: undefined,
      stepFiles: Object.fromEntries(
        Object.entries(project.audio.stepFiles).map(([k, v]) => [k, { ...v, url: '' }])
      ),
    },
  };
}

export async function saveProjectToDb(project: VideoProject): Promise<void> {
  const db = await openDb();
  const clean = stripEphemeralUrls(project);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(clean);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listProjectsFromDb(): Promise<VideoProject[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = (req.result as VideoProject[]).sort((a, b) =>
          (b.updatedAt || '').localeCompare(a.updatedAt || '')
        );
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteProjectFromDb(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
