import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { CuponesTiendaService } from '../cupones/cupones-tienda.service';
import { fechaLima } from '../cupones/cupon-tienda';
import { Limitador, QUINCE_MIN } from './limitador';
import { cuponVigente, textoCupon } from './cupon-texto';
import { leerPopup } from './popup-bienvenida';
import { hashIp, normalizarCelularPe, normalizarEmail } from './retencion.util';
import { tiendaDeSlug } from './tienda-de-slug';
import type { SuscribirDto } from './dto/retencion.dto';

export const TEXTO_CONSENTIMIENTO_POPUP = 'Acepto recibir novedades y ofertas de la tienda. Puedo darme de baja cuando quiera.';
const SUSCRIPCIONES_POR_IP_15MIN = 5;
/** El cupón único dura 30 días (o menos, si el cupón base vence antes). */
const DIAS_CUPON_UNICO = 30;

const codigoUnico = () =>
  'BIENV' +
  Array.from(randomBytes(6))
    .map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32])
    .join('');

/**
 * Popup de bienvenida: guarda el contacto con su consentimiento y entrega el
 * cupón que el dueño eligió. Nunca inventa un descuento: sin cupón elegido (o
 * si el elegido ya no está vigente) solo suscribe.
 *
 *  - EXISTENTE: se entrega el código del cupón tal cual (sus reglas, como
 *    "solo primera compra" o "1 uso por cliente", las aplica el checkout).
 *  - UNICO: se crea, con el servicio de cupones, un código de UN uso, solo
 *    primera compra, copiando el descuento del cupón base. Uno por contacto:
 *    suscribirse dos veces devuelve el mismo.
 */
@Injectable()
export class SuscripcionService {
  private readonly logger = new Logger(SuscripcionService.name);
  readonly limitador = new Limitador();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cupones: CuponesTiendaService,
  ) {}

  async suscribir(slug: string, dto: SuscribirDto, ip: string, ahora = new Date()) {
    const tienda = await tiendaDeSlug(this.prisma, slug);
    const empresa = await this.prisma.empresa.findUnique({ where: { id: tienda.id }, select: { disenoOverride: true } });
    const popup = leerPopup(parsear(empresa?.disenoOverride));
    if (!popup.activo) throw new BadRequestException('La suscripción no está disponible.');
    if (dto.consentimiento !== true) throw new BadRequestException('Debes aceptar recibir novedades para suscribirte.');

    const email = dto.email ? normalizarEmail(dto.email) : null;
    const celular = dto.celular ? normalizarCelularPe(dto.celular) : null;
    if (dto.email && !email) throw new BadRequestException('El correo no es válido.');
    if (dto.celular && !celular) throw new BadRequestException('El celular debe tener 9 dígitos y empezar con 9.');
    if (popup.pedir === 'EMAIL' && !email) throw new BadRequestException('Escribe tu correo.');
    if (popup.pedir === 'CELULAR' && !celular) throw new BadRequestException('Escribe tu celular.');
    if (!email && !celular) throw new BadRequestException('Escribe tu correo o tu celular.');
    this.limitador.consumir(`suscribir:${hashIp(ip)}`, SUSCRIPCIONES_POR_IP_15MIN, QUINCE_MIN, 'Demasiados intentos. Intenta en unos minutos.');

    const nombre = dto.nombre?.trim().slice(0, 120) || null;
    const previo = await this.prisma.suscriptorTienda.findFirst({
      where: { empresaId: tienda.id, OR: [...(email ? [{ email }] : []), ...(celular ? [{ celular }] : [])] },
      orderBy: { id: 'asc' },
    });
    const suscriptor = previo
      ? await this.prisma.suscriptorTienda.update({
          where: { id: previo.id },
          data: {
            ...(email && !previo.email ? { email } : {}),
            ...(celular && !previo.celular ? { celular } : {}),
            ...(nombre ? { nombre } : {}),
            // Volver a suscribirse es un consentimiento nuevo.
            consentimientoEn: ahora,
            consentimientoTexto: TEXTO_CONSENTIMIENTO_POPUP,
            bajaEn: null,
          },
        })
      : await this.prisma.suscriptorTienda.create({
          data: { empresaId: tienda.id, email, celular, nombre, consentimientoEn: ahora, consentimientoTexto: TEXTO_CONSENTIMIENTO_POPUP },
        });

    let cupon: { codigo: string; texto: string } | null = null;
    if (suscriptor.cuponCodigo && suscriptor.cuponId) {
      const ya = await this.prisma.cuponTienda.findFirst({ where: { id: suscriptor.cuponId, empresaId: tienda.id } });
      if (ya && cuponVigente(ya, ahora)) cupon = { codigo: ya.codigo, texto: textoCupon(ya) };
    }
    if (!cupon && popup.cuponModo !== 'NINGUNO' && popup.cuponId) {
      const entregado = await this.entregarCupon(tienda.id, popup.cuponModo, popup.cuponId, ahora);
      if (entregado) {
        cupon = { codigo: entregado.codigo, texto: entregado.texto };
        await this.prisma.suscriptorTienda.update({ where: { id: suscriptor.id }, data: { cuponId: entregado.id, cuponCodigo: entregado.codigo } });
      }
    }

    return { suscrito: true, cupon };
  }

  private async entregarCupon(empresaId: number, modo: 'EXISTENTE' | 'UNICO', cuponId: number, ahora: Date) {
    const base = await this.prisma.cuponTienda.findFirst({ where: { id: cuponId, empresaId } });
    if (!base || !cuponVigente(base, ahora)) return null;
    if (modo === 'EXISTENTE') return { id: base.id, codigo: base.codigo, texto: textoCupon(base) };

    const limite = new Date(ahora.getTime() + DIAS_CUPON_UNICO * 86400_000);
    const fin = base.fechaFin && base.fechaFin < limite ? base.fechaFin : limite;
    for (let intento = 0; intento < 3; intento++) {
      const codigo = codigoUnico();
      try {
        const creado = (await this.cupones.crear(empresaId, {
          codigo,
          descripcion: `Bienvenida (popup): un uso, primera compra. Base ${base.codigo}`.slice(0, 200),
          tipo: base.tipo,
          valor: Number(base.valor),
          montoMinimo: base.montoMinimo != null ? Number(base.montoMinimo) : null,
          descuentoMaximo: base.descuentoMaximo != null ? Number(base.descuentoMaximo) : null,
          fechaInicio: null,
          fechaFin: fechaLima(fin),
          usosMaximos: 1,
          usosPorCliente: 1,
          soloPrimeraCompra: true,
          activo: true,
          alcance: base.alcance,
          categoriaIds: base.categoriaIds,
          productoIds: base.productoIds,
        })) as { id?: number };
        return { id: Number(creado.id), codigo, texto: textoCupon(base) };
      } catch (e) {
        // Código repetido (muy raro): se prueba otro.
        if ((e as { status?: number })?.status !== 409) throw e;
      }
    }
    return null;
  }
}

function parsear(v: unknown): unknown {
  if (!v) return null;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  }
  return v;
}
