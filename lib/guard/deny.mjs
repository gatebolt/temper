export class Deny extends Error {
  constructor(reason) { super(reason); this.name = 'Deny'; }
}
export const deny = (reason) => { throw new Deny(reason); };
