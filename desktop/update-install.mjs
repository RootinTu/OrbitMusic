import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';

export async function launchUpdate(file, openPath, {
  platform = process.platform, executable = process.execPath,
  portable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
  exists = existsSync, start = spawn,
} = {}) {
  const dir = path.win32.dirname(executable);
  if (platform !== 'win32' || portable || !exists(path.win32.join(dir, 'Uninstall ORBIT Music.exe'))) {
    const error = await openPath(file);
    if (error) throw new Error(error);
    return;
  }

  // NSIS requires /D last and unquoted, even for paths containing spaces.
  // Use the installed executable's directory, never a renderer-supplied path.
  const child = start(file, ['--updated', '/S', '--force-run', `/D=${dir}`], {
    detached: true, stdio: 'ignore', windowsVerbatimArguments: true,
    argv0: `"${file}"`,
    cwd: path.win32.dirname(file),
  });
  await once(child, 'spawn');
  child.unref();
}
