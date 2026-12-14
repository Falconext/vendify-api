import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { verificarAccesoSoloFotos } from '../../usuarios/solo-fotos';
import {
  MENSAJE_CERCO_MOTORIZADO,
  bloqueaElCerco,
} from '../utils/cerco-motorizado';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  handleRequest(err: any, user: any, info: any, context: ExecutionContext, status?: any): any {
    const usuario = super.handleRequest(err, user, info, context, status);
    if (context.getType() === 'http') {
      verificarAccesoSoloFotos(usuario, context.switchToHttp().getRequest());
    }
    // Cerco del motorizado: un usuario de reparto solo pasa por las rutas de
    // su lista blanca (cerco-motorizado.ts). Va acá porque este es el único
    // guard de sesión: cubre todos los controladores sin tocarlos uno por uno.
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest();
      if (bloqueaElCerco(usuario, req?.method, req?.originalUrl ?? req?.url)) {
        throw new ForbiddenException(MENSAJE_CERCO_MOTORIZADO);
      }
    }
    return usuario;
  }
}
