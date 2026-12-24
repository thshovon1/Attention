// On-device AI through Chrome's built-in model (Prompt API, Gemini Nano). Nothing leaves the computer.
// Every helper resolves to null when the model is missing, still downloading, switched off in Settings, or fails,
// so callers always keep their plain result. Settings → "On-device AI" stores the switch as chrome.storage.local `ai`.
const LM = globalThis.LanguageModel;
const LANG = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };

// 'unavailable' | 'downloadable' | 'downloading' | 'available'
export async function aiState(image = false) {
  if (!LM) return 'unavailable';
  try { return await LM.availability(image ? { ...LANG, expectedInputs: [...LANG.expectedInputs, { type: 'image' }] } : LANG); } catch { return 'unavailable'; }
}
export async function aiOn() { return (await chrome.storage.local.get('ai')).ai !== false && await aiState() === 'available'; }

// Downloads the model (must follow a click). onProgress gets 0…1.
export async function aiDownload(onProgress) {
  const s = await LM.create({ ...LANG, monitor: m => m.addEventListener('downloadprogress', e => onProgress?.(e.loaded)) });
  s.destroy();
}

async function ask(system, content, { schema, image = false, signal } = {}) {
  if (!await aiOn() || (image && await aiState(true) !== 'available')) return null;
  let s;
  try {
    s = await LM.create({ ...LANG, ...(image && { expectedInputs: [...LANG.expectedInputs, { type: 'image' }] }), initialPrompts: [{ role: 'system', content: system }], signal });
    const out = await s.prompt(content, { signal, ...(schema && { responseConstraint: schema }) });
    return schema ? JSON.parse(out) : out.trim();
  } catch { return null; } finally { s?.destroy(); }
}

// A short, specific name for a capture: "Northwind revenue dashboard".
export async function smartName({ title = '', url = '', text = '' }, signal) {
  const n = await ask('You name screenshots and screen recordings. Reply with 2 to 6 words in sentence case describing what is shown. No quotes, no trailing punctuation, no dates.',
    `Page title: ${title}\nAddress: ${url}\nText on screen: ${text.slice(0, 1200)}`, { signal });
  return n && n.length <= 60 && !/\n/.test(n) ? n.replace(/^["']|["'.]$/g, '') : null;
}

// Rewrites recorded click steps ("Click “Open report”") into clear instructions, one per step, same order and count.
export async function rewriteSteps(steps, { title = '' } = {}, signal) {
  const out = await ask('You write concise step-by-step guides. Rewrite each step as one clear imperative sentence. Keep the same number of steps, in order. Bold nothing, add no numbering.',
    `Guide: ${title}\nSteps:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    { schema: { type: 'array', items: { type: 'string' }, minItems: steps.length, maxItems: steps.length }, signal });
  return Array.isArray(out) && out.length === steps.length ? out : null;
}

// Reads the text in an image (for imported pictures, which carry no page text). Plain text, top to bottom.
export const readText = (blob, signal) => ask('You transcribe the text visible in images exactly, top to bottom, one line per line of text. Reply with the text only.',
  [{ role: 'user', content: [{ type: 'text', value: 'Transcribe the text in this image.' }, { type: 'image', value: blob }] }], { image: true, signal });
