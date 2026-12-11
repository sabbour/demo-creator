import { symlinkSync } from 'node:fs';
symlinkSync('tasks', 'out/linked-dir', 'junction');