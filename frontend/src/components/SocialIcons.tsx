import clsx from "clsx";

/** Instagram and Facebook marks (lucide has no brand icons). */
export function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.2" cy="6.8" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M13.5 21v-7.6h2.6l.4-3h-3V8.5c0-.9.3-1.5 1.6-1.5h1.6V4.3c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.8v3h2.7V21h3Z" />
    </svg>
  );
}

const kindOf = (url: string): "instagram" | "facebook" | null => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (/(^|\.)instagram\.com$/.test(host)) return "instagram";
    if (/(^|\.)(facebook\.com|fb\.com)$/.test(host)) return "facebook";
  } catch { /* not a link */ }
  return null;
};

/** One saved social link shown as its network's icon; opens the profile in a new tab. */
export function SocialLinkIcon({ url, className }: { url: string; className?: string }) {
  const kind = kindOf(url);
  if (!kind) return null;
  const name = kind === "instagram" ? "Instagram" : "Facebook";
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={`${name}: ${url}`}
      aria-label={`Open ${name} profile`}
      className={clsx(
        "inline-flex h-9 w-9 items-center justify-center rounded-full text-white shadow-card transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
        kind === "instagram" ? "bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5]" : "bg-[#1877f2]",
        className,
      )}
    >
      {kind === "instagram" ? <InstagramIcon className="h-[18px] w-[18px]" /> : <FacebookIcon className="h-5 w-5" />}
    </a>
  );
}
