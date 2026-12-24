// Rebuilds extension/mb.min.js from the pinned Mediabunny package. Only needed when its list of exports changes:
//   npm ci && node scripts/media.mjs
// package-lock.json pins the version and checks the download. The library itself is used unmodified.
import { build } from 'esbuild';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const NAMES = 'ADTS AudioBufferSink AudioBufferSource BlobSource BufferTarget CanvasSource EncodedAudioPacketSource EncodedPacket EncodedPacketSink EncodedVideoPacketSource FLAC Input MATROSKA MP3 MP4 Mp4OutputFormat NullTarget OGG Output QUALITY_HIGH QUALITY_MEDIUM StreamTarget VideoSample VideoSampleSink VideoSampleSource WAVE WEBM WebMOutputFormat canEncodeAudio canEncodeVideo getFirstEncodableAudioCodec getFirstEncodableVideoCodec';
const banner = '/*!\n * Copyright (c) 2026-present, Vanilagy and contributors\n *\n * This Source Code Form is subject to the terms of the Mozilla Public\n * License, v. 2.0. If a copy of the MPL was not distributed with this\n * file, You can obtain one at https://mozilla.org/MPL/2.0/.\n */';
await build({ stdin: { contents: `export { ${NAMES.split(' ').join(', ')} } from 'mediabunny';`, resolveDir: root }, bundle: true, minify: true, format: 'esm', target: 'chrome135', legalComments: 'none', banner: { js: banner }, outfile: resolve(root, 'extension/mb.min.js') });
