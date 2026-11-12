export function normalizeBrowserAddress(value: string): string {
  const address = value.trim();
  if (!address) return "";
  if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(address)) {
    return `http://${address}`;
  }
  const hostnamePort = address.match(/^([a-z\d.-]+):\d+(?:[/?#]|$)/i);
  if (hostnamePort?.[1]?.includes(".")) return `https://${address}`;
  if (/^[a-z][a-z\d+.-]*:/i.test(address)) return address;
  return `https://${address}`;
}
