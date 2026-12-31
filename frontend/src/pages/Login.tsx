import { useEffect, useState, type CSSProperties, type FormEvent, type InputHTMLAttributes } from "react";
import { Navigate } from "react-router-dom";
import { AlertCircle, ArrowLeft, Eye, EyeOff, KeyRound, Loader2, Lock, Mail, MailCheck, ShieldCheck, type LucideIcon } from "lucide-react";
import { ApiError, wakeServer } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Attribution } from "../components/Layout";
import logo from "../assets/creztio-logo.jpg";

/** Staggered entrance delay for the n-th element. */
const delay = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` });

const primaryButton = "flex h-11 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-forest-600 to-forest-700 text-sm font-medium text-white shadow-[inset_0_-2px_0_var(--color-gold-500),0_8px_24px_-8px_rgb(198_161_91/0.45)]";

export default function Login() {
  const { user, home, restoring } = useAuth();

  // The connection is ready by the time the form is filled in.
  useEffect(() => { if (!restoring && !user) wakeServer(); }, [restoring, user]);

  if (user) return <Navigate to={home} replace />;

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-[#5a928f] text-white">
      <LoginBackground />

      {/* Content sits directly on the background (no isolating layer) so the logo's black blends away. */}
      <main className="relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 py-3 sm:px-8 [@media(min-height:760px)]:py-10">
        <div className="my-auto flex w-full max-w-[440px] flex-col items-center text-center">
          <img
            src={logo} alt="Creztio" width={1581} height={314} draggable={false}
            className="logo-on-dark login-logo h-9 w-auto shrink-0 select-none [@media(min-height:760px)]:h-14"
          />

          <div className="login-rise relative mt-3 [@media(min-height:760px)]:mt-7" style={delay(180)}>
            <h1 className="relative text-2xl font-semibold leading-tight tracking-tight text-[#fbf7ec] [@media(min-height:760px)]:text-[34px] [text-shadow:0_2px_14px_rgba(4,25,29,0.55)]  " style={delay(180)}>Business Lead Finder</h1>
            {/* a fine gold rule under the title with a point of light travelling along it */}
            <div aria-hidden className="relative mx-auto mt-3 h-px w-44 overflow-hidden bg-gradient-to-r from-transparent via-gold-200/80 to-transparent">
              <span className="login-travel absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-transparent via-white to-transparent" />
            </div>
          </div>
          {/* Glass panel */}
          <div className="relative mt-4 w-full [@media(min-height:760px)]:mt-9">
            <div aria-hidden className="login-glow pointer-events-none absolute -inset-10 rounded-[40px] bg-[radial-gradient(closest-side,rgb(236_220_184/0.30),rgb(15_85_96/0.12)_55%,transparent)]" />

            <section className="login-glass card-dark relative overflow-hidden rounded-2xl border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 px-6 py-4 text-left text-white shadow-[0_30px_70px_-24px_rgba(4,25,29,0.75)] sm:px-8 [@media(min-height:760px)]:py-7" aria-labelledby="login-heading">
              {/* light reflections */}
              <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
                <div className="login-sheen absolute -inset-y-10 left-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/[0.05] to-transparent" />
              </div>

              <div className="relative">
                {restoring ? (
                  <>
                    <Heading title="Welcome Back" text="Just a moment." />
                    <span className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.06] text-sm text-white/70" aria-live="polite">
                      <Loader2 className="h-4 w-4 animate-spin text-gold-400" /> Restoring your session…
                    </span>
                  </>
                ) : <SignInForms />}
              </div>
            </section>
          </div>
        </div>
      </main>

      <footer className="login-fade relative px-5 pb-2 text-center [@media(min-height:760px)]:pb-6" style={delay(900)}>
        <p className="flex items-center justify-center gap-2 text-[12px] font-semibold text-forest-900">
          <span className="h-1 w-1 rotate-45 bg-gold-500" /> Smarter Business Discovery <span className="h-1 w-1 rotate-45 bg-gold-500" />
        </p>
        <p className="mt-1 text-xs text-forest-900/80 [@media(max-height:620px)]:hidden">© {new Date().getFullYear()} Business Lead Finder</p>
        <div className="mt-1 [@media(max-height:700px)]:hidden [&_p]:!text-forest-900/85 [&_a]:!decoration-forest-900/40"><Attribution /></div>
      </footer>
    </div>
  );
}

/* ----------------------------------- forms ----------------------------------- */

const MIN_PASSWORD = 6;
const linkButton = "rounded text-[13px] font-medium text-gold-200 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400 disabled:opacity-50";

function Heading({ title, text }: { title: string; text: string }) {
  return (
    <>
      <h2 id="login-heading" className="text-xl font-semibold tracking-tight !text-gold-200 [@media(min-height:760px)]:text-2xl">{title}</h2>
      <p className="mt-1 break-words text-sm text-white/65">{text}</p>
    </>
  );
}

function Field({ label, icon: Icon, ...input }: { label: string; icon: LucideIcon } & InputHTMLAttributes<HTMLInputElement>) {
  const [shown, setShown] = useState(false);
  const secret = input.type === "password";
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-medium text-white/75">{label}</span>
      <span className="relative block">
        <Icon aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gold-400" />
        <input
          {...input} type={secret && shown ? "text" : input.type}
          className="h-11 w-full rounded-xl border border-white/15 bg-white/[0.07] pl-10 pr-11 text-sm text-white placeholder:text-white/35 transition focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-400/30"
        />
        {secret && (
          <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown}
            className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-white/55 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400">
            {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </span>
    </label>
  );
}

/** Sign in, or prove the mailbox with an emailed code and choose a password (the first one, or after forgetting it). */
function SignInForms() {
  const { checking, error: refused, signIn, requestCode, setPassword } = useAuth();
  const [step, setStep] = useState<"signin" | "email" | "code">("signin");
  const [first, setFirst] = useState(false);          // creating the first password, not replacing a forgotten one
  const [email, setEmail] = useState("");
  const [password, setPasswordText] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const busy = sending || checking;

  const go = (next: typeof step, isFirst = first) => { setStep(next); setFirst(isFirst); setError(""); setNote(""); setPasswordText(""); setConfirm(""); setCode(""); };

  const run = async (job: () => Promise<void>) => {
    setError(""); setSending(true);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : "Something went wrong."); } finally { setSending(false); }
  };
  const sendCode = async (isFirst: boolean) => { const text = await requestCode(email.trim()); go("code", isFirst); setNote(text); };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (step === "email") return void run(() => sendCode(first));
    if (step === "signin") {
      return void run(async () => {
        try { await signIn(email.trim(), password); } catch (err) {
          if (err instanceof ApiError && err.code === "PASSWORD_NOT_SET") { setFirst(true); await sendCode(true); } else throw err;
        }
      });
    }
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (password !== confirm) return setError("The two passwords do not match.");
    void run(() => setPassword(email.trim(), code.trim(), password));
  };

  const title = step === "signin" ? "Welcome Back" : first ? "Create Password" : step === "email" ? "Forgot Password" : "Reset Password";
  const text = step === "signin" ? "Sign in with your email and password."
    : step === "email" ? "We will email you a 6-digit code to confirm it is you."
    : `For ${email.trim()}. Use at least ${MIN_PASSWORD} characters.`;
  const message = error || refused;

  return (
    // Saved emails and passwords are not filled in: "off" for the email, "new-password" for every password box (browsers ignore "off" there).
    <form onSubmit={submit} autoComplete="off" className="login-rise" style={delay(120)}>
      <Heading title={title} text={text} />

      {note && (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-control border border-gold-400/30 bg-gold-400/10 px-3 py-2 text-[13px] text-gold-200">
          <MailCheck className="mt-0.5 h-4 w-4 shrink-0" /> <span>{note} Check Spam too. It works for 10 minutes.</span>
        </p>
      )}

      <div className="mt-4 space-y-3">
        {step !== "code" && (
          <Field label="Email" icon={Mail} type="email" name="email" autoComplete="off" required maxLength={120} placeholder="you@company.com"
            value={email} onChange={e => setEmail(e.target.value)} autoFocus />
        )}
        {step === "code" && (
          <Field label="6-Digit Code" icon={ShieldCheck} name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} title="The 6 digits from the email"
            value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
        )}
        {step === "signin" && (
          <Field label="Password" icon={Lock} type="password" name="password" autoComplete="new-password" required maxLength={128}
            value={password} onChange={e => setPasswordText(e.target.value)} />
        )}
        {step === "code" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="New Password" icon={KeyRound} type="password" name="new-password" autoComplete="new-password" required maxLength={128}
              value={password} onChange={e => setPasswordText(e.target.value)} />
            <Field label="Confirm Password" icon={KeyRound} type="password" name="confirm-password" autoComplete="new-password" required maxLength={128}
              value={confirm} onChange={e => setConfirm(e.target.value)} />
          </div>
        )}
      </div>

      {step === "signin" && (
        <div className="mt-2 text-right">
          <button type="button" className={linkButton} disabled={busy} onClick={() => go("email", false)}>Forgot Password?</button>
        </div>
      )}

      {message && (
        <p role="alert" className="anim-pop mt-3 flex items-start gap-2 rounded-control border border-danger-400/40 bg-danger-900/40 px-3 py-2.5 text-sm text-danger-100">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-300" /> <span>{message}</span>
        </p>
      )}

      <button type="submit" disabled={busy} className={`${primaryButton} mt-4 transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400 disabled:translate-y-0 disabled:opacity-80`}>
        {busy && <Loader2 className="h-4 w-4 animate-spin text-gold-400" />}
        {checking ? "Checking Access…" : step === "signin" ? "Sign In" : step === "email" ? "Send Code" : first ? "Create Password" : "Save New Password"}
      </button>

      <div className="mt-3 flex items-center justify-center gap-4 text-[13px] text-white/60">
        {step === "signin" ? (
          <span>First time here? <button type="button" className={linkButton} disabled={busy} onClick={() => go("email", true)}>Create Password</button></span>
        ) : (
          <>
            <button type="button" className={`${linkButton} inline-flex items-center gap-1`} disabled={busy} onClick={() => go("signin", false)}><ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In</button>
            {step === "code" && <button type="button" className={linkButton} disabled={busy} onClick={() => void run(() => sendCode(first))}>Send a New Code</button>}
          </>
        )}
      </div>
    </form>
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
      <div className="absolute inset-0 bg-[linear-gradient(160deg,#477f82_0%,#5a928f_30%,#80ae9f_62%,#a5c4ae_100%)]" />

      {/* slowly moving light */}
      <div className="login-aurora-a absolute -left-[20%] -top-[25%] h-[75vmax] w-[75vmax] rounded-full bg-[radial-gradient(closest-side,rgb(14_90_100/0.5),transparent)]" />
      <div className="login-aurora-b absolute -bottom-[30%] -right-[20%] h-[70vmax] w-[70vmax] rounded-full bg-[radial-gradient(closest-side,rgb(216_189_130/0.22),transparent)]" />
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
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgb(4_25_29/0.28)_100%)]" />
    </div>
  );
}
