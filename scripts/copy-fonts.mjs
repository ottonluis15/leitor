import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targetDir = path.join(root, 'public', 'fonts');
mkdirSync(targetDir, { recursive: true });

const sources = [
  {
    pkg: '@fontsource-variable/inter',
    prefix: 'inter',
    files: ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2'],
  },
  {
    pkg: '@fontsource-variable/literata',
    prefix: 'literata',
    files: [
      'literata-latin-wght-normal.woff2',
      'literata-latin-wght-italic.woff2',
      'literata-latin-ext-wght-normal.woff2',
      'literata-latin-ext-wght-italic.woff2',
    ],
  },
];

for (const source of sources) {
  const pkgFilesDir = path.join(root, 'node_modules', source.pkg, 'files');
  if (!existsSync(pkgFilesDir)) {
    throw new Error(`Diretório de fontes não encontrado: ${pkgFilesDir}`);
  }
  const available = new Set(readdirSync(pkgFilesDir));
  for (const file of source.files) {
    if (!available.has(file)) {
      console.warn(`[copy-fonts] Aviso: arquivo opcional ausente: ${file}`);
      continue;
    }
    cpSync(path.join(pkgFilesDir, file), path.join(targetDir, file));
  }
}

console.log(`[copy-fonts] Fontes copiadas para ${targetDir}`);
