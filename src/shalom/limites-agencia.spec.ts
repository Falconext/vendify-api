import { fueraDeLimite, fueraDeOtraMedida, normalizarLimite } from './limites-agencia';
import { agenciaShalomDesdeMathyu, paqueteMathyu } from '../common/couriers/mathyu.client';

describe('límites de agencia Shalom (Mathyu, 03-12)', () => {
  const hastaM = normalizarLimite({ label: 'HASTA PAQUETE M', maxPackage: 'm', maxWeightKg: null, maxVolumeM3: null });
  const hasta75 = normalizarLimite({ label: 'HASTA 75 KG / 1 M3', maxPackage: null, maxWeightKg: 75, maxVolumeM3: 1 });

  it('normaliza el dato de Shalom; sin nada es null', () => {
    expect(hastaM).toEqual({ label: 'HASTA PAQUETE M', maxPackage: 'M', maxWeightKg: null, maxVolumeM3: null });
    expect(normalizarLimite({ label: null, maxPackage: null, maxWeightKg: null, maxVolumeM3: null })).toBeNull();
    expect(normalizarLimite(undefined)).toBeNull();
  });

  it('agencia que recibe hasta M: acepta hasta M, rechaza L y Otra medida', () => {
    expect(fueraDeLimite(hastaM, { tamano: 'M' }, 'AV LIMA', 'recibe')).toBeNull();
    expect(fueraDeLimite(hastaM, { tamano: 'XS' }, 'AV LIMA', 'recibe')).toBeNull();
    expect(fueraDeLimite(hastaM, { tamano: 'L' }, 'AV LIMA', 'recibe')).toBe('La agencia AV LIMA recibe hasta Paquete M (HASTA PAQUETE M): no acepta Paquete L. Elige otra agencia o un tamaño menor.');
    expect(fueraDeLimite(hastaM, { tamano: 'OTRA', pesoKg: 21 }, 'AV LIMA', 'recibe')).toMatch(/no acepta "Otra medida"/);
  });

  it('límite por peso y por volumen', () => {
    expect(fueraDeLimite(hasta75, { tamano: 'OTRA', pesoKg: 21, ladosCm: [60, 40, 35] }, 'MALVINAS', 'envía')).toBeNull();
    expect(fueraDeLimite(hasta75, { tamano: 'OTRA', pesoKg: 80 }, 'MALVINAS', 'envía')).toMatch(/hasta 75 kg por bulto .* pesa 80 kg/);
    expect(fueraDeLimite(hasta75, { tamano: 'OTRA', pesoKg: 20, ladosCm: [120, 100, 100] }, 'MALVINAS', 'envía')).toMatch(/hasta 1 m³ .* mide 1.2 m³/);
  });

  it('Mathyu: OTRA va como custom y la agencia trae sus límites', () => {
    expect(paqueteMathyu('OTRA')).toBe('custom');
    expect(paqueteMathyu('L')).toBe('l');
    const a = agenciaShalomDesdeMathyu({ code: '443', name: 'AV LIMA', department: 'AREQUIPA', province: 'AREQUIPA', district: 'X', receiveLimit: { label: 'HASTA PAQUETE M', maxPackage: 'm', maxWeightKg: null, maxVolumeM3: null } } as any);
    expect(a.limiteRecibe?.maxPackage).toBe('M');
    expect(a.limiteEnvia).toBeNull();
  });
});

describe('topes de Otra medida (Shalom Pro, 03-12)', () => {
  it('hasta 150 cm por lado y 500 kg', () => {
    expect(fueraDeOtraMedida(21, [60, 40, 35])).toBeNull();
    expect(fueraDeOtraMedida(500, [150, 150, 150])).toBeNull();
    expect(fueraDeOtraMedida(21, [60, 160, 35])).toBe('Shalom acepta "Otra medida" de hasta 150 cm por lado y el ancho es 160 cm. Divide el envío en bultos más chicos.');
    expect(fueraDeOtraMedida(520.5, [60, 40, 35])).toMatch(/hasta 500 kg por bulto y el paquete pesa 520.5 kg/);
  });
});
