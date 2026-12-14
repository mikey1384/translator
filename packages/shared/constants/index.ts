import {
  CHARS_PER_TOKEN,
  SPOKEN_CHARS_PER_MINUTE,
  SUMMARY_INPUT_TOKENS_PER_AUDIO_HOUR,
  SUMMARY_OUTPUT_TOKEN_RATIO,
  SUMMARY_OUTPUT_TOKENS_PER_AUDIO_HOUR,
  SUMMARY_PIPELINE_OVERHEAD_MULTIPLIER,
  SUMMARY_QUALITY_MULTIPLIER,
  TRANSLATION_REVIEW_OVERHEAD_MULTIPLIER,
  TRANSLATION_HOURLY_COST_CALIBRATION,
  TRANSLATION_CHARS_COST_CALIBRATION,
  TRANSLATION_REVIEW_PROMPT_TOKENS_PER_SOURCE_TOKEN,
  TRANSLATION_QUALITY_MULTIPLIER,
  TRANSLATION_TOKENS_PER_AUDIO_HOUR_COMPLETION,
  TRANSLATION_TOKENS_PER_AUDIO_HOUR_PROMPT,
  VIDEO_SUGGESTION_COMPLETION_TOKENS_PER_SEARCH,
  VIDEO_SUGGESTION_PROMPT_TOKENS_PER_SEARCH,
  VIDEO_SUGGESTION_WEB_SEARCH_CALLS_PER_SEARCH,
} from './estimate-heuristics';
import {
  AI_MODELS,
  BYO_GEMINI_DRAFT_MODELS,
  BYO_GEMINI_REVIEW_MODELS,
  BYO_GEMINI_SUMMARY_MODELS,
  getStage5ReviewOption,
  getStage5ReviewOptionForPreference,
  getStage5ReviewProvider,
  isGeminiModelId,
  normalizeAiModelId,
  STAGE5_REVIEW_PROVIDER_OPTIONS,
  STAGE5_ELEVENLABS_SCRIBE_MODEL,
  STAGE5_REVIEW_TRANSLATION_MODEL,
  STAGE5_TTS_MODEL_ELEVEN_V3,
  STAGE5_TTS_MODEL_ELEVEN_V4,
  STAGE5_TTS_MODEL_ELEVEN_TURBO,
  STAGE5_TTS_MODEL_PRICING,
  STAGE5_TRANSCRIPTION_MODEL_PRICING,
  STAGE5_TRANSLATION_MODEL_PRICING,
  STAGE5_CREDIT_MODELS,
  toStage5CreditModel,
  type ByoGeminiDraftModel,
  type ByoGeminiReviewModel,
  type ByoGeminiSummaryModel,
} from './model-catalog';
import {
  CREDITS_PER_TRANSCRIPTION_AUDIO_HOUR as STAGE5_SCRIBE_CREDITS_PER_AUDIO_HOUR,
  PREVIEW_TTS_CREDITS,
  PRICE_MARGIN,
  TTS_CREDITS_PER_MINUTE,
  USD_PER_CREDIT,
  estimateTranscriptionCredits,
  estimateTtsCredits,
  getTranscriptionCreditsPerSecond,
  getTtsCreditsPerCharacter,
} from './pricing';
import {
  estimateDubbingUsdPerHour,
  estimatePreviewUsd,
  estimateSummaryUsdPerHour,
  estimateTokenModelUsd,
  estimateTranscriptCharsToTokens,
  estimateTranslationUsdPerHour,
  estimateTranscriptionUsdPerHour,
  estimateVideoSuggestionUsdPerSearch,
} from './byo-estimates';
export type { UsdRange } from './byo-estimates';
import {
  ANTHROPIC_WEB_SEARCH_USD_PER_CALL,
  ELEVENLABS_PLAN_TIERS,
  GEMINI_WEB_SEARCH_USD_PER_CALL,
  OPENAI_WEB_SEARCH_USD_PER_CALL,
  VENDOR_TOKEN_MODEL_PRICING,
  VENDOR_TRANSCRIPTION_MODEL_PRICING,
  VENDOR_TTS_MODEL_PRICING,
  CLAUDE_TOKENS_PER_GPT_TOKEN,
} from './vendor-pricing';

