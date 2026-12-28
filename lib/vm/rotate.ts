import { parseArgs } from 'node:util';
import { UsageError } from '../cli.ts';
import { LOGOUT_FIX, keyringChecks, printChecks, savedLogin } from './checks.ts';
import type { Vm } from './context.ts';
import { NOT_INSTALLED, STOPPED, pausedNote } from './control.ts';
import { bringUp, finishesFirst, printDown, whileIdle } from './drain.ts';
import { finishing } from './finishing.ts';
import { CommandRunning, lockHolder, lockedInTurn, runningText } from './lock.ts';
import type { Command } from './main.ts';
import { SECRETS } from './secrets.ts';
import type { Secret } from './secrets.ts';
import { Cancelled } from './terminal.ts';

// Null when the watcher doesn't stay up. That case is reported here.
async function restart(vm: Vm): Promise<string | null> {
  // A watcher that is switched on but down is started too: it may have ended because of the old secret.
  const outcome = await bringUp(vm, 'restart');
  if (outcome.state === 'up') return 'Saved, and the watcher runs with it.';
  if (outcome.state !== 'down') return `Saved. ${outcome.state === 'off' ? STOPPED : NOT_INSTALLED}`;
  printDown(vm, 'The new one is saved', outcome);
  return null;
}

async function rotateSecret<T>(vm: Vm, secret: Secret<T>, now: boolean): Promise<number> {
  // Before anything is typed. It is not held at the prompt, which can be left open for ever.
  const holder = lockHolder(vm.home);
  if (holder) throw new CommandRunning(runningText(holder));
  if (secret.id === 'github') {
    const keyring = await keyringChecks(vm, LOGOUT_FIX.rotate);
    if (vm.signal.aborted) throw new Cancelled();
    if (keyring.length) {
      printChecks(vm, keyring);
      vm.err(secret.unsaved);
      return 1;
    }
  }
  if (secret.id === 'kaneo') {
    const saved = savedLogin(vm);
    if ('result' in saved) {
      printChecks(vm, [saved]);
      vm.err('Nothing was saved.');
      return 1;
    }
  }
  const value = await secret.ask(vm);
  const [own, ...lacking] = await secret.test(vm, value);
  vm.out(`Testing it… ${own.found}.`);
  if (own.fix) vm.out(`  Fix: ${own.fix}`);
  printChecks(vm, lacking);
  if (own.result !== 'ok') {
    vm.err(secret.unsaved);
    return 1;
  }
  if (lacking.some((c) => c.access) && !(await vm.term.confirm('Keep this one all the same?'))) {
    vm.err(secret.unsaved);
    return 1;
  }

  const { saved, isSame } = await lockedInTurn(vm, 'rotate', async (own) => {
    const old = await secret.stored(own);
    const save = () => secret.save(finishing(own), value);
    const saveAndRestart = async () => {
      await save();
      return restart(own);
    };
    const result = { isSame: old !== null && secret.isSame(old, value) };
    if (secret.restart) {
      const text = await whileIdle(own, 'rotate', { now }, () => finishesFirst(own, saveAndRestart));
      return { ...result, saved: text };
    }
    if (own.signal.aborted) throw new Cancelled();
    await save();
    return { ...result, saved: 'Saved. The watcher uses it from now on.' };
  });
  if (saved === null) return vm.signal.aborted ? 130 : 1;
  vm.out(saved);
  const paused = secret.restart && pausedNote(vm);
  if (paused) vm.out(paused);
  const shown = ['GH_TOKEN', 'GITHUB_TOKEN'].find((name) => vm.env[name]);
  if (secret.id === 'github' && shown) {
    vm.out(`${shown} is set in this shell, where gh uses it in place of the stored one.`);
  }
  vm.out(isSame ? secret.same : secret.revoke);
  return vm.signal.aborted ? 130 : 0;
}

export const rotate: Command = {
  name: 'rotate',
  summary: "Replace the GitHub token or AI Snr Dev's Kaneo password.",
  help: `Usage: temper rotate <github|kaneo> [--now]

Replace the GitHub token or AI Snr Dev's Kaneo password.

It asks for the new one, tests it, and saves it only when it works. The
watcher uses a new GitHub token at once.

Change AI Snr Dev's password in this order:
  1. temper pause
  2. Wait until temper status says "Building: nothing".
  3. Change the password in Kaneo.
  4. temper rotate kaneo
  5. temper resume
Otherwise the card being built stops and goes to Blocked: the old password
stops working at once, and each role signs in with it.

The watcher restarts to use the new password, after the card being built. --now
restarts it at once: a card being built is cut off and goes to Blocked, and is
not built again until you act on its NEEDS YOU comment. A pull request being
opened is opened after the next start.

To change the Kaneo URL or the email instead: rm ~/.config/temper/kaneo-bot,
then temper install.`,
  async run(args, vm) {
    const { values, positionals } = parseArgs({
      args,
      options: { now: { type: 'boolean', default: false } },
      allowPositionals: true,
    });
    const [which, ...more] = positionals;
    if (!more.length && which === 'github') return rotateSecret(vm, SECRETS.github, values.now);
    if (!more.length && which === 'kaneo') return rotateSecret(vm, SECRETS.kaneo, values.now);
    throw new UsageError('say which one: temper rotate github or temper rotate kaneo');
  },
};
