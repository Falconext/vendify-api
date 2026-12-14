import { BadRequestException } from '@nestjs/common';

/**
 * Configuración de la hoja de etiquetas por pedido (cuadrícula, diseño de
 * fondo, pesos). El formato lo define el web (etiquetasPedido.ts); aquí solo
 * se cuida que sea un objeto, que no sea enorme y que el diseño de fondo sea
 * una imagen: va en `GET /empresa/mia` y se imprime en un iframe.
 */
const MAX_BYTES = 1_500_000;
const FONDO_VALIDO = /^(data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+|https:\/\/\S+)$/;

export function etiquetasConfigValida(valor: unknown): Record<string, unknown> | null {
  if (valor === null) return null;
  if (typeof valor !== 'object' || Array.isArray(valor)) {
    throw new BadRequestException('La configuración de etiquetas no es válida.');
  }
  const cfg = valor as Record<string, unknown>;
  if (cfg.fondo != null && cfg.fondo !== '' && !FONDO_VALIDO.test(String(cfg.fondo))) {
    throw new BadRequestException('El diseño de la etiqueta debe ser una imagen PNG, JPG o WEBP.');
  }
  if (JSON.stringify(cfg).length > MAX_BYTES) {
    throw new BadRequestException('La imagen del diseño es muy pesada. Usa una de menos de 1 MB.');
  }
  return cfg;
}
