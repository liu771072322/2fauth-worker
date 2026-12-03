import { request } from '@/shared/utils/request'

export const mailService = {
  settings: () => request('/api/mail/settings'),
  connect: (form) => request('/api/mail/mailboxes/imap', { method: 'POST', body: JSON.stringify(form) }),
  saveRule: (form) => request('/api/mail/rules', { method: 'POST', body: JSON.stringify(form) }),
  deleteRule: (id) => request('/api/mail/rules/' + encodeURIComponent(id), { method: 'DELETE' }),
  bind: (vaultId, mailboxId) => request('/api/mail/bindings/' + encodeURIComponent(vaultId), {
    method: 'PUT', body: JSON.stringify({ mailboxId }),
  }),
  query: (vaultId, signal) => request('/api/mail/bindings/' + encodeURIComponent(vaultId) + '/code', {
    method: 'POST', signal, silent: true,
  }),
}
