// cookie-signature ships no types and there is no @types package installed.
// Used by server/auth.ts (phone session header) and server/authSession.ts
// (telling an unreadable cookie from a missing session).
declare module "cookie-signature" {
  export function sign(value: string, secret: string): string;
  export function unsign(value: string, secret: string): string | false;
}
