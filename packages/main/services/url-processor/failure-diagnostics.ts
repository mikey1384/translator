import type { DownloadFailureDiagnostic } from '@shared-types/app';
import { getUrlDownloadErrorText } from './failure-taxonomy.js';

const MAX_REASON_LINES = 2;
const MAX_LINE_LENGTH = 240;

// yt-dlp's own verdict, or the last line of a Python traceback.
const REASON_LINE_RE =
  /^\s*(?:ERROR:\s*\S|(?:[A-Za-z_]\w*\.)*[A-Za-z_]\w*(?:Error|Exception):\s*\S)/;

/**
 * Removes everything that could identify the video, the account or the
 * computer: links, "[site] <id>:" prefixes, quoted text (titles, names),
 * emails, file paths and long tokens.
 */
export function redactDownloadReason(line: string): string {
  const redacted = line
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
    .replace(/^(\s*ERROR:\s*)?(\[[^\]\s]+\])\s+[^\s:]+:\s/i, '$1$2 <id>: ')
    .replace(/"[^"]*"|“[^”]*”|(?<!\w)'[^']*'(?!\w)/g, '<text>')
    .replace(/\S+@\S+\.\S+/g, '<email>')
    // Paths may contain spaces, so drop the rest of the line.
    .replace(/(?:\b[A-Z]:[\\/]|\\\\|(?<![\w<./])~?\/(?=\S)).*$/i, '<path>')
    .replace(/[\w%+=-]{24,}/g, '<token>')
    .replace(/\s+/g, ' ')
    .trim();
  return redacted.length > MAX_LINE_LENGTH
    ? `${redacted.slice(0, MAX_LINE_LENGTH)}...`
    : redacted;
}

export function describeDownloadFailure(
  error: unknown,
  url: string,
  at = new Date()
): DownloadFailureDiagnostic {
  const value = (error ?? {}) as {
    message?: unknown;
    command?: unknown;
    exitCode?: unknown;
    code?: unknown;
    timedOut?: unknown;
  };

  const lines = getUrlDownloadErrorText(error).split(/\r?\n/);
  const reasons = [
    ...new Set(
      lines.filter(line => REASON_LINE_RE.test(line)).map(redactDownloadReason)
    ),
  ].slice(-MAX_REASON_LINES);

  // Our own errors carry the reason in the message. A process error's message
  // is the full command line, so it is never used.
  if (!reasons.length && value.command === undefined) {
    const own = redactDownloadReason(
      String(value.message ?? (typeof error === 'string' ? error : '')).split(
        /\r?\n/
      )[0]
    );
    if (own) reasons.push(own);
  }

  let site: string | null = null;
  try {
    site = new URL(url).hostname || null;
  } catch {
    // Not a link; leave the site out.
  }

  return {
    at: at.toISOString(),
    site,
    reason: reasons.join(' | ') || null,
    exitCode: typeof value.exitCode === 'number' ? value.exitCode : null,
    systemCode: typeof value.code === 'string' ? value.code : null,
    timedOut: value.timedOut === true,
  };
}

let lastDownloadFailure: DownloadFailureDiagnostic | null = null;

export function recordDownloadFailure(
  error: unknown,
  url: string
): DownloadFailureDiagnostic {
  lastDownloadFailure = describeDownloadFailure(error, url);
  return lastDownloadFailure;
}

/** The latest failed download, for the error report. */
export function getLastDownloadFailure(): DownloadFailureDiagnostic | null {
  return lastDownloadFailure;
}
