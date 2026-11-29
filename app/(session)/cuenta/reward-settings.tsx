"use client";

import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useState } from "react";
import { InstallApp, useInstallState } from "@/components/pwa/install-app";
import { api } from "@/convex/_generated/api";
import { ChangePasswordDialog } from "./change-password-dialog";
import { RecoveryKitDialog } from "./recovery-kit-dialog";
import "./reward-settings.css";

function SettingsToggle({ id, label, help, on, onSave }: {
  id: string;
  label: string;
  help: string;
  on: boolean;
  onSave: (next: boolean) => Promise<unknown>;
}) {
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();

  async function toggle() {
    setSaving(true);
    setStatus(undefined);
    try {
      await onSave(!on);
      setStatus({ text: "Ajuste guardado." });
    } catch (error) {
      setStatus({
        error: true,
        text: error instanceof ConvexError && typeof error.data === "string"
          ? error.data : "No pudimos guardar el ajuste. Intenta de nuevo.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="settings-row">
        <div>
          <strong id={`${id}-label`}>{label}</strong>
          <span id={`${id}-help`}>{help}</span>
        </div>
        <button type="button" role="switch" className="settings-switch" aria-checked={on}
          aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`} disabled={saving} onClick={toggle}>
          <i aria-hidden="true" />
        </button>
      </div>
      <p className="settings-status" data-error={Boolean(status?.error)} role="status">{status?.text}</p>
    </>
  );
}

export function RewardSettings() {
  const { isAuthenticated } = useConvexAuth();
  const settings = useQuery(api.owners.settings.rewardSettings, isAuthenticated ? {} : "skip");
  const saveRestart = useMutation(api.owners.settings.setRestartAfterFinalPrize);
  const saveOneStamp = useMutation(api.owners.settings.setOneStampPerDay);
  const install = useInstallState();
  const on = settings?.restartAfterFinalPrize;
  const oneStamp = settings?.oneStampPerDay;

  return (
    <>
      <div className="owner-heading">
        <h1>Ajustes</h1>
        <p>Cómo funcionan tu tarjeta y el kiosco.</p>
      </div>
      <section className="settings-panel" aria-labelledby="rewards-settings-title">
        <h2 id="rewards-settings-title">Premios</h2>
        {on === undefined ? <p role="status">Cargando tus ajustes…</p> : (
          <>
            <SettingsToggle
              id="restart"
              label="Reiniciar la tarjeta al entregar el último premio"
              help={on
                ? "Al entregar el último premio, el cliente empieza una tarjeta nueva en 0 sellos."
                : "La tarjeta sigue hasta llenarse. Cuando esté completa y sin premios pendientes, tú o tu equipo tocan «Empezar tarjeta nueva» en el kiosco."}
              on={on}
              onSave={(next) => saveRestart({ restartAfterFinalPrize: next })} />
            <ul className="settings-rules">
              <li>Los premios anteriores al último conservan los sellos.</li>
              <li>Se entregan de uno en uno, empezando por el de menos sellos.</li>
              <li>Para entregarlos se necesita el QR del cliente o el código de su tarjeta.</li>
            </ul>
          </>
        )}
      </section>

      <section className="settings-panel mt-5" aria-labelledby="stamps-settings-title">
        <h2 id="stamps-settings-title">Sellos</h2>
        {oneStamp === undefined ? <p role="status">Cargando tus ajustes…</p> : (
          <>
            <SettingsToggle
              id="one-stamp"
              label="Un sello por día por cliente"
              help={oneStamp
                ? "Cada cliente solo puede recibir un sello por día. En el kiosco, el botón se bloquea hasta el día siguiente."
                : "Cada cliente puede recibir sellos cuantas veces quiera al día."}
              on={oneStamp}
              onSave={(next) => saveOneStamp({ oneStampPerDay: next })} />
            <ul className="settings-rules">
              <li>Se aplica en el kiosco y en el registro de sellos.</li>
              <li>Al desactivarlo, un cliente puede recibir varios sellos el mismo día.</li>
            </ul>
          </>
        )}
      </section>

      <section className="settings-panel mt-5" aria-labelledby="owner-security-title">
        <h2 id="owner-security-title">Seguridad</h2>
        <div className="settings-row">
          <div>
            <strong>Contraseña de tu cuenta</strong>
            <span>Al cambiarla, se cerrarán tus otras sesiones activas.</span>
          </div>
          <ChangePasswordDialog variant="outline" size="sm" />
        </div>
        <div className="settings-row">
          <div>
            <strong>Kit de recuperación (PDF)</strong>
            <span>Genera 6 códigos de respaldo de un solo uso y descárgalos en PDF por si olvidas tu contraseña.</span>
          </div>
          <RecoveryKitDialog variant="outline" size="sm" />
        </div>
      </section>

      {install !== "none" && (
        <section className="settings-panel mt-5" aria-labelledby="owner-app-title">
          <h2 id="owner-app-title">App Maat</h2>
          <div className="settings-row">
            <div>
              <strong>{install === "app" ? "App instalada" : "Instala Maat en este dispositivo"}</strong>
              <span>
                {install === "app"
                  ? "Estás usando Maat como aplicación instalada."
                  : "Ábrela directo desde tu pantalla de inicio, tablet o computadora."}
              </span>
            </div>
            {install !== "app" && <InstallApp label="Instalar app" />}
          </div>
        </section>
      )}
    </>
  );
}
