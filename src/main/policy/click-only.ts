import type { SensitiveCategory } from '@shared/contracts'

/** Money, programs, code and the system itself: a misheard "نعم", or one from a film, must not be able to cause these. Everything else is answered by voice. */
const CLICK_ONLY: ReadonlySet<SensitiveCategory> = new Set(['purchase', 'financial', 'install_software', 'admin', 'run_code'])

export const needsClick = (category: SensitiveCategory | undefined): boolean => !!category && CLICK_ONLY.has(category)
