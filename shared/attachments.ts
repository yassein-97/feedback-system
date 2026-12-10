export const attachmentLimits = { count: 3, bytes: 5 * 1024 * 1024 }
// Leave room for the comment fields and multipart headers within the request limit.
export const vercelUploadLimits = { requestBytes: 4_000_000, fileBytes: 3_800_000 }

export const attachmentTypes = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf',
} as const

export type AttachmentType = typeof attachmentTypes[keyof typeof attachmentTypes]
export const uploadAttachmentTypes = {
  png: attachmentTypes.png,
  jpg: attachmentTypes.jpg,
  jpeg: attachmentTypes.jpeg,
  webp: attachmentTypes.webp,
  gif: attachmentTypes.gif,
} as const
export type UploadAttachmentType = typeof uploadAttachmentTypes[keyof typeof uploadAttachmentTypes]
export type Attachment = { id: string; name: string; type: AttachmentType; bytes: number }

export function hasAttachmentPreview(type?: AttachmentType) {
  return Boolean(type?.startsWith('image/') && type !== 'image/svg+xml')
}

export function attachmentType(name: string): AttachmentType | undefined {
  const extension = name.split('.').at(-1)?.toLowerCase() ?? ''
  if (name.includes('.') && Object.hasOwn(attachmentTypes, extension)) {
    return attachmentTypes[extension as keyof typeof attachmentTypes]
  }
}

export function uploadAttachmentType(name: string): UploadAttachmentType | undefined {
  const type = attachmentType(name)
  if (type !== 'image/svg+xml' && type !== 'application/pdf') return type
}

export function attachmentSize(bytes: number) {
  return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB'
}
