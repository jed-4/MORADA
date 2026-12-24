import bcrypt from 'bcrypt';
import session from 'express-session';
import type { Express, RequestHandler, Request, Response, NextFunction } from 'express';
import connectPg from 'connect-pg-simple';
import { storage } from './storage';
import { PasswordUtils } from './utils/auth';
import { noGoogleAccountMessage } from './userEmail';
import { OAuth2Client } from 'google-auth-library';
import * as signature from 'cookie-signature';
import { registerAppleAuthRoutes } from './appleAuth';
import { isAllowedMobileRedirect, mobileRedirectWith } from './mobileRedirect';
import { registerAccountDeletionRoutes } from './accountDeletion';
import { impersonationExpiry, impersonationReadOnlyGuard } from './impersonation';
import { guardSessionIdentity } from './sessionIdentityGuard';
import { installSessionPrefetch, attachPrefetchedAuth, refreshSessionWhenDue, sessionUser } from './sessionPrefetch';
import * as Sentry from '@sentry/node';
import { createIsAuthenticated, logSignedOut, type SignedOutEvent } from './authSession';

const SALT_ROUNDS = 12;

// Bump when the Terms of Service / Privacy Policy materially change so
// users.terms_version records which version each account accepted.
const TERMS_VERSION = '2026-07-27';

function generateOAuthState(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
}

export const sessionMiddleware = (() => {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) {
    throw new Error('SESSION_SECRET environment variable is required for secure session management');
  }
  
  const sessionTtl = 7 * 24 * 60 * 60 * 1000; // 1 week
  const pgStore = connectPg(session);
  const sessionStore = new pgStore({
    conString: process.env.DATABASE_URL,
    createTableIfMissing: false,
    ttl: sessionTtl,
    tableName: 'sessions',
    // Round 9b: no expiry write on every request (see refreshSessionWhenDue).
    disableTouch: true,
  });
  // "View as client" changes who a session is; a request already in flight
  // must not write the old identity back (see sessionIdentityGuard.ts).
  guardSessionIdentity(sessionStore);
  // Round 9b: the session, its user and the company plan in one read.
  installSessionPrefetch(sessionStore);

  return session({
    secret: sessionSecret,
    store: sessionStore,
    // Round 9b: a request that doesn't change the session doesn't write it.
    // The expiry still slides: refreshSessionWhenDue re-saves a signed-in
    // session (and re-sends its cookie) at most once every 5 minutes.
    resave: false,
    saveUninitialized: true,
    rolling: false,
    cookie: {
      httpOnly: true,
      // On Replit (always HTTPS via proxy) and in production, SameSite=None +
      // Secure allows the session cookie in cross-origin iframes (e.g. the
      // canvas preview) without third-party-cookie blocking. Local dev runs
      // over plain HTTP, where browsers discard Secure cookies, so fall back
      // to SameSite=Lax without Secure.
      ...(process.env.REPL_ID || process.env.NODE_ENV === 'production'
        ? { secure: true, sameSite: 'none' as const }
        : { secure: false, sameSite: 'lax' as const }),
      maxAge: sessionTtl,
    },
  });
})();

export const mobileSessionMiddleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const mobileSessionId = req.headers['x-session-id'] as string;
  if (mobileSessionId && req.headers['x-client'] === 'mobile') {
    if (!/^[a-zA-Z0-9_-]{20,}$/.test(mobileSessionId)) {
      return next();
    }
    const sessionSecret = process.env.SESSION_SECRET;
    if (sessionSecret) {
      const signed = 's:' + signature.sign(mobileSessionId, sessionSecret);
      const encoded = encodeURIComponent(signed);
      req.headers.cookie = `connect.sid=${encoded}`;
    }
  }
  next();
};

