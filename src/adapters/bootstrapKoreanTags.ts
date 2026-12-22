import { configureKoreanTagStorage } from '@rona/data-tags-kr';
import { idbDeleteValue, idbGetValue, idbSetValue } from '../utils/studioPersistenceIdb';

let koreanTagsInitialized = false;

export function ensureKoreanTagsBootstrapped(): void {
  if (koreanTagsInitialized) return;
  koreanTagsInitialized = true;
  configureKoreanTagStorage({
    getValue: idbGetValue,
    setValue: idbSetValue,
    deleteValue: idbDeleteValue,
  });
}

ensureKoreanTagsBootstrapped();