export {
  STAGE5_CREDIT_MODELS,
  toStage5CreditModel,
  CLAUDE_TOKENS_PER_GPT_TOKEN,
  AI_MODELS,
  BYO_GEMINI_DRAFT_MODELS,
  BYO_GEMINI_REVIEW_MODELS,
  BYO_GEMINI_SUMMARY_MODELS,
  isGeminiModelId,
  getStage5ReviewOption,
  getStage5ReviewOptionForPreference,
  getStage5ReviewProvider,
  normalizeAiModelId,
  STAGE5_REVIEW_PROVIDER_OPTIONS,
  STAGE5_ELEVENLABS_SCRIBE_MODEL,
  STAGE5_REVIEW_TRANSLATION_MODEL,
  STAGE5_TTS_MODEL_ELEVEN_V3,
  STAGE5_TTS_MODEL_ELEVEN_V4,
  STAGE5_TTS_MODEL_ELEVEN_TURBO,
  STAGE5_TTS_MODEL_PRICING,
  STAGE5_TRANSCRIPTION_MODEL_PRICING,
  STAGE5_TRANSLATION_MODEL_PRICING,
};
export type {
  ByoGeminiDraftModel,
  ByoGeminiReviewModel,
  ByoGeminiSummaryModel,
};
export {
  CHARS_PER_TOKEN,
  PREVIEW_TTS_CREDITS,
  PRICE_MARGIN,
  SPOKEN_CHARS_PER_MINUTE,
  TTS_CREDITS_PER_MINUTE,
  USD_PER_CREDIT,
  estimateTranscriptionCredits,
  estimateTtsCredits,
  getTranscriptionCreditsPerSecond,
  getTtsCreditsPerCharacter,
};
export {
  SUMMARY_INPUT_TOKENS_PER_AUDIO_HOUR,
  SUMMARY_OUTPUT_TOKEN_RATIO,
  SUMMARY_OUTPUT_TOKENS_PER_AUDIO_HOUR,
  SUMMARY_PIPELINE_OVERHEAD_MULTIPLIER,
  SUMMARY_QUALITY_MULTIPLIER,
  TRANSLATION_REVIEW_OVERHEAD_MULTIPLIER,
  TRANSLATION_HOURLY_COST_CALIBRATION,
  TRANSLATION_CHARS_COST_CALIBRATION,
  TRANSLATION_REVIEW_PROMPT_TOKENS_PER_SOURCE_TOKEN,
  TRANSLATION_QUALITY_MULTIPLIER,
  TRANSLATION_TOKENS_PER_AUDIO_HOUR_COMPLETION,
  TRANSLATION_TOKENS_PER_AUDIO_HOUR_PROMPT,
  VIDEO_SUGGESTION_COMPLETION_TOKENS_PER_SEARCH,
  VIDEO_SUGGESTION_PROMPT_TOKENS_PER_SEARCH,
  VIDEO_SUGGESTION_WEB_SEARCH_CALLS_PER_SEARCH,
};
export {
  ANTHROPIC_WEB_SEARCH_USD_PER_CALL,
  ELEVENLABS_PLAN_TIERS,
  GEMINI_WEB_SEARCH_USD_PER_CALL,
  OPENAI_WEB_SEARCH_USD_PER_CALL,
  VENDOR_TOKEN_MODEL_PRICING,
  VENDOR_TRANSCRIPTION_MODEL_PRICING,
  VENDOR_TTS_MODEL_PRICING,
  estimateDubbingUsdPerHour,
  estimatePreviewUsd,
  estimateSummaryUsdPerHour,
  estimateTokenModelUsd,
  estimateTranscriptCharsToTokens,
  estimateTranslationUsdPerHour,
  estimateTranscriptionUsdPerHour,
  estimateVideoSuggestionUsdPerSearch,
};

/** User-friendly display names for AI models */
export const AI_MODEL_DISPLAY_NAMES: Record<string, string> = {
  [AI_MODELS.GPT]: 'GPT-6.1 Sol',
  [STAGE5_REVIEW_TRANSLATION_MODEL]: 'GPT-5.5',
  [AI_MODELS.CLAUDE_SONNET]: 'Claude Sonnet',
  [AI_MODELS.CLAUDE_OPUS]: 'Claude Opus',
  [AI_MODELS.CLAUDE_HAIKU]: 'Claude Haiku',
  [AI_MODELS.GEMINI_FLASH_LITE]: 'Gemini 3.5 Flash-Lite',
  [AI_MODELS.GEMINI_HYDROGEN]: 'Gemini 4 Hydrogen',
  [AI_MODELS.GEMINI_NEON]: 'Gemini 4 Neon',
  [AI_MODELS.GEMINI_CARBON]: 'Gemini 4 Carbon',
  [STAGE5_TTS_MODEL_ELEVEN_V3]: 'ElevenLabs v3',
  [STAGE5_TTS_MODEL_ELEVEN_V4]: 'ElevenLabs v4',
};

