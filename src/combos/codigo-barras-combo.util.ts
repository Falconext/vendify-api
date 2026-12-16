/**
 * Código de barras del combo / pack.
 *
 * El combo se etiqueta como cualquier producto: al escanear su código en el POS
 * entra el combo entero. Por eso un mismo código no puede ser a la vez de un
 * combo y de un producto (el escáner tendría que adivinar cuál es), ni de dos
 * combos de la misma empresa.
 *
 * El generado sigue el esquema de los productos (EAN-13 de circulación interna,
 * ver producto/ean13.util.ts) pero con prefijo 29: los productos usan
 * 2 + id a 11 dígitos, así que sus códigos empiezan con 20… y nunca llegan a 29
 * (haría falta un producto con id de diez mil millones).
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { calcularDigitoVerificadorEan13 } from '../producto/ean13.util';
import {
  MAX_LARGO_CODE128,
  simbologiaDeCodigo,
} from '../producto/codigo-imprimible.util';

/** Prefijo GS1 interno reservado para combos (los productos usan 20…). */
export const PREFIJO_COMBO = '29';

/** Máximo id de combo representable con 10 dígitos tras el prefijo. */
export const MAX_COMBO_ID_EAN13 = 9_999_999_999;

/** EAN-13 interno determinista del combo: 29 + id a 10 dígitos + verificador. */
export function generarEan13DesdeComboId(comboId: number): string {
  const id = Math.trunc(Number(comboId));
  if (!Number.isFinite(id) || id <= 0 || id > MAX_COMBO_ID_EAN13) {
    throw new Error(`Id de combo inválido para generar EAN-13: ${comboId}`);
  }
  const base = PREFIJO_COMBO + String(id).padStart(10, '0');
  return base + calcularDigitoVerificadorEan13(base);
}

/**
 * Si el determinista ya lo usa otro (alguien lo tecleó a mano), se desplaza el
 * id dentro del mismo espacio 29…
 */
export function generarEan13ComboAlternativo(
  comboId: number,
  intento: number,
): string {
  const desplazado =
    (Number(comboId) + intento * 100_000_000) % (MAX_COMBO_ID_EAN13 + 1);
  return generarEan13DesdeComboId(desplazado || 1);
}

/**
 * Normaliza lo que manda el formulario: `undefined` = no tocar, vacío = quitar
 * el código (`null`). Rechaza lo que no se podría imprimir ni escanear.
 */
export function normalizarCodigoBarrasCombo(
  valor: unknown,
): string | null | undefined {
  if (valor === undefined) return undefined;
  if (valor === null) return null;
  const codigo = String(valor).trim();
  if (!codigo) return null;
  if (!simbologiaDeCodigo(codigo)) {
    throw new BadRequestException(
      `El código de barras del combo solo puede llevar letras, números y símbolos (hasta ${MAX_LARGO_CODE128} caracteres).`,
    );
  }
  return codigo;
}

type PrismaLike = {
  producto: { findFirst: (args: any) => Promise<any> };
  productoCodigoBarras: { findFirst: (args: any) => Promise<any> };
  combo: { findFirst: (args: any) => Promise<any> };
};

/**
 * Producto de la empresa que ya usa `codigo` como código de barras, SKU,
 * código alterno o código interno de presentación (todo eso se escanea o se
 * tipea en el POS). Devuelve su descripción, o null si está libre.
 */
export async function productoQueUsaCodigo(
  prisma: PrismaLike,
  empresaId: number,
  codigo: string,
): Promise<string | null> {
  const igual = { equals: codigo, mode: 'insensitive' as const };
  const producto = await prisma.producto.findFirst({
    where: {
      empresaId,
      estado: { not: 'PLACEHOLDER' as any },
      OR: [{ codigoBarras: igual }, { codigo: igual }],
    },
    select: { descripcion: true },
  });
  if (producto) return producto.descripcion ?? 'otro producto';
  const alterno = await prisma.productoCodigoBarras.findFirst({
    where: { empresaId, OR: [{ codigo: igual }, { codigoInterno: igual }] },
    select: { producto: { select: { descripcion: true } } },
  });
  if (alterno) return alterno.producto?.descripcion ?? 'otro producto';
  return null;
}

/** Combo de la empresa (distinto de `excluirComboId`) que ya tiene `codigo`. */
export async function comboQueUsaCodigo(
  prisma: PrismaLike,
  empresaId: number,
  codigo: string,
  excluirComboId?: number,
): Promise<string | null> {
  const combo = await prisma.combo.findFirst({
    where: {
      empresaId,
      codigoBarras: { equals: codigo, mode: 'insensitive' },
      ...(excluirComboId ? { id: { not: excluirComboId } } : {}),
    },
    select: { nombre: true },
  });
  return combo ? (combo.nombre ?? 'otro combo') : null;
}

/** Lado del combo: el código no puede ser de otro combo ni de ningún producto. */
export async function exigirCodigoLibreParaCombo(
  prisma: PrismaLike,
  empresaId: number,
  codigo: string,
  excluirComboId?: number,
) {
  const otroCombo = await comboQueUsaCodigo(
    prisma,
    empresaId,
    codigo,
    excluirComboId,
  );
  if (otroCombo) {
    throw new ForbiddenException(
      `El código de barras "${codigo}" ya está asignado al combo: ${otroCombo}`,
    );
  }
  const producto = await productoQueUsaCodigo(prisma, empresaId, codigo);
  if (producto) {
    throw new ForbiddenException(
      `El código de barras "${codigo}" ya está asignado al producto: ${producto}`,
    );
  }
}

/** Lado del producto: ninguno de sus códigos puede ser el de un combo. */
export async function exigirCodigosSinCombo(
  prisma: PrismaLike,
  empresaId: number,
  codigos: Array<string | null | undefined>,
) {
  const vistos = new Set<string>();
  for (const valor of codigos) {
    const codigo = String(valor ?? '').trim();
    if (!codigo || vistos.has(codigo.toUpperCase())) continue;
    vistos.add(codigo.toUpperCase());
    const combo = await comboQueUsaCodigo(prisma, empresaId, codigo);
    if (combo) {
      throw new ForbiddenException(
        `El código "${codigo}" ya es el código de barras del combo: ${combo}`,
      );
    }
  }
}
