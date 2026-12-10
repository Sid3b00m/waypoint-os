import type { BenchmarkType } from '../../types/benchmark'

/**
 * How a benchmark result's headline score should be presented. A partial run
 * (System Only / AI Only) is NOT the Waypoint Score -- the Waypoint Score is the full
 * benchmark composite -- so partial results are relabelled and flagged to avoid
 * users mistaking a partial number for their Waypoint Score. The stored score for
 * a partial run is already renormalized to that category's own 0-100 range
 * (see BenchmarkService._calculateWaypointScore).
 */
export function getScoreDisplay(type: BenchmarkType): {
  label: string
  isPartial: boolean
  /** Which full benchmark to run to get the real Waypoint Score, for the CTA copy. */
  cta: string
} {
  switch (type) {
    case 'system':
      return {
        label: 'System Score',
        isPartial: true,
        cta: 'This is a partial result, not your Waypoint Score. Run a Full Benchmark to get your Waypoint Score.',
      }
    case 'ai':
      return {
        label: 'AI Score',
        isPartial: true,
        cta: 'This is a partial result, not your Waypoint Score. Run a Full Benchmark to get your Waypoint Score.',
      }
    default:
      return { label: 'Waypoint Score', isPartial: false, cta: '' }
  }
}
