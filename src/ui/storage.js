// Device-only persistence. Every access is guarded: storage can be missing,
// full or blocked (private windows), and the app must still work.
const AUTOSAVE = 'sparkloom.autosave.v1';
const SAVES = 'sparkloom.saves.v1';

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const storage = {
  loadAutosave: () => read(AUTOSAVE, null),
  autosave: (data) => write(AUTOSAVE, data),
  listSaves: () => {
    const list = read(SAVES, []);
    return Array.isArray(list) ? list.filter((s) => s && typeof s.name === 'string' && s.data) : [];
  },
  save(name, data) {
    const list = this.listSaves().filter((s) => s.name !== name);
    list.unshift({ name, savedAt: Date.now(), data });
    return write(SAVES, list.slice(0, 50));
  },
  remove(name) {
    return write(SAVES, this.listSaves().filter((s) => s.name !== name));
  },
};
