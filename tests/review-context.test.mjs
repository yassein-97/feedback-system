import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isReviewAnchor, isReviewContext, matchesViewport, safePreviewParameters, viewportPresets } from '../shared/review-context.ts'

test('preview context saves only recognized URL settings with bounded values', () => {
  const allowed = safePreviewParameters(new URLSearchParams('lang=en-GB&theme=dark&dir=rtl&email=user%40example.test&token=private'))
  assert.deepEqual(allowed, { lang: 'en-GB', theme: 'dark', dir: 'rtl' })
  assert.equal(safePreviewParameters(new URLSearchParams('lang=en&lang=fr&theme=%3Csvg%3E&dir=other')), undefined)
  const mobile = { ...viewportPresets.Mobile, scrollX: 0, scrollY: 100, query: allowed }
  assert.equal(isReviewContext(mobile), true)
  assert.equal(isReviewContext({ ...mobile, query: { lang: '&session=hidden' } }), false)
  assert.equal(isReviewContext({ ...mobile, query: { token: 'hidden' } }), false)
  assert.equal(isReviewContext({ ...mobile, scrollY: Number.NaN }), false)
  assert.equal(isReviewContext({ ...mobile, width: 1.1 }), false)
})

test('anchor validation limits selectors and mismatched viewport pins stay hidden', () => {
  const anchor = { elementId: 'hero-heading', x: 50, y: 20, stable: true, selector: 'h1.hero.heading', fingerprint: 'ec87a7f3' }
  assert.equal(isReviewAnchor(anchor), true)
  assert.equal(isReviewAnchor({ ...anchor, selector: '*:has(input)' }), false)
  assert.equal(isReviewAnchor({ ...anchor, fingerprint: 'altered' }), false)
  assert.equal(isReviewAnchor({ ...anchor, x: Infinity }), false)
  assert.deepEqual(Object.keys(viewportPresets), ['Desktop', 'Mobile'])
  assert.equal(matchesViewport(viewportPresets.Mobile, viewportPresets.Desktop), false)
  assert.equal(matchesViewport({ width: 820, height: 1180 }, viewportPresets.Desktop), true)
  assert.equal(matchesViewport(viewportPresets.Mobile, { width: 420, height: 850 }), true)
  assert.equal(matchesViewport(viewportPresets.Mobile, { width: 440, height: 360 }), false)
})
