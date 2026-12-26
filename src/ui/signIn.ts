import { GOOGLE_CLIENT_ID, GOOGLE_OAUTH, isIosStandalone, passkeysEnabled } from '../auth/config';
import { renderGoogleButton } from '../auth/google';
import type { SessionUser, SignInProblem } from '../auth/session';
import { t } from '../strings';
import type { Account } from './account';
import { openDialog } from './dialog';
import { h } from './dom';
import { icon } from './icons';

const PROBLEM_TEXT: Record<SignInProblem, string> = t.account.errors;

function problemText(error: unknown): string {
  const problem = (error as { problem?: SignInProblem } | null)?.problem;
  if (!problem) console.error('Sign-in failed', error);
  return PROBLEM_TEXT[problem ?? 'generic'];
}

/**
 * Sign-in dialog: Google, passkeys or a 6-digit code sent by email, behind an age
 * confirmation. Resolves to the signed-in user, or null if closed.
 */
export function openSignIn(account: Account): Promise<SessionUser | null> {
  const sessionReady = account.load();
  let attempt: AbortController | undefined;
  return openDialog<SessionUser | null>({
    title: t.account.signInTitle,
    className: 'sign-in',
    cancelValue: null,
    canCancel: () => {
      attempt?.abort();
      // Wait for the SDK to settle before another sign-in can start.
      return !attempt;
    },
    body: (close) => {
      const error = h('p', { class: 'form-error', role: 'alert' });
      const showError = (message: string) => (error.textContent = message);

      const age = h('input', { type: 'checkbox', required: true });
      const ageRow = h('label', { class: 'checkbox-row' }, age, h('span', {}, t.account.ageLabel));
      const ageConfirmed = () => {
        if (age.checked) return true;
        showError(t.account.ageRequired);
        age.focus();
        return false;
      };

      const authenticate = async (run: (session: Awaited<typeof sessionReady>) => Promise<SessionUser> | Promise<void>, fallback?: string) => {
        if (attempt || !age.isConnected || !ageConfirmed()) return;
        const controller = new AbortController();
        attempt = controller;
        error.textContent = '';
        const controls = [ageRow, alternatives, emailStep, codeStep];
        for (const control of controls) control.inert = true;
        const progress = h('p', { role: 'status', class: 'hint' }, t.account.verifying);
        error.before(progress);
        try {
          const cancelLoading = () => close(null);
          controller.signal.addEventListener('abort', cancelLoading, { once: true });
          const session = await sessionReady;
          controller.signal.removeEventListener('abort', cancelLoading);
          if (controller.signal.aborted) return;
          const user = await session.duringSignIn(controller.signal, () => run(session));
          if (user) close(user);
        } catch (failure) {
          if (controller.signal.aborted) close(null);
          else showError(fallback ?? problemText(failure));
        } finally {
          progress.remove();
          for (const control of controls) control.inert = false;
          attempt = undefined;
        }
      };

      // ---- Google ----
      const googleSlot = h('div', { class: 'google-slot' });
      const googleHint = h('p', { class: 'hint' }, t.account.googleNeedsAge);
      let googleRendered = false;
      const showGoogle = async () => {
        if (GOOGLE_OAUTH || !GOOGLE_CLIENT_ID || googleRendered || !age.checked) return;
        googleRendered = true;
        googleHint.hidden = true;
        try {
          await renderGoogleButton(googleSlot, GOOGLE_CLIENT_ID, (idToken, nonce) => {
            void authenticate((session) => session.signInWithGoogle(idToken, nonce), isIosStandalone() ? t.account.googleIosApp : undefined);
          });
        } catch (failure) {
          console.warn('Google sign-in unavailable', failure);
          googleRendered = false;
          googleHint.hidden = false;
          googleHint.textContent = isIosStandalone() ? t.account.googleIosApp : t.account.googleUnavailable;
        }
      };
      const google = GOOGLE_OAUTH
        ? h(
            'button',
            { class: 'btn google-redirect', type: 'button', onclick: () => void authenticate((session) => session.redirectToGoogle(), t.account.googleFailed) },
            t.account.google,
          )
        : GOOGLE_CLIENT_ID && h('div', { class: 'google-block' }, googleSlot, googleHint);
      const alternatives = h('div', { class: 'sign-in-options', hidden: !google }, google);
      const divider = h('p', { class: 'or-divider', hidden: !google }, h('span', {}, t.account.or));
      void passkeysEnabled().then((enabled) => {
        if (!enabled) return;
        alternatives.append(
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: () => void authenticate((session) => session.signInWithPasskey(), t.account.passkeySignInFailed),
            },
            icon('key'),
            t.account.passkey,
          ),
        );
        alternatives.hidden = divider.hidden = false;
      });
      age.addEventListener('change', () => {
        if (age.checked) error.textContent = '';
        googleSlot.hidden = !age.checked;
        void showGoogle();
      });

      // ---- Email code ----
      const email = h('input', {
        class: 'field',
        type: 'email',
        autocomplete: 'email',
        inputMode: 'email',
        required: true,
        placeholder: t.account.emailPlaceholder,
      });
      const sendButton = h('button', { class: 'btn primary', type: 'submit' }, t.account.sendCode);
      const code = h('input', {
        class: 'field code-field',
        inputMode: 'numeric',
        autocomplete: 'one-time-code',
        pattern: '[0-9]{6}',
        maxLength: 6,
        required: true,
        'aria-label': t.account.codeLabel,
      });
      const verifyButton = h('button', { class: 'btn primary', type: 'submit' }, t.account.verify);
      const sentNote = h('p', { class: 'hint', 'aria-live': 'polite' });

      const sendCode = async () => {
        if (attempt || sendButton.disabled || !ageConfirmed() || !email.reportValidity()) return;
        error.textContent = '';
        sendButton.disabled = true;
        sendButton.textContent = t.account.sending;
        try {
          email.readOnly = true;
          await (await sessionReady).sendCode(email.value.trim());
          emailStep.hidden = true;
          codeStep.hidden = false;
          sentNote.textContent = t.account.codeSent(email.value.trim());
          code.value = '';
          code.focus();
        } catch (failure) {
          showError(problemText(failure));
        } finally {
          email.readOnly = false;
          sendButton.disabled = false;
          sendButton.textContent = t.account.sendCode;
        }
      };

      const emailStep = h(
        'form',
        {
          class: 'dialog-form',
          onsubmit: (event: Event) => {
            event.preventDefault();
            void sendCode();
          },
        },
        h('label', { class: 'field-label' }, t.account.emailLabel, email),
        sendButton,
      );

      const codeStep = h(
        'form',
        {
          class: 'dialog-form',
          hidden: true,
          onsubmit: async (event: Event) => {
            event.preventDefault();
            if (!code.reportValidity()) return;
            await authenticate((session) => session.verifyCode(email.value.trim(), code.value.trim()));
          },
        },
        sentNote,
        h('label', { class: 'field-label' }, t.account.codeLabel, code),
        verifyButton,
        h(
          'div',
          { class: 'row' },
          h(
            'button',
            {
              class: 'btn link',
              type: 'button',
              onclick: () => {
                codeStep.hidden = true;
                emailStep.hidden = false;
                email.focus();
              },
            },
            t.account.otherEmail,
          ),
          h('button', { class: 'btn link', type: 'button', onclick: () => void sendCode() }, t.account.resend),
        ),
      );

      sessionReady.catch((failure: unknown) => showError(problemText(failure)));

      return [
        h('p', { class: 'dialog-message' }, t.account.signInIntro),
        ageRow,
        alternatives,
        divider,
        emailStep,
        codeStep,
        error,
        h(
          'p',
          { class: 'legal' },
          `${t.account.legal} `,
          h('a', { href: '/terms', target: '_blank', rel: 'noopener' }, t.account.terms),
          ` ${t.account.and} `,
          h('a', { href: '/privacy', target: '_blank', rel: 'noopener' }, t.account.privacy),
          '.',
        ),
      ];
    },
  });
}
