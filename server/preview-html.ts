import { defaultTreeAdapter as tree } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'

export type HtmlElement = DefaultTreeAdapterTypes.Element
type HtmlParent = DefaultTreeAdapterTypes.ParentNode

export function attribute(element: HtmlElement, name: string) {
  return element.attrs.find((attribute) => attribute.name === name)?.value
}

export function* elements(parent: HtmlParent): Generator<HtmlElement> {
  for (const child of parent.childNodes) {
    if (!tree.isElementNode(child)) continue
    yield child
    yield* elements(child)
  }
}
