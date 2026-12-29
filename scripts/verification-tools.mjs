import { join } from 'node:path';
import { existsSync } from 'node:fs';

// Git for Windows bundles Info-ZIP outside the normal PowerShell PATH.
const bundled = process.platform === 'win32'
  ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'usr', 'bin', 'unzip.exe')
  : '/usr/bin/unzip';
export const unzipPath = process.env.UNZIP_PATH || (existsSync(bundled) ? bundled : 'unzip');
