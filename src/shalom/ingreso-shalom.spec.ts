import { esBloqueoDeIngresoShalom, mensajeIngresoRechazado, mensajeRechazoMathyu } from './ingreso-shalom';

const REAL = 'Shalom Pro no aceptó el ingreso: Verificación de seguridad fallida. Intenta de nuevo.. Si cambiaste la contraseña, vuelve a conectar la cuenta con PUT /v1/shalom/pro/account.';

describe('ingreso a Shalom Pro bloqueado', () => {
  it('reconoce el bloqueo de seguridad de Shalom (texto real del 01-12)', () => {
    expect(esBloqueoDeIngresoShalom(REAL)).toBe(true);
    expect(esBloqueoDeIngresoShalom('Shalom Pro no aceptó el ingreso: Verificacion de seguridad fallida')).toBe(true);
  });

  it('no confunde un rechazo de datos ni una contraseña mala con el bloqueo', () => {
    expect(esBloqueoDeIngresoShalom('No puede usar la clave del día anterior')).toBe(false);
    expect(esBloqueoDeIngresoShalom('Shalom Pro no aceptó el ingreso: credenciales incorrectas')).toBe(false);
    expect(esBloqueoDeIngresoShalom(null)).toBe(false);
  });

  it('quita la instrucción para programadores y dice dónde se arregla', () => {
    const m = mensajeRechazoMathyu('Shalom Pro no aceptó el ingreso: credenciales incorrectas. Si cambiaste la contraseña, vuelve a conectar la cuenta con PUT /v1/shalom/pro/account.');
    expect(m).toBe('Shalom Pro no aceptó el ingreso: credenciales incorrectas. Si cambiaste tu contraseña de Shalom Pro, actualízala en Perfil → Shalom Pro.');
    expect(mensajeRechazoMathyu(REAL)).not.toMatch(/PUT|\/v1\//);
  });

  it('deja igual un rechazo normal de Shalom', () => {
    expect(mensajeRechazoMathyu('No puede usar la clave del día anterior')).toBe('No puede usar la clave del día anterior');
    expect(mensajeRechazoMathyu('')).toBe('Shalom rechazó el envío sin indicar el motivo.');
  });

  it('un 401 al abrir sesión no se anuncia como API key inválida', () => {
    expect(mensajeIngresoRechazado('Unauthorized')).toMatch(/control de seguridad de Shalom/);
    expect(mensajeIngresoRechazado('')).not.toMatch(/API key/);
    expect(mensajeIngresoRechazado('Usuario o contraseña incorrectos')).toBe('Shalom Pro no aceptó el ingreso: Usuario o contraseña incorrectos. Si cambiaste tu contraseña en Shalom, actualízala aquí.');
    expect(mensajeIngresoRechazado('Invalid API key')).toMatch(/API key de Shalom no es válida/);
  });
});

describe('Rechazos que son del intermediario y no del negocio', () => {
  const PLAN = 'Tu plan permite 1 cuenta de Shalom Pro y en los últimos 30 días ya conectaste 9 distintas. Para crear guías de varios negocios, cada uno con su cuenta, está el plan Plataforma (hasta 20, ampliable hasta 50; eliges con cuál crear cada guía). Si cambiaste de cuenta por otro motivo, escríbenos.';

  it('el límite del plan no se le muestra al negocio: se le dice qué hacer', () => {
    const m = mensajeRechazoMathyu(PLAN);
    expect(m).not.toMatch(/plan|cuenta|Plataforma/);
    expect(m).toContain('pega aquí el N° de orden');
  });

  it('tampoco el saldo agotado del proveedor', () => {
    const m = mensajeRechazoMathyu('No se pudo crear sesión: 402 {"msg":"Insufficient balance. Top up your balance"}');
    expect(m).not.toMatch(/balance|sesión/i);
  });

  it('un rechazo real de Shalom se sigue mostrando', () => {
    expect(mensajeRechazoMathyu('No puede usar la clave del día anterior.')).toBe('No puede usar la clave del día anterior.');
  });
});
