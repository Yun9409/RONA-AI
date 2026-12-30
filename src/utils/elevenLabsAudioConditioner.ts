import type { EngineSettings } from '../types/studio';
import { hasPcServerConfigured } from './pcServerClient';
import { isExternalCloudApiLlm } from './pcServerRouting';
import {
  fetchPcVoiceBank,
  getPcVoiceBankAudioUrl,
  importPcVoiceBankEntry,
  type PcVoiceBankEntry,
  type PcVoiceBankTombstone,
} from './mobileNodeClient';

const TARGET_SAMPLE_RATE = 44100;
const STT_SAMPLE_RATE = 16000;
const SILENCE_RMS_THRESHOLD = Math.pow(10, -40 / 20); // -40 dBFS
const TARGET_RMS_LEVEL = Math.pow(10, -20 / 20); // -20 dBFS
const MAX_GAIN_LINEAR = Math.pow(10, 12 / 20); // +12 dB
const PEAK_CEILING_LINEAR = Math.pow(10, -3 / 20); // -3 dBFS (0.7079)
const MIN_DURATION_SEC = 0.8;
const MAX_DURATION_SEC = 15.0;
const CROP_SEARCH_START_SEC = 6.0;
const LEADING_PAD_MS = 60;
const TRAILING_PAD_MS = 180;
const FRAME_MS = 20;

const VOICE_DB_NAME = 'rona_voice_bank_v1';
const VOICE_STORE_NAME = 'voices';

export interface ConditionedReferenceAudio {
  wavBuffer: ArrayBuffer;
  wavBase64: string;
  wav16kBase64: string;
  blobUrl: string;
  sampleRate: number;
  durationSec: number;
  originalDurationSec: number;
  trimmedLeadingSec: number;
  trimmedTrailingSec: number;
  gainDb: number;
  peakLinear: number;
  waveformPeaks: number[];
}

export interface LocalVoiceBankRecord {
  id: string;
  name: string;
  characterId?: string;
  fileName: string;
  promptText: string;
  language: string;
  durationSec: number;
  sampleRate: number;
  wavBase64: string;
  waveformPeaks: number[];
  savedFilePath?: string;
  vaultPath?: string;
  pcVoiceBankId?: string;
  elevenLabsVoiceId?: string;
  elevenLabsHistoryItemId?: string;
  createdAt: number;
  updatedAt: number;
}

export type LocalVoiceBlob = LocalVoiceBankRecord;

const MAX_MEMORY_VOICE_ENTRIES = 12;
const MAX_MEMORY_VOICE_BYTES = 30 * 1024 * 1024;
const memoryVoiceFallback = new Map<string, LocalVoiceBankRecord>();

const VOICE_BANK_TOMBSTONE_KEY = 'rona_voice_bank_deleted_ids_v1';
const VOICE_BANK_TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const memoryVoiceBankTombstones = new Map<string, number>();

function estimateVoiceRecordBytes(record: LocalVoiceBankRecord): number {
  return (record.wavBase64?.length || 0) * 2 + 1024;
}

function setMemoryVoiceCache(record: LocalVoiceBankRecord): void {
  memoryVoiceFallback.delete(record.id);
  memoryVoiceFallback.set(record.id, record);
  let totalBytes = 0;
  for (const item of memoryVoiceFallback.values()) {
    totalBytes += estimateVoiceRecordBytes(item);
  }
  while (
    memoryVoiceFallback.size > MAX_MEMORY_VOICE_ENTRIES ||
    (totalBytes > MAX_MEMORY_VOICE_BYTES && memoryVoiceFallback.size > 1)
  ) {
    const oldestKey = memoryVoiceFallback.keys().next().value as string | undefined;
    if (!oldestKey) break;
    const oldest = memoryVoiceFallback.get(oldestKey);
    memoryVoiceFallback.delete(oldestKey);
    if (oldest) {
      totalBytes -= estimateVoiceRecordBytes(oldest);
    }
  }
}

function getMemoryVoiceCache(id: string): LocalVoiceBankRecord | null {
  const hit = memoryVoiceFallback.get(id);
  if (!hit) return null;
  memoryVoiceFallback.delete(id);
  memoryVoiceFallback.set(id, hit);
  return hit;
}

function readVoiceBankTombstones(): Record<string, number> {
  const now = Date.now();
  const cutoff = now - VOICE_BANK_TOMBSTONE_TTL_MS;
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(VOICE_BANK_TOMBSTONE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const cleaned: Record<string, number> = {};
      let pruned = false;
      for (const [key, val] of Object.entries(parsed)) {
        const ts = typeof val === 'number' && Number.isFinite(val) ? val : 0;
        if (key && ts >= cutoff) {
          cleaned[key] = ts;
        } else {
          pruned = true;
        }
      }
      if (pruned) {
        try {
          localStorage.setItem(VOICE_BANK_TOMBSTONE_KEY, JSON.stringify(cleaned));
        } catch {
          /* ignore storage write error on prune */
        }
      }
      return cleaned;
    } catch {
      /* fall through to memory tombstones */
    }
  }
  const out: Record<string, number> = {};
  for (const [key, ts] of Array.from(memoryVoiceBankTombstones.entries())) {
    if (ts >= cutoff) {
      out[key] = ts;
    } else {
      memoryVoiceBankTombstones.delete(key);
    }
  }
  return out;
}

function writeVoiceBankTombstones(map: Record<string, number>): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(VOICE_BANK_TOMBSTONE_KEY, JSON.stringify(map));
      return;
    } catch {
      /* fall through to memory tombstones */
    }
  }
  memoryVoiceBankTombstones.clear();
  for (const [key, ts] of Object.entries(map)) {
    memoryVoiceBankTombstones.set(key, ts);
  }
}

export function recordVoiceBankDeletion(id: string): void {
  const cleanId = (id || '').trim();
  if (!cleanId) return;
  const map = readVoiceBankTombstones();
  map[cleanId] = Date.now();
  writeVoiceBankTombstones(map);
}

