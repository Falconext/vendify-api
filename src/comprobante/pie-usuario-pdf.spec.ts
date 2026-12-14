/**
 * "Mostrar el usuario al pie" (Perfil → Configuración): GONBAQUI no quiere la
 * línea "USUARIO: … fecha" en ningún PDF. Apagado, las tres plantillas la omiten.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as Handlebars from 'handlebars';

// Helpers del generador (vis, eq…) no importan para el pie: devuelven vacío.
Handlebars.registerHelper('helperMissing', () => '');

const plantilla = (nombre: string) =>
  Handlebars.compile(
    fs.readFileSync(path.join(__dirname, 'templates', nombre), 'utf8'),
  );

describe.each(['guia-remision.hbs', 'comprobante.hbs', 'cotizacion.hbs'])(
  'pie de usuario en %s',
  (nombre) => {
    const render = plantilla(nombre);
    const datos = { usuario: 'ANDREA GONZALES', fechaImpresion: '17/11/2026' };

    it('sale por defecto', () => {
      expect(render(datos)).toContain('USUARIO: ANDREA GONZALES');
    });

    it('no sale con ocultarUsuario', () => {
      expect(render({ ...datos, ocultarUsuario: true })).not.toContain('USUARIO:');
    });
  },
);
