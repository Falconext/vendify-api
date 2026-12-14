import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { sinClaveRetiro, tieneDatosCourierProtegidos } from './datos-courier-protegidos';

/**
 * Con "Datos de Shalom protegidos" ninguna respuesta del controlador lleva la
 * clave de retiro (datos-courier-protegidos.ts). Va en el controlador entero
 * para que un endpoint nuevo no la deje pasar por olvido. Los Excel y PDF
 * (`@Res`) no pasan por aquí: esos la quitan al armarse.
 */
@Injectable()
export class OcultarClaveRetiroInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const user = context.switchToHttp().getRequest()?.user;
    if (!tieneDatosCourierProtegidos(user)) return next.handle();
    return next.handle().pipe(map((data) => sinClaveRetiro(data)));
  }
}
