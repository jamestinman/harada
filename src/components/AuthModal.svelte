<script>
	import { goto } from '$app/navigation';
	import { authStore } from '$stores/auth.svelte.js';
	import {
		availableSocialProviders,
		renderGoogleButton,
		usesNativeSocialLogin
	} from '$lib/socialAuth.js';

	let { isOpen = $bindable(false), redirectOnSignIn = null } = $props();

	let mode = $state('signin'); // 'signin' | 'signup' | 'reset'
	let email = $state(authStore.lastKnownUser?.email ?? '');
	let password = $state('');
	let confirmPassword = $state('');
	let message = $state('');
	let messageType = $state(''); // 'error' | 'success'

	async function handleSignIn() {
		if (!email || !password) {
			message = 'Please fill in all fields';
			messageType = 'error';
			return;
		}

		const result = await authStore.signIn(email, password);
		if (result.success) {
			isOpen = false;
			resetForm();
			if (redirectOnSignIn) {
				goto(redirectOnSignIn);
			}
		} else {
			message = result.error || 'Sign in failed';
			messageType = 'error';
		}
	}

	async function handleSignUp() {
		if (!email || !password) {
			message = 'Please fill in all fields';
			messageType = 'error';
			return;
		}

		if (password !== confirmPassword) {
			message = 'Passwords do not match';
			messageType = 'error';
			return;
		}

		if (password.length < 6) {
			message = 'Password must be at least 6 characters';
			messageType = 'error';
			return;
		}

		const result = await authStore.signUp(email, password);
		if (result.success) {
			if (result.requiresConfirmation) {
				message = result.message;
				messageType = 'success';
			} else {
				isOpen = false;
				resetForm();
			}
		} else {
			message = result.error || 'Sign up failed';
			messageType = 'error';
		}
	}

	async function handleResetPassword() {
		if (!email) {
			message = 'Please enter your email';
			messageType = 'error';
			return;
		}

		const result = await authStore.resetPassword(email);
		if (result.success) {
			message = result.message;
			messageType = 'success';
		} else {
			message = result.error || 'Password reset failed';
			messageType = 'error';
		}
	}

	const socialProviders = availableSocialProviders();
	// On the web, Google only lets its own rendered button open the sign-in popup.
	const googleButtonOnWeb = !usesNativeSocialLogin();
	let socialBusy = $state(/** @type {string | null} */ (null));
	let googleButtonEl = $state(/** @type {HTMLElement | null} */ (null));

	function finishSocialSignIn(result) {
		if (!result.success) {
			if (!result.cancelled) {
				message = result.error || 'Sign in failed';
				messageType = 'error';
			}
			return;
		}
		isOpen = false;
		resetForm();
		if (redirectOnSignIn) goto(redirectOnSignIn);
	}

	async function handleSocialSignIn(provider, token) {
		if (socialBusy) return;
		socialBusy = provider;
		message = '';
		try {
			finishSocialSignIn(await authStore.signInWithProvider(provider, token));
		} finally {
			socialBusy = null;
		}
	}

	$effect(() => {
		if (!googleButtonEl) return;
		renderGoogleButton(googleButtonEl, {
			dark: document.documentElement.classList.contains('dark'),
			onToken: (token) => handleSocialSignIn('google', token),
			onError: (err) => {
				message = err.message;
				messageType = 'error';
			}
		}).catch((err) => {
			message = err.message;
			messageType = 'error';
		});
	});

	function resetForm() {
		email = authStore.lastKnownUser?.email ?? '';
		password = '';
		confirmPassword = '';
		message = '';
		messageType = '';
	}

	function switchMode(newMode) {
		mode = newMode;
		resetForm();
	}

	function handleBackdropClick(e) {
		if (e.target === e.currentTarget) {
			isOpen = false;
		}
	}

	function handleBackdropKeydown(e) {
		if (e.key === 'Escape') {
			isOpen = false;
		}
	}

	function handleSubmit(e) {
		e.preventDefault();
		if (mode === 'signin') {
			handleSignIn();
		} else if (mode === 'signup') {
			handleSignUp();
		} else if (mode === 'reset') {
			handleResetPassword();
		}
	}
</script>

