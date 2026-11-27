import { ADMIN_EMAIL } from '../communityStore';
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
  authModalOpen = $state(false);

  constructor() {
    if (typeof window !== 'undefined') {
      initGoogleAuthService((nextUser) => {
        this.user = nextUser;
        if (nextUser) {
          this.isAdmin = nextUser.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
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
      }, 1000);
    }
  }

  openAuthModal() {
    this.authError = null;
    this.authModalOpen = true;
  }

  closeAuthModal() {
    this.authModalOpen = false;
  }

  async signIn() {
    if (this.signingIn) return;
    this.signingIn = true;
    this.authError = null;
    try {
      await triggerGoogleSignInPrompt();
      this.authModalOpen = false;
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
