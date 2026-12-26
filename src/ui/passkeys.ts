import { t } from '../strings';
import type { Account } from './account';
import { confirmDialog, openDialog } from './dialog';
import { h } from './dom';
import { icon } from './icons';

const text = t.account;

/** A separate dialog keeps updates to the sync indicator from replacing the passkey list. */
export function managePasskeys(account: Account): Promise<void> {
  const session = account.load();
  const list = h('div', { class: 'passkey-list' });
  const message = h('p', { class: 'hint', role: 'status' });
  const add = h('button', { class: 'btn primary', type: 'button' }, icon('key'), text.addPasskey);
  let request = 0;

  async function refresh() {
    const current = ++request;
    try {
      const keys = await (await session).listPasskeys();
      if (current !== request) return;
      list.replaceChildren(
        ...keys.map((key) => {
          const date = new Date(key.created_at).toLocaleString();
          const name = key.friendly_name || text.passkeyName(date);
          const remove = h('button', { class: 'btn small danger-btn', type: 'button', 'aria-label': `${text.passkeyRemove} ${name}` }, text.passkeyRemove);
          remove.onclick = async () => {
            const confirmed = await confirmDialog(text.passkeyRemoveBody, {
              title: text.passkeyRemoveTitle,
              danger: true,
              confirmLabel: text.passkeyRemove,
            });
            if (confirmed) await change(async () => (await session).removePasskey(key.id), text.passkeyRemoved);
          };
          return h('div', { class: 'row' }, h('span', {}, name), remove);
        }),
      );
    } catch {
      if (current === request) message.textContent = text.passkeyListFailed;
    }
  }

  async function change(run: () => Promise<void>, success: string) {
    if (add.disabled) return;
    add.disabled = list.inert = true;
    message.textContent = '';
    try {
      await run();
      message.textContent = success;
      await refresh();
    } catch (error) {
      const failure = error as { code?: string; cause?: { name?: string } };
      if (failure.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') message.textContent = text.passkeyExists;
      else if (failure.cause?.name === 'NotAllowedError' || failure.code === 'ERROR_CEREMONY_ABORTED') message.textContent = text.passkeyCancelled;
      else message.textContent = text.passkeyFailed;
    } finally {
      add.disabled = list.inert = false;
    }
  }

  add.onclick = () => void change(async () => (await session).registerPasskey(), text.passkeyCreated);
  void refresh();
  return openDialog<void>({
    title: text.passkeys,
    cancelValue: undefined,
    canCancel: () => !add.disabled,
    body: () => [h('p', { class: 'dialog-message' }, text.passkeyHint), list, message, h('div', { class: 'row' }, add)],
  });
}
