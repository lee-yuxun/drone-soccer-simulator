import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const organizerKey = token => createHash('sha256').update(token).digest('hex');

export function loadTournaments(path) {
  let entries = [];
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (data.version !== 1 || !Array.isArray(data.entries)) throw new Error('不支援的賽事資料格式');
    entries = data.entries;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const records = new Map(entries.map(entry => [entry.code, entry]));
  return {
    get: code => records.get(code),
    save(entry) {
      const next = new Map(records).set(entry.code, entry);
      mkdirSync(dirname(path), { recursive: true });
      const temporary = path + '.tmp';
      writeFileSync(temporary, JSON.stringify({ version: 1, entries: [...next.values()] }), { mode: 0o600 });
      renameSync(temporary, path);
      records.set(entry.code, entry);
    },
  };
}
