// Compare only like-sized originals. The rolling SHA-256 fingerprint includes
// all bytes of each file while holding at most a single 1 MiB chunk per digest.
export async function fingerprint(blob, signal) {
  let hash = new Uint8Array(0);
  const step = 1024 * 1024;
  for (let pos = 0; pos < blob.size; pos += step) {
    signal.throwIfAborted();
    const buf = await blob.slice(pos, pos + step).arrayBuffer();
    const input = new Uint8Array(hash.length + buf.byteLength);
    input.set(hash); input.set(new Uint8Array(buf), hash.length);
    hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  }
  return [...hash].map(x => x.toString(16).padStart(2, '0')).join('');
}
