import { ADMIN_EMAIL, syncUserProfileDocuments } from '../firebase';
import {
  initGoogleAuthService,
  signOutGoogleUser,
  triggerGoogleSignInPrompt,
  type GoogleAuthUser,
} from '../googleAuth';

class AuthStore {
  user = $state<GoogleAuthUser | null>(null);
  authReady = $state(false);
  isAdmin = $state(false);
  signingIn = $state(false);
  authError = $state<string | null>(null);

  constructor() {
    if (typeof window !== 'undefined') {
      initGoogleAuthService(async (nextUser) => {
        this.user = nextUser;
        if (nextUser) {
          this.isAdmin = nextUser.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
          try {
            await syncUserProfileDocuments({
              uid: nextUser.uid,
              displayName: nextUser.displayName,
              email: nextUser.email,
              photoURL: nextUser.photoURL,
              emailVerified: true,
              isAnonymous: false,
            } as unknown as import('firebase/auth').User);
          } catch {
            // Ignore offline errors
          }
        } else {
          this.isAdmin = false;
        }
        this.authReady = true;
      });

      // Fallback authReady if Google script takes time or client ID is missing
      setTimeout(() => {
        if (!this.authReady) {
          this.authReady = true;
        }
      }, 1500);
    }
  }

  async signIn() {
    if (this.signingIn) return;
    this.signingIn = true;
    this.authError = null;
    try {
      triggerGoogleSignInPrompt();
    } catch (err) {
      this.authError = err instanceof Error ? err.message : 'Unable to complete Google sign-in';
    } finally {
      this.signingIn = false;
    }
  }

  async signOut() {
    this.authError = null;
    signOutGoogleUser();
    this.user = null;
    this.isAdmin = false;
  }
}

export const authStore = new AuthStore();
