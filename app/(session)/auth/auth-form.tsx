"use client";

import { useAuthActions } from "@convex-dev/auth/react";
import { useAction, useConvexAuth } from "convex/react";
import { ConvexError } from "convex/values";
import Link from "next/link";
import { useEffect, useState, type ComponentProps, type FormEvent } from "react";
import { PhoneInput } from "@/components/phone-input";
import { api } from "@/convex/_generated/api";
import { maximumPasswordLength, minimumPasswordLength, normalizePhone } from "@/lib/registration";
import { AuthShell } from "../auth-shell";

type Role = "owner" | "staff" | "client";
type Mode = "login" | "signup";
type ResetView = "none" | "email-request" | "email-code" | "code-reset" | "verify-email";
// Asking for another code too soon would replace the one on its way.
const resendWaitMs = 60_000;

function Field({ label, name, hint, ...props }: ComponentProps<"input"> & {
  label: string;
  name: string;
  hint?: string;
}) {
  return (
    <div className="field-group">
      <label className="field-label" htmlFor={name}>{label} *</label>
      <input id={name} name={name} className="field-input" required
        aria-describedby={hint ? `${name}-hint` : undefined} {...props} />
      {hint && <div className="field-hint" id={`${name}-hint`}>{hint}</div>}
    </div>
  );
}

function authError(error: unknown, mode: Mode, resetView: ResetView = "none") {
  if (error instanceof ConvexError && typeof error.data === "string") return error.data;
  if (error instanceof Error) {
    // The Next.js auth proxy forwards Convex errors as plain Error messages.
    const validation = error.message.match(/Uncaught ConvexError: ([^\n]+)/);
    if (validation) return validation[1];
    if (error.message.includes("already exists")) return "Ese correo ya tiene una cuenta. Inicia sesión.";
    if ((resetView === "email-code" || resetView === "verify-email") &&
        /Invalid code|InvalidAccountId|Could not verify code/.test(error.message)) {
      return "El código es incorrecto o ya venció. Revisa el último correo o pide otro.";
    }
    if (/InvalidAccountId|InvalidSecret|Invalid credentials/.test(error.message)) {
      return "El correo o la contraseña son incorrectos.";
    }
    if (/TooManyFailedAttempts/.test(error.message)) return "Demasiados intentos. Intenta más tarde.";
  }
  if (resetView === "email-request") return "No pudimos enviar el código de recuperación. Intenta de nuevo.";
  if (resetView === "verify-email") return "No pudimos confirmar tu correo. Intenta de nuevo.";
  if (resetView === "code-reset") return "No pudimos restablecer la contraseña. Revisa tu código e intenta de nuevo.";
  return mode === "signup"
    ? "No pudimos crear la cuenta. Intenta de nuevo."
    : "No pudimos iniciar sesión. Intenta de nuevo.";
}

