#!/usr/bin/env node
/**
 * Generate the "Secret Key (for OAuth)" for Supabase's Apple provider.
 *
 * Apple does not issue a fixed client secret. Instead you sign a short JWT with a
 * Sign in with Apple key from the developer account. Apple accepts one that lasts
 * at most six months, so run this again before it expires (web Apple sign-in stops
 * working when it does; native iOS sign-in does not use it).
 *
 * Usage:
 *   node tools/appleClientSecret.mjs [servicesId] [keyFile] [keyId] [teamId]
 *
 * Defaults are the S0c13ty Ltd team, its AppleServerKey and Haradato's web Services ID.
 * The JWT is printed to stdout and the expiry date to stderr, e.g.
 *   node tools/appleClientSecret.mjs | pbcopy
 */
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const [
	servicesId = 'com.haradato.web',
	keyFile = `${homedir()}/keys/AppleSocietyPrivateKey/AuthKey_K55YK778CC.p8`,
	keyId = 'K55YK778CC',
	teamId = 'X9Y64YWU3X'
] = process.argv.slice(2);

const SIX_MONTHS = 180 * 24 * 60 * 60 - 60;
const now = Math.floor(Date.now() / 1000);

const b64url = (value) =>
	Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

const header = b64url({ alg: 'ES256', kid: keyId });
const payload = b64url({
	iss: teamId,
	iat: now,
	exp: now + SIX_MONTHS,
	aud: 'https://appleid.apple.com',
	sub: servicesId
});

const key = createPrivateKey(readFileSync(keyFile));
const signature = sign('sha256', Buffer.from(`${header}.${payload}`), {
	key,
	dsaEncoding: 'ieee-p1363'
}).toString('base64url');

process.stdout.write(`${header}.${payload}.${signature}`);
console.error(
	`\nApple client secret for ${servicesId} expires ${new Date((now + SIX_MONTHS) * 1000).toDateString()}.`
);
