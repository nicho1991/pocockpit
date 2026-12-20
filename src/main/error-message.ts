export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  const text = typeof error === 'string' ? error : String(error);
  return text.length > 0 ? text : 'unknown error';
}
