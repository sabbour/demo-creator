import { mkdirSync } from 'node:fs';
for (let i = 0; i <= 42000; i += 1) mkdirSync(`out/d${i}`);