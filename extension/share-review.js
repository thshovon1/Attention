// The last look before a file leaves: the finished bytes themselves, opened one part at a time, including what is inside archives
// and web pages. The final share call stays on a direct click, and temporary preview addresses are released as soon as possible.
import { h, icon, toast } from './ui.js';
import { findIn, KINDS, mask } from './scan.js';
const TYPE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', html: 'text/html', md: 'text/markdown', srt: 'text/plain', vtt: 'text/vtt', txt: 'text/plain', json: 'application/json' }, typeOf = (name, blob) => blob.type || TYPE[name.split('.').pop().toLowerCase()] || '';
// Which file this is. Reviewing one file says nothing about another, not even one with the same name.
export async function identity(blob) { const big = blob.size > 256e6, bytes = big ? new Blob([blob.slice(0, 8e6), blob.slice(blob.size >> 1, (blob.size >> 1) + 8e6), blob.slice(-8e6)]) : blob, d = new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer())); return blob.size + '-' + [...d.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join(''); }
// Everything a person receiving the file could open.
export async function partsOf(file) {
  const name = file.name, type = typeOf(name, file); if (/zip/.test(type) || /\.zip$/i.test(name)) { const { zipEntries } = await import('./zip.js'), out = []; for (const e of await zipEntries(file)) out.push(...await partsOf(new File([e.blob], e.name, { type: typeOf(e.name, e.blob) }))); return out.map(p => ({ ...p, inside: name })); }
  if (type !== 'text/html') return [{ name, type, blob: file, ...(type.startsWith('text/') || /subrip|json/.test(type) || /\.(srt|vtt|md|txt|json)$/i.test(name)) && { text: await file.text() } }];
  const html = await file.text(), doc = new DOMParser().parseFromString(html, 'text/html'), out = [], data = async u => (await fetch(u)).blob(), more = [...doc.querySelectorAll('script[type="application/json"]')].map(s => s.textContent).join('\n'); let n = 0;
  // The words of the page, the ones that are read aloud, and the data its script shows later.
  const say = [...doc.querySelectorAll('img[alt],[aria-label],[title]')].map(e => e.alt || e.ariaLabel || e.title), links = [...doc.querySelectorAll('[href],[src],[poster]')].map(e => e.getAttribute('href') || e.getAttribute('src') || e.getAttribute('poster')).filter(u => u && !/^(data:|#)/.test(u)), shown = doc.body.cloneNode(true); shown.querySelectorAll('script,style').forEach(s => s.remove());
  out.push({ name, type: 'text/plain', blob: file, text: [doc.title, shown.textContent.replace(/[ \t]*\n\s*/g, '\n').trim(), ...say, more.replace(/data:[\w/+.-]+;base64,[\w+/=]+/g, '(picture)'), ...links.length ? ['Links in this page:', ...links] : []].filter(Boolean).join('\n') });
  const urls = new Set([...doc.querySelectorAll('img[src^="data:"],video[src^="data:"],source[src^="data:"]')].map(e => e.getAttribute('src')).concat(more.match(/data:[\w/+.-]+;base64,[\w+/=]+/g) || [])); for (const u of urls) { const b = await data(u); out.push({ name: `${b.type.startsWith('video/') ? 'Video' : 'Picture'} ${++n}`, type: b.type, blob: b, inside: name }); } const v = html.match(/id="video"[^>]*>([\w+/=]{100,})</); if (v) { const b = await data('data:video/mp4;base64,' + v[1]); out.push({ name: 'Video', type: 'video/mp4', blob: b, inside: name }); } return out;
}
// o: { notes: for each file, what was found in the text it was made from (lastLook in sharing.js), original: recordings are the untouched originals, reviewed(files) runs once every part has been opened, save: offer nothing but closing }
export async function reviewFiles(files, copyInstead = false, o = {}) {
  if (!files.length) return;
  const supported = navigator.canShare?.({ files }) ?? !!navigator.share;
  if (!supported && !copyInstead && !o.reviewed) return toast('Sharing is unavailable for this selection. Download the files instead.', { tone: 'err' });
  let parts; try { parts = (await Promise.all(files.map(async (f, n) => (await partsOf(f)).map(p => ({ ...p, note: o.notes?.[n] }))))).flat(); } catch (e) { return toast(e.message || 'This file could not be opened for review.', { tone: 'err' }); }
  const view = h('div', { class: 'review-media' }), info = h('b', { class: 'review-name' }), status = h('p', { role: 'status' }), found = h('div', { class: 'linked warn', hidden: true, 'aria-live': 'polite' });
  const prev = h('button', { class: 'btn icon', 'aria-label': 'Previous file', onclick: () => show(index - 1) }, icon('chevron-left')), next = h('button', { class: 'btn icon', 'aria-label': 'Next file', onclick: () => show(index + 1) }, icon('chevron-right')), count = h('span', { class: 'tnum' });
  const zoom = h('button', { class: 'btn ghost', onclick: () => { const big = view.classList.toggle('actual'); zoom.textContent = big ? 'Fit' : 'Actual pixels'; zoom.setAttribute('aria-pressed', String(big)); } }, 'Actual pixels'), can = supported || copyInstead;
  const done = h('button', { class: 'btn primary', onclick: async () => {
    done.disabled = true;
    try {
      if (!can) return d.close(); if (supported) await navigator.share({ files }); else await navigator.clipboard.write([new ClipboardItem({ 'image/png': files[0] })]);
      if (!supported) toast('Copied the reviewed image.', { tone: 'ok' }); d.close();
    } catch (e) { if (e.name !== 'AbortError') status.textContent = 'Couldn’t share the selection. Try downloading instead.'; } finally { done.disabled = seen.size !== parts.length; }
  } }, !can ? 'Done' : supported ? 'Share…' : 'Copy image');
  const d = h('dialog', { class: 'dialog share-check', 'aria-label': 'Check files before sharing' }, h('header', {}, h('h2', {}, 'Check before sharing'), status), h('section', {}, info, view, found), h('footer', {}, prev, count, next, zoom, h('span', { class: 'grow' }), h('button', { class: 'btn', onclick: () => d.close() }, can ? 'Cancel' : 'Close'), done));
  let index = 0, url; const seen = new Set(), tick = i => { seen.add(i); done.disabled = seen.size !== parts.length; if (seen.size === parts.length && o.reviewed) { const f = o.reviewed; o.reviewed = null; f(files); } };
  function release() { const video = view.querySelector('video'); if (video) { video.pause(); video.removeAttribute('src'); video.load(); } if (url) URL.revokeObjectURL(url); view.replaceChildren(); url = null; }
  // Pictures and videos can't be searched themselves. What Attention knows about the words in them comes from the capture they were made from.
  function told({ found: list, gaps, read, label, act }) {
    const all = [...new Set(list.map(f => `${f.label.toLowerCase()} ${f.masked}`))], n = all.length, go = h('button', { class: 'btn ghost sm', onclick: () => { d.close(); act(); } }, label); found.hidden = false; found.classList.toggle('warn', n > 0);
    found.replaceChildren(icon(n ? 'triangle-alert' : gaps.length ? 'info' : 'shield-check', 'i sm'), h('span', {}, n || gaps.length ? [n && `Possible personal details: ${all.slice(0, 4).join(', ')}${n > 4 ? ` and ${n - 4} more` : ''}.`, ...gaps.map(g => g.why)].filter(Boolean).join(' ') : read ? 'No personal details found in the text Attention could read. It can miss things.' : 'There was no text to check.'), ...n || gaps.length ? [go] : []);
  }
  function show(i) {
    release(); index = i; const { blob, name, type, text, inside, note } = parts[i], movie = type.startsWith('video/');
    status.textContent = movie ? (o.original ? 'This is the original recording. Cuts, blur and other editor changes are excluded. To share an edited video, use Export in the editor.' : 'This is the finished video, exactly as it will be shared. Play it through.') : text != null ? 'Every word someone could read in this file, including picture descriptions and links.' : 'Inspect the final image, including the edges of any crops and masks.' + (parts.length > 1 ? ' Preview every file to enable sharing.' : '');
    info.textContent = (inside ? inside + ' › ' : '') + name; count.textContent = (i + 1) + ' / ' + parts.length; view.classList.remove('actual'); zoom.hidden = movie || text != null; zoom.textContent = 'Actual pixels'; zoom.setAttribute('aria-pressed', 'false'); prev.disabled = !i; next.disabled = i === parts.length - 1; done.disabled = seen.size !== parts.length; found.hidden = true;
    if (text != null) { const hits = findIn(text); found.hidden = !hits.length; if (hits.length) found.replaceChildren(icon('triangle-alert', 'i sm'), h('span', {}, 'Still in this file: ' + [...new Set(hits.map(f => `${KINDS[f.kind].toLowerCase()} ${mask(f.kind, text.slice(f.at, f.at + f.len))}`))].slice(0, 4).join(', '))); view.append(h('pre', { class: 'review-text', tabindex: 0 }, text)); return tick(i); }
    if (note) told(note);
    const media = h(movie ? 'video' : 'img', movie ? { controls: true, preload: 'metadata' } : { alt: name });
    media[movie ? 'onloadedmetadata' : 'onload'] = () => { if (media.isConnected && index === i) tick(i); }; media.onerror = () => { if (media.isConnected) { seen.delete(i); done.disabled = true; status.textContent = 'Cannot preview this file. Review it in the editor before sharing.'; } };
    view.append(media); media.src = url = URL.createObjectURL(blob);
  }
  d.addEventListener('close', () => { release(); d.remove(); }, { once: true }); document.body.append(d); d.showModal(); show(0);
}
