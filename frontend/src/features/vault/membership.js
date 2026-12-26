export const EXPIRING = '即将到期'
export const HOUR = 3600000

export function membershipStatus(expiresAt, now) {
  const remaining = expiresAt ? Date.parse(expiresAt.replace(' ', 'T') + ':00+08:00') - now : 0
  const paid = remaining > 0
  return { remaining, paid, expiring: paid && remaining <= 72 * HOUR, urgent: paid && remaining < 24 * HOUR }
}
