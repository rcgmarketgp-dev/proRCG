import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { GoogleUserInfo } from '../types';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
WORKSPACE_SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({ prompt: 'select_account' });

let isSigningIn = false;
// Strictly in-memory token cache — never stored in localStorage/sessionStorage
let cachedAccessToken: string | null = null;

export class AuthExpiredError extends Error {
  constructor(message = 'Google access token expired or missing') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

export function mapFirebaseUser(user: User): GoogleUserInfo {
  return {
    uid: user.uid,
    displayName: user.displayName || user.email || 'Google User',
    email: user.email || '',
    photoURL: user.photoURL || undefined,
  };
}

export function initAuth(
  onAuthSuccess?: (user: GoogleUserInfo, token: string) => void,
  onAuthNeeded?: (user: GoogleUserInfo | null) => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      const mapped = mapFirebaseUser(user);
      if (cachedAccessToken) {
        onAuthSuccess?.(mapped, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthNeeded?.(mapped);
      }
    } else {
      cachedAccessToken = null;
      onAuthNeeded?.(null);
    }
  });
}

export async function googleSignIn(): Promise<{ user: GoogleUserInfo; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Workspace access token.');
    }
    cachedAccessToken = credential.accessToken;
    return {
      user: mapFirebaseUser(result.user),
      accessToken: cachedAccessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function invalidateAccessToken(): void {
  cachedAccessToken = null;
}

export async function logout(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export async function googleApiFetch(
  url: string,
  token: string,
  init: RequestInit = {},
  retries = 2
): Promise<Response> {
  if (!token) {
    throw new AuthExpiredError();
  }

  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(url, { ...init, headers });

  if (response.status === 401) {
    invalidateAccessToken();
    throw new AuthExpiredError('Google session expired. Please sign in again.');
  }

  if ((response.status === 429 || response.status === 503) && retries > 0) {
    const delayMs = 900 * (3 - retries);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return googleApiFetch(url, token, init, retries - 1);
  }

  if (!response.ok) {
    const errPayload = await response.json().catch(() => null);
    const errMsg = errPayload?.error?.message || `Google API error (${response.status})`;
    throw new Error(errMsg);
  }

  return response;
}
