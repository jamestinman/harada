import { Capacitor } from '@capacitor/core';
import { env } from '$env/dynamic/public';

/**
 * Google and Apple sign-in.
 *
 * On the web, Supabase runs the whole OAuth redirect (see authStore.signInWithOAuth).
 * In the iOS and Android apps a redirect would leave the app, so the native SDKs
 * (via @capgo/capacitor-social-login) produce an ID token instead, which we hand to
 * supabase.auth.signInWithIdToken.
 *
 * Both providers use the S0c13ty accounts: the S0c13ty Google Cloud project for the
 * OAuth client IDs and the S0c13ty Ltd Apple team for Sign in with Apple.
 * Setup steps: docs/SUPABASE_SETUP.md, "Google and Apple sign-in".
 */

/** @typedef {'google' | 'apple'} SocialProvider */

function platform() {
	try {
		return Capacitor.getPlatform();
	} catch {
		return 'web';
	}
}

/** True when sign-in should go through the native SDK rather than a web redirect. */
export function usesNativeSocialLogin() {
	const p = platform();
	return p === 'ios' || p === 'android';
}

/**
 * Providers to offer on this platform. Electron is left out: a web redirect would
 * land on the website, not back in the desktop app. Apple is left out on Android,
 * where it would need a separate web flow and Apple does not require it.
 * @returns {SocialProvider[]}
 */
export function availableSocialProviders() {
	const p = platform();
	if (p === 'web' || p === 'ios') return ['apple', 'google'];
	if (p === 'android') return env.PUBLIC_GOOGLE_WEB_CLIENT_ID ? ['google'] : [];
	return [];
}

let initialized = false;

async function loadPlugin() {
	const { SocialLogin } = await import('@capgo/capacitor-social-login');
	if (!initialized) {
		const webClientId = env.PUBLIC_GOOGLE_WEB_CLIENT_ID || undefined;
		const iOSClientId = env.PUBLIC_GOOGLE_IOS_CLIENT_ID || undefined;
		/** @type {any} */
		const options = { apple: {} };
		if (webClientId || iOSClientId) {
			options.google = {
				webClientId,
				iOSClientId,
				iOSServerClientId: webClientId,
				mode: 'online'
			};
		}
		await SocialLogin.initialize(options);
		initialized = true;
	}
	return SocialLogin;
}

/** Random nonce, plus its SHA-256 hex digest. The provider gets the hash; Supabase gets the raw value. */
async function makeNonce() {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	const raw = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
	const hashed = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
	return { raw, hashed };
}

/**
 * Run the native Google or Apple sign-in sheet.
 * @param {SocialProvider} provider
 * @returns {Promise<{ idToken: string, nonce: string, fullName: string } | null>} null if the user cancelled
 */
export async function nativeSocialSignIn(provider) {
	if (provider === 'google' && !env.PUBLIC_GOOGLE_WEB_CLIENT_ID) {
		throw new Error('Google sign-in is not configured (PUBLIC_GOOGLE_WEB_CLIENT_ID is missing).');
	}

	const SocialLogin = await loadPlugin();
	const nonce = await makeNonce();

	/** @type {any} */
	let res;
	try {
		res = await SocialLogin.login(
			provider === 'apple'
				? { provider: 'apple', options: { scopes: ['email', 'name'], nonce: nonce.hashed } }
				: { provider: 'google', options: { scopes: ['email', 'profile'], nonce: nonce.hashed } }
		);
	} catch (err) {
		const msg = String(/** @type {any} */ (err)?.message ?? err).toLowerCase();
		if (msg.includes('cancel')) return null;
		throw err;
	}

	const result = res?.result ?? {};
	const idToken = result.idToken;
	if (!idToken) throw new Error(`No ID token returned from ${provider} sign-in.`);

	// Apple only sends the user's name on the very first sign-in, so capture it now.
	const profile = result.profile ?? {};
	const fullName =
		provider === 'apple'
			? [profile.givenName, profile.familyName].filter(Boolean).join(' ')
			: (profile.name ?? '');

	return { idToken, nonce: nonce.raw, fullName };
}
