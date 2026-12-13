import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDirectory = path.join(projectRoot, 'dist');
await mkdir(distDirectory, { recursive: true });
await copyFile(path.join(projectRoot, 'customHttp.yml'), path.join(distDirectory, 'customHttp.yml'));
console.log('Copied customHttp.yml into the Amplify Hosting deployment bundle.');
