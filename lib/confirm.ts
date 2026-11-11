/** True when a typed answer to a Y/N prompt means yes (`y` or `yes`, any case, surrounding space ignored). */
export function isConfirmed(answer: string): boolean {
  return ['y', 'yes'].includes(answer.trim().toLowerCase());
}