{#if isOpen}
	<div
		class="settings-backdrop"
		onclick={handleBackdropClick}
		onkeydown={handleBackdropKeydown}
		role="button"
		tabindex="-1"
		aria-label="Close modal"
	>
		<div class="auth-modal" role="dialog" aria-modal="true">
			<div class="mb-6 flex items-center justify-between">
				<h2 class="auth-modal-title">
					{#if mode === 'signin'}
						Sign In
					{:else if mode === 'signup'}
						Sign Up
					{:else}
						Reset Password
					{/if}
				</h2>
				<button
					type="button"
					onclick={() => (isOpen = false)}
					class="settings-close-button text-2xl leading-none"
					aria-label="Close"
				>
					&times;
				</button>
			</div>

			{#if message}
				<div
					class={messageType === 'error' ? 'auth-modal-alert-error' : 'auth-modal-alert-success'}
				>
					{message}
				</div>
			{/if}

			{#if mode !== 'reset' && socialProviders.length}
				<div class="auth-social">
					{#each socialProviders as provider (provider)}
						{#if provider === 'google' && googleButtonOnWeb}
							<div class="auth-google-web" bind:this={googleButtonEl}></div>
						{:else}
							<button
								type="button"
								class="auth-social-button auth-social-{provider}"
								disabled={!!socialBusy || authStore.loading}
								onclick={() => handleSocialSignIn(provider)}
							>
								{#if provider === 'apple'}
									<svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
										<path
											fill="currentColor"
											d="M16.37 12.62c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.78-3.32-1.8-1.41-.14-2.76.83-3.47.83-.72 0-1.82-.81-2.99-.79-1.54.02-2.96.9-3.75 2.27-1.6 2.78-.41 6.89 1.15 9.14.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.77.74 2.98.72 1.24-.02 2.02-1.12 2.77-2.23.87-1.28 1.23-2.52 1.25-2.58-.03-.01-2.39-.92-2.41-3.66zM14.1 5.86c.63-.77 1.06-1.83.94-2.89-.91.04-2.02.61-2.67 1.37-.58.67-1.1 1.76-.96 2.8 1.02.08 2.06-.52 2.69-1.28z"
										/>
									</svg>
									{socialBusy === 'apple' ? 'Signing in…' : 'Continue with Apple'}
								{:else}
									<svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
										<path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.56c2.08-1.92 3.28-4.74 3.28-8.1z" />
										<path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.77c-.98.66-2.23 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
										<path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.77.43 3.45 1.18 4.94l3.66-2.84z" />
										<path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38z" />
									</svg>
									{socialBusy === 'google' ? 'Signing in…' : 'Continue with Google'}
								{/if}
							</button>
						{/if}
					{/each}
				</div>
				<div class="auth-divider"><span>or use email</span></div>
			{/if}

			<form onsubmit={handleSubmit}>
				<div class="mb-4">
					<label for="auth-email" class="auth-modal-label">Email</label>
					<input
						type="email"
						id="auth-email"
						bind:value={email}
						placeholder="you@example.com"
						required
					/>
				</div>

				{#if mode !== 'reset'}
					<div class="mb-4">
						<label for="auth-password" class="auth-modal-label">Password</label>
						<input
							type="password"
							id="auth-password"
							bind:value={password}
							placeholder="••••••••"
							required
						/>
					</div>
				{/if}

				{#if mode === 'signup'}
					<div class="mb-4">
						<label for="auth-confirm-password" class="auth-modal-label">Confirm Password</label>
						<input
							type="password"
							id="auth-confirm-password"
							bind:value={confirmPassword}
							placeholder="••••••••"
							required
						/>
					</div>
				{/if}

				<button
					type="submit"
					disabled={authStore.loading}
					class="w-full rounded-md bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:focus:ring-offset-slate-900"
				>
					{#if authStore.loading}
						Loading...
					{:else if mode === 'signin'}
						Sign In
					{:else if mode === 'signup'}
						Sign Up
					{:else}
						Send Reset Link
					{/if}
				</button>
			</form>

			<div class="mt-4 text-center">
				{#if mode === 'signin'}
					<p class="auth-modal-footer">
						Don't have an account?
						<button type="button" onclick={() => switchMode('signup')} class="auth-modal-link">
							Sign up
						</button>
					</p>
					<button type="button" onclick={() => switchMode('reset')} class="auth-modal-link mt-2">
						Forgot password?
					</button>
				{:else if mode === 'signup'}
					<p class="auth-modal-footer">
						Already have an account?
						<button type="button" onclick={() => switchMode('signin')} class="auth-modal-link">
							Sign in
						</button>
					</p>
				{:else}
					<button type="button" onclick={() => switchMode('signin')} class="auth-modal-link">
						Back to sign in
					</button>
				{/if}
			</div>
		</div>
	</div>
{/if}
