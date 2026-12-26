import { useAuth } from "../lib/auth";

/** The administrator's Overview title: one quiet welcome line. Uses the session already in memory: no request. */
export default function AdminWelcome() {
  const { user } = useAuth();
  if (!user) return <span className="invisible text-[26px] leading-tight sm:text-[30px] lg:text-[34px]">Welcome back</span>; // keeps the line's height
  const name = (user.name ?? "").trim().replace(/\s+/g, " "); // full name from the Google profile
  return (
    // key: a different account gets a fresh line (and its entrance), never the previous name
    <span key={user.email} className="anim-page inline-block text-[26px] font-medium leading-tight sm:text-[30px] lg:text-[34px] motion-reduce:[animation:none]">
      Welcome back{name ? <>, <span className="text-gold-200 [text-shadow:0_1px_2px_rgba(4,25,29,0.35)]">{name}</span></> : ""} <span aria-hidden>👋</span>
    </span>
  );
}
