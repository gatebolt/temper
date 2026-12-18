// Run by test/vm-pty.test.ts in a pseudo-terminal: `ask.ts <scene> <file>`. The answers go to the file, so that
// nothing of a secret is on the screen unless the prompts put it there.
import { writeFileSync } from 'node:fs';
import { realVm } from '../../lib/vm/context.ts';
import { Cancelled } from '../../lib/vm/terminal.ts';

const [scene, file] = process.argv.slice(2);
const vm = realVm();
const answers: unknown[] = [];
const keep = async (answer: Promise<unknown>) => answers.push(await answer);
const scenes: Record<string, () => Promise<unknown>> = {
  async two() {
    await keep(vm.term.secret('First:'));
    await keep(vm.term.secret('Second:'));
  },
  async between() {
    await keep(vm.term.secret('First:'));
    vm.out('working');
    await vm.sleep(400);
    await keep(vm.term.secret('Second:'));
    vm.out('working again');
    await vm.sleep(400);
  },
  async ahead() {
    vm.out('working');
    await vm.sleep(400);
    await keep(vm.term.secret('First:'));
  },
  async mixed() {
    await keep(vm.term.ask('URL:'));
    await keep(vm.term.secret('Key:'));
    await keep(vm.term.confirm('Sure?'));
  },
  async talk() {
    for (;;) {
      vm.out('talking');
      await vm.sleep(20);
    }
  },
  async quit() {
    await keep(vm.term.secret('First:'));
    process.kill(process.pid, 'SIGQUIT');
    await vm.sleep(5000);
  },
  async hangup() {
    vm.signal.addEventListener('abort', () => keep(Promise.resolve('told')));
    const opts = { timeoutMs: 8000, evenCancelled: true };
    const running = vm.run('sh', ['-c', 'sleep 1; echo whole'], opts);
    vm.out('working');
    await keep(running.then((r) => r.stdout));
    for (let n = 0; n < 5; n++) {
      vm.out('to nobody');
      vm.err('to nobody');
      await vm.sleep(50, { evenCancelled: true });
    }
    await keep(Promise.resolve('finished'));
  },
  async stubborn() {
    await keep(vm.term.secret('First:'));
    vm.out('working');
    const loop = 'trap "" TERM INT; echo $$ > "$0"; while :; do sleep 0.1; done';
    await vm.run('sh', ['-c', loop, `${file}.pid`]);
  },
};
let code = 0;
try {
  await scenes[scene]();
} catch (err) {
  if (!(err instanceof Cancelled)) throw err;
  code = 130;
} finally {
  vm.term.close();
  writeFileSync(file, JSON.stringify(answers));
}
process.exit(code);
