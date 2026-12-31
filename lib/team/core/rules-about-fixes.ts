// What the Tech lead is told on the second Bug card for a test that still fails.
export const LOOK_AT_FIX_RULE = [
  'This card is the second try at a bug. Under "Earlier tries", take the last run that names a card: that card was the fix that did not help.',
  'Find it with `git log --grep "Temper-Card: <that ticket>$"`, read its diff, and run the steps of this card as far as you need.',
  "Say under why what the first fix changed, with a file and line, and why the test still fails. Say under differently what the next fix must do that the first one didn't.",
  'temper writes both on the card, and the Investigator starts from them.',
  'When that card has no commit, say that nothing was changed. Write no plan and change no code. When only the user can decide what is right, ask them.',
].join(' ');
