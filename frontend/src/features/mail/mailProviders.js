export const mailProviders = {
  qq: 'QQ 邮箱',
  '163': '163 邮箱',
}

export function groupMailboxes(mailboxes) {
  const groups = Object.entries(mailProviders).map(([provider, label]) => ({
    provider, label, mailboxes: mailboxes.filter(mailbox => mailbox.provider === provider),
  }))
  const others = mailboxes.filter(mailbox => !Object.hasOwn(mailProviders, mailbox.provider))
  if (others.length) groups.push({ provider: 'other', label: '其他邮箱', mailboxes: others })
  return groups.filter(group => group.mailboxes.length)
}
