export {};

declare global {
  interface Window {
    aegis: {
      invoke(channel: string, payload?: Record<string, unknown>): Promise<
        | { ok: true; data: any }
        | { ok: false; error: { code: string; message: string; retrySeconds?: number } }
      >;
      onSessionLocked(callback: (info: { reason: string }) => void): () => void;
    };
  }
}
