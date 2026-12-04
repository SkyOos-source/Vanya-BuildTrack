export function isAllowedOrigin(
  origin: string | undefined,
  host: string | undefined,
  protocol: string,
  configuredOrigins: readonly string[]
): boolean {
  if (!origin) return true;

  try {
    const originUrl = new URL(origin);
    const normalizedHost = host?.toLowerCase();
    const normalizedProtocol = protocol.trim().toLowerCase().replace(/:$/, "");
    if (normalizedHost && originUrl.host.toLowerCase() === normalizedHost &&
      originUrl.protocol === `${normalizedProtocol}:`) {
      return true;
    }
    return configuredOrigins.includes(originUrl.origin);
  } catch {
    return false;
  }
}
