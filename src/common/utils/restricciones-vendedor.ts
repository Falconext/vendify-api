import { ForbiddenException } from '@nestjs/common';
import { esVentaDelUsuario } from './alcance-lectura';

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

interface NotaConDueno {
  tipoDoc?: string | null;
  usuarioId?: number | null;
  vendedorCampoId?: number | null;
  /** El pedido u orden del que salió, si salió de uno. */
  comprobanteOrigen?: { usuarioId?: number | null; vendedorCampoId?: number | null } | null;
}

interface UsuarioQueEdita extends UsuarioConRestricciones {
  id?: number;
}

/**
 * ¿Lee las ventas de los demás? Aquí el vendedor ve las ventas de su sede, así
 * que solo queda acotado a lo suyo el asesor de "Solo notas de pedido".
 */
const puedeLeerVentasDeTodos = (user: UsuarioQueEdita | null | undefined): boolean =>
  !esVendedora(user) || !user?.soloNotasPedido;

/**
 * Editar una nota (pedido, nota de venta, ticket…) ya emitida.
 *
 * - Quien solo ve lo suyo, solo edita lo suyo. Los listados ya no le mostraban
 *   las notas de otros, pero el servidor las dejaba editar a quien conociera el
 *   id (PUNTO FERRETERO 27-11: "cada asesor ve solo sus pedidos").
 * - Con "Solo notas de pedido" edita sus pedidos y nada más: la nota de venta
 *   que administración generó desde su pedido ya no la cambia.
 *
 * El administrador no se limita.
 */
export function exigirPuedeEditarNota(
  user: UsuarioQueEdita | null | undefined,
  nota: NotaConDueno,
) {
  if (!esVendedora(user)) return;
  if (!puedeLeerVentasDeTodos(user) && !esVentaDelUsuario(nota, user?.id)) {
    throw new ForbiddenException(
      'Este comprobante es de otro vendedor. Solo puedes editar los tuyos.',
    );
  }
  if (user?.soloNotasPedido && String(nota.tipoDoc ?? '').toUpperCase() !== 'NP') {
    throw new ForbiddenException(
      'Tu usuario solo puede editar sus notas de pedido. La nota de venta la corrige el administrador.',
    );
  }
}

/**
 * Abrir el detalle de un comprobante por su id.
 *
 * Solo limita al asesor de "Solo notas de pedido" que no es administrador: abre
 * lo suyo, lo que salió de un pedido suyo (la nota de venta o la boleta que
 * emitió administración) y las cotizaciones, que son de todos. El resto de
 * usuarios sigue como estaba.
 */
export function exigirPuedeVerComprobante(
  user: UsuarioQueEdita | null | undefined,
  nota: NotaConDueno,
) {
  if (!esVendedora(user) || !user?.soloNotasPedido || puedeLeerVentasDeTodos(user)) return;
  if (String(nota.tipoDoc ?? '').toUpperCase() === 'COT') return;
  if (esVentaDelUsuario(nota, user?.id)) return;
  if (esVentaDelUsuario(nota.comprobanteOrigen, user?.id)) return;
  throw new ForbiddenException('Este comprobante es de otro vendedor.');
}

/**
 * ¿Es el asesor de "Solo notas de pedido" que solo trabaja con lo suyo? A él
 * se le limita el detalle, el envío y los pagos de los comprobantes ajenos.
 */
export const tieneVentasAcotadas = (user: UsuarioQueEdita | null | undefined): boolean =>
  esVendedora(user) && Boolean(user?.soloNotasPedido) && !puedeLeerVentasDeTodos(user);

/** Convertir en nota de venta el pedido de otro vendedor: solo quien ve las ventas de todos. */
export function exigirPedidoPropio(
  user: UsuarioQueEdita | null | undefined,
  pedido: NotaConDueno,
) {
  if (!esVendedora(user) || puedeLeerVentasDeTodos(user)) return;
  if (esVentaDelUsuario(pedido, user?.id)) return;
  throw new ForbiddenException('Este pedido es de otro vendedor. Solo puedes convertir los tuyos.');
}
