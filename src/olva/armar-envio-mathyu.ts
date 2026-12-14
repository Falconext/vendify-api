import { partirNombreSinReniec } from '../shalom/shalom.service';
import type { GuiaOlvaInput, GuiaOlvaCreada, MathyuSedeOlva } from '../common/couriers/mathyu.client';
import { categoriaOlva, celularOlva, TALLAS_OLVA } from './armar-envio';

/**
 * Envío Olva por Mathyu (registrodeenvios.olvacourier.com, "preventa"):
 * distinto del socio .lat. Aquí el origen es una SEDE de Olva (23 en el país),
 * no la agencia que el negocio tiene configurada; el pago lo hace el que
 * recibe ("destination", como hoy); y el paquete va con medidas en cm. Olva
 * recién rastrea la guía cuando el negocio deja el paquete en esa sede.
 */

/** Medidas típicas de cada talla (Olva las pide; el precio sale por peso volumétrico). */
export const MEDIDAS_POR_TALLA: Record<(typeof TALLAS_OLVA)[number]['sizeId'], { lengthCm: number; widthCm: number; heightCm: number }> = {
  'extra-extra-small': { lengthCm: 20, widthCm: 15, heightCm: 10 },
  'extra-small': { lengthCm: 25, widthCm: 20, heightCm: 10 },
  small: { lengthCm: 30, widthCm: 20, heightCm: 15 },
  middle: { lengthCm: 40, widthCm: 30, heightCm: 20 },
  big: { lengthCm: 50, widthCm: 40, heightCm: 30 },
};

/**
 * La sede de Olva que le toca al negocio: mismo ubigeo de su agencia de
 * origen; si no, misma provincia; si no, mismo departamento. Sin eso, null:
 * mejor avisar que mandar el paquete a salir de otra ciudad.
 */
export function sedeOrigenMathyu(sedes: MathyuSedeOlva[], ubigeo: string | null | undefined): MathyuSedeOlva | null {
  const u = String(ubigeo ?? '').trim();
  if (!/^\d{6}$/.test(u)) return null;
  const conPagoDestino = sedes.filter((s) => (s.payments ?? []).includes('destination'));
  return (
    conPagoDestino.find((s) => s.ubigeo === u) ??
    conPagoDestino.find((s) => s.ubigeo.slice(0, 4) === u.slice(0, 4)) ??
    conPagoDestino.find((s) => s.ubigeo.slice(0, 2) === u.slice(0, 2)) ??
    null
  );
}

/** "APELLIDOS, NOMBRES" o "NOMBRES APELLIDOS" → nombres + apellidos para Olva. */
export function nombresParaOlva(nombre: string): { firstNames: string; lastName: string } {
  const p = partirNombreSinReniec(nombre);
  return {
    firstNames: (p.nombres || p.apellidoPaterno).slice(0, 100),
    lastName: [p.apellidoPaterno, p.apellidoMaterno].filter(Boolean).join(' ').slice(0, 100),
  };
}

export const armarEnvioOlvaMathyu = (d: {
  sedeOrigenId: string;
  ruc: string;
  razonSocial: string;
  celularRemitente?: string | null;
  correoRemitente?: string | null;
  documentoDestinatario: string;
  nombreDestinatario: string;
  celularDestinatario: string;
  correoDestinatario?: string | null;
  agenciaDestino: string;
  talla: (typeof TALLAS_OLVA)[number];
  contenido: string;
  valorDeclarado: number;
}): GuiaOlvaInput => {
  const celularRemitente = celularOlva(d.celularRemitente);
  const esRuc = d.documentoDestinatario.length === 11;
  return {
    origin: d.sedeOrigenId,
    payment: 'destination',
    sender: {
      documentType: 'ruc',
      document: d.ruc,
      firstNames: d.razonSocial.replace(/\s+/g, ' ').trim().slice(0, 100),
      ...(celularRemitente.length === 9 ? { phone: celularRemitente } : {}),
      ...(d.correoRemitente ? { email: d.correoRemitente } : {}),
    },
    recipient: {
      documentType: esRuc ? 'ruc' : 'dni',
      document: d.documentoDestinatario,
      ...(esRuc
        ? { firstNames: d.nombreDestinatario.slice(0, 100) }
        : nombresParaOlva(d.nombreDestinatario)),
      phone: celularOlva(d.celularDestinatario),
      ...(d.correoDestinatario ? { email: d.correoDestinatario } : {}),
    },
    destination: { type: 'store', officeId: d.agenciaDestino },
    package: {
      weightKg: d.talla.pesoKg,
      ...MEDIDAS_POR_TALLA[d.talla.sizeId],
      categoryId: categoriaOlva(d.contenido),
      declaredValue: Math.min(Math.max(Number(d.valorDeclarado) || 0, 1), 1500),
    },
  };
};

/** N° de guía como lo guarda el sistema ("3123662-26": número-año), igual que con .lat. */
export function nroOrdenDesdeMathyu(r: GuiaOlvaCreada): string | null {
  const n = String(r?.tracking?.orderNumber ?? '').trim();
  const y = String(r?.tracking?.orderCode ?? '').trim();
  if (!n) return null;
  return y ? `${n}-${y}` : n;
}
