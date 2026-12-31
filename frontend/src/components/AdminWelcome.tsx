import { useAuth } from "../lib/auth";
import { useParentOverview } from "../lib/parent";

/**
 * The Overview title, for administrators and users: one quiet welcome line, naming whose dashboard it is. Normally that is the signed-in
 * account; when the parent company has another company open, it is that company's administrator.
 */
export default function AdminWelcome() {
  const { user, isParent, companyId, actingAs } = useAuth();
  const company = useParentOverview().data?.companies.find(c => c.company_id === companyId); // only ever filled for the parent
  if (!user) return <span className="invisible text-[26px] leading-tight sm:text-[26px] lg:text-[28px]">Welcome Back</span>; // keeps the line's height
  const other = isParent && Boolean(companyId) && !actingAs && !company?.is_parent; // until the list arrives, no name rather than the wrong one
  const name = ((other ? company && (company.admin_name || company.admin_email || company.display_name) : user.name) ?? "").trim().replace(/\s+/g, " ");
  return (
    // key: a different name gets a fresh line (and its entrance), never the previous one
    <span key={`${user.email} ${name}`} className="anim-page inline-block text-[26px] font-medium leading-tight sm:text-[26px] lg:text-[28px] motion-reduce:[animation:none]">
      Welcome back{name ? <>, <span className="text-gold-200 [text-shadow:0_1px_2px_rgba(4,25,29,0.35)]">{name}</span></> : ""} <span aria-hidden>👋</span>
    </span>
  );
}
