import { vercelUploadLimits } from '../../../shared/attachments.ts'

export function uploadLimitError(files: readonly File[]) {
  if (import.meta.env.VITE_RMC_VERCEL && files.reduce((bytes, file) => bytes + file.size, 0) > vercelUploadLimits.fileBytes) {
    return 'Attachments must be 3.8 MB or smaller in total.'
  }
  return ''
}
