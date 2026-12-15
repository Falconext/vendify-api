/**
 * Pone en 50 el stock de los productos activos de UNA empresa (datos de demo).
 *
 * Antes corría sobre TODAS las empresas, sin filtro ni confirmación: contra la
 * base de producción habría pisado el inventario de todos los clientes.
 *
 * Uso:  npx ts-node src/scripts/reset-stock-50.ts --empresa=<id>
 *       (contra una base que no sea local, además: --si-es-produccion)
 */
import { PrismaClient } from '@prisma/client';
import { exigirEmpresa, frenoProduccion } from './freno-produccion';

frenoProduccion();
const EMPRESA_ID = exigirEmpresa();

const prisma = new PrismaClient();
const STOCK_OBJETIVO = 50;

async function main() {
  const empresaElegida = await prisma.empresa.findUnique({
    where: { id: EMPRESA_ID },
    select: { id: true, razonSocial: true },
  });
  if (!empresaElegida) throw new Error(`No existe la empresa ${EMPRESA_ID}.`);
  console.log(
    `🚀 Iniciando actualización de stock a ${STOCK_OBJETIVO} unidades en "${empresaElegida.razonSocial}" (${empresaElegida.id})...`,
  );

  // 1. Actualizar campo legacy Producto.stock
  const resultProducto = await prisma.producto.updateMany({
    where: {
      empresaId: EMPRESA_ID,
      estado: { not: 'INACTIVO' as any },
    },
    data: {
      stock: STOCK_OBJETIVO,
    },
  });
  console.log(
    `✅ Producto.stock actualizado en ${resultProducto.count} productos.`,
  );

  // 2. Actualizar registros existentes en ProductoStock
  const resultProductoStock = await prisma.productoStock.updateMany({
    where: { producto: { empresaId: EMPRESA_ID } },
    data: {
      stock: STOCK_OBJETIVO,
    },
  });
  console.log(
    `✅ ProductoStock actualizado en ${resultProductoStock.count} registros de sede.`,
  );

  // 3. Crear registros faltantes en ProductoStock (productos sin entrada en la tabla)
  console.log('🔍 Verificando productos sin registro en ProductoStock...');

  const empresas = await prisma.empresa.findMany({
    where: { id: EMPRESA_ID },
    include: { sedes: { where: { esPrincipal: true } } },
  });

  let creados = 0;

  for (const empresa of empresas) {
    const sedePrincipal = empresa.sedes[0];
    if (!sedePrincipal) {
      console.log(
        `⚠️  Empresa ${empresa.razonSocial} (${empresa.id}) no tiene sede principal. Saltando...`,
      );
      continue;
    }

    const productos = await prisma.producto.findMany({
      where: {
        empresaId: empresa.id,
        estado: { not: 'INACTIVO' as any },
        stocks: { none: { sedeId: sedePrincipal.id } },
      },
      select: { id: true, stockMinimo: true, stockMaximo: true },
    });

    for (const producto of productos) {
      await prisma.productoStock.create({
        data: {
          productoId: producto.id,
          sedeId: sedePrincipal.id,
          stock: STOCK_OBJETIVO,
          stockMinimo: producto.stockMinimo ?? 0,
          stockMaximo: producto.stockMaximo ?? null,
        },
      });
      creados++;
    }

    if (productos.length > 0) {
      console.log(
        `   ✨ ${productos.length} registros nuevos en ProductoStock para Empresa "${empresa.razonSocial}" (sede ${sedePrincipal.nombre}).`,
      );
    }
  }

  console.log(`\n📊 Resumen:`);
  console.log(
    `   - Producto.stock actualizado: ${resultProducto.count} productos`,
  );
  console.log(
    `   - ProductoStock actualizado:  ${resultProductoStock.count} registros`,
  );
  console.log(`   - ProductoStock creados:      ${creados} registros nuevos`);
  console.log(
    `\n🎉 Los productos de la empresa ${EMPRESA_ID} ahora tienen ${STOCK_OBJETIVO} unidades de stock.`,
  );
}

main()
  .catch((e) => {
    console.error('❌ Error durante la actualización:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
