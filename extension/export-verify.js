// Verify the actual artifact before Chrome receives its object URL. Read small
// slices for image, archive and text formats. For video, reopen the completed
// container to check its tracks and timing without decoding the entire movie.
const bad = detail => { throw new Error('Export check failed. ' + detail); };
const at = (data, index, expected) => expected.every((v, i) => data[i + index] === v);
const ascii = (data, a, b) => String.fromCharCode(...data.slice(a, b));

export async function verifyVideo(blob, stats, M) {
  if (!blob?.size) bad('The video is empty.');
  const input = new M.Input({formats:[blob.type === 'video/mp4' ? M.MP4 : M.WEBM],source:new M.BlobSource(blob)});
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) bad('The video track is missing.');
    const [w,h,first,last] = await Promise.all([video.getDisplayWidth(),video.getDisplayHeight(),
      video.getFirstTimestamp(),video.computeDuration()]);
    // A fragmented container can start at a nonzero presentation timestamp.
    const duration = last - first;
    if (w !== stats.width || h !== stats.height) bad('Unexpected picture size.');
    // Allow for encoder priming and timebase rounding, including very short cuts.
    if (!(duration > 0) || Math.abs(duration - stats.duration) > .15)
      bad('The video duration does not match your edits.');
    // Open the file the way a player would: the first, middle and last pictures must decode.
    if (await video.canDecode()) {
      const sink = new M.VideoSampleSink(video);
      for (const t of [first, first + duration / 2, last - 1e-3]) { const s = await sink.getSample(t).catch(() => null); if (!s) bad('A picture could not be read back.'); s.close(); }
    }
    if (stats.audio) {
      const audio = await input.getPrimaryAudioTrack();
      if (!audio) bad('The audio track is missing.');
      const [start,end] = await Promise.all([audio.getFirstTimestamp(),audio.computeDuration()]);
      if (!(end > start) || Math.abs(start - first) > .25 || Math.abs(end - start - stats.duration) > .25)
        bad('The audio duration does not match your edits.');
    }
  } finally { input.dispose(); }
}
export async function verifyExport(result, kind, loadMB) {
  const {blob,stats} = result;
  if (!blob?.size) bad('The file is empty.');
  if (['mp4','webm','vertical'].includes(kind)) return verifyVideo(blob, stats, await loadMB());
  const head = new Uint8Array(await blob.slice(0,128).arrayBuffer());
  const tail = new Uint8Array(await blob.slice(-64).arrayBuffer());
  if (kind === 'png' || kind === 'cover' || kind === 'shots' && blob.type === 'image/png') {
    if (head.length < 45 || !at(head,0,[137,80,78,71,13,10,26,10]) ||
        ascii(head,12,16)!=='IHDR' || ascii(tail,-8,-4)!=='IEND') bad('The picture is incomplete.');
    const header = new DataView(head.buffer);
    if (header.getUint32(16)!==stats.w || header.getUint32(20)!==stats.h) bad('Unexpected picture size.');
  } else if (kind === 'gif') {
    if (!/^GIF8[79]a$/.test(ascii(head,0,6)) || tail.at(-1)!==59 || blob.size < 14) bad('The animation is incomplete.');
  } else if (kind === 'captions') {
    if (!stats.cues || !ascii(head).includes(' --> ')) bad('No readable captions.');
  } else if ((kind === 'guide' || kind === 'shots') && blob.type === 'application/zip') {
    if (!at(head,0,[80,75,3,4]) || !at(tail,tail.length-22,[80,75,5,6])) bad('The guide archive is incomplete.');
    const end = new DataView(tail.buffer,tail.length-22);
    if (end.getUint16(10,true)!==(stats.files ?? stats.steps+1) || end.getUint32(12,true)+end.getUint32(16,true)+22!==blob.size)
      bad('Files are missing from the archive.');
  } else if (kind === 'guide' || kind === 'html' || kind === 'web') {
    if (!/^<!doctype html>/i.test(ascii(head)) || !/<\/html>\s*$/i.test(ascii(tail))) bad('The HTML page is incomplete.');
  } else bad('Unknown file type.');
}
