import { configureCodecsAdapters } from '@rona/core-codecs';
import { downloadBlobCrossPlatform } from '../utils/nativeFileDownload.ts';

let codecsInitialized = false;
let comfyDetectorImpl: ((graph: unknown) => any) | null = null;

export function registerComfyWorkflowDetector(fn: (graph: unknown) => any): void {
  comfyDetectorImpl = fn;
}

export function ensureCodecsBootstrapped(): void {
  if (codecsInitialized) return;
  codecsInitialized = true;
  configureCodecsAdapters({
    detectComfyWorkflowControls: (graph) => (comfyDetectorImpl ? comfyDetectorImpl(graph) : null),
    downloadBlobCrossPlatform,
  });
}

ensureCodecsBootstrapped();