/** Exact runtime labels for places where the concrete model matters. */
export const AI_MODEL_EXACT_DISPLAY_NAMES: Record<string, string> = {
  [AI_MODELS.GPT]: 'GPT-6.1 Sol',
  [AI_MODELS.CLAUDE_HAIKU]: 'Claude Haiku 5.5',
  [STAGE5_REVIEW_TRANSLATION_MODEL]:
    STAGE5_REVIEW_PROVIDER_OPTIONS.openai.exactModelLabel,
  [AI_MODELS.CLAUDE_SONNET]: 'Claude Sonnet 5.5',
  [AI_MODELS.CLAUDE_OPUS]:
    STAGE5_REVIEW_PROVIDER_OPTIONS.anthropic.exactModelLabel,
  [AI_MODELS.GEMINI_FLASH_LITE]: 'Gemini 3.5 Flash-Lite',
  [AI_MODELS.GEMINI_HYDROGEN]: 'Gemini 4 Hydrogen',
  [AI_MODELS.GEMINI_NEON]: 'Gemini 4 Neon',
  [AI_MODELS.GEMINI_CARBON]: 'Gemini 4 Carbon',
  [STAGE5_TTS_MODEL_ELEVEN_V3]: 'ElevenLabs v3',
  [STAGE5_TTS_MODEL_ELEVEN_V4]: 'ElevenLabs v4',
};

export function getExactAiModelDisplayName(model: string): string {
  const normalizedModel = normalizeAiModelId(model);
  return (
    AI_MODEL_EXACT_DISPLAY_NAMES[normalizedModel] ||
    AI_MODEL_DISPLAY_NAMES[normalizedModel] ||
    normalizedModel
  );
}

// Error codes used across the application
export const ERROR_CODES = {
  UPDATE_REQUIRED: 'update-required',
  INSUFFICIENT_CREDITS: 'insufficient-credits',
  INSUFFICIENT_DISK_SPACE: 'insufficient-disk-space',
  SOURCE_VIDEO_UNAVAILABLE: 'source-video-unavailable',
  OPENAI_KEY_INVALID: 'openai-key-invalid',
  OPENAI_RATE_LIMIT: 'openai-rate-limit',
  OPENAI_INSUFFICIENT_QUOTA: 'openai-insufficient-quota',
  ANTHROPIC_KEY_INVALID: 'anthropic-key-invalid',
  ANTHROPIC_RATE_LIMIT: 'anthropic-rate-limit',
  ANTHROPIC_INSUFFICIENT_QUOTA: 'anthropic-insufficient-quota',
  GEMINI_KEY_INVALID: 'gemini-key-invalid',
  GEMINI_RATE_LIMIT: 'gemini-rate-limit',
  GEMINI_INSUFFICIENT_QUOTA: 'gemini-insufficient-quota',
  ELEVENLABS_KEY_INVALID: 'elevenlabs-key-invalid',
  ELEVENLABS_RATE_LIMIT: 'elevenlabs-rate-limit',
  ELEVENLABS_INSUFFICIENT_QUOTA: 'elevenlabs-insufficient-quota',
  // Transcription is ElevenLabs Scribe only (no Whisper fallback):
  // Scribe unavailable after server and client retries.
  TRANSCRIPTION_DETACHED: 'transcription-detached',
  TRANSCRIPTION_PROVIDER_UNAVAILABLE: 'transcription-provider-unavailable',
  // Stage5 audio over the durable R2 upload limit; split the video.
  TRANSCRIPTION_FILE_TOO_LARGE: 'transcription-file-too-large',
  // Relay was asked to transcribe with BYO keys but no ElevenLabs key.
  ELEVENLABS_KEY_REQUIRED: 'elevenlabs-key-required',
  TRANSLATION_JOB_NOT_FOUND: 'translation-job-not-found',
} as const;

