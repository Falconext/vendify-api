import * as React from 'react';
import { Body, Container, Head, Html, Link, Preview, Section, Text } from '@react-email/components';

export interface GiftCardEmailProps {
  tienda: string;
  destinatario?: string | null;
  /** Quién la regala (compra en la tienda), si se sabe. */
  deParteDe?: string | null;
  mensaje?: string | null;
  codigo: string;
  monto: string;
  vence?: string | null;
  urlTienda?: string | null;
}

const main: React.CSSProperties = {
  backgroundColor: '#111111',
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  margin: 0,
  padding: 0,
};
const outer: React.CSSProperties = { margin: '0 auto', padding: '40px 16px 48px', maxWidth: '560px' };
const brand: React.CSSProperties = { color: '#ffffff', fontSize: '16px', fontWeight: '700', margin: '0 0 24px 0' };
const card: React.CSSProperties = { backgroundColor: '#ffffff', borderRadius: '14px', padding: '28px 32px' };
const tarjeta: React.CSSProperties = {
  background: 'linear-gradient(135deg, #6A5AF9 0%, #9b6bff 100%)',
  backgroundColor: '#6A5AF9',
  borderRadius: '14px',
  padding: '24px',
  color: '#ffffff',
  margin: '0 0 20px 0',
};
const texto: React.CSSProperties = { fontSize: '15px', color: '#374151', lineHeight: '1.6', margin: '0 0 14px 0' };
const cta: React.CSSProperties = {
  backgroundColor: '#111111',
  color: '#ffffff',
  display: 'inline-block',
  padding: '12px 22px',
  borderRadius: '10px',
  fontSize: '14px',
  fontWeight: '700',
  textDecoration: 'none',
};

/** Correo al que recibe una gift card (emitida en el panel o comprada en la tienda). */
export function GiftCardEmail({ tienda, destinatario, deParteDe, mensaje, codigo, monto, vence, urlTienda }: GiftCardEmailProps) {
  return (
    <Html lang="es">
      <Head />
      <Preview>{`Tienes una gift card de ${monto} en ${tienda}`}</Preview>
      <Body style={main}>
        <Container style={outer}>
          <Text style={brand}>{tienda}</Text>
          <Section style={card}>
            <Text style={{ ...texto, fontSize: '22px', fontWeight: '800', color: '#111827' }}>
              {destinatario ? `¡Hola ${destinatario}!` : '¡Hola!'} Te regalaron una gift card 🎁
            </Text>
            {deParteDe && <Text style={texto}>De parte de {deParteDe}.</Text>}
            {mensaje && <Text style={{ ...texto, fontStyle: 'italic' }}>“{mensaje}”</Text>}
            <Section style={tarjeta}>
              <Text style={{ margin: 0, fontSize: '12px', fontWeight: '700', letterSpacing: '1px', opacity: 0.85 }}>SALDO</Text>
              <Text style={{ margin: '4px 0 12px 0', fontSize: '30px', fontWeight: '800' }}>{monto}</Text>
              <Text style={{ margin: 0, fontSize: '20px', fontWeight: '700', letterSpacing: '3px', fontFamily: 'monospace' }}>{codigo}</Text>
              {vence && <Text style={{ margin: '10px 0 0 0', fontSize: '12px', opacity: 0.85 }}>Vence el {vence}</Text>}
            </Section>
            <Text style={texto}>Úsala al pagar en nuestra tienda: escribe el código en “¿Tienes una gift card?” al confirmar tu pedido. Puedes usarla en una o varias compras.</Text>
            {urlTienda && (
              <Link href={urlTienda} style={cta}>
                Ir a la tienda
              </Link>
            )}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

export default GiftCardEmail;
