import { ForbiddenException } from '@nestjs/common';

/**
 * Restricciones de la vendedora (PUNTO FERRETERO 19-11), marcadas por usuario
 * en Usuarios. Solo valen para USUARIO_EMPRESA: el administrador no se limita.
 * La pantalla oculta lo que no puede hacer; aquí se impide aunque llegue igual.
 */
interface UsuarioConRestricciones {
  rol?: string;
  soloNotasPedido?: boolean;
  inventarioSoloLectura?: boolean;
}

const esVendedora = (user?: UsuarioConRestricciones | null) =>
  String(user?.rol ?? '').toUpperCase() === 'USUARIO_EMPRESA';

/** Con "Solo notas de pedido" no emite boleta, factura, nota de venta ni OT. */
export function exigirTipoDocPermitido(user: UsuarioConRestricciones | null | undefined, tipoDoc: unknown) {
  if (!esVendedora(user) || !user?.soloNotasPedido) return;
  if (String(tipoDoc ?? '').toUpperCase() === 'NP') return;
  throw new ForbiddenException(
    'Tu usuario solo puede emitir notas de pedido. La boleta o factura la emite el administrador.',
  );
}

/** Con "Inventario solo lectura" no ajusta, traslada ni ingresa/saca stock. */
export function exigirPuedeEditarStock(user: UsuarioConRestricciones | null | undefined) {
  if (!esVendedora(user) || !user?.inventarioSoloLectura) return;
  throw new ForbiddenException('Tu usuario puede ver el inventario, pero no cambiar el stock.');
}

/**
 * Con "Inventario solo lectura" la ficha del producto se guarda igual, pero sin
 * tocar el stock: se quita del pedido (también el de cada talla/color).
 */
export function sinCambiosDeStock<T extends Record<string, any>>(
  user: UsuarioConRestricciones | null | undefined,
  dto: T,
): T {
  if (!esVendedora(user) || !user?.inventarioSoloLectura || !dto) return dto;
  delete (dto as any).stock;
  delete (dto as any).stockSedeId;
  if (Array.isArray((dto as any).variantesConfig)) {
    (dto as any).variantesConfig = (dto as any).variantesConfig.map(({ stock: _s, ...v }: any) => v);
  }
  return dto;
}
