/**
 * Generates a P-256 keypair for web push VAPID auth (RFC 8292, spec §14.6).
 * Paste the output into .dev.vars for local dev, or `wrangler secret put`
 * for production.
 *
 *   bun run vapid:keys
 */

// Top-level await needs this file to be a module, and it imports nothing.
export {};

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const keyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
  "deriveBits",
]);

// The raw export of the public key is exactly the uncompressed point
// (0x04 || x || y) the spec wants for VAPID_PUBLIC_KEY.
const publicKeyBytes = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));

// A JWK's "d" member is already base64url per RFC 7518, i.e. exactly the
// form VAPID_PRIVATE_KEY wants: no re-encoding needed.
const jwk = (await crypto.subtle.exportKey("jwk", keyPair.privateKey)) as JsonWebKey;

console.log(`VAPID_PUBLIC_KEY=${base64url(publicKeyBytes)}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
console.log("VAPID_SUBJECT=mailto:you@example.com");
