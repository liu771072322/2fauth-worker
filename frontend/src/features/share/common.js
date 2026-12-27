export const beijing = ms => ms ? new Date(ms + 28800000).toISOString().slice(0,16).replace('T',' ') : '—'
export const shareURL = id => location.origin + '/?view=share#' + id
