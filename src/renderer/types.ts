export type View = 'dashboard' | 'passwords' | 'files' | 'generator' | 'activity' | 'backup' | 'settings';
export type Tone = 'success' | 'error' | 'info';

export interface Session {
  unlocked: boolean;
  username: string | null;
  fullName: string | null;
}

export interface Entry {
  id: string;
  siteName: string;
  url: string;
  login: string;
  notes: string;
  category: string;
  createdAt: string;
  updatedAt: string;
  strength: Strength;
}

export interface EntryInput {
  siteName: string;
  url: string;
  login: string;
  password: string;
  notes: string;
  category: string;
}

export interface FileMeta {
  id: string;
  name: string;
  mime: string;
  size: number;
  uploadedAt: string;
}

export interface ActivityItem {
  id: string;
  type: string;
  description: string;
  username: string | null;
  success: boolean;
  detail: string | null;
  date: string;
  time: string;
  timestamp: string;
}

export interface Settings {
  autoLockMinutes: number;
  defaultBackupDir: string | null;
  lastBackupAt: Record<string, string>;
}

export interface Summary {
  username: string;
  fullName: string;
  createdAt: string;
  passwordCount: number;
  fileCount: number;
  recentActivity: ActivityItem[];
  lastBackupAt: string | null;
  security: { recoveryKeyEnabled: boolean; pbkdf2Iterations: number; autoLockMinutes: number };
}

export interface Strength {
  score: number;
  label: string;
  entropyBits: number;
}

export const ACTIVITY_LABELS: Record<string, string> = {
  REGISTERED: 'Account registered',
  LOGIN_SUCCESS: 'Successful login',
  LOGIN_FAILED: 'Failed login attempt',
  ACCOUNT_LOCKED: 'Account temporarily locked',
  LOGOUT: 'Logout',
  VAULT_LOCKED: 'Vault locked',
  VAULT_UNLOCKED: 'Vault unlocked',
  PASSWORD_ADDED: 'Password entry added',
  PASSWORD_EDITED: 'Password entry edited',
  PASSWORD_DELETED: 'Password entry deleted',
  FILE_UPLOADED: 'File uploaded',
  FILE_DOWNLOADED: 'File downloaded',
  FILE_DELETED: 'File deleted',
  BACKUP_CREATED: 'Backup created',
  BACKUP_RESTORED: 'Backup restored',
  RECOVERY_KEY_USED: 'Recovery key used',
  MASTER_PASSWORD_CHANGED: 'Master password changed',
};

export const ENTRY_CATEGORIES = ['General', 'Work', 'Personal', 'Finance', 'Social', 'Shopping'];
export const PREVIEWABLE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
