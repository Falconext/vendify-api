/**
 * `Empresa.logo` (y los QR de Yape/Plin) llegan en el cuerpo y después se
 * firman sacando la key de la URL: una de S3 tiene que ser de la empresa que
 * se EDITA, no de la del token ni de otra.
 */
import { BadRequestException } from '@nestjs/common';
import { EmpresaService } from './empresa.service';
import { ResellerService } from '../reseller/reseller.service';

const S3 = 'https://bucket.s3.us-east-1.amazonaws.com/';
const AJENA = `${S3}comprobantes/empresa-9/factura/F001-00000001.pdf`;
const PROPIA = `${S3}logos/empresa-5/logo-1.png`;

/** Corta el flujo apenas pasa la validación: lo que sigue no es de esta prueba. */
const PASO = new Error('pasó la validación');

function empresaService(guardada: Record<string, unknown> = {}) {
  const prisma = {
    empresa: {
      findUnique: jest.fn(async () => ({ id: 5, brand: 'krezka', producto: 'facturacion', logo: null, ...guardada })),
      update: jest.fn(async () => { throw PASO; }),
      create: jest.fn(async () => { throw PASO; }),
    },
    producto: { findFirst: jest.fn(async () => null) },
    productoPlantilla: { findFirst: jest.fn(async () => null) },
  } as any;
  // Cualquier otra consulta del flujo corta la prueba: ya pasó la validación.
  const conCorte = new Proxy(prisma, {
    get: (t, k) => (k in t ? t[k] : new Proxy({}, { get: () => async () => { throw PASO; } })),
  });
  const service = Object.create(EmpresaService.prototype);
  service.prisma = conCorte;
  return { service: service as EmpresaService, prisma };
}

describe('logo y QR de la empresa: una URL de S3 tiene que ser suya', () => {
  it('rechaza el archivo de otra empresa como logo, Yape o Plin', async () => {
    for (const campo of ['logo', 'yapeQrUrl', 'plinQrUrl']) {
      const { service, prisma } = empresaService();
      await expect(service.actualizar({ id: 5, [campo]: AJENA } as any)).rejects.toThrow(BadRequestException);
      expect(prisma.empresa.update).not.toHaveBeenCalled();
    }
  });

  it('se valida contra la empresa EDITADA: el logo de la 5 no sirve para la 7', async () => {
    const { service, prisma } = empresaService({ id: 7 });
    await expect(service.actualizar({ id: 7, logo: PROPIA } as any, 'krezka')).rejects.toThrow(BadRequestException);
    expect(prisma.empresa.update).not.toHaveBeenCalled();
  });

  it('pasan el logo propio, el base64, una URL externa y el que ya estaba guardado', async () => {
    const viejo = `${S3}logos/reseller-3/logo-1.png`;
    for (const logo of [PROPIA, 'data:image/png;base64,AAAA', 'https://midominio.pe/logo.png', `${viejo}?X-Amz-Signature=1`]) {
      const { service } = empresaService({ logo: viejo });
      await expect(service.actualizar({ id: 5, logo } as any)).rejects.not.toThrow(BadRequestException);
    }
  });

  it('Mi empresa pasa por la misma validación', async () => {
    const { service, prisma } = empresaService();
    await expect(service.actualizarMiEmpresa(5, 'ADMIN_EMPRESA', { logo: AJENA })).rejects.toThrow(BadRequestException);
    expect(prisma.empresa.update).not.toHaveBeenCalled();
  });

  it('al crear todavía no hay empresa: ninguna URL del bucket es suya', async () => {
    const { service, prisma } = empresaService();
    const datos = { ruc: '20123456789', razonSocial: 'X', direccion: '-', planId: 1, fechaActivacion: '01/01/2026' };
    await expect(service.crear({ ...datos, logo: PROPIA } as any)).rejects.toThrow(BadRequestException);
    expect(prisma.empresa.create).not.toHaveBeenCalled();
    await expect(service.crear({ ...datos, logo: 'data:image/png;base64,AAAA' } as any)).rejects.not.toThrow(
      'La imagen no pertenece a tu empresa',
    );
  });
});

describe('logo del cliente de un distribuidor', () => {
  function resellerService(cliente: Record<string, unknown> | null = { id: 5, resellerId: 3, logo: null }) {
    const prisma = {
      empresa: { findFirst: jest.fn(async () => cliente) },
      producto: { findFirst: jest.fn(async () => null) },
      productoPlantilla: { findFirst: jest.fn(async () => null) },
      $transaction: jest.fn(async () => { throw PASO; }),
    } as any;
    const service = Object.create(ResellerService.prototype);
    service.prisma = prisma;
    return { service: service as ResellerService, prisma };
  }

  it('al editar: rechaza el archivo de otra empresa y el logo de otro distribuidor', async () => {
    for (const logo of [AJENA, `${S3}logos/reseller-4/logo-1.png`, `${S3}logos/empresa-6/logo-1.png`]) {
      const { service, prisma } = resellerService();
      await expect(service.updateClient(3, 5, { logo })).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('al editar: pasan el que subió este distribuidor, el de la empresa y el base64', async () => {
    for (const logo of [`${S3}logos/reseller-3/logo-1.png`, PROPIA, 'data:image/png;base64,AAAA', null]) {
      const { service } = resellerService();
      await expect(service.updateClient(3, 5, { logo })).rejects.toBe(PASO);
    }
  });

  it('al crear: solo vale la carpeta del distribuidor', async () => {
    const datos = { rut: '20123456789', razonSocial: 'X', email: 'a@b.pe' };
    const { service, prisma } = resellerService();
    await expect(service.createClient(3, { ...datos, logo: PROPIA } as any)).rejects.toThrow(BadRequestException);
    await expect(service.createClient(3, { ...datos, logo: AJENA } as any)).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await expect(service.createClient(3, { ...datos, logo: `${S3}logos/reseller-3/logo-1.png` } as any)).rejects.toBe(PASO);
  });
});
