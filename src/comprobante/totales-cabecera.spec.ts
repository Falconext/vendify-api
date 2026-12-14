import { igvCabecera } from './totales-cabecera';
import { aplicarDescuentoGlobal } from './descuento-global';

const r2 = (n: number) => parseFloat(n.toFixed(2));

describe('igvCabecera · gravadas + IGV = bruto gravado al céntimo', () => {
  it('pedido de tienda con cupón prorrateado (gravado + exonerado): S/ 115.41, no 115.42', () => {
    // Libro exonerado 60, polo 49.90 y 2 polos a 17.50 (2x1 ya aplicado); cupones S/ 29.49.
    const lineas = aplicarDescuentoGlobal(
      [
        { cantidad: 1, nuevoValorUnitario: 60, afe: 20 },
        { cantidad: 1, nuevoValorUnitario: 49.9, afe: 10 },
        { cantidad: 2, nuevoValorUnitario: 17.5, afe: 10 },
      ],
      29.49,
    );
    let grav = 0;
    let igv = 0;
    let exo = 0;
    for (const l of lineas) {
      const bruto = Number(l.nuevoValorUnitario) * Number(l.cantidad);
      if (l.afe === 10) {
        grav += bruto / 1.18;
        igv += bruto - bruto / 1.18;
      } else exo += bruto;
    }
    // Antes: 57.31 + 10.32 + 47.79 = 115.42.
    expect(r2(grav) + r2(igv) + r2(exo)).toBeCloseTo(115.42, 6);
    const igvOk = igvCabecera(grav, igv);
    expect(igvOk).toBe(10.31);
    expect(r2(r2(grav) + igvOk + r2(exo))).toBe(115.41);
  });

  it('sin ",xx5" da lo mismo que redondear el IGV aparte', () => {
    for (const bruto of [118, 59.9, 1234.56, 0.1, 35, 299.99]) {
      const g = bruto / 1.18;
      expect(igvCabecera(g, bruto - g)).toBe(r2(bruto - r2(g)));
      expect(r2(r2(g) + igvCabecera(g, bruto - g))).toBe(r2(bruto));
    }
  });

  it('nunca se aleja más de un céntimo del IGV redondeado aparte', () => {
    for (let c = 1; c <= 20000; c += 7) {
      const bruto = c / 100;
      const g = bruto / 1.18;
      const i = bruto - g;
      expect(Math.abs(igvCabecera(g, i) - r2(i))).toBeLessThanOrEqual(0.0100001);
    }
  });

  it('sin gravadas, IGV cero', () => {
    expect(igvCabecera(0, 0)).toBe(0);
  });
});
