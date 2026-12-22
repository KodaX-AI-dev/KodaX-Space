export function createPackagedShellProbeToolInput(command, platform = process.platform) {
  // The SDK timeout covers Windows sandbox authorization, execution, and Job-drain attestation.
  return platform === 'win32' ? { command, timeout: 180 } : { command };
}

const ACCOUNT_PREFIX = 'USER=';

/** The marker proves the command ran; on Windows its account line proves which principal ran it. */
export function createPackagedShellProbeScript(marker, platform = process.platform) {
  return platform === 'win32'
    ? "if ($env:ELECTRON_RUN_AS_NODE) { exit 41 }; [Console]::Out.Write('" +
        ACCOUNT_PREFIX +
        "' + [Environment]::UserName + [char]10 + '" +
        marker +
        "')"
    : 'if [ -n "$ELECTRON_RUN_AS_NODE" ]; then exit 41; fi; printf ' + marker;
}

/** The Host reports the command, its exit code, then the output. */
export function readPackagedShellProbeOutput(lines, marker, platform = process.platform) {
  const rest = [...lines];
  if (rest.pop() !== marker) return undefined;
  const account = /^USER=(.+)$/.exec(rest.at(-1) ?? '')?.[1].trim() || undefined;
  if (account) rest.pop();
  if (platform === 'win32' && !account) return undefined;
  return rest.pop() === 'Exit: 0' ? { account } : undefined;
}

export function getPackagedShellProbeBackend(observations) {
  const observation = observations.at(-1);
  if (!observation) return undefined;
  if (
    observation.state === 'applied' &&
    observation.policyId === 'kodax-workspace-shell-v1' &&
    ['windows-restricted-user', 'macos-seatbelt', 'linux-bubblewrap'].includes(observation.backend)
  )
    return observation.backend;
  if (
    observation.state === 'fallback' &&
    observation.execution === 'normal_permission_policy' &&
    [
      'not_ready',
      'prepare_failed',
      'backend_failed',
      'session_reset_pending',
      'acl_transition_pending',
    ].includes(observation.reason)
  )
    return 'normal-permission-policy';
  return undefined;
}

const STATISTICS_UNAVAILABLE = 'storage was unavailable';

/**
 * The Windows backend grants its single-use account access with inheritable ACEs. That also
 * changes the change time of every file below the agent home, the execution statistics journal
 * included, and the SDK then reads its own journal as replaced. The command still runs
 * sandboxed, but its sandbox observation is not recorded; the account that ran it is.
 */
export function getPackagedShellProbeAccountBackend({
  platform,
  observations,
  issues,
  account,
  user,
}) {
  if (platform !== 'win32' || !Array.isArray(observations) || observations.length || !user)
    return undefined;
  if (!issues.some((issue) => issue.includes(STATISTICS_UNAVAILABLE))) return undefined;
  return account && account.toLowerCase() !== user.toLowerCase()
    ? 'windows-restricted-user'
    : undefined;
}
