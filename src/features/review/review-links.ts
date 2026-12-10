export function reviewHref(version?: string) {
  const url = new URL(window.location.href)
  url.searchParams.delete('comment')
  url.searchParams.delete('correction')
  if (version) url.searchParams.set('version', version)
  else url.searchParams.delete('version')
  return url.pathname + url.search + url.hash
}

export function correctionHref(commentId: string) {
  const url = new URL(reviewHref(), window.location.origin)
  url.searchParams.set('correction', commentId)
  return url.pathname + url.search + url.hash
}

export function requestedCorrection() {
  const id = new URLSearchParams(window.location.search).get('correction')
  return id && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id) ? id : null
}
