// Looks for likely personal details and credentials in text Attention can read. Everything stays in memory on this device. A finding
// carries a masked value and a one-way key, never the value itself. Finding nothing is not a promise that nothing is there.
const luhn = s => { let n = 0, alt = false; for (let i = s.length - 1; i >= 0; i--) { let d = +s[i]; if (alt && (d *= 2) > 9) d -= 9; n += d; alt = !alt; } return n % 10 === 0; };
const iban = s => { s = s.replace(/\s/g, '').toUpperCase(); if (s.length < 15 || s.length > 34) return false; let m = 0; for (const c of s.slice(4) + s.slice(0, 4)) { const v = parseInt(c, 36); m = (m * (v > 9 ? 100 : 10) + v) % 97; } return m === 1; };
const digits = s => s.replace(/\D/g, '');
export const KINDS = { key: 'Access key or token', password: 'Password', card: 'Card number', iban: 'Bank account', id: 'Personal number', email: 'Email address', phone: 'Phone number', link: 'Private link', address: 'Network address' };
// Most specific first: once a stretch is claimed, later rules leave it alone.
const RULES = [
  ['link', /\bhttps?:\/\/[^\s/@:]+:[^\s/@]+@[^\s"'<>]+/gi], ['link', /\bhttps?:\/\/[^\s"'<>]*[?&#](?:token|key|sig|signature|auth|code|secret|password|access_token|session)=[^\s"'<>&]{6,}[^\s"'<>]*/gi],
  ['key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g], ['key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g], ['key', /\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g], ['key', /\bglpat-[\w-]{16,}/g], ['key', /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g], ['key', /\bAIza[\w-]{30,}/g],
  ['key', /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9][\w-]{14,}/g], ['key', /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g], ['key', /\bbearer\s+([\w.~+/-]{16,}=*)/gi, 1],
  ['password', /\b(?:pass(?:word|code|phrase)?|pwd|pin|secret|api[ _-]?key|(?:access|auth)?[ _-]?token|client[ _-]?secret|recovery[ _-]?code)\b\s*(?:[:=]|\bis\b)\s*["'“]?([^\s"'”,;<>]{4,})/gi, 1],
  ['email', /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu], ['iban', /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/g, 0, iban], ['card', /(?<![\d.])(?:\d[ -]?){12,18}\d(?![\d.]|\s*[%×x]\b)/g, 0, s => /^(?:3[47]|3[0689]|[2456])/.test(digits(s)) && luhn(digits(s))],
  ['id', /\b(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g], ['phone', /(?<![\w.+-])\+\d{1,3}[ .-]?(?:\(\d{1,4}\)[ .-]?)?\d(?:[ .-]?\d){6,12}(?![\w-])/g], ['phone', /(?<![\w.-])(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\w-])/g], ['phone', /\b(?:tel|phone|mobile|call|ph)\.?:?\s*(\(?\d[\d ().-]{6,16}\d)/gi, 1],
  ['address', /(?<![\d.])(?:10|127|172\.(?:1[6-9]|2\d|3[01])|192\.168)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){2,3}(?![\d.])/g],
];
export function mask(kind, v) {
  if (kind === 'email') { const [a, b] = v.split('@'), d = b.split('.'); return `${a[0]}•••@${d[0][0]}•••.${d.at(-1)}`; } if (['card', 'iban', 'phone', 'id'].includes(kind)) return '••• ' + v.replace(/[\s().-]/g, '').slice(-2);
  if (kind === 'link') { try { return new URL(v).hostname + '/•••'; } catch { return '•••'; } } if (kind === 'address') return v.split('.')[0] + '.•••'; return kind === 'key' ? v.slice(0, 3) + '•••' : '••••••';
}
export function findIn(text) {
  const out = [], s = String(text || ''); if (s.length < 4) return out;
  for (const [kind, re, group = 0, ok] of RULES) for (const m of s.matchAll(re)) { const v = m[group]; if (!v || ok && !ok(v)) continue; const at = m.index + (group ? m[0].lastIndexOf(v) : 0), end = at + v.length; if (out.some(o => at < o.at + o.len && end > o.at)) continue; out.push({ kind, at, len: v.length }); }
  return out.sort((a, b) => a.at - b.at);
}
export const hides = text => { let s = String(text || ''); for (const f of findIn(s).reverse()) s = s.slice(0, f.at) + mask(f.kind, s.slice(f.at, f.at + f.len)) + s.slice(f.at + f.len); return s; };
// Recognises the same value in the same place again without keeping it.
export function keyOf(salt, place, value) { let a = 0xdeadbeef, b = 0x41c6ce57; for (const c of salt + '\u0001' + place + '\u0001' + value) { const n = c.codePointAt(0); a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); } a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (b >>> 0).toString(36) + (a >>> 0).toString(36); }
// sources: [{ id, place, text, words?, ...jump }]. Whatever else a source carries is handed back with its findings.
export function scan(sources, salt = '') {
  const out = []; for (const { text, words, ...s } of sources) for (const f of findIn(text)) {
    const value = String(text).slice(f.at, f.at + f.len), row = { ...s, kind: f.kind, label: KINDS[f.kind], masked: mask(f.kind, value), at: f.at, len: f.len, key: keyOf(salt, s.id, value) };
    if (words?.length) { let n = 0; const hit = words.filter(w => { const a = String(text).indexOf(w.text, n); if (a < 0) return false; n = a + w.text.length; return a < f.at + f.len && n > f.at; }); if (hit.length) { row.t0 = hit[0].t0; row.t1 = hit.at(-1).t1; } } out.push(row);
  } return out;
}
// Text in pictures needs a reader. Chrome has one on some systems only; without it, say so instead of guessing.
export async function pictureReader() { try { if (!('TextDetector' in globalThis)) return null; const d = new globalThis.TextDetector(); return async img => (await d.detect(img)).map(t => ({ s: t.rawValue, x: t.boundingBox.x, y: t.boundingBox.y, w: t.boundingBox.width, h: t.boundingBox.height })); } catch { return null; } }