export async function setupAuth(app: Express) {
  app.set('trust proxy', 1);
  app.use(mobileSessionMiddleware);
  app.use(sessionMiddleware);
  app.use(attachPrefetchedAuth);
  app.use(refreshSessionWhenDue);
  // "View as client" is read-only: refuse every write while a staff admin is
  // viewing as a client. Here, directly after the session, so it runs ahead
  // of every route — the login routes below included. The 30-minute timeout
  // runs first, so an expired view is ended before anything is decided.
  app.use(impersonationExpiry);
  app.use(impersonationReadOnlyGuard);

  const googleClientId = process.env.GOOGLE_OAUTH_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
  const googleClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
  
  console.log('[Auth] Custom authentication initialized');
  console.log('[Auth] Google OAuth:', googleClientId ? 'configured' : 'not configured');

  // Email/password registration
  app.post('/api/auth/register', async (req: Request, res: Response) => {
    try {
      const { email, password, firstName, lastName, agreeToTerms } = req.body;

      if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required' });
      }

      if (agreeToTerms !== true) {
        return res.status(400).json({ message: 'You must agree to the Terms of Service and Privacy Policy to create an account' });
      }

      const passwordValidation = PasswordUtils.validatePasswordStrength(password);
      if (!passwordValidation.isValid) {
        return res.status(400).json({ message: passwordValidation.errors.join('. ') });
      }

      // Check if user already exists
      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        return res.status(400).json({ message: 'An account with this email already exists' });
      }

      // Hash password and create user
      const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
      const user = await storage.createUser({
        email,
        passwordHash,
        firstName: firstName || null,
        lastName: lastName || null,
        termsAcceptedAt: new Date(),
        termsVersion: TERMS_VERSION,
      });

      // Set session
      (req.session as any).userId = user.id;
      (req.session as any).companyId = user.companyId;
      (req.session as any).roleId = user.roleId;

      req.session.save((err) => {
        if (err) {
          console.error('[Auth] Session save error:', err);
          return res.status(500).json({ message: 'Failed to create session' });
        }
        console.log(`✅ [Auth] User registered: ${user.email}`);
        res.json({ user: sanitizeUser(user) });
      });
    } catch (error) {
      console.error('[Auth] Registration error:', error);
      res.status(500).json({ message: 'Registration failed' });
    }
  });

  // Email/password login
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required' });
      }

      // Find user by email
      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(401).json({ message: 'Invalid email or password' });
      }

      // Check password
      if (!user.passwordHash) {
        return res.status(401).json({ 
          message: 'This account uses Google login. Please sign in with Google.' 
        });
      }

      const isValidPassword = await bcrypt.compare(password, user.passwordHash);
      if (!isValidPassword) {
        return res.status(401).json({ message: 'Invalid email or password' });
      }

      // Deactivated (revoked) accounts must not be able to start a session.
      // Checked after the password so this response doesn't leak whether the
      // password was correct.
      if (!user.isActive) {
        return res.status(401).json({ message: 'This account has been disabled. Please contact your builder or administrator.' });
      }

      // Update last login
      await storage.updateUserLastLogin(user.id);

      // Set session
      (req.session as any).userId = user.id;
      (req.session as any).companyId = user.companyId;
      (req.session as any).roleId = user.roleId;

      req.session.save((err) => {
        if (err) {
          console.error('[Auth] Session save error:', err);
          return res.status(500).json({ message: 'Failed to create session' });
        }
        console.log(`✅ [Auth] User logged in: ${user.email}`);
        const isMobile = req.headers['x-client'] === 'mobile';
        res.json({ 
          user: sanitizeUser(user),
          ...(isMobile && { sessionId: req.sessionID }),
        });
      });
    } catch (error) {
      console.error('[Auth] Login error:', error);
      res.status(500).json({ message: 'Login failed' });
    }
  });

  // Google OAuth - initiate flow
  app.get('/api/auth/google', (req: Request, res: Response) => {
    if (!googleClientId || !googleClientSecret) {
      return res.status(500).json({ message: 'Google OAuth not configured' });
    }

    const isMobileFlow = req.query.mobile === 'true';
    const mobileRedirectUri = req.query.redirect_uri;
    if (isMobileFlow && mobileRedirectUri !== undefined && !isAllowedMobileRedirect(mobileRedirectUri)) {
      console.warn('[Auth] Mobile sign-in refused: redirect_uri is not the app');
      return res.status(400).json({ message: 'Invalid redirect address' });
    }

    // Use https in production (behind proxy) or respect x-forwarded-proto header
    const protocol = req.get('x-forwarded-proto') || req.protocol;
    const redirectUri = `${protocol}://${req.get('host')}/api/auth/google/callback`;
    console.log('[Auth] Google OAuth redirect URI:', redirectUri);
    const oauth2Client = new OAuth2Client(googleClientId, googleClientSecret, redirectUri);

    // Generate and store CSRF state token
    const state = generateOAuthState();
    (req.session as any).oauthState = state;

    // Terms consent, captured on the signup form BEFORE we hand off to Google.
    // Recorded server-side (not trusted back from the client on return) and
    // pinned to the version the user actually saw. The callback refuses to
    // CREATE a new account without it — see the terms_required branch there.
    if (req.query.terms === 'accepted') {
      (req.session as any).oauthTermsAccepted = true;
      (req.session as any).oauthTermsVersion = TERMS_VERSION;
    } else {
      delete (req.session as any).oauthTermsAccepted;
      delete (req.session as any).oauthTermsVersion;
    }

    // Store redirect path in session
    const redirectTo = req.query.redirect as string;
    if (redirectTo && redirectTo.startsWith('/') && !redirectTo.startsWith('//')) {
      (req.session as any).authRedirect = redirectTo;
    }

    // Start clean: an earlier attempt that was abandoned leaves these behind.
    delete (req.session as any).mobileOAuth;
    delete (req.session as any).mobileRedirectUri;
    if (isMobileFlow) {
      (req.session as any).mobileOAuth = true;
      if (mobileRedirectUri) {
        (req.session as any).mobileRedirectUri = mobileRedirectUri;
      }
    }

    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: ['openid', 'email', 'profile'],
      // Always show the account picker: a phone signed in to one Google
      // account would otherwise reuse it without asking.
      prompt: 'select_account consent',
      state,
    });

    req.session.save((err) => {
      if (err) {
        console.error('[Auth] Session save error:', err);
      }
      res.redirect(authUrl);
    });
  });

  // Google OAuth callback
  app.get('/api/auth/google/callback', async (req: Request, res: Response) => {
    try {
      const { code, error, state } = req.query;
      const isMobileOAuth = (req.session as any).mobileOAuth;
      const mobileRedirectUri = (req.session as any).mobileRedirectUri;

      const getMobileRedirect = (params: string) => mobileRedirectWith(mobileRedirectUri, params);

      const errorRedirect = (errCode: string) => {
        if (isMobileOAuth) {
          delete (req.session as any).mobileOAuth;
          delete (req.session as any).mobileRedirectUri;
          return res.redirect(getMobileRedirect(`error=${encodeURIComponent(errCode)}`));
        }
        return res.redirect(`/auth?error=${errCode}`);
      };

      if (error) {
        console.error('[Auth] Google OAuth error:', error);
        return errorRedirect('google_auth_failed');
      }

      // Verify CSRF state token
      const storedState = (req.session as any).oauthState;
      if (!state || !storedState || state !== storedState) {
        console.error('[Auth] OAuth state mismatch - possible CSRF attack');
        return errorRedirect('invalid_state');
      }
      // Clear the state after verification
      delete (req.session as any).oauthState;

      if (!code || typeof code !== 'string') {
        return errorRedirect('no_code');
      }

      if (!googleClientId || !googleClientSecret) {
        return errorRedirect('not_configured');
      }

      // Use https in production (behind proxy) or respect x-forwarded-proto header
      const protocol = req.get('x-forwarded-proto') || req.protocol;
      const redirectUri = `${protocol}://${req.get('host')}/api/auth/google/callback`;
      const oauth2Client = new OAuth2Client(googleClientId, googleClientSecret, redirectUri);

      // Exchange code for tokens
      const { tokens } = await oauth2Client.getToken(code);
      oauth2Client.setCredentials(tokens);

      // Get user info
      const ticket = await oauth2Client.verifyIdToken({
        idToken: tokens.id_token!,
        audience: googleClientId,
      });

      const payload = ticket.getPayload();
      if (!payload) {
        return errorRedirect('invalid_token');
      }

      const googleId = payload.sub;
      const email = payload.email;
      const firstName = payload.given_name || payload.name?.split(' ')[0];
      const lastName = payload.family_name || payload.name?.split(' ').slice(1).join(' ');
      const profileImageUrl = payload.picture;

      console.log('[Auth] Google user info:', { googleId, email, firstName, lastName });

      // Find or create user
      let user = await storage.getUserByGoogleId(googleId);

      // Only an address Google has verified may claim an existing account.
      if (!user && email && payload.email_verified) {
        // Check if user exists by email (link Google to existing account)
        user = await storage.getUserByEmail(email);
        if (user) {
          // Link Google account to existing user
          await storage.linkGoogleAccount(user.id, googleId);
          console.log(`[Auth] Linked Google account to existing user: ${email}`);
        }
      }

      const termsAccepted = (req.session as any).oauthTermsAccepted === true;
      const termsVersion = (req.session as any).oauthTermsVersion || TERMS_VERSION;
      // Consent is single-use: never let a stale flag authorise a later signup.
      delete (req.session as any).oauthTermsAccepted;
      delete (req.session as any).oauthTermsVersion;

      if (!user) {
        // Creating an account, not signing in — this needs consent. Reaching
        // here without it means Google was clicked from the login side (no
        // checkbox), so refuse rather than stamp a consent never given.
        if (!termsAccepted) {
          console.warn(`[Auth] Google signup refused — terms not accepted: ${email}`);
          // The phone can't take consent and shows the error as is, so send it
          // a sentence. The web page has its own wording for the code.
          return errorRedirect(isMobileOAuth ? noGoogleAccountMessage(email) : 'terms_required');
        }
        user = await storage.createUser({
          email: email || null,
          googleId,
          firstName: firstName || null,
          lastName: lastName || null,
          profileImageUrl: profileImageUrl || null,
          termsAcceptedAt: new Date(),
          termsVersion,
        });
        console.log(`[Auth] Created new Google user: ${email}`);
      } else {
        // Update profile image if changed
        if (profileImageUrl && profileImageUrl !== user.profileImageUrl) {
          await storage.updateUser(user.id, { profileImageUrl });
        }
      }

      // Update last login
      await storage.updateUserLastLogin(user.id);

      // Set session
      (req.session as any).userId = user.id;
      (req.session as any).companyId = user.companyId;
      (req.session as any).roleId = user.roleId;

      delete (req.session as any).mobileOAuth;
      delete (req.session as any).mobileRedirectUri;
      const redirectPath = (req.session as any).authRedirect || '/';
      delete (req.session as any).authRedirect;

      req.session.save((err) => {
        if (err) {
          console.error('[Auth] Session save error:', err);
          if (isMobileOAuth) {
            return res.redirect(getMobileRedirect('error=session_failed'));
          }
          return res.redirect('/auth?error=session_failed');
        }
        console.log(`[Auth] Google login successful: ${user!.email}`);

        if (isMobileOAuth) {
          return res.redirect(getMobileRedirect(`sessionId=${req.sessionID}`));
        }
        res.redirect(redirectPath);
      });
    } catch (error) {
      console.error('[Auth] Google callback error:', error);
      // On a phone, go back to the app rather than strand them on the web login.
      const { mobileOAuth, mobileRedirectUri } = req.session as any;
      if (mobileOAuth) {
        delete (req.session as any).mobileOAuth;
        delete (req.session as any).mobileRedirectUri;
        return res.redirect(mobileRedirectWith(mobileRedirectUri, 'error=callback_failed'));
      }
      res.redirect('/auth?error=callback_failed');
    }
  });

  app.post('/api/auth/google/mobile', async (req: Request, res: Response) => {
    try {
      const { idToken } = req.body;
      if (!idToken) {
        return res.status(400).json({ message: 'ID token is required' });
      }

      if (!googleClientId) {
        return res.status(500).json({ message: 'Google OAuth not configured' });
      }

      const oauth2Client = new OAuth2Client(googleClientId);
      const ticket = await oauth2Client.verifyIdToken({
        idToken,
        audience: googleClientId,
      });

      const payload = ticket.getPayload();
      if (!payload) {
        return res.status(401).json({ message: 'Invalid token' });
      }

      const googleId = payload.sub;
      const email = payload.email;
      const firstName = payload.given_name || payload.name?.split(' ')[0];
      const lastName = payload.family_name || payload.name?.split(' ').slice(1).join(' ');
      const profileImageUrl = payload.picture;

      let user = await storage.getUserByGoogleId(googleId);

      // Only an address Google has verified may claim an existing account.
      if (!user && email && payload.email_verified) {
        user = await storage.getUserByEmail(email);
        if (user) {
          await storage.linkGoogleAccount(user.id, googleId);
        }
      }

      if (!user) {
        // Same rule as the web callback: creating an account requires consent.
        // Existing users signing in are unaffected. The mobile client must send
        // agreeToTerms:true from its own T&C checkbox.
        if (req.body?.agreeToTerms !== true) {
          console.warn(`[Auth] Mobile Google signup refused — terms not accepted: ${email}`);
          return res.status(403).json({
            message: noGoogleAccountMessage(email),
            code: 'terms_required',
          });
        }
        user = await storage.createUser({
          email: email || null,
          googleId,
          firstName: firstName || null,
          lastName: lastName || null,
          profileImageUrl: profileImageUrl || null,
          termsAcceptedAt: new Date(),
          termsVersion: TERMS_VERSION,
        });
      } else {
        if (profileImageUrl && profileImageUrl !== user.profileImageUrl) {
          await storage.updateUser(user.id, { profileImageUrl });
        }
      }

      if (payload.email_verified === false) {
        return res.status(401).json({ message: 'Email not verified with Google' });
      }

      await storage.updateUserLastLogin(user.id);

      (req.session as any).userId = user.id;
      (req.session as any).companyId = user.companyId;
      (req.session as any).roleId = user.roleId;

      req.session.save((err) => {
        if (err) {
          console.error('[Auth] Mobile Google session save error:', err);
          return res.status(500).json({ message: 'Session failed' });
        }
        console.log(`[Auth] Mobile Google login successful: ${user!.email}`);
        res.json({
          user: {
            id: user!.id,
            email: user!.email,
            firstName: user!.firstName,
            lastName: user!.lastName,
            companyId: user!.companyId,
          },
          sessionId: req.sessionID,
        });
      });
    } catch (error) {
      console.error('[Auth] Mobile Google auth error:', error);
      res.status(401).json({ message: 'Google authentication failed' });
    }
  });

  // Registered here, ahead of the client/plan/company gates in routes.ts: a
  // signed-out phone has to reach Apple sign-in, and a client or a lapsed
  // plan must still be able to delete their own account.
  registerAppleAuthRoutes(app);
  registerAccountDeletionRoutes(app);

  // GET logout for convenience
  app.get('/api/logout', (req: Request, res: Response) => {
    req.session.destroy((err) => {
      if (err) {
        console.error('[Auth] Logout error:', err);
      }
      res.clearCookie('connect.sid');
      res.redirect('/auth');
    });
  });
}

