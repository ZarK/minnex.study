import type { ReactNode } from 'react'

import { SourcePreviewLink } from './SourcePreviewLink'

export interface WikipediaPreviewLinkProperties {
  children?: ReactNode
  className?: string
  href: string
}

// One preview anatomy for every provider (issue #52, mockup 31): the Wikipedia link
// opens the shared source-preview dialog — provider chip, serif title, extract, the
// attribution-and-license footer line, Open and Close. This wrapper keeps the
// established import surface for existing call sites.
export function WikipediaPreviewLink({ children = 'Wikipedia', className, href }: WikipediaPreviewLinkProperties) {
  return <SourcePreviewLink className={className} href={href}>{children}</SourcePreviewLink>
}
