import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import {
  descifrarSecretosRespuesta,
  limpiarSecretosRespuesta,
  rolVeSecretos,
} from '../security/secretos-empresa';

@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const ctx = context.switchToHttp();
    const response = ctx.getResponse();

    // Red de seguridad: ninguna respuesta lleva las credenciales de la
    // empresa (tokens, claves, secrets), aunque un servicio haga
    // `include: { empresa: true }`. Solo sistema y reseller las administran.
    const request = ctx.getRequest();
    const limpiar = (data: unknown) =>
      rolVeSecretos(request?.user?.rol)
        ? // Quien las administra las recibe legibles aunque estén cifradas.
          descifrarSecretosRespuesta(data)
        : limpiarSecretosRespuesta(data);

    const message = response.locals?.message ?? 'OK';

    return next.handle().pipe(
      map((data) => ({
        code: 1,
        message,
        data: limpiar(data),
      })),
    );
  }
}
