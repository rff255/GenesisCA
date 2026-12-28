import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** One short number for the files a picture shows, the same with either kind of line end. */
export function sourceHash(root, files) {
  const h = createHash('sha1');
  for (const f of files) h.update(readFileSync(join(root, f), 'latin1').replace(/\r\n/g, '\n'));
  return h.digest('hex').slice(0, 10);
}
