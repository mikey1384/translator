import {
  checkTranslationCompletion,
  TranslationRefusalError,
} from './translation-refusal.js';
import {
  SubtitleProcessingError,
  isTranslationAdmissionLimitError,
  toAdmissionMarkerError,
} from './errors.js';
import fs from 'fs';
import { createHash } from 'node:crypto';
import {
  translate as translateAi,
  translateWithWebSearch as translateAiWithWebSearch,
  getActiveProvider,
} from '../ai-provider.js';
import type { TranslationModelFamilyHintSource } from '../../utils/translation-model-family-hint.js';
import type {
  ChatToolCall,
  ChatToolChoice,
  ChatToolDefinition,
} from '@shared-types/app';
import log from 'electron-log';
import {
  AI_MODELS,
  ERROR_CODES,
  normalizeAiModelId,
} from '../../../shared/constants/index.js';

function extractContentFromCompletion(completion: any): string | null {
  if (!completion) {
    return null;
  }

  if (typeof completion === 'string') {
    return completion;
  }

  const firstChoice = completion?.choices?.[0];
  if (firstChoice) {
    const choiceMessage = firstChoice?.message;
    if (choiceMessage) {
      if (typeof choiceMessage.content === 'string') {
        return choiceMessage.content;
      }
      if (Array.isArray(choiceMessage.content)) {
        const combined = choiceMessage.content
          .map((part: any) => {
            if (!part) return '';
            if (typeof part === 'string') return part;
            if (typeof part?.text === 'string') return part.text;
            if (typeof part?.content === 'string') return part.content;
            return '';
          })
          .join('')
          .trim();
        if (combined) {
          return combined;
        }
      }
    }

    if (typeof firstChoice.text === 'string' && firstChoice.text.trim()) {
      return firstChoice.text;
    }
  }

  const outputText = completion?.output_text;
  if (typeof outputText === 'string' && outputText.trim()) {
    return outputText;
  }
  if (Array.isArray(outputText)) {
    const joined = outputText
      .map((part: any) => (typeof part === 'string' ? part.trim() : ''))
      .filter(Boolean)
      .join('\n');
    if (joined.trim()) {
      return joined.trim();
    }
  }

  if (Array.isArray(completion?.output)) {
    const textParts: string[] = [];
    for (const item of completion.output) {
      if (!item) continue;
      const content = item.content;
      if (typeof content === 'string' && content.trim()) {
        textParts.push(content.trim());
        continue;
      }
      if (Array.isArray(content)) {
        for (const part of content) {
          if (!part) continue;
          if (typeof part === 'string' && part.trim()) {
            textParts.push(part.trim());
          } else if (typeof part?.text === 'string' && part.text.trim()) {
            textParts.push(part.text.trim());
          } else if (typeof part?.content === 'string' && part.content.trim()) {
            textParts.push(part.content.trim());
          }
        }
      }
    }
    const combinedOutput = textParts.join('\n').trim();
    if (combinedOutput) {
      return combinedOutput;
    }
  }

  if (typeof completion?.message?.content === 'string') {
    const content = completion.message.content.trim();
    if (content) {
      return content;
    }
  }

  if (Array.isArray(completion?.messages)) {
    for (const msg of completion.messages) {
      if (!msg || msg.role !== 'assistant') continue;
      if (typeof msg.content === 'string' && msg.content.trim()) {
        return msg.content.trim();
      }
      if (Array.isArray(msg.content)) {
        const combined = msg.content
          .map((part: any) => {
            if (!part) return '';
            if (typeof part === 'string') return part;
            if (typeof part?.text === 'string') return part.text;
            if (typeof part?.content === 'string') return part.content;
            return '';
          })
          .join('')
          .trim();
        if (combined) {
          return combined;
        }
      }
    }
  }

  if (typeof completion?.content === 'string' && completion.content.trim()) {
    return completion.content.trim();
  }

  return null;
}

function buildTranslationIdempotencyKey({
  operationId,
  model,
  reasoning,
  translationPhase,
  modelFamilyHintSource,
  qualityMode,
  webSearch,
  messages,
}: {
  operationId: string;
  model: string;
  reasoning?: { effort?: 'low' | 'medium' | 'high' };
  translationPhase?: 'draft' | 'review';
  modelFamilyHintSource?: TranslationModelFamilyHintSource;
  qualityMode?: boolean;
  webSearch?: boolean;
  messages: any[];
}): string {
  const fingerprint = JSON.stringify({
    model,
    reasoning: reasoning ?? null,
    translationPhase: translationPhase ?? null,
    modelFamilyHintSource: modelFamilyHintSource ?? 'preference',
    qualityMode: typeof qualityMode === 'boolean' ? qualityMode : null,
    webSearch: webSearch === true,
    messages,
  });
  const digest = createHash('sha256').update(fingerprint).digest('hex');
  return `translate:${operationId}:${digest.slice(0, 24)}`;
}

