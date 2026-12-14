import * as crypto from 'crypto';
import { firmaMathyuValida } from './mathyu-webhook';

// Implementación de referencia que mandó Mathyu (25-11).
function firmar(raw: string, secreto: string, t: number) {
  const v1 = crypto.createHmac('sha256', secreto).update(`${t}.${raw}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

describe('Firma de los avisos de Mathyu', () => {
  const secreto = 'whsec_prueba123';
  const raw = '{"id":"cmx1","type":"tracking.updated","data":{"carrier":"shalom"}}';
  const ahora = 1764093613_000;

  it('acepta la firma calculada como la documenta Mathyu', () => {
    expect(firmaMathyuValida(Buffer.from(raw), firmar(raw, secreto, 1764093613), secreto, ahora)).toBe(true);
  });

  it('rechaza un cuerpo modificado', () => {
    const cab = firmar(raw, secreto, 1764093613);
    expect(firmaMathyuValida(Buffer.from(raw.replace('shalom', 'olva')), cab, secreto, ahora)).toBe(false);
  });

  it('rechaza una firma de hace más de 5 minutos', () => {
    const t = 1764093613 - 301;
    expect(firmaMathyuValida(Buffer.from(raw), firmar(raw, secreto, t), secreto, ahora)).toBe(false);
  });

  it('rechaza otro secreto, sin cabecera o sin secreto configurado', () => {
    const cab = firmar(raw, secreto, 1764093613);
    expect(firmaMathyuValida(Buffer.from(raw), cab, 'whsec_otro', ahora)).toBe(false);
    expect(firmaMathyuValida(Buffer.from(raw), undefined, secreto, ahora)).toBe(false);
    expect(firmaMathyuValida(Buffer.from(raw), cab, undefined, ahora)).toBe(false);
  });
});
