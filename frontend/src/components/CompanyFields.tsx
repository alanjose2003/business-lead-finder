import { useId, type InputHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";

/** A short gold rule and caption that starts a group of fields. */
export function SectionTitle({ children }: { children: string }) {
  return (
    <h3 className="flex items-center gap-2 text-[12px] font-semibold text-gold-200 sm:col-span-2">
      {children}
      <span aria-hidden className="h-px flex-1 bg-gradient-to-r from-gold-400/50 to-transparent" />
    </h3>
  );
}

/** A labelled input with an icon, styled for the dark company popups. */
export function IconField({ icon: Icon, label, wide, optional, ...input }: { icon: LucideIcon; label: string; wide?: boolean; optional?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-white/70">
        {label}{optional && <span className="ml-1 font-normal text-white/40">Optional</span>}
      </label>
      <div className="group relative">
        <Icon aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold-400/70 group-focus-within:text-gold-200" />
        <input id={id} {...input}
          className="h-9 w-full rounded-xl border border-white/15 bg-black/20 pl-9 pr-3 text-sm text-white shadow-[inset_0_1px_3px_rgb(0_0_0/0.35)] outline-none transition placeholder:text-white/30 hover:border-gold-400/45 focus:border-gold-400 focus:ring-2 focus:ring-gold-400/25" />
      </div>
    </div>
  );
}

/** The gold action button of the company popups. */
export const goldButton = "!border-transparent !bg-gradient-to-b !from-gold-200 !to-gold-400 !text-forest-950 !font-semibold hover:!brightness-105";