export function clearVoiceBankDeletion(id: string): void {
  const cleanId = (id || '').trim();
  if (!cleanId) return;
  const map = readVoiceBankTombstones();
  if (!(cleanId in map)) return;
  delete map[cleanId];
  writeVoiceBankTombstones(map);
}

export function isVoiceBankDeleted(id: string): boolean {
  const cleanId = (id || '').trim();
  if (!cleanId) return false;
  const map = readVoiceBankTombstones();
  return typeof map[cleanId] === 'number' && map[cleanId] > 0;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function encodeFloat32ToWav16BitMono(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(out);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(offset, Math.max(-32768, Math.min(32767, int16)), true);
    offset += 2;
  }
  return out;
}

function parseRiffWavArrayBuffer(buffer: ArrayBuffer): { samples: Float32Array; sampleRate: number } | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);
  const tag = (off: number) =>
    String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3)
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= buffer.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = Math.min(buffer.byteLength, start + size);
    if (id === 'fmt ' && size >= 16 && start + 16 <= buffer.byteLength) {
      audioFormat = view.getUint16(start, true);
      numChannels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true);
      bitsPerSample = view.getUint16(start + 14, true);
      if (audioFormat === 0xfffe && size >= 40 && start + 40 <= buffer.byteLength) {
        audioFormat = view.getUint16(start + 24, true);
      }
    } else if (id === 'data') {
      dataOffset = start;
      dataSize = end - start;
      break;
    }
    offset = start + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize <= 0 || numChannels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    return null;
  }
  const bytesPerSample = Math.floor(bitsPerSample / 8);
  const frameStride = bytesPerSample * numChannels;
  if (frameStride <= 0) return null;
  const frames = Math.floor(dataSize / frameStride);
  const mono = new Float32Array(frames);

  for (let i = 0; i < frames; i++) {
    let sum = 0;
    const base = dataOffset + i * frameStride;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = base + ch * bytesPerSample;
      let v = 0;
      if (audioFormat === 1) {
        if (bitsPerSample === 16) v = view.getInt16(pos, true) / 32768;
        else if (bitsPerSample === 24) {
          let raw = view.getUint8(pos) | (view.getUint8(pos + 1) << 8) | (view.getUint8(pos + 2) << 16);
          if (raw & 0x800000) raw |= ~0xffffff;
          v = raw / 8388608;
        } else if (bitsPerSample === 32) v = view.getInt32(pos, true) / 2147483648;
        else if (bitsPerSample === 8) v = (view.getUint8(pos) - 128) / 128;
      } else if (audioFormat === 3) {
        if (bitsPerSample === 32) v = view.getFloat32(pos, true);
        else if (bitsPerSample === 64) v = view.getFloat64(pos, true);
      } else {
        return null;
      }
      sum += Number.isFinite(v) ? v : 0;
    }
    mono[i] = Math.max(-1, Math.min(1, sum / numChannels));
  }
  return { samples: mono, sampleRate };
}

function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || samples.length === 0) return new Float32Array(samples);
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  const last = samples.length - 1;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[Math.min(idx, last)];
    const b = samples[Math.min(idx + 1, last)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function detectPcmSampleRate(fileName?: string, mimeType?: string, explicitRate?: number): number | null {
  if (typeof explicitRate === 'number' && Number.isFinite(explicitRate) && explicitRate >= 8000) {
    return Math.round(explicitRate);
  }
  const combined = `${fileName || ''} ${mimeType || ''}`.toLowerCase();
  const match = combined.match(/pcm[_-]?(\d{4,6})/);
  if (match) return Number.parseInt(match[1], 10);
  if (combined.includes('.pcm') || combined.includes('audio/pcm') || combined.includes('audio/l16')) {
    return 44100;
  }
  return null;
}

function decodeRawPcm(buffer: ArrayBuffer, sampleRate: number): { samples: Float32Array; sampleRate: number } {
  const view = new DataView(buffer);
  const len = Math.floor(buffer.byteLength / 2);
  const samples = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    samples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return { samples, sampleRate };
}

function computeFrameRms(samples: Float32Array, start: number, len: number): number {
  const end = Math.min(samples.length, start + len);
  if (end <= start) return 0;
  let sumSq = 0;
  for (let i = start; i < end; i++) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / (end - start));
}

function computeWaveformPeaks(samples: Float32Array, bins = 64): number[] {
  if (samples.length === 0) return [];
  const count = Math.min(bins, samples.length);
  const step = samples.length / count;
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    const s = Math.floor(i * step);
    const e = Math.min(samples.length, Math.max(s + 1, Math.floor((i + 1) * step)));
    let maxAbs = 0;
    for (let j = s; j < e; j++) {
      const a = Math.abs(samples[j]);
      if (a > maxAbs) maxAbs = a;
    }
    peaks.push(Number(maxAbs.toFixed(4)));
  }
  return peaks;
}

