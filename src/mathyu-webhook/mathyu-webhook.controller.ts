import { Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { firmaMathyuValida, EventoMathyu } from '../common/couriers/mathyu-webhook';
import { VerificarEnviosShalomService } from '../scheduler/services/verificar-envios-shalom.service';

/**
 * Webhook público de Mathyu: avisa cada cambio de una guía vigilada
 * (`tracking.updated`). Sin JWT: se valida la firma con MATHYU_WEBHOOK_SECRET.
 * Mathyu espera un 2xx en 10 s y reintenta 6 veces en ~15 h; un 500 acá hace
 * que lo reenvíe. Procesar dos veces el mismo aviso no repite nada: el
 * despacho solo avanza hacia adelante.
 */
@Controller('couriers/mathyu')
export class MathyuWebhookController {
  private readonly logger = new Logger(MathyuWebhookController.name);

  constructor(private readonly shalom: VerificarEnviosShalomService) {}

  @Post('webhook')
  @HttpCode(200)
  async recibir(@Req() req: Request, @Res() res: Response) {
    const firma = req.headers['x-mathyu-signature'] as string | undefined;
    if (!firmaMathyuValida((req as any).rawBody, firma, process.env.MATHYU_WEBHOOK_SECRET)) {
      this.logger.warn('Webhook Mathyu: firma inválida');
      return res.status(401).send('invalid signature');
    }
    const evento = (req.body ?? {}) as EventoMathyu;
    const entrega = req.headers['x-mathyu-delivery'] ?? evento.id;
    try {
      const cambios = await this.shalom.procesarEventoMathyu(evento);
      this.logger.log(
        `Webhook Mathyu ${evento.type} ${evento.data?.carrier ?? ''} ${evento.data?.trackingNumber ?? ''} (${entrega}): ${evento.data?.status ?? '-'}, ${cambios} despacho(s) avanzados.`,
      );
      return res.status(200).send({ ok: true });
    } catch (e: any) {
      this.logger.error(`Webhook Mathyu (${entrega}): ${e?.message}`);
      return res.status(500).send({ ok: false });
    }
  }
}
