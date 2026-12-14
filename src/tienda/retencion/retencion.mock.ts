import { planConFunciones } from '../funciones-tienda.mock';
/**
 * Prisma en memoria para los specs de retención. Entiende el subconjunto de
 * filtros que usan los servicios: igualdad, `in`, `not`, `gt/gte/lt/lte`,
 * `OR`, claves únicas compuestas (`empresaId_celular`…) e `increment`.
 * `$queryRaw` resuelve las dos consultas por contacto sobre PedidoTienda.
 */
type Fila = Record<string, any>;

const COMPUESTAS: Record<string, string[]> = {
  empresaId_celular: ['empresaId', 'celular'],
  empresaId_email: ['empresaId', 'email'],
  empresaId_destino: ['empresaId', 'destino'],
  empresaId_telefonoProspecto: ['empresaId', 'telefonoProspecto'],
  empresaId_nombre: ['empresaId', 'nombre'],
  conversacionId_etiquetaId: ['conversacionId', 'etiquetaId'],
};

const comparable = (v: any) => (v instanceof Date ? v.getTime() : v);

function cumple(fila: Fila, where: any): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]: [string, any]) => {
    if (k === 'OR') return (cond as any[]).some((w) => cumple(fila, w));
    if (k === 'AND') return (cond as any[]).every((w) => cumple(fila, w));
    if (k === 'NOT') return !cumple(fila, cond);
    if (COMPUESTAS[k]) return COMPUESTAS[k].every((c) => fila[c] === cond[c]);
    const v = fila[k];
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ('is' in cond) return cond.is ? v != null && cumple(v, cond.is) : v == null;
      return Object.entries(cond).every(([op, x]: [string, any]) => {
        switch (op) {
          case 'in':
            return (x as any[]).includes(v);
          case 'not':
            return x !== null && typeof x === 'object' ? !cumple({ v }, { v: x }) : v !== x;
          case 'gt':
            return v != null && comparable(v) > comparable(x);
          case 'gte':
            return v != null && comparable(v) >= comparable(x);
          case 'lt':
            return v != null && comparable(v) < comparable(x);
          case 'lte':
            return v != null && comparable(v) <= comparable(x);
          default:
            return true;
        }
      });
    }
    return comparable(v) === comparable(cond);
  });
}

function aplicar(fila: Fila, data: any) {
  for (const [k, v] of Object.entries(data ?? {})) {
    if (v && typeof v === 'object' && 'increment' in (v as any)) fila[k] = (fila[k] ?? 0) + (v as any).increment;
    else if (v !== undefined) fila[k] = v;
  }
  fila.actualizadoEn = new Date();
}

function ordenar(filas: Fila[], orderBy: any) {
  const ordenes = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
  return [...filas].sort((a, b) => {
    for (const o of ordenes) {
      const [k, dir] = Object.entries(o)[0] as [string, string];
      const x = comparable(a[k]);
      const y = comparable(b[k]);
      if (x === y) continue;
      return (x > y ? 1 : -1) * (dir === 'desc' ? -1 : 1);
    }
    return 0;
  });
}

