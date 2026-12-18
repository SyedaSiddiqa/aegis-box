/**
 * @jest-environment jsdom
 */
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from '../../src/renderer/App';

const usernameInput = () =>
  waitFor(() => {
    const el = document.getElementById('login-username') as HTMLInputElement | null;
    if (!el) throw new Error('username field not rendered yet');
    return el;
  });

type Handler = (payload: any) => any;
let handlers: Record<string, Handler>;
let lockListeners: Array<(info: { reason: string }) => void>;

const ok = (data: unknown) => ({ ok: true, data });
const fail = (code: string, message: string) => ({ ok: false, error: { code, message } });

const summary = {
  username: 'ana', fullName: 'Ana Khan', createdAt: '2026-11-01T10:00:00Z',
  passwordCount: 1, fileCount: 0, recentActivity: [], lastBackupAt: null,
  security: { recoveryKeyEnabled: true, pbkdf2Iterations: 600000, autoLockMinutes: 5 },
};

beforeEach(() => {
  localStorage.clear();
  lockListeners = [];
  handlers = {
    'session:status': () => ok({ unlocked: false, username: null, fullName: null, autoLockMinutes: 5 }),
    'session:touch': () => ok({ unlocked: true }),
    'dashboard:summary': () => ok(summary),
    'settings:get': () => ok({ autoLockMinutes: 5, defaultBackupDir: null, lastBackupAt: {} }),
    'activity:list': () => ok([]),
    'activity:verify': () => ok({ valid: true, checked: 0, brokenAt: null }),
    'passwords:list': () => ok([
      {
        id: 'a'.repeat(24), siteName: 'GitHub', url: '', login: 'ana', notes: '', category: 'Work',
        createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z',
        strength: { score: 4, label: 'Strong', entropyBits: 120 },
      },
    ]),
    'passwords:reveal': () => ok({ password: 'gh-secret-1' }),
    'auth:login': () => fail('INVALID_CREDENTIALS', 'Incorrect username or master password. 4 attempts remaining before lockout.'),
  };
  (window as any).aegis = {
    invoke: jest.fn(async (channel: string, payload: any) => {
      const h = handlers[channel];
      return h ? h(payload) : fail('INTERNAL', `No handler for ${channel}`);
    }),
    onSessionLocked: (cb: (info: { reason: string }) => void) => {
      lockListeners.push(cb);
      return () => undefined;
    },
  };
});

test('locked vault shows the sign-in screen', async () => {
  render(<App />);
  expect(await screen.findByRole('button', { name: 'Unlock vault' })).toBeInTheDocument();
});

test('a wrong master password shows the lockout counter message', async () => {
  render(<App />);
  fireEvent.change(await usernameInput(), { target: { value: 'ana' } });
  fireEvent.change(document.getElementById('login-password') as HTMLInputElement, { target: { value: 'wrong-password-x' } });
  fireEvent.click(screen.getByRole('button', { name: 'Unlock vault' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('4 attempts remaining');
});

test('successful sign-in opens the dashboard', async () => {
  handlers['auth:login'] = () => ok({ username: 'ana', fullName: 'Ana Khan' });
  render(<App />);
  fireEvent.change(await usernameInput(), { target: { value: 'ana' } });
  fireEvent.change(document.getElementById('login-password') as HTMLInputElement, { target: { value: 'correct-horse-battery-staple' } });
  fireEvent.click(screen.getByRole('button', { name: 'Unlock vault' }));
  expect(await screen.findByText(/Welcome back, Ana/)).toBeInTheDocument();
});

test('passwords are masked in the list and revealed only on request', async () => {
  handlers['session:status'] = () => ok({ unlocked: true, username: 'ana', fullName: 'Ana Khan', autoLockMinutes: 5 });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Password Manager' }));
  expect(await screen.findByText('GitHub')).toBeInTheDocument();
  expect(screen.queryByText('gh-secret-1')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show password for GitHub' }));
  expect(await screen.findByText('gh-secret-1')).toBeInTheDocument();
  expect(window.aegis.invoke).toHaveBeenCalledWith('passwords:reveal', { id: 'a'.repeat(24) });
});

test('an auto-lock event returns the user to the sign-in screen with a notice', async () => {
  handlers['session:status'] = () => ok({ unlocked: true, username: 'ana', fullName: 'Ana Khan', autoLockMinutes: 5 });
  render(<App />);
  expect(await screen.findByText(/Welcome back, Ana/)).toBeInTheDocument();
  act(() => { lockListeners.forEach((cb) => cb({ reason: 'inactivity' })); });
  expect(await screen.findByText('Vault locked after a period of inactivity.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Unlock vault' })).toBeInTheDocument();
});
