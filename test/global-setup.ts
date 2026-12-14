// Fails loudly when the suite runs without TZ=UTC, so date code cannot depend on the process time zone.
export default function setup(): void {
  if (process.env.TZ !== 'UTC') {
    throw new Error('Tests must run with TZ=UTC (use `npm test`)');
  }
}
