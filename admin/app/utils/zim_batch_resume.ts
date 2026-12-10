/**
 * Resume cursor for batched ZIM extraction.
 *
 * The cursor is how many dirents the path-ordered walk has already finished. That
 * range does not start at `entry.index` (user entries begin at the 'C' namespace).
 * The seek itself happens in the separate zim-helper program (`articles --resume-at N`),
 * which reports a cursor past the end as the `cursor_past_end` error.
 */

export function hasResumeCursor(cursor: number | undefined): cursor is number {
  return typeof cursor === 'number' && Number.isInteger(cursor) && cursor > 0
}
