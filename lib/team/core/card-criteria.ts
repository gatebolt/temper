export function unknownCriterionProblem(given: readonly string[], onCard: readonly string[]): string | null {
  const unknown = given.find((id) => !onCard.includes(id));
  return unknown === undefined ? null : `${unknown} is not one of the card's criteria, ${onCard.join(', ')}`;
}
