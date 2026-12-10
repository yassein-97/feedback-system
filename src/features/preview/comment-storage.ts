import { isPoint, isReviewAnchor, isReviewContext, record } from '../../../shared/review-context.ts'
import { attachmentLimits, attachmentType } from '../../../shared/attachments.ts'
import type { DraftSelection } from './overlay.ts'
import { isSelectionBounds } from './frame-channel.ts'

export type CommentText = {
  body: string; files: File[]; requestsChange: boolean; idempotencyKey: string
}
export type SavedComment = CommentText & { selection: DraftSelection }
type Encrypted = { iv: Uint8Array<ArrayBuffer>; bytes: ArrayBuffer }
type SavedEntry = { id: string; expires: number; metadata: Encrypted; files: Encrypted[] }

const maxAge = 12 * 60 * 60 * 1000
const storeName = 'feedback'
const writes = new Map<string, symbol>()
const sealedFiles = new WeakMap<File, { scope: string; bytes: Promise<Encrypted> }>()
let database: Promise<IDBDatabase> | undefined

function storage() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open('rmc-review-drafts', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(storeName, { keyPath: 'id' }).createIndex('expires', 'expires')
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error)
  }).catch((error) => { database = undefined; throw error })
  return database
}

async function scopedKey(scope: string) {
  const digest = async (purpose: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(purpose + '\n' + scope))
  const [keyData, idData] = await Promise.all([digest('encrypt'), digest('locate')])
  const key = await crypto.subtle.importKey('raw', keyData, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const id = Array.from(new Uint8Array(idData), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return { key, id }
}

async function encrypt(key: CryptoKey, value: ArrayBuffer) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, value)
  return { iv, bytes }
}

function decrypt(key: CryptoKey, { iv, bytes }: Encrypted) {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, bytes)
}

function encryptFile(scope: string, key: CryptoKey, file: File) {
  const previous = sealedFiles.get(file)
  if (previous?.scope === scope) return previous.bytes
  const bytes = file.arrayBuffer().then((data) => encrypt(key, data))
  sealedFiles.set(file, { scope, bytes })
  return bytes
}

function removeExpired(db: IDBDatabase) {
  const transaction = db.transaction(storeName, 'readwrite')
  const cursor = transaction.objectStore(storeName).index('expires').openCursor(IDBKeyRange.upperBound(Date.now()))
  cursor.onsuccess = () => {
    const entry = cursor.result
    if (entry) { entry.delete(); entry.continue() }
  }
}

export async function recoverComment(scope: string): Promise<SavedComment | undefined> {
  const [{ key, id }, db] = await Promise.all([scopedKey(scope), storage()])
  removeExpired(db)
  const result = await new Promise<SavedEntry | undefined>((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).get(id)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  if (!result || result.expires <= Date.now()) return
  const metadata: unknown = JSON.parse(new TextDecoder().decode(await decrypt(key, result.metadata)))
  if (!record(metadata) || !record(metadata.selection) || !isReviewAnchor(metadata.selection.anchor) || !isPoint(metadata.selection.point)
    || (metadata.selection.targetBounds !== undefined && !isSelectionBounds(metadata.selection.targetBounds))
    || (metadata.selection.context !== undefined && !isReviewContext(metadata.selection.context)) || typeof metadata.body !== 'string'
    || typeof metadata.idempotencyKey !== 'string' || typeof metadata.requestsChange !== 'boolean'
    || !Array.isArray(metadata.files) || metadata.files.length !== result.files.length || metadata.files.length > attachmentLimits.count) return
  const files = await Promise.all(metadata.files.map(async (file, index) => {
    if (!record(file) || typeof file.name !== 'string' || typeof file.lastModified !== 'number' || !attachmentType(file.name)) {
      throw new Error('A saved attachment could not be recovered.')
    }
    const data = await decrypt(key, result.files[index])
    if (data.byteLength > attachmentLimits.bytes) throw new Error('A saved attachment exceeds the size limit.')
    return new File([data], file.name, { type: attachmentType(file.name), lastModified: file.lastModified })
  }))
  return {
    selection: { anchor: metadata.selection.anchor, point: metadata.selection.point, context: metadata.selection.context,
      targetBounds: metadata.selection.targetBounds },
    body: metadata.body, requestsChange: metadata.requestsChange,
    idempotencyKey: metadata.idempotencyKey, files,
  }
}

function commit(db: IDBDatabase, action: (store: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    action(transaction.objectStore(storeName))
  })
}

export async function saveComment(scope: string, { files, ...detail }: SavedComment) {
  const sequence = Symbol()
  writes.set(scope, sequence)
  try {
    const [{ key, id }, db] = await Promise.all([scopedKey(scope), storage()])
    const metadata = { ...detail, files: files.map(({ name, lastModified }) => ({ name, lastModified })) }
    const [sealed, attachments] = await Promise.all([
      encrypt(key, new TextEncoder().encode(JSON.stringify(metadata)).buffer),
      Promise.all(files.map((file) => encryptFile(scope, key, file))),
    ])
    if (writes.get(scope) === sequence) {
      await commit(db, (store) => store.put({ id, expires: Date.now() + maxAge, metadata: sealed, files: attachments } satisfies SavedEntry))
    }
  } finally {
    if (writes.get(scope) === sequence) writes.delete(scope)
  }
}

export async function forgetComment(scope: string) {
  const sequence = Symbol()
  writes.set(scope, sequence)
  try {
    const [{ id }, db] = await Promise.all([scopedKey(scope), storage()])
    if (writes.get(scope) === sequence) await commit(db, (store) => store.delete(id))
  } finally {
    if (writes.get(scope) === sequence) writes.delete(scope)
  }
}
