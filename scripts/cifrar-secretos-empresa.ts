/**
 * Cifra las credenciales de Empresa que todavía están en texto plano:
 * contrasenaPse, providerToken, billingApiPassword, whatsappApiToken,
 * shalomPassword, y nada más.
 *
 * ANTES de correrlo, en este orden:
 *   1. TODAS las instancias del servidor ya corren el código que lee con
 *      `leerSecreto` (secreto.util.ts). La versión anterior no sabe leer lo
 *      cifrado: con una sola instancia vieja viva, esa empresa deja de emitir.
 *   2. `CIFRAR_SECRETOS_EMPRESA=true` en el servidor, para que lo que se guarde
 *      desde ahora también quede cifrado.
 *   3. Recién entonces, este script.
 *
 * Frenos:
 *   - Sin `--aplicar` solo cuenta (no escribe nada).
 *   - No lee el .env: DATABASE_URL y la llave (CREDENCIALES_SECRET o
 *     JWT_SECRET, la MISMA del servidor) se pasan en la línea del comando.
 *   - `--host=` tiene que coincidir con el host de DATABASE_URL.
 *   - Si la base ya tiene algo cifrado (clave SOL, Culqi, Niubiz…) y esta llave
 *     no lo descifra, aborta: es la llave equivocada y dejaría todo ilegible.
 *   - Cada valor se cifra, se descifra y se compara antes de guardarlo.
 *
 * Conteo (no escribe):
 *   DATABASE_URL=postgresql://… JWT_SECRET=… npx tsx scripts/cifrar-secretos-empresa.ts
 * Aplicar:
 *   DATABASE_URL=postgresql://… JWT_SECRET=… npx tsx scripts/cifrar-secretos-empresa.ts --aplicar --host=<host de la base>
 * Deshacer (vuelve a texto plano, p. ej. antes de un rollback del servidor):
 *   … npx tsx scripts/cifrar-secretos-empresa.ts --revertir --aplicar --host=<host de la base>
 */
// OJO: `@prisma/client` carga el .env del repositorio (producción) al importarse.
// Por eso se importa dentro de main(), DESPUÉS de comprobar que DATABASE_URL y
// la llave vinieron en la línea del comando.
import {
  cifrarSecreto,
  descifrarSecreto,
  esSecretoCifrado,
} from '../src/common/utils/secreto.util';

const CAMPOS = [
  'contrasenaPse',
  'providerToken',
  'billingApiPassword',
  'whatsappApiToken',
  'shalomPassword',
] as const;

// Ya se guardaban cifrados: sirven para comprobar que la llave es la correcta.
const CAMPOS_TESTIGO = ['sireClaveSol'] as const;

function abortar(mensaje: string): never {
  console.error(`\nABORTADO: ${mensaje}\n`);
  process.exit(1);
}

async function main() {
  const args = process.argv.slice(2);
  const aplicar = args.includes('--aplicar');
  const revertir = args.includes('--revertir');
  const hostPedido = args.find((a) => a.startsWith('--host='))?.slice('--host='.length);

  const url = process.env.DATABASE_URL;
  if (!url) abortar('pasa DATABASE_URL en la línea del comando (este script no lee el .env).');
  if (!process.env.CREDENCIALES_SECRET && !process.env.JWT_SECRET) {
    abortar('pasa CREDENCIALES_SECRET o JWT_SECRET (la misma llave del servidor) en la línea del comando.');
  }
  let host = '';
  let base = '';
  try {
    const u = new URL(url);
    host = u.hostname;
    base = u.pathname.replace(/^\//, '');
  } catch {
    abortar('DATABASE_URL no es una URL válida.');
  }

  console.log(`Base: ${base} en ${host}`);
  console.log(`Modo: ${revertir ? 'REVERTIR (a texto plano)' : 'CIFRAR'} · ${aplicar ? 'APLICA CAMBIOS' : 'solo conteo'}`);
  if (aplicar && hostPedido !== host) {
    abortar(`para escribir confirma el host con --host=${host} (recibido: ${hostPedido ?? 'nada'}).`);
  }

  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    // ¿La llave es la del servidor? Lo ya cifrado tiene que poder leerse.
    const testigos = await prisma.empresa.findMany({
      where: { OR: CAMPOS_TESTIGO.map((c) => ({ [c]: { not: null } })) as any },
      select: { id: true, sireClaveSol: true },
      take: 20,
    });
    for (const t of testigos) {
      for (const c of CAMPOS_TESTIGO) {
        const valor = (t as any)[c];
        if (esSecretoCifrado(valor) && descifrarSecreto(valor) === null) {
          abortar(`la llave no descifra ${c} de la empresa ${t.id}: no es la llave del servidor.`);
        }
      }
    }
    console.log(
      testigos.length
        ? `Llave verificada contra ${testigos.length} empresa(s) con datos ya cifrados.`
        : 'AVISO: no hay datos cifrados previos para verificar la llave. Revisa dos veces que sea la del servidor.',
    );

    const empresas = await prisma.empresa.findMany({
      where: { OR: CAMPOS.map((c) => ({ [c]: { not: null } })) as any },
      select: Object.fromEntries([['id', true], ...CAMPOS.map((c) => [c, true])]) as any,
      orderBy: { id: 'asc' },
    });

    const cuenta: Record<string, number> = {};
    const saltados: string[] = [];
    let empresasCambiadas = 0;

    for (const e of empresas as any[]) {
      const data: Record<string, string> = {};
      for (const campo of CAMPOS) {
        const valor: unknown = e[campo];
        if (typeof valor !== 'string' || !valor) continue;

        if (revertir) {
          if (!esSecretoCifrado(valor)) continue;
          const plano = descifrarSecreto(valor);
          if (plano === null) {
            saltados.push(`empresa ${e.id} ${campo}: no se pudo descifrar`);
            continue;
          }
          data[campo] = plano;
        } else {
          if (esSecretoCifrado(valor)) continue;
          // cifrarSecreto recorta espacios: un valor con espacios al borde no
          // quedaría idéntico. Se deja como está y se avisa.
          if (valor !== valor.trim()) {
            saltados.push(`empresa ${e.id} ${campo}: tiene espacios al inicio o al final`);
            continue;
          }
          const cifrado = cifrarSecreto(valor);
          if (!cifrado || descifrarSecreto(cifrado) !== valor) {
            saltados.push(`empresa ${e.id} ${campo}: la comprobación de ida y vuelta falló`);
            continue;
          }
          data[campo] = cifrado;
        }
        cuenta[campo] = (cuenta[campo] ?? 0) + 1;
      }
      if (!Object.keys(data).length) continue;
      empresasCambiadas++;
      if (aplicar) {
        await prisma.empresa.update({ where: { id: e.id }, data });
      }
    }

    console.log(`\nEmpresas ${aplicar ? 'actualizadas' : 'por actualizar'}: ${empresasCambiadas}`);
    for (const campo of CAMPOS) console.log(`  ${campo}: ${cuenta[campo] ?? 0}`);
    if (saltados.length) {
      console.log(`\nSin tocar (${saltados.length}):`);
      for (const s of saltados) console.log(`  - ${s}`);
    }
    if (!aplicar) console.log(`\nNo se escribió nada. Para aplicar: --aplicar --host=${host}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
