/**
 * How the message box's row of chips gives up room as the box narrows (desktop#1156): in a fixed order, so
 * nothing wraps to a second line and nothing is cut mid-word without a mark.
 *
 * 0. Everything, with the Enter hint.
 * 1. The Enter hint goes.
 * 2. Cache, reply speed and the project (or folder) chip keep their icons; their tooltips carry the words.
 * 3. The model chip's name may end in "…"; its tooltip has the full name and effort.
 * 4. The model's name, the context %, cache, speed and project fold into one "…" chip whose menu lists them,
 *    each row opening what its chip opens. The model chip keeps the approval mode's mark (it still opens the
 *    Model panel), and Send never folds.
 *
 * The row is measured rather than given fixed widths, since what it holds changes (a room has no model chip,
 * a project name can be long, reply speed is optional).
 */
export const COMPOSER_FOLDS = 4

/**
 * The first fold at which the row fits: `fits(level)` draws the row at `level` and says whether it fits. Past
 * the last fold, the last one: the row then scrolls nothing and hides what it can't hold.
 */
export function composerFold(fits: (level: number) => boolean): number {
  for (let level = 0; level < COMPOSER_FOLDS; level++) {
    if (fits(level)) return level
  }
  return COMPOSER_FOLDS
}

/** Measures `row` at each fold through its `data-fold` and leaves it at the first that fits. */
export function foldComposerRow(row: HTMLElement): number {
  const level = composerFold(at => {
    row.dataset.fold = String(at)
    // Half a pixel for subpixel widths, which round either way.
    return row.scrollWidth <= row.clientWidth + 0.5
  })
  row.dataset.fold = String(level)
  return level
}
