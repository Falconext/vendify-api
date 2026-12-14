/**
 * Encabezado "Ciudad, 16 de noviembre del 2026" de la constancia de garantía.
 *
 * Antes la ciudad era "Lima" fija (un negocio de Ferreñafe la imprimía como
 * Lima) y la fecha salía "16 de noviembre de del 2026": Intl ya trae el "de"
 * antes del año y se le anteponía "del" encima.
 */

/** "16 de noviembre del 2026", en hora de Lima. */
export function fechaLargaCarta(fecha: Date): string {
  const partes = new Intl.DateTimeFormat('es-PE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Lima',
  }).formatToParts(fecha);
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${parte('day')} de ${parte('month')} del ${parte('year')}`;
}

/** "FERREÑAFE" → "Ferreñafe", "SAN JUAN DE LURIGANCHO" → "San Juan de Lurigancho". */
export function nombreCiudad(valor?: string | null): string {
  const limpio = (valor ?? '').trim().replace(/\s+/g, ' ');
  if (!limpio || limpio === '-') return '';
  const menores = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y']);
  return limpio
    .toLocaleLowerCase('es-PE')
    .split(' ')
    .map((palabra, i) =>
      i > 0 && menores.has(palabra)
        ? palabra
        : palabra.charAt(0).toLocaleUpperCase('es-PE') + palabra.slice(1),
    )
    .join(' ');
}

/**
 * Ciudad del encabezado: la provincia de la sede donde está la serie (su
 * ubigeo), y si no, la de la empresa. Vacío si no hay dato: mejor sin ciudad
 * que con una equivocada.
 */
export function ciudadConstancia(fuentes: {
  provinciaSede?: string | null;
  provinciaUbigeoEmpresa?: string | null;
  provinciaEmpresa?: string | null;
  distritoEmpresa?: string | null;
}): string {
  return (
    [
      fuentes.provinciaSede,
      fuentes.provinciaUbigeoEmpresa,
      fuentes.provinciaEmpresa,
      fuentes.distritoEmpresa,
    ]
      .map(nombreCiudad)
      .find(Boolean) ?? ''
  );
}

export function lugarYFechaConstancia(ciudad: string, fecha: Date): string {
  const larga = fechaLargaCarta(fecha);
  return ciudad ? `${ciudad}, ${larga}` : larga;
}