function tabla(nombre: string, filas: Fila[], defaults: () => Fila = () => ({}), incluir?: (f: Fila) => Fila) {
  let id = filas.reduce((m, f) => Math.max(m, f.id ?? 0), 0);
  const conInclude = (f: Fila | undefined, args: any) => (f && args?.include && incluir ? incluir(f) : f ? { ...f } : f);
  const t = {
    filas,
    findUnique: jest.fn(async (a: any) => conInclude(filas.find((f) => cumple(f, a.where)), a)),
    findUniqueOrThrow: jest.fn(async (a: any) => {
      const f = filas.find((x) => cumple(x, a.where));
      if (!f) throw Object.assign(new Error(`${nombre} no encontrado`), { code: 'P2025' });
      return conInclude(f, a);
    }),
    findFirst: jest.fn(async (a: any = {}) => conInclude(ordenar(filas.filter((f) => cumple(f, a.where)), a.orderBy)[0], a)),
    findMany: jest.fn(async (a: any = {}) => {
      const r = ordenar(filas.filter((f) => cumple(f, a.where)), a.orderBy);
      return (a.take ? r.slice(0, a.take) : r).map((f) => conInclude(f, a));
    }),
    count: jest.fn(async (a: any = {}) => filas.filter((f) => cumple(f, a.where)).length),
    create: jest.fn(async (a: any) => {
      const f = { ...defaults(), ...a.data, id: ++id, creadoEn: a.data?.creadoEn ?? new Date(), actualizadoEn: new Date() };
      for (const [k, campos] of Object.entries(UNICOS[nombre] ?? {})) {
        void k;
        if (campos.every((c) => f[c] != null) && filas.some((x) => campos.every((c) => x[c] === f[c]))) {
          throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
        }
      }
      filas.push(f);
      return conInclude(f, a);
    }),
    update: jest.fn(async (a: any) => {
      const f = filas.find((x) => cumple(x, a.where));
      if (!f) throw Object.assign(new Error(`${nombre} no encontrado`), { code: 'P2025' });
      aplicar(f, a.data);
      return conInclude(f, a);
    }),
    updateMany: jest.fn(async (a: any) => {
      const r = filas.filter((f) => cumple(f, a.where));
      r.forEach((f) => aplicar(f, a.data));
      return { count: r.length };
    }),
    upsert: jest.fn(async (a: any) => {
      const f = filas.find((x) => cumple(x, a.where));
      if (f) {
        aplicar(f, a.update);
        return conInclude(f, a);
      }
      return t.create({ data: a.create, include: a.include });
    }),
    delete: jest.fn(async (a: any) => {
      const i = filas.findIndex((x) => cumple(x, a.where));
      if (i < 0) throw Object.assign(new Error(`${nombre} no encontrado`), { code: 'P2025' });
      return filas.splice(i, 1)[0];
    }),
    deleteMany: jest.fn(async (a: any = {}) => {
      const antes = filas.length;
      for (let i = filas.length - 1; i >= 0; i--) if (cumple(filas[i], a.where)) filas.splice(i, 1);
      return { count: antes - filas.length };
    }),
    groupBy: jest.fn(async (a: any) => {
      const grupos = new Map<string, Fila[]>();
      for (const f of filas.filter((x) => cumple(x, a.where))) {
        const k = a.by.map((b: string) => f[b]).join('|');
        grupos.set(k, [...(grupos.get(k) ?? []), f]);
      }
      return [...grupos.values()].map((g) => ({
        ...Object.fromEntries(a.by.map((b: string) => [b, g[0][b]])),
        _count: { _all: g.length },
        _sum: Object.fromEntries(Object.keys(a._sum ?? {}).map((k) => [k, g.reduce((s, f) => s + Number(f[k] ?? 0), 0)])),
      }));
    }),
  };
  return t;
}

const UNICOS: Record<string, Record<string, string[]>> = {
  clienteTienda: { cel: ['empresaId', 'celular'], mail: ['empresaId', 'email'] },
  suscriptorTienda: { cel: ['empresaId', 'celular'], mail: ['empresaId', 'email'] },
  bajaMensajesTienda: { d: ['empresaId', 'destino'] },
  carritoAbandonadoTienda: { t: ['tokenHash'] },
  cuponTienda: { c: ['empresaId', 'codigo'] },
};

export interface EmpresaMock {
  id: number;
  slugTienda: string;
  nombreComercial?: string;
  tieneTienda?: boolean;
  /** Función del plan `tieneRetencionTienda` (por defecto encendida). */
  retencion?: boolean;
  disenoOverride?: string | null;
}

