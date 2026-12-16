/** Filter by name before reading any values, including for live tests and their SDK peers. */
export function isolatedProcessEnv(shell: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of Object.keys(shell)) {
    // Removing GIT_CONFIG_KEY_n alone leaves Git unable to parse the inherited config.
    if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/i.test(name)) continue;
    if (/API_KEY|_KEY(_\d+)?$|_TOKEN$|^ELECTRON_RUN_AS_NODE$/i.test(name)) continue;
    const value = shell[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}
