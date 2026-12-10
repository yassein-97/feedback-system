import { lookup } from 'node:dns'
import { isIP } from 'node:net'
import type { LookupFunction } from 'node:net'
import ipaddr from 'ipaddr.js'
import { Agent } from 'undici'

const globalIpv6 = ipaddr.IPv6.parse('2000::')
const localDomain = /(?:^|\.)(?:localhost|localdomain|local|internal|test|invalid|example|onion|home\.arpa)$/

function isPublicAddress(address: string) {
  if (!isIP(address) || address.includes('%')) return false
  const ip = ipaddr.process(address)
  // The Azure platform virtual address is reachable from its hosted servers.
  if (ip.toString() === '168.63.129.16' || ip.range() !== 'unicast') return false
  return ip instanceof ipaddr.IPv4 || ip.match(globalIpv6, 3)
}

export function publicHttpsUrl(value: string, base?: URL) {
  try {
    const url = new URL(value, base)
    if (url.href.length > 2048 || url.protocol !== 'https:' || url.username || url.password) return
    const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
    if (isIP(hostname) ? !isPublicAddress(hostname) : !hostname.includes('.') || localDomain.test(hostname)) return
    return url
  } catch { /* The input does not identify a public HTTPS page. */ }
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true }, (error, addresses) => {
    if (error) {
      callback(error, '')
      return
    }
    // Return these checked addresses directly to the socket so it does not resolve again.
    const family = options.family === 'IPv4' ? 4 : options.family === 'IPv6' ? 6 : options.family
    const selected = addresses.filter((address) => !family || address.family === family)
    const first = selected[0]
    if (!first || !addresses.every(({ address }) => isPublicAddress(address))) {
      callback(new Error('The preview destination must resolve to a public address.'), '')
      return
    }
    if (options.all) callback(null, selected)
    else callback(null, first.address, first.family)
  })
}

const dispatcher = new Agent({
  maxOrigins: 64,
  connections: 4,
  keepAliveTimeout: 3_000,
  autoSelectFamily: true,
  connect: { lookup: publicLookup, rejectUnauthorized: true },
})

export async function fetchPublicPreview(url: URL, options: { signal: AbortSignal; headers?: Record<string, string> }): Promise<Response> {
  const destination = publicHttpsUrl(url.href)
  if (!destination) throw new Error('The preview destination must be a public HTTPS URL.')
  const accept = new Headers(options.headers).get('accept')
  const request = {
    dispatcher,
    method: 'GET',
    redirect: 'manual' as const,
    credentials: 'omit' as const,
    signal: options.signal,
    headers: accept ? { Accept: accept } : undefined,
  }
  return fetch(destination, request)
}
