import '../adapters/bootstrapRagLtm.ts';
import { summarizeTurnsWithLtmRouting as coreSummarizeTurnsWithLtmRouting } from '@rona/core-rag-ltm';
import type { LtmSettings } from '../types/studio';
export * from '@rona/core-rag-ltm';

type CoreSummarizeArgs = Parameters<typeof coreSummarizeTurnsWithLtmRouting>[0];

export function summarizeTurnsWithLtmRouting(
  args: Omit<CoreSummarizeArgs, 'ltmSettings'> & { ltmSettings?: LtmSettings }
): ReturnType<typeof coreSummarizeTurnsWithLtmRouting> {
  const mappedLtm = args.ltmSettings
    ? {
        ...args.ltmSettings,
        summarizerEngine:
          args.ltmSettings.summarizerEngine === 'main'
            ? 'llm'
            : args.ltmSettings.summarizerEngine === 'aux'
              ? 'auto'
              : args.ltmSettings.summarizerEngine,
      }
    : undefined;
  return coreSummarizeTurnsWithLtmRouting({
    ...args,
    ltmSettings: mappedLtm as CoreSummarizeArgs['ltmSettings'],
  });
}
