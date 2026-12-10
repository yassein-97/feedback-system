import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { validImageAttachment, uploadedAttachments } from '../server/attachments.ts'
import { uploadAttachmentType } from '../shared/attachments.ts'
import { previewFixtureImage } from './fixtures/registered-preview.mjs'

function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length)
  chunk.writeUInt32BE(data.length)
  chunk.write(type, 4)
  data.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return chunk
}

const png = Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  pngChunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])),
  pngChunk('IDAT', deflateSync(Buffer.from([0, 0]))),
  pngChunk('IEND', Buffer.alloc(0)),
])
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const webp = Buffer.from('UklGRkQAAABXRUJQVlA4WAoAAAAQAAAAAQAAAQAAQUxQSAUAAAAAAAAAAABWUDggGAAAADABAJ0BKgIAAgABQCYlpAADcAD+/TZoAA==', 'base64')
const jpg = readFileSync(previewFixtureImage)

test('uploaded raster images must have matching, bounded signatures and structure', () => {
  assert.equal(validImageAttachment(png, 'image/png'), true)
  assert.equal(validImageAttachment(gif, 'image/gif'), true)
  assert.equal(validImageAttachment(jpg, 'image/jpeg'), true)
  assert.equal(validImageAttachment(webp, 'image/webp'), true)
  assert.equal(validImageAttachment(png.subarray(0, 8), 'image/png'), false)
  assert.equal(validImageAttachment(gif.subarray(0, 22), 'image/gif'), false)
  assert.equal(validImageAttachment(jpg.subarray(0, -4), 'image/jpeg'), false)
  assert.equal(validImageAttachment(webp.subarray(0, -1), 'image/webp'), false)
  assert.equal(validImageAttachment(jpg, 'image/png'), false)
  assert.equal(validImageAttachment(Buffer.from('notes.txt'), 'image/webp'), false)
  assert.equal(uploadAttachmentType('drawing.svg'), undefined)
  assert.equal(uploadAttachmentType('document.pdf'), undefined)
})

test('malformed or mislabeled attachments fail before a comment is inserted', () => {
  assert.throws(() => uploadedAttachments({
    files: [{ originalname: 'notes.png', size: 5, buffer: Buffer.from('hello'), mimetype: 'image/png' }],
  }), { status: 400 })
  assert.throws(() => uploadedAttachments({
    files: [{ originalname: 'image.png', size: png.length, buffer: png, mimetype: 'image/jpeg' }],
  }), { status: 400 })
  assert.deepEqual(uploadedAttachments({
    files: [{ originalname: 'image.png', size: png.length, buffer: png, mimetype: 'image/png' }],
  }), [{ name: 'image.png', type: 'image/png', content: png }])
})
