/**
 * Lotes de códigos únicos y reportes (CuponesTiendaService, Prisma en memoria).
 *
 * Lotes: N códigos que comparten las reglas de una fila padre, únicos por
 * empresa (las colisiones se regeneran), de un solo uso (o N), exportables a
 * CSV por páginas, desactivables en bloque. Reportes: rango en hora de Lima.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CuponesTiendaService } from './cupones-tienda.service';
import { prismaCupones, type CuponMock, type PedidoMock } from './cupones-tienda.mock';
import { ALFABETO_LOTE } from './cupon-tienda';
import { csvReporte, diasDelRango, metricas, rangoReporte, serieCompleta } from '../reporte-descuentos';

const EMPRESA = 85;
const CARRITO = [{ productoId: 1, subtotal: 100 }];

function armar(opts: { cupones?: CuponMock[]; pedidos?: PedidoMock[] } = {}) {
  const db = prismaCupones({ cupones: opts.cupones ?? [], pedidos: opts.pedidos ?? [] });
  return { service: new CuponesTiendaService(db.prisma), ...db };
}

const lote = (d: Record<string, unknown> = {}) =>
  ({ nombre: 'Volantes feria', tipo: 'PORCENTAJE', valor: 15, cantidad: 50, longitud: 8, prefijo: 'feria', ...d }) as any;

/** Generador determinista: recorre el alfabeto en orden (para forzar colisiones). */
const secuencial = () => {
  let i = 0;
  return (n: number) => i++ % n;
};

