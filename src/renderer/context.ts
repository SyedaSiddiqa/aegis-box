import { createContext, useContext } from 'react';
import type { Session, Tone, View } from './types';

export interface AppCtx {
  session: Session;
  view: View;
  navigate: (view: View) => void;
  notify: (message: string, tone?: Tone) => void;
  handleError: (error: unknown) => void;
  lockNow: (message?: string) => Promise<void>;
  logout: () => Promise<void>;
}

export const AppContext = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppContext');
  return ctx;
}
