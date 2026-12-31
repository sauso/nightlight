import { createTranslator, ENGLISH, tk } from './i18n.js';

const english = createTranslator(ENGLISH);
const DNS_ERRORS = { not_found: tk('remoteAccess.dns.notFound'), timeout: tk('remoteAccess.dns.timeout'), failed: tk('remoteAccess.dns.failed') };

export function hostSentence(entry, t = english) {
  if (entry.error) {
    const reason = t(Object.hasOwn(DNS_ERRORS, entry.error) ? DNS_ERRORS[entry.error] : DNS_ERRORS.failed);
    return t('remoteAccess.host.error', { host: entry.host ?? '', reason });
  }
  if (!entry.addresses.length) return t('remoteAccess.host.noAddresses', { host: entry.host ?? '' });
  return entry.kind === 'ip'
    ? t('remoteAccess.host.ip', { host: entry.host ?? '', addresses: entry.addresses.join(', ') })
    : t('remoteAccess.host.resolves', { host: entry.host ?? '', addresses: entry.addresses.join(', ') });
}

export function buildChecklist({ setup, network, via, result, protocol, canTest = true }, t = english) {
  if (!setup) return [];
  const hosts = setup.public_hosts || [];
  // The server looks up at most 10 hosts but `public_host_count` is how many are configured (an older server omits it).
  // An unchecked host beyond the cap must never read as fine (Codex review of #1025, verified with 11 hosts).
  const total = setup.public_host_count ?? hosts.length;
  const capped = total > hosts.length;
  const resolved = !capped && hosts.length > 0 && hosts.every((entry) => entry.error === null && entry.addresses?.length > 0);
  const error = hosts.find((entry) => entry.error);
  const cloudflare = hosts.find((entry) => entry.behind_cloudflare === true);
  const cloudflareKnown = resolved && hosts.every((entry) => entry.behind_cloudflare === false);
  const remoteResult = network === 'remote' && result && ['connected', 'failed', 'timeout'].includes(result.outcome);
  const udp = remoteResult && result.outcome === 'connected' && result.protocol?.toLowerCase() === 'udp';
  // Connected but the selected candidate's transport is unknown: not a failure, not proof either.
  const udpUnknown = remoteResult && result.outcome === 'connected' && !result.protocol;
  return [
    {
      id: 'https',
      status: protocol === 'https:' ? 'ok' : protocol === 'http:' && network === 'remote' ? 'check' : 'unchecked',
      text: protocol === 'https:' ? t('remoteAccess.check.https')
        : protocol === 'http:' && network === 'remote' ? t('remoteAccess.check.httpRemote')
          : t('remoteAccess.check.httpHome'),
    },
    {
      id: 'public_host',
      status: !setup.public_host_set || error ? 'check' : resolved ? 'ok' : 'unchecked',
      text: !setup.public_host_set ? t('remoteAccess.check.noPublicHost')
        : error ? hostSentence(error, t)
          : resolved ? (hosts.length === 1 ? t('remoteAccess.check.hostResolves', { hosts: hosts.map((entry) => entry.host).join(', ') }) : t('remoteAccess.check.hostsResolve', { hosts: hosts.map((entry) => entry.host).join(', ') }))
            : capped ? t('remoteAccess.check.hostsCapped', { count: hosts.length, total })
              : t('remoteAccess.check.hostUnchecked'),
    },
    {
      id: 'cloudflare',
      status: !setup.public_host_set ? 'unchecked' : cloudflare ? 'check' : cloudflareKnown ? 'ok' : 'unchecked',
      text: !setup.public_host_set ? t('remoteAccess.check.setPublicHost')
        : cloudflare ? t('remoteAccess.check.cloudflareProxy', { host: cloudflare.host ?? '' })
          : cloudflareKnown ? t('remoteAccess.check.cloudflareClear')
            : t('remoteAccess.check.cloudflareUnknown'),
    },
    {
      id: 'udp',
      // "Outside your home" is Nightlight's reading of this device's address, which depends on TRUST_PROXY: a forged
      // forwarded address under a loose setting can read as remote (verified by Codex on #1025), so the OK says so.
      status: !remoteResult ? 'unchecked' : udpUnknown ? 'unchecked' : udp ? 'ok' : 'check',
      text: !remoteResult ? (canTest ? t('remoteAccess.check.runTest') : t('remoteAccess.check.startThenTest'))
        : udpUnknown ? t('remoteAccess.check.udpUnknown')
          : udp ? t('remoteAccess.check.udpWorks')
            : t('remoteAccess.check.udpFailed'),
    },
    {
      id: 'proxy',
      status: via === 'proxy' ? 'check' : 'unchecked',
      text: via === 'proxy' ? t('remoteAccess.check.untrustedProxy')
        : t('remoteAccess.check.noUntrustedProxy'),
    },
  ];
}