async function decodeTo44kMonoFloat32(
  arrayBuffer: ArrayBuffer,
  opts: { fileName?: string; mimeType?: string; pcmSampleRate?: number } = {}
): Promise<{ samples: Float32Array; originalDurationSec: number }> {
  const wavParsed = parseRiffWavArrayBuffer(arrayBuffer);
  if (wavParsed) {
    const resampled = resampleLinear(wavParsed.samples, wavParsed.sampleRate, TARGET_SAMPLE_RATE);
    return {
      samples: resampled,
      originalDurationSec: wavParsed.samples.length / wavParsed.sampleRate,
    };
  }

  const pcmRate = detectPcmSampleRate(opts.fileName, opts.mimeType, opts.pcmSampleRate);
  if (pcmRate) {
    const raw = decodeRawPcm(arrayBuffer, pcmRate);
    const resampled = resampleLinear(raw.samples, raw.sampleRate, TARGET_SAMPLE_RATE);
    return {
      samples: resampled,
      originalDurationSec: raw.samples.length / raw.sampleRate,
    };
  }

  const win = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : null;
  const AudioCtxCtor = (win?.AudioContext || win?.webkitAudioContext) as (new () => AudioContext) | undefined;
  if (!AudioCtxCtor) {
    throw new Error('현재 환경에서는 압축 음성(.mp3/.m4a/.ogg)을 디코딩할 WebAudio 컨텍스트가 없습니다. WAV 또는 PCM 파일을 선택해 주세요.');
  }

  const ctx = new AudioCtxCtor();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const originalDurationSec = decoded.duration;
    const targetFrames = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));

    const OfflineCtxCtor = (win?.OfflineAudioContext || win?.webkitOfflineAudioContext) as
      | (new (channels: number, length: number, sampleRate: number) => OfflineAudioContext)
      | undefined;

    if (OfflineCtxCtor) {
      const offline = new OfflineCtxCtor(1, targetFrames, TARGET_SAMPLE_RATE);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      return {
        samples: new Float32Array(rendered.getChannelData(0)),
        originalDurationSec,
      };
    }

    // OfflineAudioContext 미지원 환경 폴백: 직접 모노 다운믹스 + 리샘플링
    const chCount = decoded.numberOfChannels;
    const mono = new Float32Array(decoded.length);
    for (let ch = 0; ch < chCount; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        mono[i] += data[i] / chCount;
      }
    }
    return {
      samples: resampleLinear(mono, decoded.sampleRate, TARGET_SAMPLE_RATE),
      originalDurationSec,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

const conditionedAudioBlobUrls = new Set<string>();

export function createConditionedAudioBlobUrl(
  audio: Pick<ConditionedReferenceAudio, 'wavBuffer'>
): string {
  if (
    !audio?.wavBuffer ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Blob === 'undefined'
  ) {
    return '';
  }
  const url = URL.createObjectURL(new Blob([audio.wavBuffer], { type: 'audio/wav' }));
  conditionedAudioBlobUrls.add(url);
  return url;
}

export function revokeConditionedAudioBlobUrl(
  target?: string | Pick<ConditionedReferenceAudio, 'blobUrl'> | null
): boolean {
  const url = typeof target === 'string' ? target : target?.blobUrl;
  if (typeof target === 'object' && target !== null && 'blobUrl' in target) {
    target.blobUrl = '';
  }
  if (typeof url !== 'string' || !url.startsWith('blob:')) return false;
  const hadTracked = conditionedAudioBlobUrls.delete(url);
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
      return true;
    } catch {
      return hadTracked;
    }
  }
  return hadTracked;
}

export function revokeAllConditionedAudioBlobUrls(): number {
  let count = 0;
  for (const url of Array.from(conditionedAudioBlobUrls)) {
    conditionedAudioBlobUrls.delete(url);
    count += 1;
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore revoke error */
      }
    }
  }
  return count;
}