export function AuthForm({ mode, initialRole, businessId }: {
  mode: Mode;
  initialRole: Role;
  /** The business whose QR the customer scanned; its card is added once they're in. */
  businessId?: string | null;
}) {
  const { signIn } = useAuthActions();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const resetWithCode = useAction(api.account.resetPasswordWithCode);
  const [role, setRole] = useState<Role>(initialRole);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [pending, setPending] = useState(false);
  const [phone, setPhone] = useState("");
  const [resetView, setResetView] = useState<ResetView>("none");
  const [resetEmail, setResetEmail] = useState("");
  // When the last code email was asked for, to hold off another for a minute.
  const [codeSentAt, setCodeSentAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const resendIn = Math.max(0, Math.ceil((codeSentAt + resendWaitMs - now) / 1000));
  const signup = mode === "signup";
  const client = role === "client";

  useEffect(() => {
    if (!codeSentAt || Date.now() >= codeSentAt + resendWaitMs) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= codeSentAt + resendWaitMs) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [codeSentAt]);

  /** A new account, or one that never confirmed its email: a code went to the address. */
  function askForEmailCode(email: string) {
    setResetEmail(email);
    setCodeSentAt(Date.now());
    setNow(Date.now());
    setError("");
    setInfo(`Te enviamos un código de 8 dígitos a ${email}. Escríbelo para confirmar tu correo; revisa también la carpeta de spam.`);
    setResetView("verify-email");
    setPending(false);
  }

  useEffect(() => {
    if (isAuthenticated) window.location.replace(businessId ? `/cuenta?negocio=${businessId}` : "/cuenta");
  }, [isAuthenticated, businessId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    setError("");
    if (signup && client && !normalizePhone(String(data.get("phone") ?? ""))) {
      setError("Escribe un número válido de 10 dígitos o incluye el prefijo internacional.");
      return;
    }
    if (signup && String(data.get("termsAccepted") ?? "") !== "true") {
      setError("Debes aceptar los términos y condiciones para crear la cuenta.");
      return;
    }

    setPending(true);
    data.set("flow", signup ? "signUp" : "signIn");
    if (signup) data.set("role", role);

    try {
      const { signingIn } = await signIn("password", data);
      // The email isn't confirmed yet: a code is on its way.
      if (!signingIn) askForEmailCode(String(data.get("email") ?? "").trim().toLowerCase());
    } catch (err) {
      setError(authError(err, mode));
      setPending(false);
    }
  }

  async function submitEmailConfirmation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const code = String(new FormData(event.currentTarget).get("code") ?? "").replace(/\D/g, "");
    setError("");
    setPending(true);
    try {
      const { signingIn } = await signIn("password", { flow: "email-verification", email: resetEmail, code });
      if (!signingIn) {
        setError("No pudimos confirmar tu correo. Intenta de nuevo.");
        setPending(false);
      }
    } catch (err) {
      setError(authError(err, mode, "verify-email"));
      setPending(false);
    }
  }

  async function resendConfirmation() {
    if (pending || resendIn > 0) return;
    setError("");
    setPending(true);
    try {
      await signIn("password", { flow: "email-verification", email: resetEmail });
      askForEmailCode(resetEmail);
    } catch (err) {
      setError(authError(err, mode, "verify-email"));
      setPending(false);
    }
  }

  /** Emails a code. The answer is the same whether or not the address has an account. */
  async function submitEmailResetRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim().toLowerCase();
    setError("");
    setInfo("");
    if (email === resetEmail && resendIn > 0) {
      setError(`Ya te enviamos un código. Puedes pedir otro en ${resendIn} s.`);
      return;
    }
    setPending(true);
    try {
      await signIn("password", { flow: "reset", email });
    } catch (err) {
      // An address without an account gets the same answer, so nobody can find out who has one here.
      if (!(err instanceof Error && /InvalidAccountId/.test(err.message))) {
        setError(authError(err, mode, "email-request"));
        setPending(false);
        return;
      }
    }
    setResetEmail(email);
    setCodeSentAt(Date.now());
    setNow(Date.now());
    setInfo("Si hay una cuenta con ese correo, te enviamos un código de 8 dígitos. Vence en 15 minutos; revisa también la carpeta de spam.");
    setResetView("email-code");
    setPending(false);
  }

  async function submitEmailCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? resetEmail).trim().toLowerCase();
    const code = String(data.get("code") ?? "").replace(/\D/g, "");
    const newPassword = String(data.get("newPassword") ?? "");
    setError("");
    if (newPassword !== String(data.get("confirmPassword") ?? "")) {
      setError("Las contraseñas nuevas no coinciden.");
      return;
    }
    setPending(true);
    try {
      // Checks the code, changes the password and signs in, all in one step.
      const { signingIn } = await signIn("password", { flow: "reset-verification", email, code, newPassword });
      if (!signingIn) {
        setError("El acceso no se completó. Inicia sesión con tu nueva contraseña.");
        setPending(false);
      }
    } catch (err) {
      setError(authError(err, mode, "email-code"));
      setPending(false);
    }
  }

  async function submitCodeReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? resetEmail).trim().toLowerCase();
    const code = String(data.get("code") ?? "").trim();
    const newPassword = String(data.get("newPassword") ?? "");
    const confirmPassword = String(data.get("confirmPassword") ?? "");
    setError("");
    setInfo("");

    if (newPassword !== confirmPassword) {
      setError("Las contraseñas nuevas no coinciden.");
      return;
    }

    setPending(true);
    try {
      await resetWithCode({ email, code, newPassword });
      const { signingIn } = await signIn("password", {
        flow: "signIn",
        email,
        password: newPassword,
      });
      // Changed, but the email was never confirmed: a code is on its way.
      if (!signingIn) askForEmailCode(email);
    } catch (err) {
      setError(authError(err, mode, "code-reset"));
      setPending(false);
    }
  }

  const accessPath = client ? "/clientes" : "/auth";
  const roleParam = role === "staff" ? "&role=staff" : "";
  const businessParam = client && businessId ? `&negocio=${businessId}` : "";
  const submitLabel = !signup ? "Iniciar sesión" : role === "staff" ? "Unirme a mi equipo" : "Crear cuenta";

  const resetForm = (
    <>
      {client ? <h2 className="auth-title">Recuperar contraseña</h2> : <h1 className="auth-title">Recuperar contraseña</h1>}
      <nav className="tab-bar" aria-label="Método de recuperación">
          <button
            type="button"
            className="tab-btn"
            aria-current={resetView === "email-request" || resetView === "email-code" ? "page" : undefined}
            onClick={() => { setResetView("email-request"); setError(""); setInfo(""); }}
          >
            Correo
          </button>
          <button
            type="button"
            className="tab-btn"
            aria-current={resetView === "code-reset" ? "page" : undefined}
            onClick={() => { setResetView("code-reset"); setError(""); setInfo(""); }}
          >
            Tengo un código
          </button>
      </nav>

      {resetView === "email-request" ? (
        <>
          <p className="field-hint" style={{ marginBottom: 16 }}>
            Te enviaremos un código de 8 dígitos al correo de tu cuenta.
          </p>
          <form onSubmit={submitEmailResetRequest} aria-busy={pending}>
            <Field name="email" label="Correo electrónico" type="email" autoComplete="username"
              defaultValue={resetEmail} placeholder="sofia@ejemplo.mx" maxLength={254} />
            {error && <p className="field-error" role="alert">{error}</p>}
            <button type="submit" className="btn-submit" disabled={pending || isLoading}>
              {pending ? "Enviando código…" : "Enviar código a mi correo"}
            </button>
          </form>
        </>
      ) : resetView === "email-code" ? (
        <>
          <p className="field-hint" style={{ marginBottom: 16 }}>{info || "Escribe el código que te enviamos por correo."}</p>
          <form onSubmit={submitEmailCode} aria-busy={pending || isAuthenticated}>
            <Field name="email" label="Correo electrónico" type="email" autoComplete="username"
              defaultValue={resetEmail} placeholder="sofia@ejemplo.mx" maxLength={254} />
            <Field name="code" label="Código del correo" type="text" inputMode="numeric" autoComplete="one-time-code"
              spellCheck={false} placeholder="12345678" maxLength={12} />
            <Field name="newPassword" label="Nueva contraseña" type="password" autoComplete="new-password"
              minLength={minimumPasswordLength} maxLength={maximumPasswordLength}
              placeholder={`Mínimo ${minimumPasswordLength} caracteres`} />
            <Field name="confirmPassword" label="Confirmar nueva contraseña" type="password" autoComplete="new-password"
              minLength={minimumPasswordLength} maxLength={maximumPasswordLength}
              placeholder="Repite tu nueva contraseña" />
            {error && <p className="field-error" role="alert">{error}</p>}
            <button type="submit" className="btn-submit" disabled={pending || isAuthenticated || isLoading}>
              {pending || isAuthenticated ? "Restableciendo…" : "Restablecer contraseña"}
            </button>
          </form>
          <div className="quick-links">
            <button type="button" className="underline bg-transparent border-0 p-0 cursor-pointer text-inherit font-inherit"
              onClick={() => { setResetView("email-request"); setError(""); setInfo(""); }}>
              Pedir otro código
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="field-hint" style={{ marginBottom: 16 }}>
            {info || (client
              ? "Usa uno de tus códigos de respaldo (PDF) o un código temporal de administrador."
              : "Usa uno de tus códigos de respaldo (PDF) o pide un código temporal de 6 dígitos al dueño de tu negocio (si eres staff) o al administrador.")}
          </p>
          <form onSubmit={submitCodeReset} aria-busy={pending || isAuthenticated}>
            <Field name="email" label="Correo electrónico" type="email" autoComplete="username"
              defaultValue={resetEmail} placeholder="sofia@ejemplo.mx" maxLength={254} />
            <Field name="code" label="Código de recuperación" type="text" autoComplete="one-time-code"
              autoCapitalize="characters" spellCheck={false}
              placeholder="Ej. 123456 o ABCD-EFGH" maxLength={16} />
            <Field name="newPassword" label="Nueva contraseña" type="password" autoComplete="new-password"
              minLength={minimumPasswordLength} maxLength={maximumPasswordLength}
              placeholder={`Mínimo ${minimumPasswordLength} caracteres`} />
            <Field name="confirmPassword" label="Confirmar nueva contraseña" type="password" autoComplete="new-password"
              minLength={minimumPasswordLength} maxLength={maximumPasswordLength}
              placeholder="Repite tu nueva contraseña" />
            {error && <p className="field-error" role="alert">{error}</p>}
            <button type="submit" className="btn-submit" disabled={pending || isAuthenticated || isLoading}>
              {pending || isAuthenticated ? "Restableciendo…" : "Restablecer contraseña"}
            </button>
          </form>
        </>
      )}

      <div className="quick-links">
        <button type="button" className="underline bg-transparent border-0 p-0 cursor-pointer text-inherit font-inherit"
          onClick={() => { setResetView("none"); setError(""); setInfo(""); }}>
          Volver a iniciar sesión
        </button>
      </div>
    </>
  );

  const verifyForm = (
    <>
      {client ? <h2 className="auth-title">Confirma tu correo</h2> : <h1 className="auth-title">Confirma tu correo</h1>}
      <p className="field-hint" style={{ marginBottom: 16 }}>{info}</p>
      <form onSubmit={submitEmailConfirmation} aria-busy={pending || isAuthenticated}>
        <Field name="code" label="Código del correo" type="text" inputMode="numeric" autoComplete="one-time-code"
          spellCheck={false} placeholder="12345678" maxLength={12} autoFocus />
        {error && <p className="field-error" role="alert">{error}</p>}
        <button type="submit" className="btn-submit" disabled={pending || isAuthenticated || isLoading}>
          {pending || isAuthenticated ? "Confirmando…" : "Confirmar y entrar"}
        </button>
      </form>
      <div className="quick-links">
        <button type="button" className="underline bg-transparent border-0 p-0 cursor-pointer text-inherit font-inherit"
          disabled={pending || resendIn > 0} onClick={resendConfirmation}>
          {resendIn > 0 ? `Reenviar código en ${resendIn} s` : "Reenviar código"}
        </button>
      </div>
      <div className="quick-links">
        <button type="button" className="underline bg-transparent border-0 p-0 cursor-pointer text-inherit font-inherit"
          onClick={() => { setResetView("none"); setError(""); setInfo(""); }}>
          Usar otro correo
        </button>
      </div>
    </>
  );

  const form = resetView === "verify-email" ? verifyForm : resetView !== "none" ? resetForm : (
    <>
      <nav className="tab-bar" aria-label="Acceso a Maat">
        <Link className="tab-btn" href={`${accessPath}?tab=login${roleParam}${businessParam}`} aria-current={!signup ? "page" : undefined}>Iniciar sesión</Link>
        <Link className="tab-btn" href={`${accessPath}?tab=signup${roleParam}${businessParam}`} aria-current={signup ? "page" : undefined}>Crear cuenta</Link>
      </nav>
      {!client && <h1 className="auth-title">{signup ? "Crea tu cuenta" : "Bienvenido de vuelta"}</h1>}

      {signup && !client && (
        <div className="role-grid" role="group" aria-label="Tipo de cuenta">
          <button type="button" className="role-option" aria-pressed={role === "owner"} disabled={pending}
            onClick={() => { setRole("owner"); setError(""); }}>
            <span className="role-option-title">Soy Dueño</span>
            <span className="role-option-desc">Diseña tu tarjeta y ve cómo va tu negocio.</span>
          </button>
          <button type="button" className="role-option" aria-pressed={role === "staff"} disabled={pending}
            onClick={() => { setRole("staff"); setError(""); }}>
            <span className="role-option-title">Soy Staff</span>
            <span className="role-option-desc">Escanea y suma sellos.</span>
          </button>
        </div>
      )}

      <form onSubmit={submit} aria-busy={pending || isAuthenticated}>
        {signup && client && (
          <div className="field-group">
            <label className="field-label" htmlFor="phone">Número de celular *</label>
            <PhoneInput id="phone" name="phone" required autoComplete="tel" placeholder="55 1234 5678"
              value={phone} onValueChange={setPhone} />
          </div>
        )}
        {signup && <Field name="name" label="Nombre completo" autoComplete="name"
          placeholder="Ej. Sofía Mendoza" minLength={2} maxLength={100} />}
        {signup && role === "owner" &&
          <Field key="businessName" name="businessName" label="Nombre de tu negocio" autoComplete="organization"
            placeholder="Ej. Panadería Sol" minLength={2} maxLength={100} />}
        {signup && role === "staff" &&
          <Field key="inviteCode" name="inviteCode" label="Código de invitación del negocio"
            className="field-input code-input" autoComplete="off" autoCapitalize="characters" spellCheck={false}
            placeholder="Pega el código de tu negocio" maxLength={64} hint="Te lo da el dueño." />}
        <Field name="email" label="Correo electrónico" type="email" autoComplete="username"
          placeholder="sofia@ejemplo.mx" maxLength={254} />
        <Field name="password" label="Contraseña" type="password"
          autoComplete={signup ? "new-password" : "current-password"} maxLength={maximumPasswordLength}
          minLength={signup ? minimumPasswordLength : undefined}
          placeholder={signup ? `Mínimo ${minimumPasswordLength} caracteres` : "••••••••"} />
        {signup && (
          <div className="terms-accept">
            <input
              id="terms-accept"
              name="termsAccepted"
              type="checkbox"
              value="true"
              onChange={() => { if (error) setError(""); }}
            />
            <label htmlFor="terms-accept" className="terms-accept-label">
              {client ? (
                <>
                  Al crear una cuenta, acepto los{" "}
                  <Link href="/terminos-y-condiciones#parte-b" target="_blank" rel="noopener noreferrer">
                    Términos y Condiciones de usuarios/clientes (Parte B)
                  </Link>.
                </>
              ) : (
                <>
                  Al crear una cuenta de negocio, acepto los{" "}
                  <Link href="/terminos-y-condiciones#parte-a" target="_blank" rel="noopener noreferrer">
                    Términos y Condiciones de dueños de locales (Parte A)
                  </Link>.
                </>
              )}
            </label>
          </div>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
        <button type="submit" className="btn-submit" disabled={pending || isAuthenticated || isLoading}>
          {pending || isAuthenticated ? "Conectando…" : submitLabel}
        </button>
      </form>

      {!signup && (
        <div className="quick-links">
          <button
            type="button"
            className="underline bg-transparent border-0 p-0 cursor-pointer text-inherit font-inherit"
            onClick={() => { setResetView("email-request"); setError(""); setInfo(""); }}
          >
            ¿Olvidaste tu contraseña?
          </button>
        </div>
      )}

      <div className="quick-links">
        {!client ? (
          <Link href={signup ? "/clientes" : "/clientes?tab=login"}>Acceso para clientes</Link>
        ) : (
          <Link href="/auth?tab=login">¿Tienes un negocio? Acceso dueño / staff</Link>
        )}
        <Link href="/terminos-y-condiciones">Términos y Condiciones</Link>
      </div>
    </>
  );

  return client ? form : <AuthShell role={role}>{form}</AuthShell>;
}
