import type { ReviewVersion } from '../../../shared/review.ts'

export function versionLabel(version: ReviewVersion) {
  return 'v' + version.number + ' · ' + version.name
}