describe('Lotes · generar', () => {
  it('crea el padre (no canjeable) y N códigos únicos con el prefijo y el alfabeto sin ambiguos', async () => {
    const { service, cupones } = armar();
    const r: any = await service.crearLote(EMPRESA, lote({ cantidad: 500 }));
    const hijos = cupones.filter((c) => c.cuponPadreId === r.id);
    expect(hijos).toHaveLength(500);
    expect(new Set(hijos.map((c) => c.codigo)).size).toBe(500);
    const cuerpo = new RegExp(`^FERIA-[${ALFABETO_LOTE}]{8}$`);
    expect(hijos.every((c) => cuerpo.test(c.codigo))).toBe(true);
    expect(hijos.every((c) => c.usosMaximos === 1 && c.tipo === 'PORCENTAJE' && Number(c.valor) === 15)).toBe(true);
    expect(r).toMatchObject({ esLote: true, descripcion: 'Volantes feria', lote: { codigos: 500, usados: 0 } });
    expect(r.loteConfig).toEqual({ prefijo: 'FERIA', longitud: 8, cantidad: 500, usosPorCodigo: 1 });
  });

  it('inserta en tandas (memoria acotada): 2500 códigos = 3 createMany', async () => {
    const { service, prisma } = armar();
    await service.crearLote(EMPRESA, lote({ cantidad: 2500 }));
    expect(prisma.cuponTienda.createMany).toHaveBeenCalledTimes(3);
    expect(prisma.cuponTienda.createMany.mock.calls.map((c: any) => c[0].data.length)).toEqual([1000, 1000, 500]);
  });

  it('colisión con un cupón que ya existe: lo salta (skipDuplicates) y genera otro', async () => {
    // El generador secuencial produce primero AAAAAA, AAAAAB… con longitud 6 y sin prefijo.
    const { service, cupones } = armar({
      cupones: [{ id: 1, empresaId: EMPRESA, codigo: 'ABCDEF', tipo: 'MONTO_FIJO', valor: 5, activo: true, alcance: 'TODO' }],
    });
    let i = 0;
    const rng = (n: number) => [0, 1, 2, 3, 4, 5][i++ % 6] % n; // siempre ABCDEF
    let extra = 0;
    const conFallback = (n: number) => (i < 12 ? rng(n) : (extra++ % n));
    const r: any = await service.crearLote(EMPRESA, lote({ cantidad: 1, longitud: 6, prefijo: '' }), conFallback);
    const hijos = cupones.filter((c) => c.cuponPadreId === r.id);
    expect(hijos).toHaveLength(1);
    expect(hijos[0].codigo).not.toBe('ABCDEF');
  });

  it('si no hay forma de generar códigos nuevos, se rinde con 409 (y la transacción no deja nada)', async () => {
    const { service } = armar({
      cupones: [{ id: 1, empresaId: EMPRESA, codigo: 'AAAAAA', tipo: 'MONTO_FIJO', valor: 5, activo: true, alcance: 'TODO' }],
    });
    await expect(service.crearLote(EMPRESA, lote({ cantidad: 1, longitud: 6, prefijo: '' }), () => 0)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('códigos de otra empresa no chocan (unicidad por empresa)', async () => {
    const { service, cupones } = armar({
      cupones: [{ id: 1, empresaId: 99, codigo: 'AAAAAA', tipo: 'MONTO_FIJO', valor: 5, activo: true, alcance: 'TODO' }],
    });
    const r: any = await service.crearLote(EMPRESA, lote({ cantidad: 1, longitud: 6, prefijo: '' }), () => 0);
    expect(cupones.find((c) => c.cuponPadreId === r.id)?.codigo).toBe('AAAAAA');
  });

  it('valida cantidad, longitud, usos por código y reglas del cupón', async () => {
    const { service } = armar();
    await expect(service.crearLote(EMPRESA, lote({ cantidad: 20000 }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.crearLote(EMPRESA, lote({ longitud: 4 }))).rejects.toThrow(/longitud/);
    await expect(service.crearLote(EMPRESA, lote({ usosPorCodigo: 0 }))).rejects.toThrow(/usos por código/);
    await expect(service.crearLote(EMPRESA, lote({ valor: 150 }))).rejects.toThrow(/porcentaje/);
    await expect(service.crearLote(EMPRESA, lote({ nombre: '  ' }))).rejects.toThrow(/nombre/);
  });
});

describe('Lotes · canje', () => {
  async function conLote(d: Record<string, unknown> = {}, pedidos: PedidoMock[] = []) {
    const ctx = armar({ pedidos });
    const padre: any = await ctx.service.crearLote(EMPRESA, lote({ cantidad: 3, ...d }), secuencial());
    const hijos = ctx.cupones.filter((c) => c.cuponPadreId === padre.id);
    return { ...ctx, padre, hijos };
  }

  it('un código del lote descuenta con las reglas del lote; la fila padre no se canjea', async () => {
    const { service, padre, hijos } = await conLote();
    expect(await service.evaluar(EMPRESA, hijos[0].codigo.toLowerCase(), CARRITO)).toMatchObject({ valido: true, descuento: 15 });
    expect(await service.evaluar(EMPRESA, padre.codigo, CARRITO)).toMatchObject({ valido: false, motivo: 'Cupón no válido' });
  });

  it('de un solo uso: usado una vez se agota, los demás siguen sirviendo', async () => {
    const { service, hijos, pedidos } = await conLote();
    pedidos.push({ id: 1, empresaId: EMPRESA, cuponIds: [hijos[0].id], clienteTelefono: '911' });
    expect(await service.evaluar(EMPRESA, hijos[0].codigo, CARRITO)).toMatchObject({ valido: false, motivo: 'Este cupón ya se agotó' });
    expect(await service.evaluar(EMPRESA, hijos[1].codigo, CARRITO)).toMatchObject({ valido: true });
  });

  it('desactivar el lote apaga todos sus códigos (en el canje y al reservar)', async () => {
    const { service, padre, hijos, prisma } = await conLote();
    await service.cambiarEstado(EMPRESA, padre.id, false);
    expect(await service.evaluar(EMPRESA, hijos[2].codigo, CARRITO)).toMatchObject({ valido: false, motivo: 'Cupón no válido' });
    expect(await service.reservarUso(prisma, EMPRESA, { cuponId: hijos[2].id, limites: { usosMaximos: 1 } }, {})).toBe('Cupón no válido');
  });

  it('"usos por cliente" cuenta cualquier código del lote', async () => {
    const { service, hijos, pedidos } = await conLote({ usosPorCliente: 1 });
    pedidos.push({ id: 1, empresaId: EMPRESA, cuponIds: [hijos[0].id], clienteTelefono: '+51 999 888 777' });
    const r = await service.evaluar(EMPRESA, hijos[1].codigo, CARRITO, { celular: '999888777' });
    expect(r).toMatchObject({ valido: false, motivo: 'Ya usaste este cupón' });
  });

  it('editar el lote copia las reglas a todos sus códigos (sin tocar código ni usos)', async () => {
    const { service, padre, hijos } = await conLote();
    await service.actualizar(EMPRESA, padre.id, { codigo: padre.codigo, tipo: 'MONTO_FIJO', valor: 25 } as any);
    expect(hijos.every((h) => h.tipo === 'MONTO_FIJO' && Number(h.valor) === 25 && h.usosMaximos === 1)).toBe(true);
    await expect(service.actualizar(EMPRESA, hijos[0].id, { codigo: 'X1X', tipo: 'PORCENTAJE', valor: 5 } as any)).rejects.toThrow(/lote/);
  });

  it('borrar: sin pedidos se borra con sus códigos; con un código usado pide desactivarlo', async () => {
    const a = await conLote();
    await a.service.eliminar(EMPRESA, a.padre.id);
    expect(a.cupones).toHaveLength(0);
    const b = await conLote();
    b.pedidos.push({ id: 1, empresaId: EMPRESA, cuponIds: [b.hijos[1].id], clienteTelefono: '9' });
    await expect(b.service.eliminar(EMPRESA, b.padre.id)).rejects.toThrow(/desactívalo/);
  });
});

describe('Lotes · listado, códigos y CSV', () => {
  it('el listado muestra el lote como una fila (sin sus códigos) con usados/generados y descuento', async () => {
    const ctx = armar();
    const padre: any = await ctx.service.crearLote(EMPRESA, lote({ cantidad: 4 }));
    const hijos = ctx.cupones.filter((c) => c.cuponPadreId === padre.id);
    ctx.pedidos.push(
      { id: 1, empresaId: EMPRESA, cuponIds: [hijos[0].id], cuponesAplicados: [{ cuponId: hijos[0].id, descuento: 15 }], clienteTelefono: '1' },
      { id: 2, empresaId: EMPRESA, cuponIds: [hijos[1].id], cuponesAplicados: [{ cuponId: hijos[1].id, descuento: 7.5 }], clienteTelefono: '2' },
      { id: 3, empresaId: EMPRESA, estado: 'CANCELADO', cuponIds: [hijos[2].id], cuponesAplicados: [{ cuponId: hijos[2].id, descuento: 99 }], clienteTelefono: '3' },
    );
    const lista: any[] = await ctx.service.listar(EMPRESA);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ id: padre.id, usos: 2, descuentoOtorgado: 22.5, lote: { codigos: 4, usados: 2 } });
  });

  it('códigos paginados con filtro usados/disponibles y búsqueda', async () => {
    const ctx = armar();
    const padre: any = await ctx.service.crearLote(EMPRESA, lote({ cantidad: 5 }));
    const hijos = ctx.cupones.filter((c) => c.cuponPadreId === padre.id);
    ctx.pedidos.push({ id: 1, empresaId: EMPRESA, cuponIds: [hijos[3].id], clienteTelefono: '1', creadoEn: new Date('2026-11-12T20:00:00Z') });
    const usados = await ctx.service.codigosDeLote(EMPRESA, padre.id, { estado: 'USADOS' });
    expect(usados).toMatchObject({ total: 1, codigos: [{ codigo: hijos[3].codigo, estado: 'USADO', usos: 1 }] });
    expect(usados.codigos[0].ultimoUso).toMatch(/12\/11\/(20)?26/);
    expect((await ctx.service.codigosDeLote(EMPRESA, padre.id, { estado: 'DISPONIBLES' })).total).toBe(4);
    const pagina = await ctx.service.codigosDeLote(EMPRESA, padre.id, { porPagina: 2, pagina: 2 });
    expect(pagina).toMatchObject({ total: 5, paginas: 3, pagina: 2 });
    expect(pagina.codigos.map((c) => c.codigo)).toEqual([hijos[2].codigo, hijos[3].codigo]);
    const buscado = await ctx.service.codigosDeLote(EMPRESA, padre.id, { buscar: hijos[4].codigo.slice(-5) });
    expect(buscado.codigos.map((c) => c.codigo)).toContain(hijos[4].codigo);
  });

  it('exporta el CSV por páginas sin cargarlo todo: 4500 códigos = 3 consultas y una línea por código', async () => {
    const ctx = armar();
    const padre: any = await ctx.service.crearLote(EMPRESA, lote({ cantidad: 4500 }));
    ctx.prisma.$queryRaw.mockClear();
    const trozos: string[] = [];
    const r = await ctx.service.exportarLoteCsv(EMPRESA, padre.id, (t) => {
      trozos.push(t);
    });
    expect(r).toEqual({ nombre: 'Volantes feria', filas: 4500 });
    expect(ctx.prisma.$queryRaw).toHaveBeenCalledTimes(3);
    const csv = trozos.join('');
    expect(csv.startsWith('﻿Código,Estado,Usos,Usos permitidos,Último uso (Lima)\r\n')).toBe(true);
    const lineas = csv.trim().split('\r\n');
    expect(lineas).toHaveLength(4501);
    expect(new Set(lineas.slice(1).map((l) => l.split(',')[0])).size).toBe(4500);
    expect(lineas[1]).toMatch(/^FERIA-[A-Z2-9]{8},DISPONIBLE,0,1,$/);
  });

  it('lote de otra empresa: 404 en códigos y CSV', async () => {
    const ctx = armar();
    const padre: any = await ctx.service.crearLote(EMPRESA, lote({ cantidad: 1 }));
    await expect(ctx.service.codigosDeLote(99, padre.id)).rejects.toThrow('Lote no encontrado');
    await expect(ctx.service.exportarLoteCsv(99, padre.id, () => undefined)).rejects.toThrow('Lote no encontrado');
  });
});

describe('Reportes · rango en hora de Lima', () => {
  it('un día de Lima va de 05:00 UTC a 04:59:59.999 UTC del día siguiente', () => {
    const r = rangoReporte('2026-11-01', '2026-11-30');
    expect(r.inicio.toISOString()).toBe('2026-11-01T05:00:00.000Z');
    expect(r.fin.toISOString()).toBe('2026-12-01T04:59:59.999Z');
    expect(r.dias).toBe(30);
  });

  it('sin fechas: los últimos 30 días hasta hoy en Lima (a las 23:00 de Lima ya es "mañana" en UTC)', () => {
    const r = rangoReporte(null, null, new Date('2026-11-13T04:30:00Z'));
    expect(r).toMatchObject({ desde: '2026-10-14', hasta: '2026-11-12', dias: 30 });
  });

  it('rango invertido o de más de 366 días: error legible', () => {
    expect(() => rangoReporte('2026-11-10', '2026-11-01')).toThrow(/anterior/);
    expect(() => rangoReporte('2025-01-01', '2026-11-01')).toThrow(/366/);
  });

  it('la serie trae todos los días, los que no tienen ventas en 0', () => {
    const r = rangoReporte('2026-11-01', '2026-11-03');
    expect(diasDelRango(r)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    expect(serieCompleta(r, [{ dia: '2026-11-02', pedidos: 2, descuento: '15.50', netas: '120.00' }])).toEqual([
      { fecha: '2026-11-01', pedidos: 0, descuento: 0, ventasNetas: 0 },
      { fecha: '2026-11-02', pedidos: 2, descuento: 15.5, ventasNetas: 120 },
      { fecha: '2026-11-03', pedidos: 0, descuento: 0, ventasNetas: 0 },
    ]);
  });

  it('métricas: ticket promedio y tasa de uso, sin dividir entre 0', () => {
    expect(metricas({ pedidos: 4, unidades: 9, brutas: '500', descuento: '50', netas: '450' }, 10)).toEqual({
      pedidos: 4,
      unidades: 9,
      ventasBrutas: 500,
      descuento: 50,
      ventasNetas: 450,
      ticketPromedio: 112.5,
      tasaUso: 0.4,
    });
    expect(metricas(undefined, 0)).toMatchObject({ pedidos: 0, ticketPromedio: 0, tasaUso: 0 });
  });

  it('CSV del reporte: BOM, cabecera, montos con 2 decimales y el rango', () => {
    const csv = csvReporte('Cupón', { desde: '2026-11-01', hasta: '2026-11-30' }, [
      { id: 1, nombre: 'DESC10', ...metricas({ pedidos: 1, unidades: 2, brutas: 100, descuento: 10, netas: 90 }, 4) },
    ]);
    expect(csv).toBe(
      '﻿Cupón,Pedidos,Unidades,Ventas brutas,Descuento,Ventas netas,Ticket promedio,Tasa de uso (%)\r\n' +
        'DESC10,1,2,100.00,10.00,90.00,90.00,25.00\r\n\r\nRango (hora de Lima),2026-11-01,2026-11-30\r\n',
    );
  });

  it('el servicio consulta con los instantes de Lima y arma filas por cupón (lote agrupado)', async () => {
    const ctx = armar({
      cupones: [
        { id: 7, empresaId: EMPRESA, codigo: 'DESC10', tipo: 'PORCENTAJE', valor: 10, activo: true, alcance: 'TODO' },
        { id: 8, empresaId: EMPRESA, codigo: 'LOTE-X-AAAAAA', tipo: 'MONTO_FIJO', valor: 5, activo: true, alcance: 'TODO', esLote: true, descripcion: 'Feria' },
      ],
    });
    const original = ctx.prisma.$queryRaw.getMockImplementation();
    const llamadas: any[] = [];
    ctx.prisma.$queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const texto = strings.join('?');
      llamadas.push(Prisma.sql(strings, ...(values as Prisma.Sql[])).values);
      if (texto.includes('/* reporte-cupones */')) {
        return [
          { id: 7, pedidos: 2, unidades: 5, brutas: '300.00', descuento: '30.00', netas: '270.00' },
          { id: 8, pedidos: 1, unidades: 1, brutas: '50.00', descuento: '5.00', netas: '45.00' },
        ];
      }
      if (texto.includes('/* reporte-cupones-total */')) {
        return [{ pedidos: 10, conCupon: 3, brutas: '350', descuento: '35', netas: '315', unidades: 6 }];
      }
      if (texto.includes('/* reporte-cupones-dia */')) return [{ dia: '2026-11-05', pedidos: 3, descuento: '35', netas: '315' }];
      if (texto.includes('/* reporte-cupones-canal */')) return [{ canal: 'ENVIO', pedidos: 3, descuento: '35', netas: '315' }];
      return original!(strings, ...values);
    });
    const r = await ctx.service.reporte(EMPRESA, { desde: '2026-11-01', hasta: '2026-11-07', canal: 'ENVIO' });
    const fechas = llamadas.flat(3).filter((v) => v instanceof Date).map((d: Date) => d.toISOString());
    expect(fechas).toContain('2026-11-01T05:00:00.000Z');
    expect(fechas).toContain('2026-11-08T04:59:59.999Z');
    expect(r.resumen).toMatchObject({ pedidosDelRango: 10, pedidos: 3, descuento: 35, ventasNetas: 315, ticketPromedio: 105, tasaUso: 0.3 });
    expect(r.cupones.map((c) => [c.nombre, c.esLote, c.pedidos, c.ticketPromedio, c.tasaUso])).toEqual([
      ['DESC10', false, 2, 135, 0.2],
      ['Feria', true, 1, 45, 0.1],
    ]);
    expect(r.serie).toHaveLength(7);
    expect(r.canales).toEqual([{ canal: 'ENVIO', pedidos: 3, descuento: 35, ventasNetas: 315 }]);
  });

  it('rango inválido en el servicio: 400', async () => {
    await expect(armar().service.reporte(EMPRESA, { desde: '2026-11-10', hasta: '2026-11-01' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