export function conditionMono44kSamples(
  rawSamples: Float32Array,
  originalDurationSec: number,
  opts: {
    trimStartSec?: number;
    trimEndSec?: number;
    alreadyConditioned?: boolean;
    skipConditioning?: boolean;
    createBlobUrl?: boolean;
  } = {}
): ConditionedReferenceAudio {
  const sr = TARGET_SAMPLE_RATE;
  let samples = rawSamples;

  const hasStart = typeof opts.trimStartSec === 'number' && Number.isFinite(opts.trimStartSec) && opts.trimStartSec > 0;
  const hasEnd = typeof opts.trimEndSec === 'number' && Number.isFinite(opts.trimEndSec) && opts.trimEndSec > 0;
  const manuallyTrimmed = hasStart || hasEnd;
  if (manuallyTrimmed) {
    const sIdx = hasStart ? Math.max(0, Math.min(samples.length, Math.round(opts.trimStartSec! * sr))) : 0;
    const eIdx = hasEnd ? Math.max(sIdx, Math.min(samples.length, Math.round(opts.trimEndSec! * sr))) : samples.length;
    samples = samples.subarray(sIdx, eIdx);
  }

  const skipRedundantConditioning = opts.alreadyConditioned === true || opts.skipConditioning === true;
  if (skipRedundantConditioning) {
    if (samples.length / sr < 0.55) {
      throw new Error('레퍼런스 음성이 너무 짧습니다. 0.8초 이상의 깨끗한 한국어 발화를 선택해 주세요.');
    }
    const passthrough = new Float32Array(samples.length);
    let peakAfter = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = Math.max(-1, Math.min(1, samples[i]));
      passthrough[i] = v;
      const a = Math.abs(v);
      if (a > peakAfter) peakAfter = a;
    }
    const wavBuffer = encodeFloat32ToWav16BitMono(passthrough, sr);
    const wavBase64 = arrayBufferToBase64(wavBuffer);
    const wav16kBuf = encodeFloat32ToWav16BitMono(resampleLinear(passthrough, sr, STT_SAMPLE_RATE), STT_SAMPLE_RATE);
    const wav16kBase64 = arrayBufferToBase64(wav16kBuf);
    const blobUrl = opts.createBlobUrl === true ? createConditionedAudioBlobUrl({ wavBuffer }) : '';
    return {
      wavBuffer,
      wavBase64,
      wav16kBase64,
      blobUrl,
      sampleRate: sr,
      durationSec: Number((passthrough.length / sr).toFixed(3)),
      originalDurationSec: Number(originalDurationSec.toFixed(3)),
      trimmedLeadingSec: 0,
      trimmedTrailingSec: 0,
      gainDb: 0,
      peakLinear: Number(peakAfter.toFixed(4)),
      waveformPeaks: computeWaveformPeaks(passthrough, 64),
    };
  }

  const frameLen = Math.round((sr * FRAME_MS) / 1000);
  const frameCount = Math.ceil(samples.length / frameLen);
  let firstActive = -1;
  let lastActive = -1;
  for (let f = 0; f < frameCount; f++) {
    if (computeFrameRms(samples, f * frameLen, frameLen) >= SILENCE_RMS_THRESHOLD) {
      if (firstActive < 0) firstActive = f;
      lastActive = f;
    }
  }

  let trimmedLeadingSec = 0;
  let trimmedTrailingSec = 0;
  let active: Float32Array;
  if (firstActive >= 0 && lastActive >= firstActive) {
    const startSample = firstActive * frameLen;
    const endSample = Math.min(samples.length, (lastActive + 1) * frameLen);
    trimmedLeadingSec = startSample / sr;
    trimmedTrailingSec = (samples.length - endSample) / sr;
    active = new Float32Array(samples.subarray(startSample, endSample));
  } else {
    active = new Float32Array(samples);
  }

  let leadPad = Math.round((sr * LEADING_PAD_MS) / 1000);
  let trailPad = Math.round((sr * TRAILING_PAD_MS) / 1000);
  const maxTotalSamples = Math.round(MAX_DURATION_SEC * sr);
  const maxActiveSamples = maxTotalSamples - leadPad - trailPad;

  const conditionedSec = (active.length + leadPad + trailPad) / sr;
  if (conditionedSec < MIN_DURATION_SEC || active.length / sr < 0.55) {
    throw new Error('레퍼런스 음성이 너무 짧습니다. 0.8초 이상의 깨끗한 한국어 발화를 선택해 주세요.');
  }

  let appliedTailFade = false;
  if (manuallyTrimmed && samples.length <= maxTotalSamples) {
    // 사용자가 15초 이내로 직접 트림한 구간은 2차 자동 크롭하지 않고 여백만 15초 한도에 맞춰 조정한다.
    const remainingPad = Math.max(0, maxTotalSamples - active.length);
    if (leadPad + trailPad > remainingPad) {
      leadPad = Math.min(leadPad, Math.floor(remainingPad / 3));
      trailPad = Math.max(0, remainingPad - leadPad);
    }
  } else if (active.length > maxActiveSamples) {
    const searchStart = Math.min(Math.max(0, Math.round(CROP_SEARCH_START_SEC * sr) - leadPad), maxActiveSamples);
    let bestCut = maxActiveSamples;
    let minRms = Number.POSITIVE_INFINITY;
    for (let pos = searchStart; pos + frameLen <= maxActiveSamples; pos += frameLen) {
      const rms = computeFrameRms(active, pos, frameLen);
      if (rms < minRms) {
        minRms = rms;
        bestCut = pos + Math.floor(frameLen / 2);
      }
    }
    active = new Float32Array(active.subarray(0, Math.min(bestCut, maxActiveSamples)));
    const fadeLen = Math.min(active.length, Math.round(sr * 0.015));
    for (let i = 0; i < fadeLen; i++) {
      active[active.length - fadeLen + i] *= (fadeLen - 1 - i) / Math.max(1, fadeLen);
    }
    appliedTailFade = true;
  }

  const edgeFade = Math.min(Math.floor(active.length / 4), Math.round(sr * 0.005));
  for (let i = 0; i < edgeFade; i++) {
    const f = i / Math.max(1, edgeFade);
    active[i] *= f;
    if (!appliedTailFade) {
      active[active.length - 1 - i] *= f;
    }
  }

  const padded = new Float32Array(leadPad + active.length + trailPad);
  padded.set(active, leadPad);

  let activeSumSq = 0;
  let activeCount = 0;
  let peak = 0;
  for (let i = 0; i < padded.length; i++) {
    const a = Math.abs(padded[i]);
    if (a > peak) peak = a;
  }
  const activeFrames = Math.ceil(active.length / frameLen);
  for (let f = 0; f < activeFrames; f++) {
    const s = f * frameLen;
    const e = Math.min(active.length, s + frameLen);
    if (computeFrameRms(active, s, e - s) >= SILENCE_RMS_THRESHOLD) {
      for (let i = s; i < e; i++) activeSumSq += active[i] * active[i];
      activeCount += e - s;
    }
  }
  const effRms = activeCount > 0 ? Math.sqrt(activeSumSq / activeCount) : computeFrameRms(active, 0, active.length);

  let gain = effRms > 1e-6 ? Math.min(MAX_GAIN_LINEAR, TARGET_RMS_LEVEL / effRms) : 1;
  if (peak > 1e-6 && peak * gain > PEAK_CEILING_LINEAR) {
    gain = PEAK_CEILING_LINEAR / peak;
  }

  let peakAfter = 0;
  for (let i = 0; i < padded.length; i++) {
    const v = Math.max(-1, Math.min(1, padded[i] * gain));
    padded[i] = v;
    const a = Math.abs(v);
    if (a > peakAfter) peakAfter = a;
  }

  const wavBuffer = encodeFloat32ToWav16BitMono(padded, sr);
  const wavBase64 = arrayBufferToBase64(wavBuffer);
  const wav16kBuf = encodeFloat32ToWav16BitMono(resampleLinear(padded, sr, STT_SAMPLE_RATE), STT_SAMPLE_RATE);
  const wav16kBase64 = arrayBufferToBase64(wav16kBuf);
  const blobUrl = opts.createBlobUrl === true ? createConditionedAudioBlobUrl({ wavBuffer }) : '';

  return {
    wavBuffer,
    wavBase64,
    wav16kBase64,
    blobUrl,
    sampleRate: sr,
    durationSec: Number((padded.length / sr).toFixed(3)),
    originalDurationSec: Number(originalDurationSec.toFixed(3)),
    trimmedLeadingSec: Number(trimmedLeadingSec.toFixed(3)),
    trimmedTrailingSec: Number(trimmedTrailingSec.toFixed(3)),
    gainDb: Number((gain > 0 ? 20 * Math.log10(gain) : 0).toFixed(2)),
    peakLinear: Number(peakAfter.toFixed(4)),
    waveformPeaks: computeWaveformPeaks(padded, 64),
  };
}

export async function conditionAudioFileInBrowser(
  file: File | Blob,
  opts: {
    fileName?: string;
    mimeType?: string;
    pcmSampleRate?: number;
    trimStartSec?: number;
    trimEndSec?: number;
    alreadyConditioned?: boolean;
    skipConditioning?: boolean;
  } = {}
): Promise<ConditionedReferenceAudio> {
  const arr = await file.arrayBuffer();
  const fileName = opts.fileName || ('name' in file && typeof file.name === 'string' ? file.name : 'voice.wav');
  const mimeType = opts.mimeType || file.type || '';
  const decoded = await decodeTo44kMonoFloat32(arr, {
    fileName,
    mimeType,
    pcmSampleRate: opts.pcmSampleRate,
  });
  return conditionMono44kSamples(decoded.samples, decoded.originalDurationSec, {
    trimStartSec: opts.trimStartSec,
    trimEndSec: opts.trimEndSec,
    alreadyConditioned: opts.alreadyConditioned,
    skipConditioning: opts.skipConditioning,
  });
}