export function prismaRetencion(opts: {
  empresas?: EmpresaMock[];
  pedidos?: Fila[];
  productos?: Fila[];
  cupones?: Fila[];
  config?: Fila[];
} = {}) {
  const empresas = (opts.empresas ?? [{ id: 1, slugTienda: 'mi-tienda', nombreComercial: 'Mi Tienda' }]).map((e) => ({
    razonSocial: e.nombreComercial,
    plan: planConFunciones(e.retencion === false ? [] : ['retencion'], { tieneTienda: e.tieneTienda !== false }),
    ...e,
  }));
  const direcciones = tabla('direccionClienteTienda', [], () => ({ predeterminada: false, etiqueta: null, referencia: null }));
  const clientes = tabla(
    'clienteTienda',
    [],
    () => ({
      nombre: null,
      celular: null,
      email: null,
      documento: null,
      celularVerificadoEn: null,
      emailVerificadoEn: null,
      avisosCarrito: false,
      avisosCarritoEn: null,
      sesionVersion: 0,
    }),
    (f) => ({ ...f, direcciones: direcciones.filas.filter((d) => d.clienteTiendaId === f.id) }),
  );
  const pedidos = tabla('pedidoTienda', opts.pedidos ?? [], () => ({ estado: 'PENDIENTE', clienteTiendaId: null, clienteEmail: null }));
  const prisma: any = {
    empresa: tabla('empresa', empresas as Fila[]),
    clienteTienda: clientes,
    direccionClienteTienda: direcciones,
    codigoAccesoTienda: tabla('codigoAccesoTienda', [], () => ({ intentos: 0, usadoEn: null })),
    carritoAbandonadoTienda: tabla('carritoAbandonadoTienda', [], () => ({
      estado: 'PENDIENTE',
      recordatorios: 0,
      ultimoRecordatorioEn: null,
      abiertoEn: null,
      recuperadoEn: null,
      pedidoId: null,
      ultimoError: null,
      clienteTiendaId: null,
      actividadEn: new Date(),
    })),
    suscriptorTienda: tabla('suscriptorTienda', [], () => ({ cuponId: null, cuponCodigo: null, bajaEn: null, email: null, celular: null })),
    bajaMensajesTienda: tabla('bajaMensajesTienda', []),
    configRetencionTienda: tabla('configRetencionTienda', opts.config ?? []),
    cuponTienda: tabla('cuponTienda', opts.cupones ?? []),
    producto: tabla('producto', opts.productos ?? []),
    pedidoTienda: pedidos,
    $transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg))),
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...valores: any[]) => consultaPedidos(pedidos.filas, strings.join('?'), valores)),
  };
  return prisma;
}

const digitos9 = (s: unknown) => String(s ?? '').replace(/[^0-9]/g, '').slice(-9);
const valorDe = (frag: any): any => (Array.isArray(frag?.values) && frag.values.length ? frag.values[0] : undefined);

/**
 * Las dos consultas crudas de la retención sobre PedidoTienda: "pedidos de la
 * cuenta" (empresa, cuenta, celular, correo) y "pedido posterior" (empresa,
 * desde, celular, correo, cuenta). Los fragmentos `FALSE` no traen valores.
 */
function consultaPedidos(pedidos: Fila[], sql: string, valores: any[]) {
  if (sql.includes('"clienteTiendaId" =') && sql.includes('LIMIT 50')) {
    const [empresaId, clienteId, fCel, fMail] = valores;
    const cel = valorDe(fCel);
    const mail = valorDe(fMail);
    return ordenar(
      pedidos.filter(
        (p) =>
          p.empresaId === empresaId &&
          (p.clienteTiendaId === clienteId ||
            (cel != null && digitos9(p.clienteTelefono) === cel) ||
            (mail != null && String(p.clienteEmail ?? '').trim().toLowerCase() === mail)),
      ),
      { creadoEn: 'desc' },
    ).map((p) => ({ id: p.id }));
  }
  if (sql.includes('"creadoEn" >=')) {
    const [empresaId, desde, fCel, fMail, fCuenta] = valores;
    const cel = valorDe(fCel);
    const mail = valorDe(fMail);
    const cuenta = valorDe(fCuenta);
    const r = pedidos.filter(
      (p) =>
        p.empresaId === empresaId &&
        p.estado !== 'CANCELADO' &&
        p.creadoEn >= desde &&
        ((cel != null && digitos9(p.clienteTelefono) === cel) ||
          (mail != null && String(p.clienteEmail ?? '').toLowerCase() === mail) ||
          (cuenta != null && p.clienteTiendaId === cuenta)),
    );
    return r.length ? [{ id: r[r.length - 1].id }] : [];
  }
  if (sql.includes('SUM(p."total")')) return [{ total: 0 }];
  return [];
}

/** Envío falso: guarda lo que se habría mandado. `falla = true` simula el proveedor caído. */
export function envioFalso(canales = { whatsapp: true, email: true }) {
  const envio = {
    enviados: [] as Array<{ empresaId: number; canal: string; destino: string; texto: string; asunto?: string }>,
    falla: false,
    canales: jest.fn(async () => canales),
    enviar: jest.fn(async (empresaId: number, canal: string, destino: string, m: { texto: string; asunto?: string }) => {
      if (envio.falla) return { success: false, error: 'proveedor caído' };
      envio.enviados.push({ empresaId, canal, destino, texto: m.texto, asunto: m.asunto });
      return { success: true };
    }),
  };
  return envio;
}
