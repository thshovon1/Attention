// IndexedDB for Node tests. Node's structuredClone forgets a File's name and date; Chrome's keeps them, so the test double does too.
import { File } from 'node:buffer';
const native = globalThis.structuredClone, Bytes = Blob;
globalThis.File ||= File;
globalThis.structuredClone = (value, options) => {
  if (options?.transfer) return native(value, options);
  const seen = new Map(), copy = v => {
    if (v instanceof Bytes) return v; // immutable, so sharing it is what a clone means
    if (typeof v === 'function' || typeof v === 'symbol') return native(v); // throws DataCloneError, as Chrome does
    if (!v || typeof v !== 'object') return v;
    if (seen.has(v)) return seen.get(v);
    if (Array.isArray(v)) { const a = []; seen.set(v, a); a.length = v.length; for (const k of Object.keys(v)) a[k] = copy(v[k]); return a; }
    const proto = Object.getPrototypeOf(v);
    if (proto === Object.prototype || proto === null) { const o = {}; seen.set(v, o); for (const k of Object.keys(v)) o[k] = copy(v[k]); return o; }
    return native(v);
  };
  return copy(value);
};
await import('fake-indexeddb/auto');
