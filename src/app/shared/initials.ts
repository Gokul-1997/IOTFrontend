/** "Saran Kumar" → "SK": in a person's photo's place when there is none. */
export function initialsOf(name: unknown): string {
  return String(name ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
}

/** A name to show: the APIs send '--' (or nothing) where there is no operator. */
export function isPerson(name: unknown): boolean {
  const text = String(name ?? '').trim();
  return text !== '' && text !== '--';
}
