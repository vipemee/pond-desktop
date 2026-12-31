// Files on this computer (Node only).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Whole or not at all. [check] is called just before the file is put in place, and throws when it must not be.
 * The temporary file is a hidden one next to the target: `.<prefix>-<random>.tmp`.
 */
export function writeSafely(file, data, { prefix = 'pond', check = () => {} } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.${prefix}-${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temp, data, { flush: true });
    check();
    fs.renameSync(temp, file);
  } catch (e) {
    fs.rmSync(temp, { force: true });
    throw e;
  }
}
