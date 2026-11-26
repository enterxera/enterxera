import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  checkIsAdminUser,
  signInWithGoogle,
  signOutUser,
  syncUserProfileDocuments,
} from '../firebase';

class AuthStore {
  user = $state<User | null>(null);
  authReady = $state(false);
  isAdmin = $state(false);
  signingIn = $state(false);
  authError = $state<string | null>(null);

  constructor() {
    if (typeof window !== 'undefined') {
      onAuthStateChanged(auth, async (nextUser) => {
        this.user = nextUser;
        if (nextUser) {
          this.isAdmin = await checkIsAdminUser(nextUser);
          void syncUserProfileDocuments(nextUser).catch(() => {
            // Logged internally via handleFirestoreError
          });
        } else {
          this.isAdmin = false;
        }
        this.authReady = true;
      });
    }
  }

  async signIn() {
    if (this.signingIn) return;
    this.signingIn = true;
    this.authError = null;
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google sign-in';
      if (!/popup-closed-by-user|cancelled-popup-request/i.test(msg)) {
        this.authError = msg;
      }
    } finally {
      this.signingIn = false;
    }
  }

  async signOut() {
    this.authError = null;
    await signOutUser();
  }
}

export const authStore = new AuthStore();
