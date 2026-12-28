import { S3Service } from './s3.service';

const crear = (env: Record<string, string> = {}) => {
  const valores: Record<string, string> = {
    AWS_ACCESS_KEY_ID: 'x',
    AWS_SECRET_ACCESS_KEY: 'x',
    AWS_S3_BUCKET_NAME: 'almacen',
    ...env,
  };
  const s = new S3Service({ get: (k: string) => valores[k] } as any);
  const enviados: any[] = [];
  (s as any).s3Client = { send: async (c: any) => enviados.push(c.input) };
  return { s, enviados };
};

describe('carpeta propia de los comprobantes', () => {
  it.each(['uploadPDF', 'uploadXML', 'uploadZIP'] as const)(
    '%s guarda en la carpeta de este sistema y devuelve esa misma dirección',
    async (metodo) => {
      const { s, enviados } = crear();
      const key = s.generateComprobanteKey(38, '03', 'B001', 12, 'pdf');
      const url = await s[metodo](Buffer.from('x'), key);
      expect(enviados[0].Key).toBe('vendify/comprobantes/empresa-38/boleta/B001-00000012.pdf');
      expect(url).toBe(`https://almacen.s3.us-east-1.amazonaws.com/${enviados[0].Key}`);
    },
  );

  it('no repite la carpeta si la dirección ya la trae', async () => {
    const { s, enviados } = crear();
    await s.uploadPDF(Buffer.from('x'), 'vendify/comprobantes/empresa-1/nota/NV01-1.pdf');
    expect(enviados[0].Key).toBe('vendify/comprobantes/empresa-1/nota/NV01-1.pdf');
  });

  it('las demás carpetas quedan donde estaban', async () => {
    const { s, enviados } = crear();
    await s.uploadPDF(Buffer.from('x'), 'productos/empresa-1/producto-2/principal-3.webp', 'image/webp');
    expect(enviados[0].Key).toBe('productos/empresa-1/producto-2/principal-3.webp');
  });
});