export {
  URL_DOWNLOAD_ERROR_CODES,
  isUrlDownloadErrorCode,
  type UrlDownloadErrorCode,
} from './url-download-errors';

export const colors = {
  primary: '#4361ee',
  primaryLight: '#4895ef',
  primaryDark: '#3a0ca3',
  secondary: '#3f37c9',
  // Use a deeper, more neutral green for success actions
  success: '#28a745',
  info: '#4895ef',
  warning: '#f72585',
  danger: '#e63946',
  light: '#f8f9fa',
  dark: '#212529',
  gray: '#6c757d',
  grayLight: '#f1f3f5',
  grayDark: '#343a40',
  white: '#ffffff',
  border: '#dee2e6',
};

export const languages = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'it', name: 'Italian' },
  { code: 'ja', name: 'Japanese' },
  { code: 'ko', name: 'Korean' },
  { code: 'zh', name: 'Chinese' },
  { code: 'ru', name: 'Russian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'ar', name: 'Arabic' },
  { code: 'hi', name: 'Hindi' },
];

// Credit system constants (computed below using model pricing)

// Credit-mode draft model costs per GPT-calibrated token (the token-per-hour
// heuristics are GPT-calibrated; Claude counts more tokens for the same text).
const DRAFT_USD_PER_TOKEN_IN =
  STAGE5_TRANSLATION_MODEL_PRICING[STAGE5_CREDIT_MODELS.DRAFT].in *
  CLAUDE_TOKENS_PER_GPT_TOKEN.prompt;
const DRAFT_USD_PER_TOKEN_OUT =
  STAGE5_TRANSLATION_MODEL_PRICING[STAGE5_CREDIT_MODELS.DRAFT].out *
  CLAUDE_TOKENS_PER_GPT_TOKEN.completion;

// Credits per 1k tokens (estimated)
// Calibration factor (1.0 = no adjustment)
export const TOKEN_CREDIT_CALIBRATION_UI = 1.0;
export const CREDITS_PER_1K_TOKENS_PROMPT = Math.ceil(
  ((PRICE_MARGIN * 1000 * DRAFT_USD_PER_TOKEN_IN) / USD_PER_CREDIT) *
    TOKEN_CREDIT_CALIBRATION_UI
); // ≈ 12 with Haiku 5.5 pricing
export const CREDITS_PER_1K_TOKENS_COMPLETION = Math.ceil(
  ((PRICE_MARGIN * 1000 * DRAFT_USD_PER_TOKEN_OUT) / USD_PER_CREDIT) *
    TOKEN_CREDIT_CALIBRATION_UI
); // ≈ 65 with Haiku 5.5 pricing

// API polling intervals and timeouts (in milliseconds)
// Used for long-running operations that require polling for completion
export const API_TIMEOUTS = {
  // Transcription (ElevenLabs Scribe via Stage5 API)
  TRANSCRIPTION_POLL_INTERVAL: 1_000, // 1 second
  TRANSCRIPTION_MAX_WAIT: 300_000, // 5 minutes

  // Translation (GPT/Claude via Stage5 API)
  TRANSLATION_POLL_INTERVAL: 2_000, // 2 seconds
  TRANSLATION_MAX_WAIT: 600_000, // 10 minutes

  // Credit balance refresh after payment
  CREDIT_REFRESH_RETRY_DELAY: 2_000, // 2 seconds between retries
  CREDIT_REFRESH_MAX_RETRIES: 3,
} as const;

// Draft-only translation per audio hour on the credit-mode draft model,
// calibrated to measured costs (see TRANSLATION_HOURLY_COST_CALIBRATION).
export const CREDITS_PER_TRANSLATION_AUDIO_HOUR = Math.ceil(
  ((estimateTranslationUsdPerHour(STAGE5_CREDIT_MODELS.DRAFT) * PRICE_MARGIN) /
    USD_PER_CREDIT) *
    TRANSLATION_HOURLY_COST_CALIBRATION
);

// Credits per audio hour (unified for transcription + translation)
export const CREDITS_PER_AUDIO_HOUR = CREDITS_PER_TRANSLATION_AUDIO_HOUR;
export const CREDITS_PER_AUDIO_SECOND = CREDITS_PER_AUDIO_HOUR / 3_600;

