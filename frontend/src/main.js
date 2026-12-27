// Keep the public viewer separate from vault initialization and offline storage.
if (new URLSearchParams(location.search).get('view') === 'share') {
  import('./features/share/viewer')
} else {
  import('./bootstrap')
}
