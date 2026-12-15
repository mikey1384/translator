// Never put the provider's explanation (which may quote the source) in logs or IPC.
export class TranslationRefusalError extends Error {
  constructor() {
    super('__i18n__:errors.translationRefused');
    this.name = 'TranslationRefusalError';
  }
}

export function checkTranslationCompletion(response: any): void {
  const choice = response?.choices?.[0];
  const refused = (parts: unknown) =>
    Array.isArray(parts) && parts.some(part => part?.type === 'refusal');
  if (
    choice?.message?.refusal ||
    refused(choice?.message?.content) ||
    choice?.finish_reason === 'content_filter' ||
    choice?.finish_reason === 'refusal' ||
    response?.stop_reason === 'refusal' ||
    response?.incomplete_details?.reason === 'content_filter' ||
    (Array.isArray(response?.output) &&
      response.output.some((item: any) => refused(item?.content)))
  )
    throw new TranslationRefusalError();
}

export function checkTranslationText(text: string): void {
  // Match only the opening, never refusal language inside numbered dialogue.
  const intro = text.trimStart().slice(0, 300).replace(/[’‘]/g, "'");
  if (
    /^(?:(?:i'm sorry|sorry|i apologize)[,.!\s]+(?:but\s+)?)?i(?:'m not going to| am not going to| cannot| can't| won't|'m unable to| am unable to)\s+(?:output|translate|provide|comply|fulfill|assist|help|reproduce|render|process|complete|perform|review)\b/i.test(
      intro
    )
  )
    throw new TranslationRefusalError();
}
