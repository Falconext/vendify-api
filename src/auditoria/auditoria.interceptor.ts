import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { Observable, from } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import { PrismaService } from '../prisma/prisma.service';
import { AUDITAR_KEY, OpcionesAuditar } from './auditar.decorator';
import { AuditoriaService } from './auditoria.service';
import { diferencias, foto } from './auditoria.util';

/**
 * Anota en la auditoría las rutas marcadas con `@Auditar`. Saca una foto del
 * registro antes de la acción y otra después, y guarda solo lo que cambió.
 *
 * Corre después de los guards, así que `req.user` ya está. Si la acción falla
 * no se anota nada; si lo que falla es la auditoría, la respuesta sale igual.
 */
@Injectable()
export class AuditoriaInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditoriaInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const opciones = this.reflector.get<OpcionesAuditar | undefined>(
      AUDITAR_KEY,
      context.getHandler(),
    );
    if (!opciones || context.getType() !== 'http') return next.handle();

    const req = context.switchToHttp().getRequest();
    const idPrevio = this.resolverId(opciones, req);

    return from(this.leer(opciones, idPrevio, req)).pipe(
      mergeMap((antes) =>
        next.handle().pipe(
          mergeMap(async (respuesta) => {
            await this.anotar(
              opciones,
              req,
              sinEnvoltura(respuesta),
              antes,
              idPrevio,
            );
            return respuesta;
          }),
        ),
      ),
    );
  }

  private resolverId(o: OpcionesAuditar, req: any, respuesta?: any) {
    try {
      const id = o.id ? o.id(req, respuesta) : req?.params?.id;
      return id == null || id === '' ? null : id;
    } catch {
      return null;
    }
  }

  private async leer(
    o: OpcionesAuditar,
    id: number | string | null,
    req: any,
  ): Promise<Record<string, any> | null> {
    const registro = await this.leerRegistro(o, id);
    if (!registro || !o.extra || id == null) return registro;
    try {
      return { ...registro, ...((await o.extra(this.prisma, req, id)) ?? {}) };
    } catch (error: any) {
      this.logger.warn(
        `Auditoría: no se pudo leer lo extra de ${o.entidad} ${id}: ${error?.message}`,
      );
      return registro;
    }
  }

  private async leerRegistro(
    o: OpcionesAuditar,
    id: number | string | null,
  ): Promise<Record<string, any> | null> {
    if (!o.entidad || id == null) return null;
    try {
      const delegado = (this.prisma as any)[o.entidad];
      const idNum = Number(id);
      // Las reglas nombran también campos que este schema no tiene (permisos
      // y opciones de funciones que aquí no existen): pedirlos haría fallar
      // la lectura entera y la acción quedaría sin su antes/después.
      const existentes = camposDe(o.entidad);
      const pedidos = (o.campos ?? []).filter(
        (c) => !existentes || existentes.has(c),
      );
      const select = pedidos.length
        ? Object.fromEntries(pedidos.map((c) => [c, true]))
        : undefined;
      // La empresa del registro hace falta cuando el token no trae una
      // (administrador de sistema); se lee aparte de los campos auditados.
      if (select && tieneEmpresa(o.entidad)) select.empresaId = true;
      return await delegado.findUnique({
        where: { id: Number.isNaN(idNum) ? id : idNum },
        ...(select ? { select } : {}),
      });
    } catch (error: any) {
      this.logger.warn(
        `Auditoría: no se pudo leer ${o.entidad} ${id}: ${error?.message}`,
      );
      return null;
    }
  }

  private async anotar(
    o: OpcionesAuditar,
    req: any,
    respuesta: any,
    antes: Record<string, any> | null,
    idPrevio: number | string | null,
  ): Promise<void> {
    try {
      const user = req?.user;
      // En una creación el id recién existe en la respuesta.
      const id = idPrevio ?? this.resolverId(o, req, respuesta);
      const despues = await this.leer(o, id, req);

      const empresaId =
        user?.empresaId ??
        despues?.empresaId ??
        antes?.empresaId ??
        (o.entidad === 'empresa' ? Number(id) || null : null);
      if (!empresaId) return;

      const campos = o.campos
        ? [...o.campos, ...(o.camposExtra ?? [])]
        : undefined;
      const cambios = diferencias(antes, despues, campos);
      const exigeCambio =
        o.siempre === undefined ? o.accion === 'EDITAR' : !o.siempre;
      if (exigeCambio && cambios.campos.length === 0) return;

      const contexto = { antes, despues, cambios, req, respuesta };
      const descripcion = o.descripcion(contexto);
      if (!descripcion) return;
      const modulo =
        typeof o.modulo === 'function' ? o.modulo(contexto) : o.modulo;

      // De una edición se guarda solo lo que cambió; del resto, la foto entera.
      const soloCambios = Boolean(antes && despues);
      const propias = o.fotos?.(contexto);
      await this.auditoria.registrar({
        empresaId,
        sedeId: user?.sedeId ?? null,
        usuarioId: user?.id ?? null,
        modulo,
        accion: o.accion,
        entidad: o.entidad ?? null,
        entidadId: id,
        descripcion,
        antes:
          propias?.antes ?? (soloCambios ? cambios.antes : foto(antes, campos)),
        despues:
          propias?.despues ??
          (soloCambios ? cambios.despues : foto(despues, campos)),
        ip: ipDe(req),
      });
    } catch (error: any) {
      this.logger.warn(
        `Auditoría: no se pudo anotar ${o.accion} de ${o.entidad ?? 'la ruta'}: ${error?.message}`,
      );
    }
  }
}

/**
 * El controlador responde `{ data }` en unos casos y el registro pelado en
 * otros, y encima `ResponseInterceptor` lo envuelve en `{ code, message, data }`.
 * A las reglas les llega siempre el registro.
 */
export function sinEnvoltura(respuesta: any): any {
  let r = respuesta;
  for (let i = 0; i < 3; i++) {
    const envuelta =
      r &&
      typeof r === 'object' &&
      'data' in r &&
      ('code' in r || 'success' in r);
    if (!envuelta) break;
    r = r.data;
  }
  return r;
}

function ipDe(req: any): string | null {
  const reenviada = req?.headers?.['x-forwarded-for'];
  const primera = Array.isArray(reenviada) ? reenviada[0] : reenviada;
  return (primera?.split(',')[0]?.trim() || req?.ip || null) as string | null;
}

const camposPorEntidad = new Map<string, ReadonlySet<string> | null>();
/** Campos del modelo según Prisma; `null` si la entidad no es un modelo. */
export function camposDe(entidad: string): ReadonlySet<string> | null {
  let valor = camposPorEntidad.get(entidad);
  if (valor === undefined) {
    const modelo = Prisma.dmmf.datamodel.models.find(
      (m) => m.name.toLowerCase() === entidad.toLowerCase(),
    );
    valor = modelo ? new Set(modelo.fields.map((f) => f.name)) : null;
    camposPorEntidad.set(entidad, valor);
  }
  return valor;
}

function tieneEmpresa(entidad: string): boolean {
  return Boolean(camposDe(entidad)?.has('empresaId'));
}
