import type { SensitiveCategory } from '@shared/contracts'

/** A misheard "نعم" must not be able to cause these. */
const CLICK_ONLY: ReadonlySet<SensitiveCategory> = new Set(['purchase', 'financial', 'delete_files', 'install_software', 'admin', 'run_code'])

/** Danger without a category counts as the worst kind. */
export const needsClick = (category: SensitiveCategory | undefined): boolean => !category || CLICK_ONLY.has(category)
