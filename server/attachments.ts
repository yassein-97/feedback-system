import multer from 'multer'
import { crc32 } from 'node:zlib'
import type { Request, RequestHandler } from 'express'
import { attachmentLimits, uploadAttachmentType, vercelUploadLimits } from '../shared/attachments.ts'
import type { UploadAttachmentType } from '../shared/attachments.ts'
import { ApiError } from './http.ts'

export type UploadedAttachment = { name: string; type: UploadAttachmentType; content: Buffer }
const vercel = process.env.VERCEL === '1'

const parseFiles = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { files: attachmentLimits.count, fileSize: attachmentLimits.bytes + 1, fields: 10, fieldSize: 16 * 1024, parts: 14 },
}).array('attachments', attachmentLimits.count)

export const readCommentFiles: RequestHandler = (req, res, next) => {
  if (vercel && req.is('multipart/form-data') && Number(req.get('Content-Length')) > vercelUploadLimits.requestBytes) {
    return next(new ApiError(413, 'Attachments must be 3.8 MB or smaller in total.'))
  }
  parseFiles(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, 'Attachments must be 5 MB or smaller.'))
      if (['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(error.code)) {
        return next(new ApiError(400, 'A comment can have up to three attachments.'))
      }
    }
    next(error ? new ApiError(400, 'The attachment upload could not be read.') : undefined)
  })
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function imageDimensions(width: number, height: number) {
  return width > 0 && height > 0 && width <= 10_000 && height <= 10_000 && width * height <= 30_000_000
}

function pngImage(data: Buffer) {
  if (data.length < 45 || !data.subarray(0, 8).equals(pngSignature) || data.toString('ascii', 12, 16) !== 'IHDR'
    || data.readUInt32BE(8) !== 13 || !imageDimensions(data.readUInt32BE(16), data.readUInt32BE(20))) return false
  let imageData = false
  for (let offset = 8; offset + 12 <= data.length;) {
    const length = data.readUInt32BE(offset)
    const crcOffset = offset + length + 8
    if (crcOffset + 4 > data.length || crc32(data.subarray(offset + 4, crcOffset)) !== data.readUInt32BE(crcOffset)) return false
    const kind = data.toString('ascii', offset + 4, offset + 8)
    if (kind === 'IDAT') imageData ||= length > 0
    if (kind === 'IEND') return imageData && length === 0 && crcOffset + 4 === data.length
    offset = crcOffset + 4
  }
  return false
}

function jpegImage(data: Buffer) {
  if (data.length < 16 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9) return false
  let boundedFrame = false
  let offset = 2
  while (offset + 4 < data.length) {
    if (data[offset++] !== 0xff) return false
    while (data[offset] === 0xff) offset++
    if (offset + 3 >= data.length) return false
    const marker = data[offset++]
    const length = data.readUInt16BE(offset)
    if (length < 2 || offset + length + 2 > data.length) return false
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8 || !imageDimensions(data.readUInt16BE(offset + 5), data.readUInt16BE(offset + 3))) return false
      boundedFrame = true
    }
    if (marker === 0xda) return boundedFrame && length >= 6 && offset + length + 2 < data.length
    offset += length
  }
  return false
}

function gifImage(data: Buffer) {
  if (data.length < 24 || !/^GIF8[79]a$/.test(data.toString('ascii', 0, 6))
    || !imageDimensions(data.readUInt16LE(6), data.readUInt16LE(8))) return false
  const colorTableBytes = (flags: number) => flags & 128 ? 3 * (1 << (1 + (flags & 7))) : 0
  let foundImage = false
  let offset = 13 + colorTableBytes(data[10])
  while (offset < data.length) {
    const block = data[offset++]
    if (block === 0x3b) return foundImage && offset === data.length
    if (block === 0x2c) {
      if (offset + 9 >= data.length
        || !imageDimensions(data.readUInt16LE(offset + 4), data.readUInt16LE(offset + 6))) return false
      offset += 9 + colorTableBytes(data[offset + 8])
      if (data[offset] < 2 || data[offset] > 8) return false
      offset++
      foundImage = true
    } else if (block === 0x21) {
      offset++
    } else {
      return false
    }
    while (offset < data.length && data[offset]) offset += data[offset] + 1
    offset++
  }
  return false
}

function webpImage(data: Buffer) {
  if (data.length < 25 || data.toString('ascii', 0, 4) !== 'RIFF' || data.readUInt32LE(4) !== data.length - 8
    || data.toString('ascii', 8, 12) !== 'WEBP') return false
  let dimensions = false
  let image = false
  let offset = 12
  while (offset + 8 <= data.length) {
    const kind = data.toString('ascii', offset, offset + 4)
    const size = data.readUInt32LE(offset + 4)
    const start = offset + 8
    if (start + size > data.length) return false
    if (kind === 'VP8X' && size === 10) {
      dimensions = imageDimensions(1 + data.readUIntLE(start + 4, 3), 1 + data.readUIntLE(start + 7, 3))
      if (!dimensions) return false
    } else if (kind === 'VP8 ' && size >= 10 && data.readUIntBE(start + 3, 3) === 0x9d012a) {
      image = imageDimensions(data.readUInt16LE(start + 6) & 0x3fff, data.readUInt16LE(start + 8) & 0x3fff)
      if (!image) return false
    } else if (kind === 'VP8L' && size >= 5 && data[start] === 0x2f) {
      const packed = data.readUInt32LE(start + 1)
      image = imageDimensions(1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff))
      if (!image) return false
    } else if (kind === 'ANMF' && size >= 24) {
      image = dimensions && imageDimensions(1 + data.readUIntLE(start + 6, 3), 1 + data.readUIntLE(start + 9, 3))
      if (!image) return false
    }
    offset = start + size + (size & 1)
  }
  return image && offset === data.length
}

export function validImageAttachment(data: Buffer, type: UploadAttachmentType) {
  switch (type) {
    case 'image/png': return pngImage(data)
    case 'image/jpeg': return jpegImage(data)
    case 'image/webp': return webpImage(data)
    case 'image/gif': return gifImage(data)
  }
}

export function uploadedAttachments(req: Request): UploadedAttachment[] {
  const files = Array.isArray(req.files) ? req.files : []
  if (vercel && files.reduce((total, file) => total + file.size, 0) > vercelUploadLimits.fileBytes) {
    throw new ApiError(413, 'Attachments must be 3.8 MB or smaller in total.')
  }
  return files.map(({ originalname, size, mimetype, buffer }) => {
    if (size > attachmentLimits.bytes) throw new ApiError(413, 'Attachments must be 5 MB or smaller.')
    const name = originalname.replace(/[\p{Cc}\p{Cf}/\\]/gu, '').trim()
    const type = uploadAttachmentType(name)
    if (!size || !name || name.length > 160 || !type || (mimetype !== type && mimetype !== 'application/octet-stream')
      || !validImageAttachment(buffer, type)) {
      throw new ApiError(400, 'Choose a valid PNG, JPG, GIF, or WebP image with a filename up to 160 characters.')
    }
    return { name, type, content: buffer }
  })
}
