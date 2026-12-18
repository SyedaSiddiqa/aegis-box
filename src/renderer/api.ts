/** Thin wrapper over the preload bridge. Converts failed responses into ApiError. */
export class ApiError extends Error {
  code: string;
  retrySeconds?: number;
  constructor(message: string, code: string, retrySeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.retrySeconds = retrySeconds;
  }
}

export async function call<T = any>(channel: string, payload: Record<string, unknown> = {}): Promise<T> {
  const res = await window.aegis.invoke(channel, payload);
  if (res.ok) return res.data as T;
  throw new ApiError(res.error.message, res.error.code, res.error.retrySeconds);
}
