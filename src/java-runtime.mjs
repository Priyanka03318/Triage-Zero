import { readFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

export async function withJavaMajor(env, major) {
  if (major === undefined) return env;
  if (major !== 17 && major !== 21) throw Error('Supported Java versions are 17 and 21');
  const setting = `FPR_JAVA_${major}_HOME`;
  const home = env[setting] ?? env.JAVA_HOME;
  if (!home || !isAbsolute(home)) throw Error(`Set ${setting} to an installed JDK ${major}`);
  const release = await readFile(join(home, 'release'), 'utf8').catch(() => '');
  if (Number(/^JAVA_VERSION="(\d+)/m.exec(release)?.[1]) !== major) {
    throw Error(`Set ${setting} to an installed JDK ${major}`);
  }
  // Windows environment names are case insensitive, so preserve the spelling of Path.
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH';
  return { ...env, JAVA_HOME: home, [pathKey]: [join(home, 'bin'), env[pathKey]].filter(Boolean).join(delimiter) };
}
