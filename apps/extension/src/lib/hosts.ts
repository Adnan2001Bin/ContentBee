/* The platform hosts for code that runs INSIDE the platform's page (the driver runner). It must not import the
   protocol module (that would bundle zod into every page the extension opens). A unit test checks these agree with
   PLATFORM_HOSTS / AVATAR_HOSTS in @contentbee/shared/rules/browser-protocol, so the protocol stays the one source. */
export const HOSTS = {
  facebook: ["www.facebook.com", "facebook.com", "m.facebook.com", "business.facebook.com", "web.facebook.com"],
  instagram: ["www.instagram.com", "instagram.com"],
  linkedin: ["www.linkedin.com", "linkedin.com"],
} as const;
export const AVATAR = [/\.fbcdn\.net$/, /\.cdninstagram\.com$/, /^scontent[\w.-]*\.(xx\.)?fbcdn\.net$/, /^media\.licdn\.com$/, /^media-exp\d*\.licdn\.com$/];

export function onPlatform(url: string, platform: keyof typeof HOSTS): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && (HOSTS[platform] as readonly string[]).includes(u.hostname);
  } catch {
    return false;
  }
}

export function avatarOk(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && AVATAR.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}
