import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The project folder. Next to src/ normally; when the server is bundled into one file (serverless hosts), the files sit under the working directory. */
const guess = fileURLToPath(new URL('../../', import.meta.url));
export const ROOT = existsSync(join(guess, 'data', 'quran.json')) ? guess : process.cwd();
