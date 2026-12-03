import { initialsOf, isPerson } from './initials';

/* A person's initials in their photo's place (4 Dec 2026). */
test('two initials from a name, one from a single word; nothing to go on is "?"', () => {
  expect(initialsOf('Saran Kumar')).toBe('SK');
  expect(initialsOf('  mano   ramadass  das ')).toBe('MR');
  expect(initialsOf('Ravi')).toBe('R');
  expect(initialsOf('')).toBe('?');
  expect(initialsOf(null)).toBe('?');
});

test('"--" or nothing is no operator', () => {
  expect(isPerson('Saran')).toBe(true);
  for (const none of ['--', '', '  ', null, undefined]) expect(isPerson(none)).toBe(false);
});
