import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { parse } from 'parse5'
import type { DefaultTreeAdapterMap } from 'parse5'
import postcss from 'postcss'
import valueParser from 'postcss-value-parser'
import { db } from './database.ts'
import { previewsDir, reviewBridgeFile } from './config.ts'
import { ApiError } from './http.ts'

const byteLimit = 40 * 1024 * 1024
const bridgeName = '__rmc_review_bridge.js'
const runtimeBridgeName = '__rmc_runtime_bridge.js'
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
}
type ArtifactFile = { path: string; type: string; content: Buffer }
type Artifact = { id: string; files: ArtifactFile[] }

function artifactError(message: string): never { throw new ApiError(422, message) }

export function captureRegisteredBuild(previewId: string): Artifact {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(previewId)) artifactError('Choose a registered, self-contained build for version review.')
  const files: ArtifactFile[] = []
  let size = 0
  const root = resolve(previewsDir, previewId)
  const facts = new Map<string, string>()
  function inspect(path: string, directory: boolean) {
    const info = lstatSync(path, { bigint: true })
    if (directory ? !info.isDirectory() : !info.isFile()) artifactError('The build must contain regular files and directories.')
    const fingerprint = [info.ino, info.size, info.mtimeNs, info.ctimeNs].join('/')
    if (facts.has(path) && facts.get(path) !== fingerprint) artifactError('The build changed during capture. Finish copying it and retry.')
    facts.set(path, fingerprint)
    return info.size
  }
  function walk(parts: string[]) {
    if (parts.length > 12) artifactError('The build folder exceeds the supported nesting depth.')
    const folder = resolve(root, ...parts)
    inspect(folder, true)
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      if (!/^[a-zA-Z0-9_@.-]{1,200}$/.test(entry.name)) artifactError('The build contains an unsupported filename.')
      const segments = [...parts, entry.name]
      if (entry.isDirectory()) { walk(segments); continue }
      if (!entry.isFile()) artifactError('The build must not contain file links or special files.')
      const path = segments.join('/')
      const type = types[extname(path).toLowerCase()]
      if (!type || path === bridgeName || path === runtimeBridgeName) continue
      const file = resolve(root, ...segments)
      if (files.length >= 1200 || inspect(file, false) + BigInt(size) > BigInt(byteLimit)) artifactError('The registered build exceeds the 40 MB or 1,200 file capture limit.')
      const content = readFileSync(file)
      inspect(file, false)
      size += content.byteLength
      if (size > byteLimit) artifactError('The registered build exceeds the 40 MB capture limit.')
      files.push({ path, type, content })
    }
  }
  try {
    walk([])
    const filePaths = new Set(files.map(({ path }) => resolve(root, path)))
    for (const path of facts.keys()) inspect(path, !filePaths.has(path))
  } catch (error) {
    if (error instanceof ApiError) throw error
    artifactError('The registered build could not be read. Check the registered folder and retry.')
  }
  if (!files.some(({ path }) => path === 'index.html')) artifactError('The build is missing index.html.')
  validateAssets(files, previewId)
  let bridge: Buffer
  try { bridge = readFileSync(reviewBridgeFile) } catch {
    artifactError('The review bridge is unavailable. Build the bridge and retry.')
  }
  files.push({ path: bridgeName, type: types['.js'], content: bridge })
  files.sort((a, b) => a.path.localeCompare(b.path))
  const manifest = files.map(({ path, type, content }) => [path, type, createHash('sha256').update(content).digest('hex')])
  const id = createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
  return { id, files }
}

