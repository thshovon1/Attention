// Camera background worker: MediaPipe's selfie segmenter finds the person in each frame (on the GPU when it can),
// then the person is painted over a blurred copy of the frame or over a picture. Frames come in and go out as VideoFrames.
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { WALL } from './wallpapers.js';

const IW = 256, IH = 144; // the landscape model's own input size: the frame is shrunk before it reaches the model
const cv = (w, h) => new OffscreenCanvas(w, h);
const input = cv(IW, IH), ig = input.getContext('2d');
const mask = cv(IW, IH), mg = mask.getContext('2d'), soft = cv(IW, IH), sg = soft.getContext('2d');
const px = new ImageData(IW, IH), keep = new Float32Array(IW * IH);
let seg = null, fx = { bg: 'blur' }, W = 0, H = 0, out, og, person, pg, haze, hg, back = null;

async function init() {
  const files = await FilesetResolver.forVisionTasks('/mediapipe');
  let err;
  for (const delegate of ['GPU', 'CPU']) {
    try {
      seg = await ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: '/models/selfie_segmenter_landscape.tflite', delegate },
        runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
      return delegate;
    } catch (e) { err = e; }
  }
  throw err;
}

function resize(w, h) {
  W = w; H = h; back = null;
  out = cv(W, H); og = out.getContext('2d');
  person = cv(W, H); pg = person.getContext('2d');
  haze = cv(Math.max(8, Math.round(W / 10)), Math.max(8, Math.round(H / 10))); hg = haze.getContext('2d'); hg.filter = 'blur(2px)';
}

// The picture behind the person, mirrored like the camera itself so it reads the right way round in the recording.
function backdrop() {
  const c = cv(W, H), g = c.getContext('2d'), src = fx.img || WALL.render(fx.wall || 'aurora', W, H);
  const k = Math.max(W / src.width, H / src.height), w = W / k, h = H / k;
  g.translate(W, 0); g.scale(-1, 1); g.drawImage(src, (src.width - w) / 2, (src.height - h) / 2, w, h, 0, 0, W, H);
  return c;
}

// Confidence to alpha: a short ramp keeps edges soft without a halo, and a little memory of the last frame stops flicker.
function alpha(conf) {
  const d = px.data;
  for (let i = 0, j = 3; i < conf.length; i++, j += 4) {
    let a = (conf[i] - .3) * 2.5; a = a < 0 ? 0 : a > 1 ? 1 : a;
    keep[i] = a = keep[i] * .3 + a * .7; d[j] = a * 255;
  }
}

function paint(f) {
  if (f.displayWidth !== W || f.displayHeight !== H) resize(f.displayWidth, f.displayHeight);
  ig.drawImage(f, 0, 0, IW, IH);
  seg.segmentForVideo(input, f.timestamp / 1000, r => { alpha(r.confidenceMasks[0].getAsFloat32Array()); r.close(); });
  mg.putImageData(px, 0, 0);
  sg.filter = 'blur(1px)'; sg.clearRect(0, 0, IW, IH); sg.drawImage(mask, 0, 0); // feathered edge, cheap at model size
  og.globalCompositeOperation = 'copy';
  if (fx.bg === 'image') og.drawImage(back ||= backdrop(), 0, 0);
  else { hg.drawImage(f, -2, -2, haze.width + 4, haze.height + 4); og.drawImage(haze, 0, 0, W, H); }
  pg.globalCompositeOperation = 'copy'; pg.drawImage(soft, 0, 0, W, H);
  pg.globalCompositeOperation = 'source-in'; pg.drawImage(f, 0, 0);
  og.globalCompositeOperation = 'source-over'; og.drawImage(person, 0, 0);
}

init().then(d => postMessage({ ready: d }), e => postMessage({ ready: false, error: String(e?.message || e) }));
onmessage = ({ data: m }) => {
  if (m.fx) { fx.img?.close(); fx = m.fx; back = null; return; }
  const f = m.frame; // only sent once the segmenter is ready
  try { paint(f); const o = new VideoFrame(out, { timestamp: f.timestamp }); f.close(); postMessage({ frame: o }, [o]); }
  catch { postMessage({ frame: f }, [f]); }
};
