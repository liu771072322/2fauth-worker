export const beijing = ms => ms ? new Date(ms + 28800000).toISOString().slice(0,16).replace('T',' ') : '—'
export const shareURL = id => location.origin + '/?view=share#' + id

export function duration(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const days = Math.floor(total / 86400)
  const clock = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
  const [hours, minutes, seconds] = clock.map(n => String(n).padStart(2, '0'))
  return (days ? days + ' 天 ' : '') + hours + ' 时 ' + minutes + ' 分 ' + seconds + ' 秒'
}
