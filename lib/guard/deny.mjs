// A guard check throws a Deny; decide turns it into its answer.
export class Deny extends Error {
  constructor(reason) { super(reason); this.name = 'Deny'; }
}
export const deny = (reason) => { throw new Deny(reason); };
