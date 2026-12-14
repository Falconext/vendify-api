/**
 * La encuesta de satisfacción, abierta desde un enlace de WhatsApp y sin cuenta.
 *
 * Público a propósito, como el enlace del repartidor
 * (`envio-despacho/entrega-publica.controller.ts`): el token es la credencial
 * y abre UNA encuesta.
 *
 *  - Token inválido y enlace vencido devuelven el MISMO 404, para no
 *    confirmarle a nadie que un token existió.
 *  - El `empresaId` sale del token, nunca del request.
 *  - No sale nada que sirva fuera de la encuesta: ni ids, ni montos, ni el
 *    teléfono del cliente.
 *  - Se responde una sola vez (409 si ya respondió). El POST tiene su regla
 *    en `common/security/rate-limit.middleware.ts`.
 */
import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { EncuestasService } from './encuestas.service';
import type { RespuestaEntrada } from './encuesta-venta';

const CERRADO = 'Este enlace ya no está activo.';

@Controller('encuesta')
export class EncuestaPublicaController {
  constructor(private readonly encuestas: EncuestasService) {}

  @Get(':token')
  async ver(@Param('token') token: string) {
    const r = await this.encuestas.verPorToken(token);
    if (!r) throw new NotFoundException(CERRADO);
    return r;
  }

  @Post(':token')
  @HttpCode(200)
  async responder(
    @Param('token') token: string,
    // Sin DTO de clase a propósito: el ValidationPipe global con whitelist
    // vaciaría el objeto. Se valida campo por campo en `validarRespuesta`.
    @Body() body: RespuestaEntrada,
  ) {
    const r = await this.encuestas.responderPorToken(token, body ?? {});
    if (!r) throw new NotFoundException(CERRADO);
    return r;
  }
}
