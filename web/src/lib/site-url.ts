// The site's public address, used wherever we print an absolute URL that
// other sites, crawlers and link previews will follow: metadataBase (og:url,
// og:image, twitter:image) and sitemap.xml.
//
// ⚠️ Never fall back to process.env.VERCEL_URL here. VERCEL_URL is the address
// of one specific deployment (e.g. transit-planner1-4ho6we273-…vercel.app).
// Vercel's Deployment Protection puts those addresses behind a login, so every
// link pointing at them redirects to vercel.com/login. We shipped that once:
// og:url, og:image and the whole sitemap led to a third-party login page, and
// VPN / company security filters flagged the site as malicious (looks like
// phishing).
// 📖 Learn: Vercel system env vars — https://vercel.com/docs/environment-variables/system-environment-variables
// 📖 Learn: Deployment Protection — https://vercel.com/docs/deployment-protection
//
// Why hardcode it rather than read it from the environment: staging
// (test.transitplanner.app) and local dev should still say the production
// address is the real one, and a missing env var can't quietly bring the bug
// back. NEXT_PUBLIC_BASE_URL still overrides it if you ever need to.
export const SITE_URL =
  process.env.NEXT_PUBLIC_BASE_URL ?? "https://www.transitplanner.app";