export async function callAIModel({
  messages,
  model = AI_MODELS.GPT,
  reasoning,
  translationPhase,
  modelFamilyHintSource = 'preference',
  qualityMode,
  webSearch = false,
  onTextDelta,
  signal,
  operationId,
  retryAttempts = 3,
  onResolvedModel,
}: {
  messages: any[];
  model?: string;
  reasoning?: {
    effort?: 'low' | 'medium' | 'high';
  };
  translationPhase?: 'draft' | 'review';
  modelFamilyHintSource?: TranslationModelFamilyHintSource;
  qualityMode?: boolean;
  webSearch?: boolean;
  onTextDelta?: (delta: string) => void;
  signal?: AbortSignal;
  operationId: string;
  retryAttempts?: number;
  onResolvedModel?: (model: string) => void;
}): Promise<string> {
  const provider = getActiveProvider();
  const providerName = webSearch
    ? 'LLM web-search pipeline'
    : provider === 'openai'
      ? 'OpenAI'
      : 'Stage5';
  log.debug(`[${operationId}] Using ${providerName} provider for translation`);
  const requestIdempotencyKey = buildTranslationIdempotencyKey({
    operationId,
    model,
    reasoning,
    translationPhase,
    modelFamilyHintSource,
    qualityMode,
    webSearch,
    messages,
  });

  let currentAttempt = 0;
  while (currentAttempt < retryAttempts) {
    currentAttempt++;

    try {
      // Check if operation was cancelled
      if (signal?.aborted) {
        throw new DOMException('Operation cancelled', 'AbortError');
      }

      const completion = webSearch
        ? await translateAiWithWebSearch({
            messages,
            model,
            reasoning,
            translationPhase,
            modelFamilyHintSource,
            qualityMode,
            idempotencyKey: requestIdempotencyKey,
            onTextDelta,
            signal,
          })
        : await translateAi({
            messages,
            model,
            reasoning,
            translationPhase,
            modelFamilyHintSource,
            qualityMode,
            idempotencyKey: requestIdempotencyKey,
            signal,
          });
      const resolvedModel =
        typeof completion?.model === 'string' && completion.model.trim()
          ? normalizeAiModelId(completion.model)
          : undefined;
      if (resolvedModel) {
        try {
          onResolvedModel?.(resolvedModel);
        } catch {
          // Ignore observer callback errors.
        }
      }
      if (translationPhase) checkTranslationCompletion(completion);
      const content = extractContentFromCompletion(completion);

      if (content && content.trim()) {
        return content;
      }

      const completionKeys =
        completion && typeof completion === 'object'
          ? Object.keys(completion)
          : null;

      log.error(
        `[${operationId}] Unable to extract content from ${providerName} response`,
        {
          type: typeof completion,
          hasChoices: Array.isArray(completion?.choices),
          hasOutputText: typeof completion?.output_text,
          keys: completionKeys,
        }
      );

      throw new Error(`Unexpected response format from ${providerName} API.`);
    } catch (error: any) {
      if (signal?.aborted || error?.name === 'AbortError') {
        throw new DOMException('Operation cancelled', 'AbortError');
      }

      if (error instanceof TranslationRefusalError) throw error;
      // Retry on transient errors (timeouts, rate limits, server errors, connection resets)
      const isTransientStatus =
        !!error?.response && [429, 500, 503].includes(error.response.status);
      const msg: string = String(error?.message || '');
      const code: string = String(error?.code || '');
      const isTransientCode =
        code === 'ECONNRESET' ||
        code === 'ECONNABORTED' ||
        code === 'ETIMEDOUT';
      const isTransientMsg =
        msg.includes('timeout') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ECONNABORTED');

      if (isTransientStatus || isTransientCode || isTransientMsg) {
        if (currentAttempt < retryAttempts) {
          const delay = 1000 * Math.pow(2, currentAttempt);
          log.debug(
            `[${operationId}] Transient error (${code || msg}). Retrying in ${delay}ms (attempt ${currentAttempt}/${retryAttempts})`
          );
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
      }

      // Handle specific error cases
      if (error?.message === ERROR_CODES.INSUFFICIENT_CREDITS) {
        // Preserve the specific error so the renderer can show a credit-ran-out modal,
        // while the main handler still treats it as a cancellation for UX.
        throw new Error(ERROR_CODES.INSUFFICIENT_CREDITS);
      }
      if (Object.values(ERROR_CODES).includes(error?.message)) {
        // Preserve provider-specific error codes (e.g., BYO quota/auth/rate errors)
        // so the renderer can show exact recovery guidance.
        throw new Error(error.message);
      }

      if (isTranslationAdmissionLimitError(error)) {
        // Keep the admission marker (and any server retryAfterSec) intact —
        // the generic wrap below would strip both, and the retry pool needs
        // them to defer/retry on the server's cadence instead of falling
        // back to source text.
        throw toAdmissionMarkerError(error);
      }

      throw new Error(
        `${providerName} API call failed: ${error?.message || String(error)}`
      );
    }
  }

  throw new Error(
    `${providerName} API call failed after ${retryAttempts} attempts.`
  );
}

function extractToolCallsFromCompletion(completion: any): ChatToolCall[] {
  const rawCalls =
    completion?.choices?.[0]?.message?.tool_calls ?? completion?.toolCalls;
  if (!Array.isArray(rawCalls)) return [];

  const toolCalls: ChatToolCall[] = [];
  for (const call of rawCalls) {
    const name = String(call?.function?.name || call?.name || '').trim();
    if (!name) continue;
    const rawArguments =
      call?.function?.arguments ?? call?.arguments ?? call?.input ?? '{}';
    toolCalls.push({
      id: String(call?.id || `tool-call-${toolCalls.length + 1}`),
      type: 'function',
      function: {
        name,
        arguments:
          typeof rawArguments === 'string'
            ? rawArguments
            : JSON.stringify(rawArguments ?? {}),
      },
    });
  }
  return toolCalls;
}

export type AIToolTurnResult = {
  content: string;
  toolCalls: ChatToolCall[];
  resolvedModel?: string;
};

/**
 * One model turn in a tool-calling conversation. Unlike callAIModel this
 * does not treat an empty text body as a failure — a turn that is only
 * tool calls is a valid outcome.
 */
export async function callAIModelWithTools({
  messages,
  tools,
  toolChoice,
  model = AI_MODELS.GPT,
  reasoning,
  translationPhase,
  modelFamilyHintSource = 'preference',
  signal,
  operationId,
  retryAttempts = 2,
}: {
  messages: any[];
  tools: ChatToolDefinition[];
  toolChoice?: ChatToolChoice;
  model?: string;
  reasoning?: { effort?: 'low' | 'medium' | 'high' };
  translationPhase?: 'draft' | 'review';
  modelFamilyHintSource?: TranslationModelFamilyHintSource;
  signal?: AbortSignal;
  operationId: string;
  retryAttempts?: number;
}): Promise<AIToolTurnResult> {
  const requestIdempotencyKey = buildTranslationIdempotencyKey({
    operationId,
    model,
    reasoning,
    translationPhase,
    modelFamilyHintSource,
    messages: [{ tools, toolChoice }, ...messages],
  });

  let lastError: unknown;
  for (let attempt = 1; attempt <= retryAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Operation cancelled', 'AbortError');
    }

    try {
      const completion = await translateAi({
        messages,
        model,
        reasoning,
        translationPhase,
        modelFamilyHintSource,
        tools,
        toolChoice,
        idempotencyKey: requestIdempotencyKey,
        signal,
      });

      const resolvedModel =
        typeof completion?.model === 'string' && completion.model.trim()
          ? normalizeAiModelId(completion.model)
          : undefined;
      const toolCalls = extractToolCallsFromCompletion(completion);
      const content = extractContentFromCompletion(completion) || '';

      if (!content.trim() && toolCalls.length === 0) {
        throw new Error('Model returned neither text nor tool calls.');
      }

      return { content, toolCalls, resolvedModel };
    } catch (error: any) {
      if (signal?.aborted || error?.name === 'AbortError') {
        throw new DOMException('Operation cancelled', 'AbortError');
      }
      if (error?.message === ERROR_CODES.INSUFFICIENT_CREDITS) {
        throw new Error(ERROR_CODES.INSUFFICIENT_CREDITS);
      }
      if (Object.values(ERROR_CODES).includes(error?.message)) {
        throw new Error(error.message);
      }
      lastError = error;
      if (attempt < retryAttempts) {
        const delay = 1000 * Math.pow(2, attempt);
        log.debug(
          `[${operationId}] Tool turn failed (${error?.message || error}). Retrying in ${delay}ms (attempt ${attempt}/${retryAttempts})`
        );
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  throw new Error(
    `AI tool turn failed after ${retryAttempts} attempts: ${
      (lastError as Error)?.message || String(lastError)
    }`
  );
}

// Utility function for file operations (still needed by some legacy code)
export function createFileFromPath(filePath: string) {
  try {
    return fs.createReadStream(filePath);
  } catch (e) {
    throw new SubtitleProcessingError(`File stream error: ${e}`);
  }
}
