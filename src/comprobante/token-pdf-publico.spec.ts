import { createHmac } from 'crypto';
import {
  generarTokenPdf,
  validarTokenPdf,
  VIGENCIA_ENLACE_PDF_MS,
} from './token-pdf-publico';

const SECRETO = 'un-secreto-de-prueba-de-mas-de-32-caracteres';
const AHORA = new Date('2026-12-13T15:00:00Z');
const SIN_ENV = {} as NodeJS.ProcessEnv;
// Así se firmaban los enlaces que ya están en WhatsApp y correos de clientes.
const viejo = (id: number, secreto = SECRETO) =>
  createHmac('sha256', secreto).update(`pdf:${id}`).digest('hex');

describe('enlace público del PDF', () => {
  it('el enlace viejo (sin vencimiento) sigue abriendo', () => {
    expect(validarTokenPdf(SECRETO, 77, viejo(77), AHORA, SIN_ENV)).toBe(true);
    const enDosAnios = new Date(AHORA.getTime() + 2 * VIGENCIA_ENLACE_PDF_MS);
    expect(validarTokenPdf(SECRETO, 77, viejo(77), enDosAnios, SIN_ENV)).toBe(true);
  });

  it('el enlace viejo de otro comprobante o de otro secreto no abre', () => {
    expect(validarTokenPdf(SECRETO, 78, viejo(77), AHORA, SIN_ENV)).toBe(false);
    expect(validarTokenPdf(SECRETO, 77, viejo(77, 'otro-secreto'), AHORA, SIN_ENV)).toBe(false);
  });

  it('el enlace nuevo abre durante un año y luego vence', () => {
    const token = generarTokenPdf(SECRETO, 77, AHORA);
    expect(token).toMatch(/^v2\.[0-9a-z]+\.[0-9a-f]{64}$/);
    expect(validarTokenPdf(SECRETO, 77, token, AHORA, SIN_ENV)).toBe(true);
    const casiUnAnio = new Date(AHORA.getTime() + VIGENCIA_ENLACE_PDF_MS - 60_000);
    expect(validarTokenPdf(SECRETO, 77, token, casiUnAnio, SIN_ENV)).toBe(true);
    const pasadoElAnio = new Date(AHORA.getTime() + VIGENCIA_ENLACE_PDF_MS + 60_000);
    expect(validarTokenPdf(SECRETO, 77, token, pasadoElAnio, SIN_ENV)).toBe(false);
  });

  it('el enlace nuevo no sirve para otro comprobante', () => {
    const token = generarTokenPdf(SECRETO, 77, AHORA);
    expect(validarTokenPdf(SECRETO, 78, token, AHORA, SIN_ENV)).toBe(false);
  });

  it('alargar el vencimiento a mano invalida la firma', () => {
    const [v, vence, firma] = generarTokenPdf(SECRETO, 77, AHORA).split('.');
    const alargado = `${v}.${(parseInt(vence, 36) + 999_999).toString(36)}.${firma}`;
    expect(validarTokenPdf(SECRETO, 77, alargado, AHORA, SIN_ENV)).toBe(false);
  });

  it('rechaza lo que no es un token', () => {
    for (const malo of ['', 'abc', undefined, null, 123, ['a'], 'v2..', `v2.zz.${'0'.repeat(64)}`, 'ñ'.repeat(64)]) {
      expect(validarTokenPdf(SECRETO, 77, malo, AHORA, SIN_ENV)).toBe(false);
    }
  });

  it('PDF_TOKEN_LEGACY_MAX_ID: el enlace viejo solo abre comprobantes hasta ese id', () => {
    const env = { PDF_TOKEN_LEGACY_MAX_ID: '100' } as NodeJS.ProcessEnv;
    expect(validarTokenPdf(SECRETO, 100, viejo(100), AHORA, env)).toBe(true);
    expect(validarTokenPdf(SECRETO, 101, viejo(101), AHORA, env)).toBe(false);
    // El formato nuevo no depende del tope.
    expect(validarTokenPdf(SECRETO, 101, generarTokenPdf(SECRETO, 101, AHORA), AHORA, env)).toBe(true);
  });
});
