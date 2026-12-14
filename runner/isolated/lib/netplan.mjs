// Network isolation that can be PROVEN BEFORE anything starts.
// 1) VM path (preferred): the guest's only NIC is QEMU user-mode networking with restrict=on, built here and asserted before exec.
//    Docker, Supabase and the database all live inside that guest, so there is no "normal Docker network" to fall back to.
// 2) Host-Docker path (BLOCKED): would need a host firewall rule; kept only as a pure, tagged, reviewable description.
import os from 'node:os';

export const expand = p => p.replace(/^~(?=\/)/, os.homedir());

export function buildVmArgv(cfg) {
  const v = cfg.vm;
  return [expand(v.qemu), '-enable-kvm', '-machine', 'q35', '-cpu', 'host', '-m', String(v.memoryMb), '-smp', String(v.cpus), '-nodefaults', '-no-user-config', '-display', 'none', '-serial', 'none',
    '-drive', `file=${expand(v.image)},if=virtio,format=qcow2,snapshot=on`,
    '-device', 'virtio-net-pci,netdev=n0',
    '-netdev', `user,id=n0,restrict=on,hostfwd=tcp:127.0.0.1:${v.sshPort}-:22,hostfwd=tcp:127.0.0.1:${v.apiPort}-:54321`];
}

const ALLOWED_NETDEV_KEYS = new Set(['id', 'restrict', 'hostfwd']);
const FORBIDDEN_FLAGS = ['-net', '-nic', '-virtfs', '-fsdev', '-chardev', '-usb', '-device', '-drive', '-netdev', '-hostfwd', '-redir', '-smb', '-tftp', '-bootp'];

// Returns problems[]; empty means the argv gives the guest no route to anything but host->guest forwards on 127.0.0.1.
export function assertIsolatedVmArgv(argv, cfg) {
  const problems = [];
  const flags = argv.slice(1).filter(a => a.startsWith('-'));
  if (!/qemu-system/.test(argv[0] ?? '')) problems.push('argv[0] is not qemu-system');
  if (!flags.includes('-nodefaults')) problems.push('-nodefaults missing (a default NIC could appear)');
  for (const f of flags) if (['-net', '-nic', '-virtfs', '-fsdev', '-chardev', '-usb', '-smb', '-tftp', '-bootp', '-redir'].includes(f)) problems.push(`forbidden flag ${f}`);
  const val = flag => argv.flatMap((a, i) => (a === flag ? [argv[i + 1]] : []));
  const netdevs = val('-netdev');
  if (netdevs.length !== 1) problems.push(`expected exactly one -netdev, found ${netdevs.length}`);
  for (const nd of netdevs) {
    const [type, ...opts] = nd.split(',');
    if (type !== 'user') problems.push(`netdev type ${type} is not user-mode`);
    const o = opts.map(x => x.split('=')); const keys = o.map(([k]) => k);
    for (const k of keys) if (!ALLOWED_NETDEV_KEYS.has(k)) problems.push(`netdev option "${k}" is not allowed`);
    if (!o.some(([k, v]) => k === 'restrict' && v === 'on')) problems.push('netdev lacks restrict=on');
    const want = new Set([`tcp:127.0.0.1:${cfg.vm.sshPort}-:22`, `tcp:127.0.0.1:${cfg.vm.apiPort}-:54321`]);
    const got = o.filter(([k]) => k === 'hostfwd').map(([, v]) => v);
    for (const g of got) if (!want.has(g)) problems.push(`hostfwd ${g} is not on the allowlist (127.0.0.1 only; ssh + API)`);
    if (got.length !== want.size) problems.push('hostfwd set differs from the allowlist');
  }
  const devices = val('-device');
  if (devices.length !== 1 || !/^virtio-net-pci,netdev=n0$/.test(devices[0] ?? '')) problems.push('expected exactly one virtio-net-pci device bound to n0');
  const drives = val('-drive');
  if (drives.length !== 1 || !/snapshot=on/.test(drives[0] ?? '')) problems.push('the single disk must use snapshot=on (disposable, writes discarded)');
  void FORBIDDEN_FLAGS;
  return problems;
}

// ---- Host-Docker path (BLOCKED until the CLI's network reuse is proven AND you approve a firewall change) ----
export const taggedRule = (subnet, tag) => ['iptables', '-I', 'DOCKER-USER', '-s', subnet, '!', '-d', subnet, '-m', 'comment', '--comment', tag, '-j', 'DROP'];
export const deleteRule = (subnet, tag) => ['iptables', '-D', 'DOCKER-USER', '-s', subnet, '!', '-d', subnet, '-m', 'comment', '--comment', tag, '-j', 'DROP'];

// From the text of `iptables -S DOCKER-USER`: the delete commands for rules carrying OUR tag only. Untagged rules are never touched.
export function undoPlan(iptablesSOutput, tag) {
  return iptablesSOutput.split('\n')
    .filter(l => l.startsWith('-A DOCKER-USER ') && (l.includes(`--comment ${tag} `) || l.includes(`--comment "${tag}" `) || l.endsWith(`--comment ${tag}`)))
    .map(l => ['iptables', ...l.replace(/^-A /, '-D ').replace(/"/g, '').split(/\s+/).filter(Boolean)]);
}
