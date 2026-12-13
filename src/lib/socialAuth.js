import { Capacitor } from '@capacitor/core';
import { env } from '$env/dynamic/public';

/**
 * Google and Apple sign-in.
 *
 * Every platform signs in with the provider's own UI and ends with an ID token, which
 * authStore hands to supabase.auth.signInWithIdToken. Supabase never runs a redirect,
 * so its project URL never appears on Google's or Apple's screens, and no OAuth client
 * secret is needed (so there is no Apple secret to renew).
 *
 * - iOS / Android: native SDKs via @capgo/capacitor-social-login.
 * - Web: Google Identity Services (Google's own rendered button) and Sign in with Apple JS
 *   (popup). Both need the page's origin registered with the provider.
 *
 * Google's OAuth clients live in the Haradato Google Cloud project; Sign in with Apple
 * uses the S0c13ty Ltd Apple team. Setup steps: docs/SUPABASE_SETUP.md.
 */

/** @typedef {'google' | 'apple'} SocialProvider */
/** @typedef {{ idToken: string, nonce: string, fullName: string }} SocialToken */

const GOOGLE_WEB_CLIENT_ID = () => env.PUBLIC_GOOGLE_WEB_CLIENT_ID || '';
const GOOGLE_IOS_CLIENT_ID = () => env.PUBLIC_GOOGLE_IOS_CLIENT_ID || '';
const APPLE_SERVICES_ID = () => env.PUBLIC_APPLE_SERVICES_ID || '';

function platform() {
	try {
		return Capacitor.getPlatform();
	} catch {
		return 'web';
	}
}

/** True when sign-in goes through the native SDKs rather than browser scripts. */
export function usesNativeSocialLogin() {
	const p = platform();
	return p === 'ios' || p === 'android';
}

/**
 * Providers to offer on this platform. Electron is left out: Google and Apple only
 * accept registered https origins, and the desktop app has none. Apple is left out on
 * Android, where it would need a web flow and Apple does not require it.
 * @returns {SocialProvider[]}
 */
export function availableSocialProviders() {
	if (typeof window === 'undefined') return [];
	const p = platform();
	/** @type {SocialProvider[]} */
	const list = [];
	if (p === 'ios') {
		list.push('apple');
		if (GOOGLE_IOS_CLIENT_ID()) list.push('google');
	} else if (p === 'android') {
		if (GOOGLE_WEB_CLIENT_ID()) list.push('google');
	} else if (p === 'web') {
		// Apple only returns to registered https pages, so it cannot work on http://localhost.
		if (APPLE_SERVICES_ID() && window.location.protocol === 'https:') list.push('apple');
		if (GOOGLE_WEB_CLIENT_ID()) list.push('google');
	}
	return list;
}

/** Random nonce plus its SHA-256 hex digest. The provider gets the hash; Supabase gets the raw value. */
async function makeNonce() {
	const hex = (/** @type {Uint8Array} */ bytes) =>
		Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
	const raw = hex(crypto.getRandomValues(new Uint8Array(32)));
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
	return { raw, hashed: hex(new Uint8Array(digest)) };
}

/** Read the claims of a JWT without verifying it (Supabase does the verifying). */
function jwtClaims(token) {
	try {
		const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
		return JSON.parse(decodeURIComponent(escape(atob(part))));
	} catch {
		return {};
	}
}

function isCancel(err) {
	const msg = String(/** @type {any} */ (err)?.message ?? /** @type {any} */ (err)?.error ?? err).toLowerCase();
	return msg.includes('cancel') || msg.includes('popup_closed');
}

/* ------------------------------------------------------------------ native */

let nativeInitialized = false;

async function nativePlugin() {
	const { SocialLogin } = await import('@capgo/capacitor-social-login');
	if (!nativeInitialized) {
		/** @type {any} */
		const options = { apple: {} };
		if (GOOGLE_WEB_CLIENT_ID() || GOOGLE_IOS_CLIENT_ID()) {
			options.google = {
				webClientId: GOOGLE_WEB_CLIENT_ID() || undefined,
				iOSClientId: GOOGLE_IOS_CLIENT_ID() || undefined,
				iOSServerClientId: GOOGLE_WEB_CLIENT_ID() || undefined,
				mode: 'online'
			};
		}
		await SocialLogin.initialize(options);
		nativeInitialized = true;
	}
	return SocialLogin;
}

/**
 * Native Google or Apple sheet (iOS / Android).
 * @param {SocialProvider} provider
 * @returns {Promise<SocialToken | null>} null if the user cancelled
 */
