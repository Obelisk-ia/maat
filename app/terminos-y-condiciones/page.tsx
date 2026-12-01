import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "@/app/brand";
import { TERMS_LAST_UPDATED, TERMS_SUPPORT_EMAIL, TERMS_VERSION } from "@/lib/terms";
import "./terminos-condiciones.css";

export const metadata: Metadata = {
  title: "Términos y Condiciones",
  description:
    "Los términos y condiciones que se aceptan al crear una cuenta en Maat: Parte A para dueños de locales (negocios) y Parte B para usuarios/clientes.",
};

function Section({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <section className="terms-section">
      <h3 className="terms-section-title">{number}. {title}</h3>
      {children}
    </section>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="terms-list">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
  );
}

function Paragraph({ children }: { children: ReactNode }) {
  return <p className="terms-body">{children}</p>;
}

export default function TermsPage() {
  return (
    <div className="terms-page">
      <div className="terms-band" aria-hidden="true">
        <span className="terms-band-accent" />
      </div>

      <header className="terms-topbar">
        <Link href="/" className="brand-link" aria-label="Maat, inicio"><Brand /></Link>
        <Link href="/" className="back-link">← Volver al inicio</Link>
      </header>

      <main className="terms-main">
        <div className="terms-intro">
          <p className="terms-eyebrow">Documento legal · Maat</p>
          <h1 className="terms-title">Términos y Condiciones de Uso</h1>
          <p className="terms-lead">
            Al crear una cuenta en Maat, aceptas los términos y condiciones correspondientes a tu tipo de
            cuenta. Este documento tiene dos partes, que se aceptan por separado según el tipo de cuenta
            que crees: <strong>Parte A</strong> para dueños de locales (negocios) y <strong>Parte B</strong>{" "}
            para usuarios/clientes de Maat.
          </p>
          <p className="terms-meta">
            Última actualización: {TERMS_LAST_UPDATED} · Versión {TERMS_VERSION}
          </p>
          <nav className="terms-jump" aria-label="Secciones del documento">
            <a href="#parte-a" className="terms-jump-link">Parte A · Dueños de locales (negocios)</a>
            <a href="#parte-b" className="terms-jump-link">Parte B · Usuarios/clientes</a>
          </nav>
        </div>

        {/* PARTE A — DUEÑOS DE LOCALES (NEGOCIOS) */}
        <section className="terms-part" id="parte-a" aria-labelledby="parte-a-title">
          <header className="terms-part-head">
            <p className="terms-part-eyebrow">PARTE A</p>
            <h2 className="terms-part-title" id="parte-a-title">Términos y condiciones para dueños de locales (negocios)</h2>
            <p className="terms-part-meta">
              Última actualización: {TERMS_LAST_UPDATED} · Versión {TERMS_VERSION}
            </p>
          </header>

          <Section number={1} title="ACEPTACIÓN">
            <Paragraph>
              Al crear una cuenta de negocio o usar Maat para tu establecimiento, aceptas estos términos.
              Si no estás de acuerdo, no uses el servicio.
            </Paragraph>
          </Section>
          <Section number={2} title="QUÉ ES MAAT">
            <Paragraph>
              Maat es una plataforma que te permite crear tarjetas de lealtad digitales, registrar sellos,
              entregar premios, invitar a tu equipo y enviar avisos a tus clientes. Maat es una herramienta;
              tu negocio, tus promociones y su cumplimiento son tu responsabilidad.
            </Paragraph>
          </Section>
          <Section number={3} title="TU CUENTA DE NEGOCIO">
            <Paragraph>Te comprometes a:</Paragraph>
            <Bullets items={[
              "Proporcionar información real y actualizada de tu negocio.",
              "Ser responsable de toda la actividad de tu cuenta, incluida la de tu equipo (staff).",
              "Cuidar tu código de invitación y renovarlo si sospechas que se usó sin autorización.",
            ]} />
          </Section>
          <Section number={4} title="DISEÑO DE TU TARJETA Y CONTENIDO">
            <Bullets items={[
              "Debes contar con los derechos para usar logos, imágenes, nombres y marcas que subas a tu tarjeta.",
              "No puedes subir contenido ilegal, engañoso, ofensivo o que infrinja derechos de terceros.",
              "Maat puede retirar contenido que incumpla estos términos.",
            ]} />
          </Section>
          <Section number={5} title="SELLOS, PREMIOS Y PROMOCIONES">
            <Bullets items={[
              "Tú defines las reglas de tu tarjeta (cantidad de sellos, premios y reinicios).",
              "Eres responsable de entregar los premios que prometes a tus clientes.",
              "Tus promociones deben cumplir las leyes de protección al consumidor y ser veraces.",
              "Los sellos y premios no deben usarse como forma de pago ni tener valor monetario.",
            ]} />
          </Section>
          <Section number={6} title="RELACIÓN CON TUS CLIENTES">
            <Bullets items={[
              "Maat no es parte de la relación entre tu negocio y tus clientes, ni responde por disputas entre ustedes.",
              "Debes tratar los datos de tus clientes conforme a la ley y contar con tu propio Aviso de Privacidad.",
              "Debes respetar la decisión de un cliente de dejar de seguirte o de silenciar tus avisos.",
            ]} />
          </Section>
          <Section number={7} title="TU EQUIPO (STAFF)">
            <Bullets items={[
              "Tú invitas a tu equipo mediante el código de invitación.",
              "Eres responsable de quien lo usa y de las acciones que realicen en tu cuenta.",
            ]} />
          </Section>
          <Section number={8} title="AVISOS Y CAMPAÑAS (NOTIFICACIONES PUSH)">
            <Bullets items={[
              "Puedes enviar avisos automáticos y mensajes puntuales a tus clientes.",
              "Debes respetar los límites del servicio y no enviar spam.",
              "Tus mensajes deben ser claros, veraces y no contener contenido prohibido.",
            ]} />
          </Section>
          <Section number={9} title="COSTOS">
            <Paragraph>
              Actualmente el uso de Maat es [gratuito / según el plan contratado]. Podemos modificar precios
              o condiciones avisándote con antelación.
            </Paragraph>
          </Section>
          <Section number={10} title="DATOS Y PRIVACIDAD">
            <Bullets items={[
              "Los datos que nos proporcionas (nombre del negocio, logo, etc.) los tratamos para prestarte el servicio, conforme a nuestro Aviso de Privacidad.",
              "Eres responsable de cumplir tu propio Aviso de Privacidad frente a tus clientes.",
            ]} />
          </Section>
          <Section number={11} title="PROPIEDAD INTELECTUAL">
            <Bullets items={[
              "Conservas los derechos de tu logo y contenido, y nos otorgas una licencia para almacenarlos y mostrarlos dentro del servicio.",
              "Maat conserva sus marcas, tecnología y diseño.",
            ]} />
          </Section>
          <Section number={12} title="LIMITACIÓN DE RESPONSABILIDAD">
            <Bullets items={[
              "Maat se ofrece \"tal como está\". No garantizamos disponibilidad continua ni ausencia de errores.",
              "No somos responsables de pérdidas por interrupciones del servicio, por errores en los datos, ni por decisiones que tomes con base en la información mostrada.",
            ]} />
          </Section>
          <Section number={13} title="SUSPENSIÓN O TERMINACIÓN">
            <Bullets items={[
              "Podemos suspender o cerrar cuentas que incumplan estos términos o hagan un uso fraudulento.",
              "Puedes cerrar tu cuenta cuando quieras. Al cerrarla, tus datos y los de tus clientes se eliminarán conforme a lo descrito en el Aviso de Privacidad.",
            ]} />
          </Section>
          <Section number={14} title="LEY APLICABLE">
            <Paragraph>
              Estos términos se rigen por las leyes de México. Cualquier controversia se resolverá ante los
              tribunales competentes de la Ciudad de México.
            </Paragraph>
          </Section>
          <Section number={15} title="CONTACTO">
            <Paragraph>
              Para dudas o reclamaciones, escríbenos a:{" "}
              <a href={`mailto:${TERMS_SUPPORT_EMAIL}`} className="terms-inline-link">{TERMS_SUPPORT_EMAIL}</a>.
            </Paragraph>
          </Section>
        </section>

        {/* PARTE B — USUARIOS/CLIENTES DE MAAT */}
        <section className="terms-part" id="parte-b" aria-labelledby="parte-b-title">
          <header className="terms-part-head">
            <p className="terms-part-eyebrow">PARTE B</p>
            <h2 className="terms-part-title" id="parte-b-title">Términos y condiciones para usuarios/clientes de Maat</h2>
            <p className="terms-part-meta">
              Última actualización: {TERMS_LAST_UPDATED} · Versión {TERMS_VERSION}
            </p>
          </header>

          <Section number={1} title="ACEPTACIÓN">
            <Paragraph>
              Al registrarte o usar Maat aceptas estos términos. Si no estás de acuerdo, no uses la aplicación.
            </Paragraph>
          </Section>
          <Section number={2} title="QUÉ ES MAAT">
            <Paragraph>
              Maat es una plataforma que permite a los negocios crear tarjetas de lealtad digitales, y a los
              clientes guardarlas, acumular sellos y recibir premios. Maat no vende productos ni entrega
              premios: cada negocio es responsable de sus propios sellos, premios y reglas.
            </Paragraph>
          </Section>
          <Section number={3} title="TU CUENTA DE CLIENTE">
            <Paragraph>
              Para usar Maat como cliente debes registrarte con tu nombre, correo electrónico y número de
              celular. Te comprometes a:
            </Paragraph>
            <Bullets items={[
              "Dar información verdadera y mantenerla actualizada.",
              "Usar un solo número de celular por cuenta.",
              "Cuidar tu contraseña y avisarnos si crees que alguien más usa tu cuenta.",
              "Ser mayor de edad o contar con autorización de tus padres o tutores.",
            ]} />
          </Section>
          <Section number={4} title="TARJETAS, SELLOS Y PREMIOS">
            <Bullets items={[
              "Las tarjetas de lealtad pertenecen al negocio que las ofrece, no a Maat.",
              "Los sellos y premios no tienen valor en dinero y no pueden cambiarse por efectivo.",
              "Cada negocio define la cantidad de sellos, los premios y cuándo se reinicia una tarjeta.",
              "Por lo general solo puedes recibir un sello por día en cada negocio.",
              "Si un negocio modifica o elimina su tarjeta, premios o reglas, tu progreso puede verse afectado.",
              "Los premios los entrega el negocio. Maat no garantiza su disponibilidad, calidad ni entrega.",
            ]} />
          </Section>
          <Section number={5} title="DEJAR DE SEGUIR A UN NEGOCIO">
            <Paragraph>
              Puedes dejar de seguir a un negocio cuando quieras. Tu tarjeta se conserva y, si vuelves,
              recuperas tus sellos. Si el negocio dejó de usar Maat, es posible que no puedas recuperarlos.
            </Paragraph>
          </Section>
          <Section number={6} title="NOTIFICACIONES">
            <Paragraph>
              Podemos enviarte avisos sobre sellos, premios y mensajes de los negocios que sigues. Son
              opcionales: puedes activarlos o desactivarlos en cualquier momento desde tu cuenta o los ajustes
              de tu dispositivo. No garantizamos que todos los avisos se entreguen.
            </Paragraph>
          </Section>
          <Section number={7} title="USO PERMITIDO">
            <Paragraph>No debes:</Paragraph>
            <Bullets items={[
              "Crear cuentas duplicadas ni usar datos falsos.",
              "Manipular sellos, premios o códigos de forma fraudulenta.",
              "Usar Maat para actividades ilegales o que dañen a Maat, a los negocios o a otros usuarios.",
              "Intentar acceder a sistemas o datos a los que no tienes permiso.",
            ]} />
          </Section>
          <Section number={8} title="TUS DATOS PERSONALES">
            <Paragraph>
              Tratamos tus datos conforme a nuestro Aviso de Privacidad. En resumen: guardamos tu nombre,
              correo, teléfono y tu actividad en las tarjetas. Los negocios ven tu nombre y tu código de
              tarjeta para prestarte el servicio; no ven tu correo electrónico.
            </Paragraph>
          </Section>
          <Section number={9} title="MODIFICACIONES">
            <Paragraph>
              Podemos actualizar estos términos o las funciones de la aplicación. Te avisaremos de los
              cambios importantes. Si continúas usando Maat después de un cambio, se entiende que lo aceptas.
            </Paragraph>
          </Section>
          <Section number={10} title="SUSPENSIÓN O CANCELACIÓN">
            <Paragraph>
              Podemos suspender o cerrar cuentas que incumplan estos términos o hagan un uso fraudulento.
              Puedes dejar de usar Maat y solicitar la eliminación de tu cuenta en cualquier momento.
            </Paragraph>
          </Section>
          <Section number={11} title="LIMITACIÓN DE RESPONSABILIDAD">
            <Paragraph>
              Maat se ofrece &quot;tal como está&quot;. En la medida permitida por la ley, no somos responsables de:
              premios o servicios de los negocios, pérdida de datos, interrupciones del servicio ni daños
              indirectos.
            </Paragraph>
          </Section>
          <Section number={12} title="LEY APLICABLE">
            <Paragraph>
              Estos términos se rigen por las leyes de México. Cualquier controversia se resolverá ante los
              tribunales competentes de la Ciudad de México.
            </Paragraph>
          </Section>
          <Section number={13} title="CONTACTO">
            <Paragraph>
              Para dudas o reclamaciones, escríbenos a:{" "}
              <a href={`mailto:${TERMS_SUPPORT_EMAIL}`} className="terms-inline-link">{TERMS_SUPPORT_EMAIL}</a>.
            </Paragraph>
          </Section>
        </section>

        <footer className="terms-footer">
          <Link href="/" className="terms-footer-link">Volver al inicio</Link>
          <Link href="/auth?tab=signup" className="terms-footer-link">Crear cuenta</Link>
        </footer>
      </main>
    </div>
  );
}
