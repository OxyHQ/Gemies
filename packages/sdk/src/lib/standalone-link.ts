/** A local preview for a message consisting of one web address. Never requests the destination. */
export function standaloneLink(text: string) {
  const value = text.trim();
  if (!/^(?:https?:\/\/|www\.)/iu.test(value) || /[\s\\<>"]/u.test(value)) return undefined;
  try {
    const destination = new URL(/^www\./iu.test(value) ? `https://${value}` : value);
    if (destination.username || destination.password) return undefined;
    return {
      url: destination.href,
      siteName: destination.host.replace(/^www\./iu, ''),
      title: value,
    };
  } catch {
    return undefined;
  }
}
