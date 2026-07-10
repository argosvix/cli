/**
 * PKCE + random helpers (RFC 7636 S256). Uses only Node's node:crypto (zero-dep).
 * Matches the same transform as the backend's sha256Base64Url (oauth/common.ts).
 */

import { createHash, randomBytes } from "node:crypto";

export function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

/** URL-safe random string (n bytes → base64url). */
export function randomToken(n = 32): string {
  return base64UrlEncode(randomBytes(n));
}

/** PKCE S256 challenge = base64url(sha256(verifier)). */
export function s256Challenge(verifier: string): string {
  return base64UrlEncode(createHash("sha256").update(verifier).digest());
}

export interface PkcePair {
  verifier: string;
  challenge: string;
  state: string;
}

export function generatePkce(): PkcePair {
  const verifier = randomToken(32);
  return {
    verifier,
    challenge: s256Challenge(verifier),
    state: randomToken(32),
  };
}

/** Loopback callback path — randomized to make guessing hard for other processes on the same machine. */
export function randomCallbackPath(): string {
  return `/cb-${randomToken(8)}`;
}
