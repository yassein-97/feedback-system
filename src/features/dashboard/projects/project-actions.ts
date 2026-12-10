export type PageAction = 'share' | 'rename' | 'archive' | 'delete'
export type ProjectModal = { kind: 'create'; portfolioId?: string } | { kind: PageAction; id: string }
export type PortfolioModal = { kind: 'client-projects' } | { kind: 'share' | 'settings' | 'cancel'; id: string }

export const portfolioTokenKey = (id: string) => 'portfolio:' + id
