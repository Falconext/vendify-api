import { Injectable, Logger } from '@nestjs/common';
import type { Canal } from './retencion.util';

export interface CanalesTienda {
  whatsapp: boolean;
  email: boolean;
}

export interface MensajeRetencion {
  texto: string;
  /** Solo correo. */
  asunto?: string;
  /** Nombre de la tienda: va como remitente del correo. */
  tienda: string;
}

const escaparHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Texto plano → HTML simple: escapa todo y solo vuelve enlace lo que es URL. */
export function textoAHtml(texto: string): string {
  const cuerpo = escaparHtml(texto)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#2563eb">$1</a>')
    .split('\n')
    .map((l) => `<p style="margin:0 0 12px">${l}</p>`)
    .join('');
  return `<div style="font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111827;max-width:520px">${cuerpo}</div>`;
}

/**
 * Por dónde le escribe la TIENDA a su comprador: por correo, con Resend y la
 * cuenta de la plataforma (RESEND_API_KEY). El sistema no tiene un número de
 * WhatsApp del negocio para mandar mensajes, así que ese canal no se ofrece.
 */
@Injectable()
export class EnvioRetencionService {
  private readonly logger = new Logger(EnvioRetencionService.name);

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async canales(_empresaId: number): Promise<CanalesTienda> {
    return { whatsapp: false, email: !!process.env.RESEND_API_KEY };
  }

  async enviar(
    empresaId: number,
    canal: Canal,
    destino: string,
    m: MensajeRetencion,
  ): Promise<{ success: boolean; error?: string }> {
    try {
      if (canal === 'WHATSAPP') {
        return { success: false, error: 'WhatsApp no disponible' };
      }
      const key = process.env.RESEND_API_KEY;
      if (!key) return { success: false, error: 'Correo no configurado' };
      const from = process.env.RESEND_FROM_EMAIL || process.env.MAIL_FROM || 'noreply@vendify.pe';
      const { Resend } = await import('resend');
      const resend = new Resend(key);
      const { error } = await resend.emails.send({
        from: `${m.tienda.replace(/[<>"]/g, '').slice(0, 60)} <${from}>`,
        to: destino,
        subject: m.asunto || m.tienda,
        text: m.texto,
        html: textoAHtml(m.texto),
      });
      if (error) return { success: false, error: error.message };
      return { success: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`Envío ${canal} empresa ${empresaId} falló: ${msg}`);
      return { success: false, error: msg };
    }
  }
}
