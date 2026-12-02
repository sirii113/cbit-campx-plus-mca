import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (!process.env.CBIT_DATA_DIR) {
  process.env.CBIT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'campx-test-'));
}
