/**
 * WAWABB (04-12): NV01-16/17/18 a crédito se convirtieron a FK01-2/4/5 y las
 * facturas se cobraron. Las notas seguían en "Pendiente de pago" y sumando en
 * el "Por cobrar" de Flujo de caja: la deuda contaba dos veces.
 */
import { filtroEstadoPagoNota, NOTA_SIN_CONVERTIR } from './convertidos';

describe('Filtro "Estado de pago" de la lista de notas', () => {
  it.each(['PENDIENTE_PAGO', 'PAGO_PARCIAL'])('%s deja fuera las notas ya convertidas', (estado) => {
    expect(filtroEstadoPagoNota(estado)).toEqual({ estadoPago: estado, ...NOTA_SIN_CONVERTIR });
  });

  it.each(['COMPLETADO', 'ANULADO'])('%s sigue mostrando las convertidas', (estado) => {
    expect(filtroEstadoPagoNota(estado)).toEqual({ estadoPago: estado });
  });
});