// Stage5 transcription uses ElevenLabs Scribe pricing in credits mode.
export const CREDITS_PER_TRANSCRIPTION_AUDIO_HOUR =
  STAGE5_SCRIBE_CREDITS_PER_AUDIO_HOUR;

// A subtitled video: Scribe transcription (US$0.40/h x2 margin = 28,000
// credits/h, ~466.7/min) plus the draft translation (~2,780 credits/h,
// ~46.3/min) = ~513 credits per minute of video. Every "about N minutes of
// video" claim (packs, free minutes) uses this, rounded down, so the app and
// translator.tools/pricing quote the same honest numbers.
export const CREDITS_PER_SUBTITLED_AUDIO_HOUR =
  CREDITS_PER_TRANSCRIPTION_AUDIO_HOUR + CREDITS_PER_TRANSLATION_AUDIO_HOUR;

// One-time welcome grant for a new device (stage5-api WELCOME_CREDITS).
export const WELCOME_CREDITS = 6_300;

const MICRO_CREDITS = 15_000; // $1 entry pack
const STARTER_CREDITS = 150_000;
const STANDARD_CREDITS = 350_000;
const PRO_CREDITS = 2_400_000;

// Returned by create-checkout-session when a session is already in flight so
// the renderer can distinguish "already pending" from a creation failure.
export const CHECKOUT_ALREADY_PENDING = 'checkout-already-pending';

export const CREDIT_PACKS = {
  MICRO: {
    id: 'MICRO' as const,
    price: 1,
    hours: MICRO_CREDITS / CREDITS_PER_AUDIO_HOUR,
    credits: MICRO_CREDITS,
  },
  STARTER: {
    id: 'STARTER' as const,
    price: 5,
    hours: STARTER_CREDITS / CREDITS_PER_AUDIO_HOUR,
    credits: STARTER_CREDITS,
  },
  STANDARD: {
    id: 'STANDARD' as const,
    price: 10,
    hours: STANDARD_CREDITS / CREDITS_PER_AUDIO_HOUR,
    credits: STANDARD_CREDITS,
  },
  PRO: {
    id: 'PRO' as const,
    price: 50,
    hours: PRO_CREDITS / CREDITS_PER_AUDIO_HOUR,
    credits: PRO_CREDITS,
  },
} as const;

// The free-preview offer sells the $1 pack in multiples (2, 3 or 4 in one
// payment), so a video that needs a little more than one pack does not jump
// to the $5 pack. Five would cost as much as the $5 pack, which holds more.
// Must match stage5-api src/types/packs.ts.
export const MULTI_PACK_ID = 'MICRO' as const;
export const MAX_PACK_QUANTITY = 4;

/** A whole number from 1 to MAX_PACK_QUANTITY of the $1 pack; otherwise 1. */
export function packQuantity(packId: string, raw: unknown): number {
  return packId === MULTI_PACK_ID &&
    typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= 1 &&
    raw <= MAX_PACK_QUANTITY
    ? raw
    : 1;
}

// Re-export from runtime-config for backward compatibility
export {
  BASELINE_HEIGHT,
  BASELINE_FONT_SIZE,
  MIN_SUBTITLE_FONT_SIZE,
  DEFAULT_SUBTITLE_BASE_FONT_SIZE,
  MIN_VIDEO_HEIGHT,
  MIN_FONT_SCALE,
  MAX_FONT_SCALE,
  DEBOUNCE_DELAY_MS,
  DEFAULT_FILENAME,
  fontScale,
} from './runtime-config';

export {
  DEFAULT_DUB_VOICE,
  ELEVENLABS_DUB_VOICE_OPTIONS,
  ELEVENLABS_DUB_VOICES,
  LEGACY_OPENAI_DUB_VOICE_MAP,
  isLegacyOpenAiDubVoice,
  normalizeDubVoice,
} from './dub-voices';
export type { ElevenLabsDubVoice, LegacyOpenAiDubVoice } from './dub-voices';

export {
  STAGE5_TRANSCRIPTION_DIRECT_MAX_DURATION_SEC,
  STAGE5_TRANSCRIPTION_DIRECT_MAX_MB,
  STAGE5_TRANSCRIPTION_MAX_AUDIO_HOURS,
  STAGE5_TRANSCRIPTION_MAX_UPLOAD_MB,
  STAGE5_TRANSCRIPTION_OPUS_KBPS,
  maxTranscriptionAudioHours,
} from './transcription-limits';
