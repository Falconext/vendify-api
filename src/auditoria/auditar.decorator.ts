import { SetMetadata } from '@nestjs/common';
import type { ModuloAuditoria } from './auditoria.service';
import type { Diferencia } from './auditoria.util';

export const AUDITAR_KEY = 'auditar';

/** Lo que el interceptor le pasa a `descripcion` para que arme la frase. */
export type ContextoAuditar = {
  /** El registro antes de la acción (solo los `campos` pedidos). */
  antes: Record<string, any> | null;
  /** El mismo registro después. `null` si se borró de verdad. */
  despues: Record<string, any> | null;
  cambios: Diferencia;
  req: any;
  /** Lo que devolvió el controlador, ya sin la envoltura `{ code, data }`. */
  respuesta: any;
};

export type OpcionesAuditar = {
  /** Fijo, o según el registro (un proveedor vive en la tabla de clientes). */
  modulo: ModuloAuditoria | ((c: ContextoAuditar) => ModuloAuditoria);
  accion: string;
  /**
   * Modelo de Prisma en minúscula inicial (`producto`, `usuario`, `empresa`…).
   * Con esto el interceptor saca la foto de antes y la de después.
   */
  entidad?: string;
  /** De dónde sale el id. Por defecto `req.params.id`. */
  id?: (req: any, respuesta?: any) => number | string | null | undefined;
  /** Campos que se fotografían y comparan. */
  campos?: readonly string[];
  /**
   * La frase que lee el dueño. Devolver `null` deja la acción sin anotar
   * (p. ej. una edición que no tocó nada de lo que se audita).
   */
  descripcion: (c: ContextoAuditar) => string | null;
  /**
   * Campos que viven fuera del registro (p. ej. el precio propio de una sede).
   * Se leen antes y después, y entran a la comparación con los de `campos`.
   */
  extra?: (
    prisma: any,
    req: any,
    id: number | string,
  ) => Promise<Record<string, unknown> | null>;
  /** Los nombres que devuelve `extra`: se comparan, pero no se piden al modelo. */
  camposExtra?: readonly string[];
  /**
   * El antes y el después cuando no salen de comparar el registro: p. ej. el
   * stock de una sede, que vive en otra tabla y viene en la respuesta.
   */
  fotos?: (c: ContextoAuditar) => {
    antes?: Record<string, unknown> | null;
    despues?: Record<string, unknown> | null;
  } | null;
  /** Anotar aunque no haya cambiado ningún campo. Por defecto solo las ediciones lo exigen. */
  siempre?: boolean;
};

/**
 * Marca una ruta para la auditoría central. El trabajo lo hace
 * `AuditoriaInterceptor`; el servicio de la ruta no se entera.
 */
export const Auditar = (opciones: OpcionesAuditar) =>
  SetMetadata(AUDITAR_KEY, opciones);
