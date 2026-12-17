export class Deny extends Error {
  constructor(reason: string) { super(reason); this.name = 'Deny'; }
}
export const deny: (reason: string) => never = (reason) => { throw new Deny(reason); };