async function nativeSignIn(provider) {
	const SocialLogin = await nativePlugin();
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
		if (isCancel(err)) return null;
		throw err;
	}

	const result = res?.result ?? {};
	if (!result.idToken) throw new Error(`No ID token returned from ${provider} sign-in.`);

	// Apple only sends the user's name on the very first sign-in, so capture it now.
	const profile = result.profile ?? {};
	const fullName =
		provider === 'apple'
			? [profile.givenName, profile.familyName].filter(Boolean).join(' ')
			: (profile.name ?? '');

	return { idToken: result.idToken, nonce: nonce.raw, fullName };
}

/* --------------------------------------------------------------------- web */

/** @type {Map<string, Promise<void>>} */
const scripts = new Map();

function loadScript(src) {
	if (!scripts.has(src)) {
		scripts.set(
			src,
			new Promise((resolve, reject) => {
				const el = document.createElement('script');
				el.src = src;
				el.async = true;
				el.onload = () => resolve();
				el.onerror = () => {
					scripts.delete(src);
					reject(new Error(`Could not load ${new URL(src).host}. Check your connection.`));
				};
				document.head.appendChild(el);
			})
		);
	}
	return /** @type {Promise<void>} */ (scripts.get(src));
}

/**
 * Render Google's own "Continue with Google" button (Google Identity Services).
 * Google only allows its rendered button to open the sign-in popup, so on the web
 * the modal shows this instead of our own button.
 *
 * @param {HTMLElement} el container to render into
 * @param {{ dark: boolean, onToken: (token: SocialToken) => void, onError: (err: Error) => void }} opts
 */
export async function renderGoogleButton(el, { dark, onToken, onError }) {
	await loadScript('https://accounts.google.com/gsi/client');
	const nonce = await makeNonce();
	const google = /** @type {any} */ (window).google;

	google.accounts.id.initialize({
		client_id: GOOGLE_WEB_CLIENT_ID(),
		nonce: nonce.hashed,
		ux_mode: 'popup',
		auto_select: false,
		cancel_on_tap_outside: true,
		use_fedcm_for_button: true,
		callback: (/** @type {{ credential?: string }} */ response) => {
			const idToken = response?.credential;
			if (!idToken) {
				onError(new Error('Google did not return a sign-in token.'));
				return;
			}
			onToken({ idToken, nonce: nonce.raw, fullName: jwtClaims(idToken).name ?? '' });
		}
	});

	el.replaceChildren();
	google.accounts.id.renderButton(el, {
		type: 'standard',
		theme: dark ? 'filled_black' : 'outline',
		size: 'large',
		text: 'continue_with',
		shape: 'rectangular',
		logo_alignment: 'center',
		width: Math.min(400, Math.max(200, Math.round(el.clientWidth || 400)))
	});
}

/**
 * Sign in with Apple JS in a popup. Apple requires an https return URL registered on
 * the Services ID, so this does not work on http://localhost.
 * @returns {Promise<SocialToken | null>} null if the user cancelled
 */
async function webAppleSignIn() {
	await loadScript(
		'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_GB/appleid.auth.js'
	);
	const nonce = await makeNonce();
	const AppleID = /** @type {any} */ (window).AppleID;

	AppleID.auth.init({
		clientId: APPLE_SERVICES_ID(),
		scope: 'name email',
		redirectURI: `${window.location.origin}/`,
		nonce: nonce.hashed,
		usePopup: true
	});

	/** @type {any} */
	let res;
	try {
		res = await AppleID.auth.signIn();
	} catch (err) {
		if (isCancel(err)) return null;
		throw new Error(/** @type {any} */ (err)?.error ?? 'Apple sign-in failed');
	}

	const idToken = res?.authorization?.id_token;
	if (!idToken) throw new Error('Apple did not return a sign-in token.');
	const name = res?.user?.name ?? {};
	return {
		idToken,
		nonce: nonce.raw,
		fullName: [name.firstName, name.lastName].filter(Boolean).join(' ')
	};
}

/**
 * Run the provider's sign-in UI. Google on the web is not handled here: it goes
 * through renderGoogleButton, because only Google's own button may open its popup.
 * @param {SocialProvider} provider
 * @returns {Promise<SocialToken | null>} null if the user cancelled
 */
export async function socialSignIn(provider) {
	if (usesNativeSocialLogin()) return nativeSignIn(provider);
	if (provider === 'apple') return webAppleSignIn();
	throw new Error('Use the Google button to sign in with Google.');
}
