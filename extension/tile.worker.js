import { tileEngine } from './tile-engine.js';
const engine = tileEngine((m, move) => self.postMessage(m, move));
self.onmessage = e => engine(e.data);
