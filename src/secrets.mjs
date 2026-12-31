// Secrets kept by the system's key store, through Electron's safeStorage (Node only).
import fs from 'node:fs';
import { writeSafely } from './files.mjs';

/** [code] is 'noKeychain' (the system has no safe place) or 'unreadable' (there is something that cannot be read now). */
export class SecretError extends Error {
  constructor(code) {
    super(code === 'noKeychain' ? 'no key store' : 'what was kept cannot be read');
    this.code = code;
  }
}

/** On Linux without a keyring, Electron would use a password that anyone knows: that protects nothing. */
export async function hasKeychain(safeStorage, platform = process.platform) {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
  return platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend());
}

/** One text in one file. What cannot be read throws: it is never taken for nothing, nor written over by read(). */
export function secretFile(safeStorage, file, platform = process.platform) {
  const need = async () => {
    if (!(await hasKeychain(safeStorage, platform))) throw new SecretError('noKeychain');
  };
  return {
    /** The text; null when nothing was kept. */
    async read() {
      if (!fs.existsSync(file)) return null;
      await need();
      let opened;
      try {
        opened = await safeStorage.decryptStringAsync(fs.readFileSync(file));
      } catch {
        throw new SecretError('unreadable');
      }
      if (opened.shouldReEncrypt) await this.write(opened.result);
      return opened.result;
    },
    async write(text) {
      await need();
      writeSafely(file, await safeStorage.encryptStringAsync(text));
    },
    async clear() {
      fs.rmSync(file, { force: true });
    },
  };
}