export async function conditionAudioArrayBuffer(
  buffer: ArrayBuffer,
  opts: {
    fileName?: string;
    mimeType?: string;
    pcmSampleRate?: number;
    trimStartSec?: number;
    trimEndSec?: number;
    alreadyConditioned?: boolean;
    skipConditioning?: boolean;
  } = {}
): Promise<ConditionedReferenceAudio> {
  const decoded = await decodeTo44kMonoFloat32(buffer, opts);
  return conditionMono44kSamples(decoded.samples, decoded.originalDurationSec, {
    trimStartSec: opts.trimStartSec,
    trimEndSec: opts.trimEndSec,
    alreadyConditioned: opts.alreadyConditioned,
    skipConditioning: opts.skipConditioning,
  });
}

// ───────────────────── IndexedDB 로컬 보이스 뱅크 (rona_voice_bank_v1) ─────────────────────

let sharedVoiceBankDbPromise: Promise<IDBDatabase | null> | null = null;

function openVoiceBankDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (sharedVoiceBankDbPromise) return sharedVoiceBankDbPromise;
  const openPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(VOICE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(VOICE_STORE_NAME)) {
          db.createObjectStore(VOICE_STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const resetShared = () => {
          if (sharedVoiceBankDbPromise === openPromise) {
            sharedVoiceBankDbPromise = null;
          }
        };
        db.onclose = resetShared;
        db.onversionchange = () => {
          resetShared();
          try {
            db.close();
          } catch {
            /* ignore close error */
          }
        };
        resolve(db);
      };
      req.onerror = () => {
        if (sharedVoiceBankDbPromise === openPromise) {
          sharedVoiceBankDbPromise = null;
        }
        resolve(null);
      };
      req.onblocked = () => {
        if (sharedVoiceBankDbPromise === openPromise) {
          sharedVoiceBankDbPromise = null;
        }
        resolve(null);
      };
    } catch {
      if (sharedVoiceBankDbPromise === openPromise) {
        sharedVoiceBankDbPromise = null;
      }
      resolve(null);
    }
  });
  sharedVoiceBankDbPromise = openPromise;
  return openPromise;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  const name = typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  return name === 'QuotaExceededError' || /quota/i.test(String(err));
}

export async function saveLocalVoiceBlob(record: LocalVoiceBankRecord): Promise<LocalVoiceBankRecord> {
  const db = await openVoiceBankDb();
  if (!db) {
    setMemoryVoiceCache(record);
    return record;
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finishErr = (err: unknown) => {
      if (settled) return;
      settled = true;
      if (isQuotaExceededError(err)) {
        reject(
          new Error(
            '기기 저장 공간이 부족해 목소리 파일을 저장할 수 없습니다. 사용하지 않는 보이스나 임시 데이터를 정리한 뒤 다시 시도해 주세요.'
          )
        );
        return;
      }
      reject(err instanceof Error ? err : new Error('로컬 보이스 저장에 실패했습니다.'));
    };
    try {
      const tx = db.transaction(VOICE_STORE_NAME, 'readwrite');
      const req = tx.objectStore(VOICE_STORE_NAME).put(record);
      req.onerror = () => finishErr(req.error);
      tx.onabort = () => finishErr(tx.error);
      tx.onerror = () => finishErr(tx.error);
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
    } catch (err) {
      if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'InvalidStateError') {
        sharedVoiceBankDbPromise = null;
      }
      finishErr(err);
    }
  });
  setMemoryVoiceCache(record);
  return record;
}

export async function getLocalVoiceBlob(id: string): Promise<LocalVoiceBankRecord | null> {
  if (!id) return null;
  const db = await openVoiceBankDb();
  if (!db) return getMemoryVoiceCache(id);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VOICE_STORE_NAME, 'readonly');
      const req = tx.objectStore(VOICE_STORE_NAME).get(id);
      req.onsuccess = () => {
        const hit = (req.result as LocalVoiceBankRecord | undefined) ?? getMemoryVoiceCache(id);
        resolve(hit ?? null);
      };
      req.onerror = () => resolve(getMemoryVoiceCache(id));
    } catch (err) {
      if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'InvalidStateError') {
        sharedVoiceBankDbPromise = null;
      }
      resolve(getMemoryVoiceCache(id));
    }
  });
}

export async function listLocalVoiceBlobs(): Promise<LocalVoiceBankRecord[]> {
  const db = await openVoiceBankDb();
  if (!db) {
    return Array.from(memoryVoiceFallback.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VOICE_STORE_NAME, 'readonly');
      const req = tx.objectStore(VOICE_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as LocalVoiceBankRecord[]) : [];
        resolve(rows.sort((a, b) => b.updatedAt - a.updatedAt));
      };
      req.onerror = () =>
        resolve(Array.from(memoryVoiceFallback.values()).sort((a, b) => b.updatedAt - a.updatedAt));
    } catch (err) {
      if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'InvalidStateError') {
        sharedVoiceBankDbPromise = null;
      }
      resolve(Array.from(memoryVoiceFallback.values()).sort((a, b) => b.updatedAt - a.updatedAt));
    }
  });
}

export async function renameLocalVoiceBlob(id: string, newName: string): Promise<LocalVoiceBankRecord | null> {
  const cleanName = newName.trim();
  if (!id || !cleanName) return null;
  const existing = await getLocalVoiceBlob(id);
  if (!existing) return null;
  return saveLocalVoiceBlob({
    ...existing,
    name: cleanName,
    updatedAt: Date.now(),
  });
}

