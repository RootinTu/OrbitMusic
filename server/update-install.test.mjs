import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { launchUpdate } from '../desktop/update-install.mjs';

const file = 'C:/User Files/Temp/Setup.exe';
const dir = 'D:\\音乐 & 应用\\ORBIT Music';
const installed = {
  platform: 'win32', executable: dir + '\\ORBIT Music.exe', portable: false,
  exists: name => name === dir + '\\Uninstall ORBIT Music.exe',
};

test('installed update uses the actual directory and detaches only after spawn', async () => {
  let detached = false;
  await launchUpdate(file, assert.fail, {
    ...installed,
    start(name, args, options) {
      assert.equal(name, file);
      assert.deepEqual(args, ['--updated', '/S', '--force-run', '/D=' + dir]);
      assert.equal(options.windowsVerbatimArguments, true);
      assert.equal(options.detached, true);
      assert.equal(options.cwd, 'C:/User Files/Temp');
      const child = new EventEmitter();
      child.unref = () => { detached = true; };
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
  });
  assert.ok(detached);
});

test('installer launch failure propagates before quit', async () => {
  await assert.rejects(launchUpdate(file, assert.fail, {
    ...installed,
    start() {
      const child = new EventEmitter();
      queueMicrotask(() => child.emit('error', new Error('access denied')));
      return child;
    },
  }), /access denied/);
});

test('portable and unpacked builds never silently overwrite their runtime directory', async () => {
  for (const mode of [{ portable: true }, { exists: () => false }]) {
    let opened;
    await launchUpdate(file, async name => { opened = name; }, {
      ...installed, ...mode, start: assert.fail,
    });
    assert.equal(opened, file);
  }
});