// Middleware to check authentication. 401 only when there is genuinely no
// signed-in user; a database error while looking them up answers 503 so the
// clients retry instead of sending the user to the login page. See
// server/authSession.ts.
//
// Every 401 is logged with its reason (see SignedOutReason), and all but
// "no cookie at all" go to Sentry as one issue per reason, so a reported
// sign-out can be traced to its cause. No-op in Sentry when SENTRY_DSN is unset.
function reportSignedOut(event: SignedOutEvent): void {
  logSignedOut(event);
  if (event.reason === 'no_cookie') return;
  Sentry.captureMessage(`Signed out: ${event.reason}`, {
    // A browser sitting on the login page is "session_has_no_user" every time
    // it loads; that is info, the rest point at a session that was lost.
    level: event.reason === 'session_has_no_user' ? 'info' : 'warning',
    fingerprint: ['signed-out', event.reason],
    tags: {
      signed_out_reason: event.reason,
      signed_out_client: event.client,
      signed_out_path: event.path,
      signed_out_page: event.page ?? 'none',
    },
    ...(event.userId ? { user: { id: event.userId } } : {}),
  });
}

export const isAuthenticated: RequestHandler = createIsAuthenticated((id, req) => sessionUser(req, id, (uid) => storage.getUser(uid)), {
  sessionSecret: process.env.SESSION_SECRET,
  onSignedOut: reportSignedOut,
});

// Helper to sanitize user for response (remove sensitive fields)
function sanitizeUser(user: any) {
  const { passwordHash, ...safeUser } = user;
  return safeUser;
}

// Export session compatibility middleware for Socket.io
export const ensureLegacySessionFields: RequestHandler = (req, res, next) => {
  const userId = (req.session as any).userId;
  if (userId) {
    (req as any).userId = userId;
    (req as any).companyId = (req.session as any).companyId;
    (req as any).roleId = (req.session as any).roleId;
  }
  next();
};