export async function deleteLocalVoiceBlob(id: string): Promise<void> {
  const existing = await getLocalVoiceBlob(id).catch(() => null);
  recordVoiceBankDeletion(id);
  if (existing?.pcVoiceBankId) {
    recordVoiceBankDeletion(existing.pcVoiceBankId);
  }
  memoryVoiceFallback.delete(id);
  const db = await openVoiceBankDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(VOICE_STORE_NAME, 'readwrite');
      tx.objectStore(VOICE_STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function registerConditionedVoice(params: {
  settings: EngineSettings;
  conditioned: ConditionedReferenceAudio;
  name: string;
  fileName: string;
  localId?: string;
  characterId?: string;
  promptText?: string;
  elevenLabsVoiceId?: string;
  elevenLabsHistoryItemId?: string;
  savedFilePath?: string;
  vaultPath?: string;
  alreadyConditioned?: boolean;
  skipConditioning?: boolean;
  syncToPcIfConnected?: boolean;
}): Promise<{
  localRecord: LocalVoiceBankRecord;
  pcEntry: PcVoiceBankEntry | null;
}> {
  const now = Date.now();
  const explicitLocalId = typeof params.localId === 'string' ? params.localId.trim() : '';
  const localId =
    explicitLocalId || `lv_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  clearVoiceBankDeletion(localId);
  let pcEntry: PcVoiceBankEntry | null = null;

  const canUploadToPc =
    params.syncToPcIfConnected === true &&
    hasPcServerConfigured(params.settings) &&
    !isExternalCloudApiLlm(params.settings);

  if (canUploadToPc) {
    try {
      const res = await importPcVoiceBankEntry(params.settings, {
        name: params.name,
        audioBase64: params.conditioned.wavBase64,
        mimeType: 'audio/wav',
        fileName: params.fileName.replace(/\.[^.]+$/, '') + '.wav',
        characterId: params.characterId,
        promptText: params.promptText,
        language: 'ko',
        elevenLabsVoiceId: params.elevenLabsVoiceId,
        elevenLabsHistoryItemId: params.elevenLabsHistoryItemId,
      });
      if (res.ok && res.voice) {
        pcEntry = res.voice;
        clearVoiceBankDeletion(res.voice.id);
        clearVoiceBankDeletion(`pc_${res.voice.id}`);
      }
    } catch {
      /* PC 서버 미연결 시 로컬 보관함에 안전 저장 */
    }
  }

  const localRecord = await saveLocalVoiceBlob({
    id: localId,
    name: params.name,
    characterId: params.characterId,
    fileName: params.fileName,
    promptText: pcEntry?.promptText || params.promptText || '',
    language: 'ko',
    durationSec: params.conditioned.durationSec,
    sampleRate: params.conditioned.sampleRate,
    wavBase64: params.conditioned.wavBase64,
    waveformPeaks: params.conditioned.waveformPeaks,
    ...(pcEntry?.id ? { pcVoiceBankId: pcEntry.id } : {}),
    ...(params.savedFilePath ? { savedFilePath: params.savedFilePath } : {}),
    ...(params.vaultPath ? { vaultPath: params.vaultPath } : {}),
    ...(params.elevenLabsVoiceId ? { elevenLabsVoiceId: params.elevenLabsVoiceId } : {}),
    ...(params.elevenLabsHistoryItemId ? { elevenLabsHistoryItemId: params.elevenLabsHistoryItemId } : {}),
    createdAt: now,
    updatedAt: now,
  });

  return { localRecord, pcEntry };
}

export const SERVER_VOICE_TOMBSTONE_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const SERVER_VOICE_TOMBSTONE_NEWLY_CREATED_GRACE_MS = 2 * 60 * 1000;

export function findMatchingServerVoiceTombstone(
  rec: Pick<LocalVoiceBankRecord, 'id' | 'pcVoiceBankId' | 'name' | 'elevenLabsVoiceId' | 'updatedAt'> & {
    createdAt?: number;
  },
  tombstones: readonly (PcVoiceBankTombstone & { localId?: string })[] | undefined,
  opts?: {
    nowMs?: number;
    clockSkewGraceMs?: number;
    newlyCreatedGraceMs?: number;
  }
): PcVoiceBankTombstone | null {
  if (!Array.isArray(tombstones) || tombstones.length === 0) return null;
  const nowMs =
    typeof opts?.nowMs === 'number' && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const clockSkewGraceMs =
    typeof opts?.clockSkewGraceMs === 'number' && Number.isFinite(opts.clockSkewGraceMs)
      ? Math.max(0, opts.clockSkewGraceMs)
      : SERVER_VOICE_TOMBSTONE_CLOCK_SKEW_MS;
  const newlyCreatedGraceMs =
    typeof opts?.newlyCreatedGraceMs === 'number' && Number.isFinite(opts.newlyCreatedGraceMs)
      ? Math.max(0, opts.newlyCreatedGraceMs)
      : SERVER_VOICE_TOMBSTONE_NEWLY_CREATED_GRACE_MS;

  const localUpdatedAt =
    typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0;
  const localCreatedAt =
    typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
      ? rec.createdAt
      : localUpdatedAt;
  const strippedId = rec.id.startsWith('pc_') ? rec.id.slice(3) : rec.id;

  // 1) Exact ID / pcVoiceBankId / localId match
  for (const tomb of tombstones) {
    if (!tomb || !tomb.id) continue;
    if (
      (rec.pcVoiceBankId && tomb.id === rec.pcVoiceBankId) ||
      (tomb.localId && tomb.localId === rec.id) ||
      tomb.id === rec.id ||
      tomb.id === strippedId
    ) {
      if (!localUpdatedAt || tomb.deletedAt >= localUpdatedAt) {
        return tomb;
      }
    }
  }

  // 2) Name-based match: protect newly registered local voices and allow cross-device clock skew
  const isNewlyCreated =
    localCreatedAt > 0 &&
    nowMs - localCreatedAt >= -clockSkewGraceMs &&
    nowMs - localCreatedAt <= newlyCreatedGraceMs;
  if (isNewlyCreated) {
    return null;
  }

  const normName = (rec.name || '').trim().toLowerCase();
  if (normName) {
    for (const tomb of tombstones) {
      if (!tomb || !tomb.name) continue;
      if (rec.pcVoiceBankId && rec.pcVoiceBankId !== tomb.id) continue;
      const sameName = tomb.name.trim().toLowerCase() === normName;
      if (!sameName) continue;
      const bothHaveSameEl = Boolean(
        rec.elevenLabsVoiceId &&
          tomb.elevenLabsVoiceId &&
          tomb.elevenLabsVoiceId === rec.elevenLabsVoiceId
      );
      if (bothHaveSameEl) {
        if (!localUpdatedAt || tomb.deletedAt >= localUpdatedAt) {
          return tomb;
        }
        continue;
      }
      const sameEl =
        !rec.elevenLabsVoiceId ||
        !tomb.elevenLabsVoiceId ||
        tomb.elevenLabsVoiceId === rec.elevenLabsVoiceId;
      if (!sameEl) continue;
      const sameLocalId = Boolean(tomb.localId && tomb.localId === rec.id);
      if (sameLocalId) {
        if (!localUpdatedAt || tomb.deletedAt >= localUpdatedAt) {
          return tomb;
        }
        continue;
      }
      // Require sufficient time margin past cross-device clock skew before deleting by name alone
      if (localUpdatedAt > 0 ? tomb.deletedAt >= localUpdatedAt + clockSkewGraceMs : true) {
        return tomb;
      }
    }
  }
  return null;
}

export async function syncLocalVoiceBlobToPcServer(
  settings: EngineSettings,
  localVoiceId: string,
  opts?: { respectTombstones?: boolean }
): Promise<{ localRecord: LocalVoiceBankRecord; pcEntry: PcVoiceBankEntry }> {
  const rec = await getLocalVoiceBlob(localVoiceId);
  if (!rec) {
    throw new Error('동기화할 로컬 보이스 파일을 찾을 수 없습니다.');
  }
  const respectTombstones = opts?.respectTombstones === true;
  if (!respectTombstones) {
    clearVoiceBankDeletion(localVoiceId);
    if (rec.pcVoiceBankId) {
      clearVoiceBankDeletion(rec.pcVoiceBankId);
    }
  }
  const res = await importPcVoiceBankEntry(settings, {
    ...(rec.pcVoiceBankId ? { id: rec.pcVoiceBankId } : {}),
    name: rec.name,
    audioBase64: rec.wavBase64,
    mimeType: 'audio/wav',
    fileName: rec.fileName.replace(/\.[^.]+$/, '') + '.wav',
    characterId: rec.characterId,
    promptText: rec.promptText,
    language: rec.language || 'ko',
    elevenLabsVoiceId: rec.elevenLabsVoiceId,
    elevenLabsHistoryItemId: rec.elevenLabsHistoryItemId,
    ...(respectTombstones ? { respectTombstones: true, updatedAt: rec.updatedAt || 0 } : {}),
  });
  if (res?.tombstoned) {
    recordVoiceBankDeletion(rec.id);
    if (rec.pcVoiceBankId) {
      recordVoiceBankDeletion(rec.pcVoiceBankId);
      recordVoiceBankDeletion(`pc_${rec.pcVoiceBankId}`);
    }
    await deleteLocalVoiceBlob(rec.id).catch(() => undefined);
    throw new Error('다른 기기에서 삭제된 보이스입니다.');
  }
  if (!res.ok || !res.voice) {
    throw new Error('PC 서버 보이스 뱅크 동기화에 실패했습니다.');
  }
  clearVoiceBankDeletion(res.voice.id);
  clearVoiceBankDeletion(`pc_${res.voice.id}`);
  const updated = await saveLocalVoiceBlob({
    ...rec,
    pcVoiceBankId: res.voice.id,
    promptText: res.voice.promptText || rec.promptText,
    updatedAt: Date.now(),
  });
  return { localRecord: updated, pcEntry: res.voice };
}

function shouldAllowAutoUploadToPc(
  settings: EngineSettings,
  opts?: { allowUploadToPc?: boolean }
): boolean {
  if (opts?.allowUploadToPc === false) return false;
  if (isExternalCloudApiLlm(settings)) return false;
  if (opts?.allowUploadToPc === true) return true;
  if (settings.pcServerEnabled === false) return false;
  const ttsProvider = settings.voiceRouting?.ttsProvider;
  if (typeof ttsProvider === 'string' && ttsProvider.startsWith('ondevice_')) {
    return false;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const studioTarget =
        localStorage.getItem('rona_voice_execution_target_v1') ||
        localStorage.getItem('rona_voice_studio_target');
      if (studioTarget === 'phone') return false;
      const autoUploadPref = localStorage.getItem('rona_voice_auto_pc_upload');
      if (autoUploadPref === 'false' || autoUploadPref === '0') return false;
    } catch {
      /* ignore localStorage access errors */
    }
  }
  return true;
}

let voiceBankReconcileInFlight: Promise<{
  locals: LocalVoiceBankRecord[];
  pcVoices: PcVoiceBankEntry[];
  folderPath?: string;
}> | null = null;
let voiceBankReconcileLastTs = 0;

/**
 * Bidirectional reconciliation between IndexedDB local voice bank and PC server `/api/audio/voices`.
 * Deduplicates by `pcVoiceBankId`, `id`, or `(name + elevenLabsVoiceId)`.
 * Respects phone-only execution mode (no silent PC uploads) and deletion tombstones.
 */
export async function reconcileVoiceBankWithPcServer(
  settings: EngineSettings,
  opts?: { force?: boolean; allowUploadToPc?: boolean }
): Promise<{
  locals: LocalVoiceBankRecord[];
  pcVoices: PcVoiceBankEntry[];
  folderPath?: string;
}> {
  if (!hasPcServerConfigured(settings)) {
    const locals = await listLocalVoiceBlobs().catch(() => [] as LocalVoiceBankRecord[]);
    return { locals, pcVoices: [] };
  }
  if (voiceBankReconcileInFlight) {
    return voiceBankReconcileInFlight;
  }
  if (!opts?.force && Date.now() - voiceBankReconcileLastTs < 5_000) {
    const [locals, pcRes] = await Promise.all([
      listLocalVoiceBlobs().catch(() => [] as LocalVoiceBankRecord[]),
      fetchPcVoiceBank(settings).catch(() => null),
    ]);
    return {
      locals,
      pcVoices: pcRes?.ok && Array.isArray(pcRes.voices) ? pcRes.voices : [],
      folderPath: (pcRes as unknown as { folderPath?: string } | null)?.folderPath,
    };
  }

  const allowUploadToPc = shouldAllowAutoUploadToPc(settings, opts);

  voiceBankReconcileInFlight = (async () => {
    try {
      const [initialLocals, pcRes] = await Promise.all([
        listLocalVoiceBlobs().catch(() => [] as LocalVoiceBankRecord[]),
        fetchPcVoiceBank(settings).catch(() => null),
      ]);
      const pcVoices: PcVoiceBankEntry[] =
        pcRes?.ok && Array.isArray(pcRes.voices) ? [...pcRes.voices] : [];
      const serverTombstones: PcVoiceBankTombstone[] =
        pcRes?.ok && Array.isArray(pcRes.deletedVoices) ? pcRes.deletedVoices : [];
      const folderPath = (pcRes as unknown as { folderPath?: string } | null)?.folderPath;
      if (!pcRes?.ok) {
        return { locals: initialLocals, pcVoices: [], folderPath };
      }

      // 서버 측 삭제 툼스톤을 먼저 반영해 다른 기기에서 삭제된 보이스가 재업로드되며 부활하지 않도록 차단합니다.
      const locals: LocalVoiceBankRecord[] = [];
      for (const rec of initialLocals) {
        const serverTomb = findMatchingServerVoiceTombstone(rec, serverTombstones);
        if (serverTomb) {
          recordVoiceBankDeletion(rec.id);
          recordVoiceBankDeletion(serverTomb.id);
          recordVoiceBankDeletion(`pc_${serverTomb.id}`);
          if (rec.pcVoiceBankId) {
            recordVoiceBankDeletion(rec.pcVoiceBankId);
          }
          await deleteLocalVoiceBlob(rec.id).catch(() => undefined);
          continue;
        }
        locals.push(rec);
      }

      const matchedPcIds = new Set<string>();

      for (let i = 0; i < locals.length; i++) {
        const rec = locals[i];
        const tombstoned =
          isVoiceBankDeleted(rec.id) ||
          Boolean(rec.pcVoiceBankId && isVoiceBankDeleted(rec.pcVoiceBankId));
        if (tombstoned) {
          continue;
        }
        if (rec.pcVoiceBankId) {
          const hit = pcVoices.find((pv) => pv.id === rec.pcVoiceBankId);
          if (hit) {
            matchedPcIds.add(hit.id);
            continue;
          }
        }
        const byMatch = pcVoices.find(
          (pv) =>
            pv.id === rec.id ||
            (pv.name.trim().toLowerCase() === rec.name.trim().toLowerCase() &&
              (!rec.elevenLabsVoiceId || pv.elevenLabsVoiceId === rec.elevenLabsVoiceId))
        );
        if (byMatch) {
          if (isVoiceBankDeleted(byMatch.id) || isVoiceBankDeleted(`pc_${byMatch.id}`)) {
            continue;
          }
          matchedPcIds.add(byMatch.id);
          const linked = await saveLocalVoiceBlob({
            ...rec,
            pcVoiceBankId: byMatch.id,
            promptText: rec.promptText || byMatch.promptText || '',
            savedFilePath: rec.savedFilePath || byMatch.savedFilePath || byMatch.wavFile,
            updatedAt: Date.now(),
          }).catch(() => rec);
          locals[i] = linked;
        } else if (allowUploadToPc) {
          const uploaded = await syncLocalVoiceBlobToPcServer(settings, rec.id, {
            respectTombstones: true,
          }).catch(() => null);
          if (uploaded) {
            locals[i] = uploaded.localRecord;
            pcVoices.push(uploaded.pcEntry);
            matchedPcIds.add(uploaded.pcEntry.id);
          }
        }
      }

      const token = (settings.pcServerAccessToken || '').trim();
      for (const pv of pcVoices) {
        if (matchedPcIds.has(pv.id)) continue;
        if (isVoiceBankDeleted(pv.id) || isVoiceBankDeleted(`pc_${pv.id}`)) continue;
        if (locals.some((lv) => lv.pcVoiceBankId === pv.id || lv.id === pv.id)) continue;
        const audioUrl = getPcVoiceBankAudioUrl(settings, pv.id);
        if (!audioUrl) continue;
        try {
          const resp = await fetch(audioUrl, {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          });
          if (!resp.ok) continue;
          const buf = await resp.arrayBuffer();
          if (buf.byteLength < 44) continue;
          const saved = await saveLocalVoiceBlob({
            id: `pc_${pv.id}`,
            name: pv.name || pv.id,
            characterId: pv.characterId,
            fileName: pv.sourceFileName || pv.wavFile || `${pv.id}.wav`,
            promptText: pv.promptText || '',
            language: pv.language || 'ko',
            durationSec: pv.durationSec || 0,
            sampleRate: pv.sampleRate || TARGET_SAMPLE_RATE,
            wavBase64: arrayBufferToBase64(buf),
            waveformPeaks: Array.isArray(pv.peaks) ? pv.peaks : [],
            pcVoiceBankId: pv.id,
            savedFilePath: pv.savedFilePath || pv.wavFile,
            elevenLabsVoiceId: pv.elevenLabsVoiceId,
            elevenLabsHistoryItemId: pv.elevenLabsHistoryItemId,
            createdAt: pv.createdAt || Date.now(),
            updatedAt: pv.updatedAt || Date.now(),
          });
          locals.push(saved);
        } catch {
          /* skip individual failed audio pull */
        }
      }

      voiceBankReconcileLastTs = Date.now();
      return { locals, pcVoices, folderPath };
    } finally {
      voiceBankReconcileInFlight = null;
    }
  })();

  return voiceBankReconcileInFlight;
}
