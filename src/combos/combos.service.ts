import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { exigirImagenDeLaEmpresa } from '../common/utils/imagen-de-la-empresa';
import { CreateComboDto, UpdateComboDto } from './dto';
import { S3Service } from '../s3/s3.service';
import {
  PRODUCTO_DE_KIT_EXTRA,
  PRODUCTO_DE_KIT_PANEL,
  resolverItemsDeKit,
  validarSinPadresConVariantes,
} from './kit-variantes';
import {
  exigirCodigoLibreParaCombo,
  generarEan13ComboAlternativo,
  generarEan13DesdeComboId,
  normalizarCodigoBarrasCombo,
  productoQueUsaCodigo,
} from './codigo-barras-combo.util';
import { simbologiaDeCodigo } from '../producto/codigo-imprimible.util';

/**
 * % que el cliente ahorra con el kit frente a comprar por separado. Si el kit
 * cuesta lo mismo o más (está permitido), es 0: la tienda y el POS no muestran
 * descuento ni precio tachado.
 */
export function descuentoDelKit(precioRegular: number, precioCombo: number): number {
  const regular = Number(precioRegular), combo = Number(precioCombo);
  if (!(regular > 0) || !(combo < regular)) return 0;
  return ((regular - combo) / regular) * 100;
}

/**
 * Stock de un producto del kit. Con sede: el de esa sede (ProductoStock), sin
 * fila = 0. Sin sede: el stock global del producto.
 */
const stockDeProducto = (producto: any, sedeId?: number): number =>
  sedeId ? Number(producto?.stocks?.[0]?.stock ?? 0) : Number(producto?.stock ?? 0);

/** Kits completos que se pueden armar: el mínimo entre sus productos. */
export function stockDelKit(
  items: { cantidad: number; producto: any }[],
  sedeId?: number,
): number {
  const stock = items.reduce(
    (min, item) =>
      Math.min(min, Math.floor(stockDeProducto(item.producto, sedeId) / (Number(item.cantidad) || 1))),
    Infinity,
  );
  return stock === Infinity ? 0 : Math.max(0, stock);
}

/**
 * Combo vigente cuyo código de barras es `codigo`, con la misma forma que
 * `findAll` (el POS lo agrega por el mismo camino que al tocarlo en el
 * catálogo) más los kits que se pueden armar en la sede. null si no hay.
 * Suelto para que el escaneo de productos (`productos/barcode`) lo use sin
 * depender del módulo de combos.
 */
export async function buscarComboPorCodigoBarras(
  prisma: { combo: { findFirst: (args: any) => Promise<any> } },
  empresaId: number,
  codigo: string,
  sedeId?: number,
) {
  const buscado = String(codigo ?? '').trim();
  if (!buscado) return null;
  const ahora = new Date();
  const combo = await prisma.combo.findFirst({
    where: {
      empresaId,
      activo: true,
      codigoBarras: { equals: buscado, mode: 'insensitive' },
      AND: [
        { OR: [{ fechaInicio: null }, { fechaInicio: { lte: ahora } }] },
        { OR: [{ fechaFin: null }, { fechaFin: { gte: ahora } }] },
      ],
    },
    include: {
      items: {
        include: {
          producto: {
            select: {
              id: true,
              descripcion: true,
              imagenUrl: true,
              precioUnitario: true,
              stock: true,
              atributosTecnicos: true,
              ...PRODUCTO_DE_KIT_EXTRA,
              categoria: { select: { id: true, nombre: true } },
              ...(sedeId ? { stocks: { where: { sedeId }, select: { stock: true } } } : {}),
            },
          },
        },
      },
    },
  });
  if (!combo) return null;
  const stockDisponible = stockDelKit(combo.items as any, sedeId);
  const resuelto: any = resolverItemsDeKit(combo);
  // `stocks` solo sirvió para calcular el armable; el POS mira `producto.stock`.
  resuelto.items = resuelto.items.map((i: any) => {
    if (!i.producto) return i;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { stocks, ...producto } = i.producto;
    return { ...i, producto };
  });
  return { ...resuelto, stockDisponible };
}