function validateAssets(files: ArtifactFile[], previewId: string) {
  const paths = new Set(files.map(({ path }) => path))
  const base = 'https://review-build.invalid/previews/' + previewId + '/'
  function check(raw: string, path: string) {
    const value = raw.trim()
    if (!value || value.startsWith('#') || /^data:(image|font)\//i.test(value)) return
    let url: URL
    try { url = new URL(value, base + path) } catch { artifactError('A build asset URL is invalid.') }
    if (!url.href.startsWith(base)) artifactError('The build depends on an external asset. Include its files in the registered build before retrying.')
    let asset: string
    try { asset = decodeURIComponent(url.pathname.slice(new URL(base).pathname.length)) }
    catch { artifactError('A build asset URL is invalid.') }
    if (!paths.has(asset)) artifactError('The build refers to an asset that was not captured.')
    if (value.startsWith('/')) artifactError('Versioned builds need relative asset URLs. Configure a relative base and rebuild.')
  }
  function validateCss(css: string, path: string) {
    function checkValue(value: string) {
      valueParser(value).walk((node) => {
        if (node.type === 'function' && node.value.toLowerCase() === 'url') {
          check(node.nodes[0]?.value ?? '', path)
          return false
        }
      })
    }
    try {
      const sheet = postcss.parse(css)
      sheet.walkDecls(({ value }) => { checkValue(value) })
      sheet.walkAtRules(/^import$/i, ({ params }) => {
        const first = valueParser(params).nodes[0]
        if (first?.type === 'string') check(first.value, path)
        else checkValue(params)
      })
    } catch (error) {
      if (error instanceof ApiError) throw error
      artifactError('A build stylesheet could not be validated.')
    }
  }
  function walkHtml(node: DefaultTreeAdapterMap['node'], path: string) {
    if ('tagName' in node) {
      const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]))
      if (node.tagName === 'base' || ['iframe', 'frame', 'object', 'embed'].includes(node.tagName)
        || (node.tagName === 'meta' && attrs.get('http-equiv')?.toLowerCase() === 'refresh')) {
        artifactError('Versioned builds cannot use nested browsing contexts, redirects, or a base element.')
      }
      for (const attr of ['src', 'poster', 'background']) if (attrs.has(attr)) check(attrs.get(attr)!, path)
      const sourceSet = attrs.get('srcset')
      if (sourceSet) for (const item of sourceSet.split(',')) check(item.trim().split(/\s+/, 1)[0], path)
      if (node.tagName === 'link' && attrs.has('href') && !attrs.get('rel')?.split(/\s+/).includes('canonical')) {
        check(attrs.get('href')!, path)
      }
      if (attrs.has('style')) validateCss(attrs.get('style')!, path)
      if (node.tagName === 'style') for (const child of node.childNodes) if ('value' in child) validateCss(child.value, path)
      if ('content' in node) walkHtml(node.content as DefaultTreeAdapterMap['documentFragment'], path)
    }
    if ('childNodes' in node) for (const child of node.childNodes) walkHtml(child, path)
  }
  for (const file of files) {
    if (file.type.startsWith('text/html')) walkHtml(parse(file.content.toString('utf8')), file.path)
    if (file.type.startsWith('text/css')) validateCss(file.content.toString('utf8'), file.path)
  }
}

export async function storeArtifact(artifact: Artifact, at: string) {
  const { changes } = await db.prepare('INSERT OR IGNORE INTO review_artifacts VALUES (?, ?)').run(artifact.id, at)
  if (!changes) return
  await db.batch('INSERT INTO review_artifact_files VALUES (?, ?, ?, ?)',
    artifact.files.map((file) => [artifact.id, file.path, file.type, file.content]))
}

export async function versionFile(versionId: string, path: string) {
  return (await db.prepare(`SELECT f.media_type, f.content FROM page_versions v
    JOIN review_artifact_files f ON f.artifact_id = v.artifact_id WHERE v.id = ? AND f.path = ?`)
    .get(versionId, path || 'index.html')) as { media_type: string; content: Uint8Array } | undefined
}

export async function versionPreviewFile(versionId: string, path: string) {
  if (path !== runtimeBridgeName) return versionFile(versionId, path)
  const captured = await versionFile(versionId, bridgeName)
  if (!captured) return
  try {
    return { ...captured, content: readFileSync(reviewBridgeFile) }
  } catch {
    return captured
  }
}

export function addReviewBridge(markup: Buffer, parentOrigin: string) {
  const html = markup.toString('utf8')
  const script = '<script defer src="./' + runtimeBridgeName + '" data-review-origin="' + parentOrigin + '"></script>'
  const end = html.toLowerCase().lastIndexOf('</body>')
  return end < 0 ? html + script : html.slice(0, end) + script + html.slice(end)
}
