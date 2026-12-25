export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'data' in error) {
    const data = error.data as {message?: string; code?: string};
    return data?.message ?? data?.code ?? 'Request failed';
  }
  return 'Request failed';
}