@Injectable()
export class CombosService {
  constructor(
    private prisma: PrismaService,
    private readonly s3: S3Service,
  ) {}

  async create(empresaId: number, dto: CreateComboDto) {
    // 1. Validar que todos los productos existan y pertenezcan a la empresa
    const productos = await this.prisma.producto.findMany({
      where: {
        id: { in: dto.items.map((i) => i.productoId) },
        empresaId,
        estado: 'ACTIVO',
      },
      include: { _count: { select: { variantes: { where: { estado: 'ACTIVO' } } } } },
    });

    if (productos.length !== dto.items.length) {
      throw new BadRequestException(
        'Algunos productos no existen o no están activos',
      );
    }
    validarSinPadresConVariantes(productos);

    // 2. Calcular precio regular (suma de precios individuales)
    const precioRegular = dto.items.reduce((sum, item) => {
      const producto = productos.find((p) => p.id === item.productoId);
      if (!producto) return sum;
      return sum + Number(producto.precioUnitario) * item.cantidad;
    }, 0);

    // 3. El precio del kit es libre: puede costar más que por separado (pedido
    // de PUNTO FERRETERO, 03-12: un kit armado incluye el servicio de armarlo).
    if (!(Number(dto.precioCombo) > 0)) {
      throw new BadRequestException('El precio del combo debe ser mayor a 0');
    }

    // 4. Descuento: 0 si el kit no es más barato que por separado (nunca negativo).
    const descuentoPorcentaje = descuentoDelKit(precioRegular, dto.precioCombo);

    await exigirImagenDeLaEmpresa(this.prisma, [dto.imagenUrl], empresaId);

    // Código de barras de la etiqueta: libre entre combos y productos.
    const codigoBarras = normalizarCodigoBarrasCombo(dto.codigoBarras) ?? null;
    if (codigoBarras) {
      await exigirCodigoLibreParaCombo(this.prisma, empresaId, codigoBarras);
    }

    // 5. Crear combo con items
    const creado = await this.prisma.combo.create({
      data: {
        empresaId,
        nombre: dto.nombre,
        codigoBarras,
        descripcion: dto.descripcion,
        imagenUrl: dto.imagenUrl,
        precioRegular,
        precioCombo: dto.precioCombo,
        descuentoPorcentaje,
        activo: dto.activo ?? true,
        fechaInicio: dto.fechaInicio ? new Date(dto.fechaInicio) : null,
        fechaFin: dto.fechaFin ? new Date(dto.fechaFin) : null,
        items: {
          create: dto.items.map((item) => ({
            productoId: item.productoId,
            cantidad: item.cantidad,
          })),
        },
      },
      include: {
        items: {
          include: {
            producto: {
              select: {
                id: true,
                descripcion: true,
                imagenUrl: true,
                precioUnitario: true,
                stock: true,
                atributosTecnicos: true,
                ...PRODUCTO_DE_KIT_EXTRA,
                ...PRODUCTO_DE_KIT_PANEL,
              },
            },
          },
        },
      },
    });
    return resolverItemsDeKit(creado);
  }

