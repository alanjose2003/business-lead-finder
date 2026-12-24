import { useEffect, useRef, type CSSProperties } from "react";
import { Navigate } from "react-router-dom";
import { AlertCircle, ArrowLeft, Loader2, ShieldCheck, UserRound } from "lucide-react";
import { useAuth } from "../lib/auth";
import { Attribution } from "../components/Layout";
import logo from "../assets/creztio-logo.jpg";
import { desktop } from "../lib/desktop";
import { homePath, type Role } from "../lib/roles";

/** Staggered entrance delay for the n-th element. */
const delay = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` });

const CHOICES: { role: Role; title: string; text: string; cta: string; Icon: typeof ShieldCheck }[] = [
  { role: "ADMIN", title: "Admin Login", text: "Manage the entire application", cta: "Continue as Admin", Icon: ShieldCheck },
  { role: "USER", title: "User Login", text: "Access your personal workspace", cta: "Continue as User", Icon: UserRound },
];

const primaryButton = "flex h-11 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-forest-600 to-forest-700 text-sm font-medium text-white shadow-[inset_0_-2px_0_var(--color-gold-500),0_8px_24px_-8px_rgb(198_161_91/0.45)]";

export default function Login() {
  const { user, can, restoring, gsiReady, checking, error, signInWithBrowser, loginRole, chooseLoginRole } = useAuth();
  const buttonRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = buttonRef.current;
    if (desktop || !gsiReady || !el || !window.google || !loginRole) return;
    el.innerHTML = "";
    // Google's button takes a fixed width (200–400px); match the panel's content width.
    const width = Math.max(200, Math.min(400, Math.floor(el.parentElement?.clientWidth ?? 320)));
    window.google.accounts.id.renderButton(el, {
      // Google draws this button in its own frame: only its preset theme/shape can be chosen.
      theme: "filled_black", size: "large", text: "signin_with", shape: "pill", width,
    });
  }, [gsiReady, user, loginRole, checking]);

  if (user) return <Navigate to={homePath(can)} replace />;

  const choose = (role: Role) => {
    chooseLoginRole(role);
    // The desktop app has no Google button: the browser sign-in starts straight away.
    if (desktop) void signInWithBrowser();
  };
  const chosen = CHOICES.find(c => c.role === loginRole);

  return (
    <div className="relative flex min-h-full flex-col overflow-hidden bg-forest-950 text-white">
      <LoginBackground />

      {/* Content sits directly on the background (no isolating layer) so the logo's black blends away. */}
      <main className="relative flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-8 sm:py-14">
        <div className="flex w-full max-w-[440px] flex-col items-center text-center">
          <img
            src={logo} alt="Creztio" width={1581} height={314} draggable={false}
            className="logo-on-dark login-logo h-9 w-auto select-none sm:h-11"
          />

          <h1 className="login-rise mt-7 text-[28px] font-semibold leading-tight tracking-tight sm:text-[34px]" style={delay(180)}>
            Business Lead Finder
          </h1>
          {/* Glass panel. It does not float: moving it makes Google's embedded sign-in button shimmer. */}
          <div className="relative mt-9 w-full">
            <div aria-hidden className="login-glow pointer-events-none absolute -inset-10 rounded-[40px] bg-[radial-gradient(closest-side,rgb(198_161_91/0.20),rgb(15_85_96/0.18)_55%,transparent)]" />

            <section className="login-glass login-glass-surface relative overflow-hidden rounded-2xl px-6 py-7 text-left sm:px-8 sm:py-8" aria-labelledby="login-heading">
              {/* light reflections */}
              <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-gold-400/60 to-transparent" />
              <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
                <div className="login-sheen absolute -inset-y-10 left-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/[0.05] to-transparent" />
              </div>

              <div className="relative">
                <h2 id="login-heading" className="login-rise text-2xl font-semibold tracking-tight" style={delay(520)}>Welcome Back</h2>
                <p className="login-rise mt-1.5 text-sm text-white/65" style={delay(590)}>
                  {chosen ? `Signing in with ${chosen.title.toLowerCase()}.` : "Choose how you want to sign in."}
                </p>

                <div className="login-rise my-6 flex items-center gap-3" style={delay(660)} aria-hidden>
                  <span className="h-px flex-1 bg-gradient-to-r from-transparent to-gold-500/50" />
                  <span className="h-1.5 w-1.5 rotate-45 bg-gold-500" />
                  <span className="h-px flex-1 bg-gradient-to-l from-transparent to-gold-500/50" />
                </div>

                <div className="login-rise" style={delay(730)}>
                  {restoring ? (
                    <span className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.06] text-sm text-white/70" aria-live="polite">
                      <Loader2 className="h-4 w-4 animate-spin text-gold-400" /> Restoring your session…
                    </span>
                  ) : !loginRole ? (
                    <div className="space-y-3">
                      {CHOICES.map(({ role, title, text, cta, Icon }) => (
                        <button
                          key={role} type="button" onClick={() => choose(role)} disabled={checking}
                          className="group flex w-full items-center gap-4 rounded-xl border border-white/12 bg-white/[0.05] px-4 py-3.5 text-left transition duration-200 ease-out hover:-translate-y-0.5 hover:border-gold-400/60 hover:bg-white/[0.09] hover:shadow-[0_10px_28px_-12px_rgb(198_161_91/0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400/70 active:translate-y-0 active:scale-[0.99] disabled:opacity-60"
                        >
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-forest-600 to-forest-800 text-gold-300 ring-1 ring-gold-400/45 transition duration-200 group-hover:ring-gold-300/80">
                            <Icon className="h-5 w-5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[15px] font-semibold leading-tight">{title}</span>
                            <span className="mt-0.5 block text-[13px] text-white/60">{text}</span>
                            <span className="mt-2 inline-flex items-center rounded-full border border-gold-400/40 bg-gold-500/10 px-3 py-1 text-xs font-medium text-gold-200 transition-colors group-hover:bg-gold-500/20">{cta}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-3" aria-live="polite">
                      {checking ? (
                        <span className={primaryButton}>
                          <Loader2 className="h-4 w-4 animate-spin text-gold-400" /> Checking access…
                        </span>
                      ) : desktop ? (
                        <button type="button" onClick={() => void signInWithBrowser()} className={`${primaryButton} transition hover:-translate-y-0.5`}>
                          Sign in with Google (opens your browser)
                        </button>
                      ) : gsiReady ? (
                        <div
                          ref={buttonRef}
                          className="flex min-h-11 justify-center rounded-full transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-[0_10px_28px_-8px_rgb(198_161_91/0.55)] active:translate-y-0 active:scale-[0.99]"
                        />
                      ) : !error ? (
                        <span className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.06] text-sm text-white/70">
                          <Loader2 className="h-4 w-4 animate-spin text-gold-400" /> Loading Google Sign-In…
                        </span>
                      ) : null}
                      {!checking && (
                        <button type="button" onClick={() => chooseLoginRole(null)} className="mx-auto flex items-center gap-1.5 text-xs text-white/55 transition-colors hover:text-gold-300">
                          <ArrowLeft className="h-3.5 w-3.5" /> Choose a different login
                        </button>
                      )}
                    </div>
                  )}

                  {error && (
                    <p role="alert" className="anim-pop mt-4 flex items-start gap-2 rounded-control border border-danger-400/40 bg-danger-900/40 px-3 py-2.5 text-sm text-danger-100">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-300" /> <span>{error}</span>
                    </p>
                  )}
                </div>

                <p className="login-rise mt-6 flex items-center justify-center gap-1.5 text-xs text-white/55" style={delay(800)}>
                  <ShieldCheck className="h-3.5 w-3.5 text-gold-400" /> Only approved Google accounts can sign in.
                </p>
              </div>
            </section>
          </div>
        </div>
      </main>

      <footer className="login-fade relative px-5 pb-6 text-center" style={delay(900)}>
        <p className="flex items-center justify-center gap-2 text-[11px] font-medium uppercase tracking-[0.18em] text-gold-400/80">
          <span className="h-1 w-1 rotate-45 bg-gold-500" /> Smarter Business Discovery <span className="h-1 w-1 rotate-45 bg-gold-500" />
        </p>
        <p className="mt-2 text-xs text-white/40">© {new Date().getFullYear()} Business Lead Finder</p>
        <div className="mt-2"><Attribution dark /></div>
      </footer>
    </div>
  );
}

/* --------------------------------- background --------------------------------- */

// Fixed (not random) so the layout is stable between renders. Every other one is hidden on phones.
const PARTICLES = Array.from({ length: 18 }, (_, i) => ({
  left: (i * 37 + 7) % 100,
  bottom: (i * 23) % 40 - 10,
  size: 2 + (i % 3),
  duration: 14 + ((i * 7) % 12),
  delay: -((i * 2.3) % 18),
  drift: ((i % 5) - 2) * 14,
  opacity: 0.35 + ((i * 13) % 50) / 100,
}));

function LoginBackground() {
  return (
    <div aria-hidden className="login-fade pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute inset-0 bg-[linear-gradient(160deg,var(--color-forest-800)_0%,var(--color-forest-900)_45%,var(--color-forest-950)_100%)]" />

      {/* slowly moving light */}
      <div className="login-aurora-a absolute -left-[20%] -top-[25%] h-[75vmax] w-[75vmax] rounded-full bg-[radial-gradient(closest-side,rgb(20_106_119/0.55),transparent)]" />
      <div className="login-aurora-b absolute -bottom-[30%] -right-[20%] h-[70vmax] w-[70vmax] rounded-full bg-[radial-gradient(closest-side,rgb(198_161_91/0.16),transparent)]" />
      <div className="login-aurora-b absolute left-[30%] top-[10%] h-[45vmax] w-[45vmax] rounded-full bg-[radial-gradient(closest-side,rgb(15_85_96/0.35),transparent)]" style={{ animationDuration: "34s" }} />

      {/* faint grid, strongest near the centre */}
      <svg className="absolute inset-0 h-full w-full opacity-[0.05] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]">
        <defs>
          <pattern id="login-grid" width="48" height="48" patternUnits="userSpaceOnUse">
            <path d="M48 0H0V48" fill="none" stroke="#fff" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#login-grid)" />
      </svg>

      {/* gold curves with a light travelling along them */}
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none">
        {[
          "M-80 690C260 560 420 820 760 700S1260 430 1540 520",
          "M-80 250C240 160 470 360 780 260S1240 80 1540 170",
          "M-80 820C320 760 620 900 980 800S1360 700 1540 740",
        ].map((d, i) => (
          <g key={i}>
            <path d={d} stroke="var(--color-gold-500)" strokeOpacity={0.12} strokeWidth="1" />
            <path d={d} pathLength={1600} stroke="var(--color-gold-400)" strokeOpacity={0.55} strokeWidth="1.2" strokeLinecap="round" className="login-curve" style={{ animationDelay: `${-i * 4.5}s`, animationDuration: `${14 + i * 3}s` }} />
          </g>
        ))}
      </svg>

      {/* floating gold particles */}
      {PARTICLES.map((p, i) => (
        <span
          key={i}
          className={`login-particle absolute rounded-full bg-gold-400 shadow-[0_0_8px_rgb(216_189_130/0.8)] ${i % 2 ? "max-sm:hidden" : ""}`}
          style={{
            left: `${p.left}%`, bottom: `${p.bottom}%`, width: p.size, height: p.size,
            "--p-d": `${p.duration}s`, "--p-delay": `${p.delay}s`, "--p-x": `${p.drift}px`, "--p-o": p.opacity,
          } as CSSProperties}
        />
      ))}

      {/* vignette */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_45%,rgb(3_15_18/0.65)_100%)]" />
    </div>
  );
}