  async findAll(empresaId: number, includeInactive = false) {
    const where: any = { empresaId };

    if (!includeInactive) {
      where.activo = true;

      // Filtrar por vigencia
      const now = new Date();
      where.OR = [{ fechaInicio: null }, { fechaInicio: { lte: now } }];
      where.AND = [
        {
          OR: [{ fechaFin: null }, { fechaFin: { gte: now } }],
        },
      ];
    }

    const combos = await this.prisma.combo.findMany({
      where,
      include: {
        items: {
          include: {
            producto: {
              select: {
                id: true,
                descripcion: true,
                imagenUrl: true,
                precioUnitario: true,
                stock: true,
                atributosTecnicos: true,
                ...PRODUCTO_DE_KIT_EXTRA,
                ...PRODUCTO_DE_KIT_PANEL,
                categoria: {
                  select: {
                    id: true,
                    nombre: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { creadoEn: 'desc' },
    });
    return combos.map(resolverItemsDeKit);
  }

  async findOne(id: number, empresaId: number) {
    const combo = await this.prisma.combo.findFirst({
      where: { id, empresaId },
      include: {
        items: {
          include: {
            producto: {
              select: {
                id: true,
                descripcion: true,
                imagenUrl: true,
                precioUnitario: true,
                stock: true,
                atributosTecnicos: true,
                ...PRODUCTO_DE_KIT_EXTRA,
                ...PRODUCTO_DE_KIT_PANEL,
                categoria: {
                  select: {
                    id: true,
                    nombre: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!combo) {
      throw new NotFoundException('Combo no encontrado');
    }

    return resolverItemsDeKit(combo);
  }

  async update(id: number, empresaId: number, dto: UpdateComboDto) {
    // Verificar que el combo existe
    const actual = await this.findOne(id, empresaId);
    await exigirImagenDeLaEmpresa(this.prisma, [dto.imagenUrl], empresaId, [
      (actual as any).imagenUrl,
    ]);
    const yaEnElKit = new Set((actual.items ?? []).map((i) => i.productoId));

    // undefined = no se toca; vacío = se quita el código.
    const codigoBarras = normalizarCodigoBarrasCombo(dto.codigoBarras);
    if (codigoBarras && codigoBarras !== (actual as any).codigoBarras) {
      await exigirCodigoLibreParaCombo(this.prisma, empresaId, codigoBarras, id);
    }

    // Si se actualizan los items, recalcular precios
    let updateData: any = {
      nombre: dto.nombre,
      codigoBarras,
      descripcion: dto.descripcion,
      imagenUrl: dto.imagenUrl,
      activo: dto.activo,
      fechaInicio: dto.fechaInicio ? new Date(dto.fechaInicio) : undefined,
      fechaFin: dto.fechaFin ? new Date(dto.fechaFin) : undefined,
    };

    if (dto.items && dto.items.length > 0) {
      // Validar productos
      const productos = await this.prisma.producto.findMany({
        where: {
          id: { in: dto.items.map((i) => i.productoId) },
          empresaId,
          estado: 'ACTIVO',
        },
        include: { _count: { select: { variantes: { where: { estado: 'ACTIVO' } } } } },
      });

      if (productos.length !== dto.items.length) {
        throw new BadRequestException(
          'Algunos productos no existen o no están activos',
        );
      }
      // Los padres que el kit ya tenía se toleran: así un kit viejo se puede
      // seguir editando (cambiar nombre o precio) sin tener que corregirlo antes.
      validarSinPadresConVariantes(productos, yaEnElKit);

      // Calcular nuevo precio regular
      const precioRegular = dto.items.reduce((sum, item) => {
        const producto = productos.find((p) => p.id === item.productoId);
        if (!producto) return sum;
        return sum + Number(producto.precioUnitario) * item.cantidad;
      }, 0);

      const precioCombo = dto.precioCombo ?? 0;
      // Precio libre, como en create: el kit puede costar más que por separado.
      const descuentoPorcentaje =
        precioCombo > 0 ? descuentoDelKit(precioRegular, precioCombo) : 0;

      updateData = {
        ...updateData,
        precioRegular,
        precioCombo,
        descuentoPorcentaje,
      };

      // Eliminar items existentes y crear nuevos
      await this.prisma.comboItem.deleteMany({
        where: { comboId: id },
      });

      updateData.items = {
        create: dto.items.map((item) => ({
          productoId: item.productoId,
          cantidad: item.cantidad,
        })),
      };
    } else if (dto.precioCombo) {
      // Solo actualizar precio del combo
      const combo = await this.prisma.combo.findUnique({
        where: { id },
      });

      if (!combo) {
        throw new NotFoundException('Combo no encontrado');
      }

      const precioRegular = Number(combo.precioRegular) || 0;
      const descuentoPorcentaje =
        precioRegular > 0
          ? ((precioRegular - dto.precioCombo) / precioRegular) * 100
          : 0;
      updateData.precioCombo = dto.precioCombo;
      updateData.descuentoPorcentaje = descuentoPorcentaje;
    }

    const actualizado = await this.prisma.combo.update({
      where: { id },
      data: updateData,
      include: {
        items: {
          include: {
            producto: {
              select: {
                id: true,
                descripcion: true,
                imagenUrl: true,
                precioUnitario: true,
                stock: true,
                atributosTecnicos: true,
                ...PRODUCTO_DE_KIT_EXTRA,
                ...PRODUCTO_DE_KIT_PANEL,
              },
            },
          },
        },
      },
    });
    return resolverItemsDeKit(actualizado);
  }

  async delete(id: number, empresaId: number) {
    // Verificar que el combo existe
    await this.findOne(id, empresaId);

    return this.prisma.combo.delete({
      where: { id },
    });
  }

  /**
   * Verifica el stock disponible del combo
   * El stock del combo es el mínimo entre todos los productos considerando las cantidades
   */
  async checkStock(comboId: number): Promise<number> {
    const combo = await this.prisma.combo.findUnique({
      where: { id: comboId },
      include: {
        items: {
          include: { producto: true },
        },
      },
    });

    if (!combo) return 0;
    return stockDelKit(combo.items as any);
  }

  /**
   * Combos para el buscador de Productos (web y app): el vendedor busca
   * "horno" y ve también los kits que lo llevan, con cuántos se pueden armar.
   * Coincide por nombre del combo o por nombre/código de sus productos. Solo
   * los vigentes: son los que se pueden vender.
   */
  async buscarParaInventario(empresaId: number, search = '', sedeId?: number) {
    const q = search.trim();
    const where: any = {
      empresaId,
      activo: true,
      AND: [
        { OR: [{ fechaInicio: null }, { fechaInicio: { lte: new Date() } }] },
        { OR: [{ fechaFin: null }, { fechaFin: { gte: new Date() } }] },
      ],
    };
    if (q) {
      where.AND.push({
        OR: [
          { nombre: { contains: q, mode: 'insensitive' } },
          // Escanear la etiqueta del combo en el buscador también lo encuentra.
          { codigoBarras: { equals: q, mode: 'insensitive' } },
          {
            items: {
              some: {
                producto: {
                  OR: [
                    { descripcion: { contains: q, mode: 'insensitive' } },
                    { codigo: { contains: q, mode: 'insensitive' } },
                  ],
                },
              },
            },
          },
        ],
      });
    }

    const combos = await this.prisma.combo.findMany({
      where,
      take: 30,
      orderBy: { nombre: 'asc' },
      include: {
        items: {
          include: {
            producto: {
              select: {
                id: true,
                codigo: true,
                descripcion: true,
                stock: true,
                ...(sedeId ? { stocks: { where: { sedeId }, select: { stock: true } } } : {}),
              },
            },
          },
        },
      },
    });

    return combos.map((c) => ({
      id: c.id,
      nombre: c.nombre,
      codigoBarras: c.codigoBarras ?? null,
      imagenUrl: c.imagenUrl,
      precioCombo: Number(c.precioCombo),
      precioRegular: Number(c.precioRegular),
      stockDisponible: stockDelKit(c.items as any, sedeId),
      items: c.items.map((i) => ({
        productoId: i.productoId,
        codigo: i.producto?.codigo ?? null,
        descripcion: i.producto?.descripcion ?? '',
        cantidad: i.cantidad,
        stock: stockDeProducto(i.producto, sedeId),
      })),
    }));
  }

  // ─── Código de barras del combo (etiquetas + escaneo en el POS) ────────────

  /** Combo vigente con ese código de barras (ver buscarComboPorCodigoBarras). */
  async buscarPorCodigoBarras(empresaId: number, codigo: string, sedeId?: number) {
    return buscarComboPorCodigoBarras(this.prisma, empresaId, codigo, sedeId);
  }

  /**
   * Código libre para el botón "Generar" del formulario. Con `comboId` es el
   * determinista del combo (regenerar no cambia lo ya impreso); sin él (combo
   * nuevo) se toma el siguiente libre del espacio 29…
   */
  async sugerirCodigoBarras(empresaId: number, comboId?: number) {
    if (comboId) await this.findOne(comboId, empresaId);
    let base = comboId;
    if (!base) {
      const ultimo = await this.prisma.combo.findFirst({
        orderBy: { id: 'desc' },
        select: { id: true },
      });
      base = (ultimo?.id ?? 0) + 1;
    }
    const codigo = await this.primerCodigoLibre(empresaId, base, comboId);
    if (!codigo) {
      throw new BadRequestException('No se encontró un código libre. Escribe uno a mano.');
    }
    return { codigoBarras: codigo };
  }

  private async primerCodigoLibre(
    empresaId: number,
    base: number,
    excluirComboId?: number,
    ocupados: Set<string> = new Set(),
  ): Promise<string | null> {
    for (let intento = 0; intento <= 20; intento++) {
      const codigo =
        intento === 0 ? generarEan13DesdeComboId(base) : generarEan13ComboAlternativo(base, intento);
      if (ocupados.has(codigo)) continue;
      const otroCombo = await this.prisma.combo.findFirst({
        where: {
          empresaId,
          codigoBarras: codigo,
          ...(excluirComboId ? { id: { not: excluirComboId } } : {}),
        },
        select: { id: true },
      });
      if (otroCombo) continue;
      if (await productoQueUsaCodigo(this.prisma, empresaId, codigo)) continue;
      return codigo;
    }
    return null;
  }

  /**
   * Asigna el EAN-13 interno a los combos que aún no tienen código. Nunca pisa
   * uno existente (puede estar ya impreso en las etiquetas).
   */
  async generarCodigosBarras(empresaId: number, comboIds: number[]) {
    const ids = [...new Set((comboIds ?? []).map(Number).filter(Number.isInteger))];
    if (!ids.length) throw new BadRequestException('Indica al menos un combo.');
    const combos = await this.prisma.combo.findMany({
      where: { empresaId, id: { in: ids } },
      select: { id: true, codigoBarras: true },
      orderBy: { id: 'asc' },
    });
    if (!combos.length) throw new NotFoundException('No se encontraron combos para generar.');

    const generados: { id: number; codigoBarras: string }[] = [];
    const omitidos: { id: number; motivo: string }[] = [];
    const usados = new Set<string>();
    for (const combo of combos) {
      if (String(combo.codigoBarras ?? '').trim()) {
        omitidos.push({ id: combo.id, motivo: 'ya tiene código' });
        continue;
      }
      const codigo = await this.primerCodigoLibre(empresaId, combo.id, combo.id, usados);
      if (!codigo) {
        omitidos.push({ id: combo.id, motivo: 'no se encontró un código libre' });
        continue;
      }
      usados.add(codigo);
      generados.push({ id: combo.id, codigoBarras: codigo });
    }
    if (generados.length) {
      await this.prisma.$transaction(
        generados.map((g) =>
          this.prisma.combo.update({ where: { id: g.id }, data: { codigoBarras: g.codigoBarras } }),
        ),
      );
    }
    return { generados, omitidos };
  }

  /**
   * Datos para imprimir etiquetas de combos, con la misma forma que las de
   * productos (el modal de etiquetas es el mismo): precio = precio del combo y
   * stock = combos que se pueden armar en la sede.
   */
  async datosEtiquetas(empresaId: number, comboIds: number[], sedeId?: number) {
    const ids = [...new Set((comboIds ?? []).map(Number).filter(Number.isInteger))];
    if (!ids.length) throw new BadRequestException('Indica al menos un combo.');
    const combos = await this.prisma.combo.findMany({
      where: { empresaId, id: { in: ids } },
      orderBy: { nombre: 'asc' },
      include: {
        items: {
          include: {
            producto: {
              select: {
                stock: true,
                ...(sedeId ? { stocks: { where: { sedeId }, select: { stock: true } } } : {}),
              },
            },
          },
        },
      },
    });
    return combos.map((c) => ({
      id: c.id,
      codigo: c.codigoBarras ?? '',
      nombre: c.nombre,
      descripcion: c.nombre,
      codigoBarras: c.codigoBarras,
      valido: simbologiaDeCodigo(c.codigoBarras) !== null,
      simbologia: simbologiaDeCodigo(c.codigoBarras),
      precio: Number(c.precioCombo ?? 0),
      variante: null,
      esVariante: false,
      stock: stockDelKit(c.items as any, sedeId),
    }));
  }

  /**
   * Valida si hay stock suficiente para un combo
   */
  async validateStock(comboId: number, cantidad: number): Promise<boolean> {
    const stockDisponible = await this.checkStock(comboId);
    return stockDisponible >= cantidad;
  }

  async subirImagenPrincipal(
    empresaId: number,
    comboId: number,
    file: { buffer: Buffer; mimetype?: string },
  ) {
    const combo = await this.prisma.combo.findFirst({
      where: { id: comboId, empresaId },
    });
    if (!combo) throw new NotFoundException('Kit/Pack no encontrado');
    if (!file || !file.buffer)
      throw new ForbiddenException('Archivo no proporcionado');

    const ct = file.mimetype || 'image/jpeg';
    if (!/^image\//i.test(ct))
      throw new ForbiddenException('El archivo debe ser una imagen');

    const ts = Date.now();
    const s3Key = `combos/empresa-${empresaId}/combo-${comboId}/${ts}.webp`;
    const url = await this.s3.uploadImage(file.buffer, s3Key, ct);

    await this.prisma.combo.update({
      where: { id: comboId },
      data: { imagenUrl: url },
    });

    const idx = url.indexOf('amazonaws.com/');
    const objKey =
      idx !== -1 ? url.substring(idx + 'amazonaws.com/'.length) : '';
    const signedUrl = objKey ? await this.s3.getSignedGetUrl(objKey, 600) : url;
    return { url, signedUrl };
  }

  async actualizarImagenDesdeUrl(
    empresaId: number,
    comboId: number,
    imagenUrl: string,
  ) {
    const combo = await this.prisma.combo.findFirst({
      where: { id: comboId, empresaId },
    });
    if (!combo) throw new NotFoundException('Kit/Pack no encontrado');
    if (!imagenUrl || typeof imagenUrl !== 'string') {
      throw new BadRequestException('imagenUrl es requerido');
    }
    await exigirImagenDeLaEmpresa(this.prisma, [imagenUrl], empresaId, [
      combo.imagenUrl,
    ]);

    await this.prisma.combo.update({
      where: { id: comboId },
      data: { imagenUrl },
    });

    return { url: imagenUrl, signedUrl: imagenUrl };
  }

  async subirImagenDesdeBase64(
    empresaId: number,
    comboId: number,
    imagenBase64: string,
  ) {
    const combo = await this.prisma.combo.findFirst({
      where: { id: comboId, empresaId },
    });
    if (!combo) throw new NotFoundException('Kit/Pack no encontrado');
    if (!imagenBase64 || typeof imagenBase64 !== 'string') {
      throw new BadRequestException('imagenBase64 es requerido');
    }

    const match = imagenBase64.match(
      /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/,
    );
    if (!match) {
      throw new BadRequestException(
        'Formato base64 inválido. Use data:image/...;base64,...',
      );
    }

    const mimetype = match[1];
    const base64Data = match[2];
    const buffer = Buffer.from(base64Data, 'base64');
    if (!buffer.length) {
      throw new BadRequestException('Imagen base64 vacía');
    }

    return this.subirImagenPrincipal(empresaId, comboId, { buffer, mimetype });
  }
}
