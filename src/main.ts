import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
// Force rebuild to regenerate Prisma Client with new schema columns
import { ForbiddenException, Logger, ValidationPipe } from '@nestjs/common'; // rebuilt
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import * as express from 'express';
import { PrismaService } from './prisma/prisma.service';
import { initializeDatabase } from './common/utils/init-db';
import { ensureTiposOperacion } from './common/utils/ensure-tipos-operacion';
import { httpSecurityHeaders } from './common/security/http-security.middleware';
import {
  authRateLimit,
  saltosDeProxy,
} from './common/security/rate-limit.middleware';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  process.env.TZ = 'America/Lima';
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const app = await NestFactory.create(AppModule, {
    bodyParser: false, // Desactivamos el body parser por defecto
  });
  // Saltos de proxy confiables: 1 detrás del edge de Railway, 0 en local.
  // La IP para los límites anti fuerza bruta sale de `clientIp` (X-Real-IP en Railway).
  app.getHttpAdapter().getInstance().set('trust proxy', saltosDeProxy());

  const extraCorsOrigins = String(process.env.CORS_EXTRA_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  // CORS configuration - supports both local and production environments
  const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:3000',
    'http://app.jamble.peru:5174',
    'https://app.jamble.peru',
    'http://192.168.100.16:4000',
    'tauri://localhost', // Desktop app
    'https://tauri.localhost', // Desktop app (Windows)
    'https://vendify-production.up.railway.app',
    // Production domains
    'https://vendify.pe',
    'https://www.vendify.pe',
    'https://app.vendify.pe',
    'https://app.vendify.pe',
    'https://www.vendify.pe',
    // Reseller white-label: Jamble POS (dominio propio del cliente reseller)
    'https://app.jamblepos.com',
    'https://www.jamblepos.com',
    'https://jamblepos.com',
    process.env.FRONTEND_URL,
    ...extraCorsOrigins,
  ].filter(Boolean);

  app.enableCors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps, Postman, curl)
      if (!origin) return callback(null, true);

      const isLocalDevelopmentOrigin =
        /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin) ||
        /^https?:\/\/192\.168\.\d+\.\d+(?::\d+)?$/.test(origin) ||
        /^https?:\/\/10\.\d+\.\d+\.\d+(?::\d+)?$/.test(origin) ||
        /^https?:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+(?::\d+)?$/.test(
          origin,
        ) ||
        origin.startsWith('tauri://') ||
        origin.startsWith('capacitor://');

      // Vendify + cualquier subdominio de reseller white-label (*.vendify.pe).
      // Acepta http/https y puerto opcional (p. ej. en dev: http://losandes.vendify.pe:5184).
      const isVendifyOrigin =
        /^https?:\/\/([a-z0-9-]+\.)*vendify\.pe(:\d+)?$/.test(origin);

      // Despliegues del frontend en Vercel (producción y previews: *.vercel.app).
      const isVercelOrigin = /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin);

      if (
        allowedOrigins.includes(origin) ||
        isVendifyOrigin ||
        isVercelOrigin ||
        (!isProduction && isLocalDevelopmentOrigin)
      ) {
        callback(null, true);
      } else {
        logger.warn(`CORS bloqueado para origin: ${origin}`);
        // 403 y no un Error simple: ese caía en 500 y avisaba al equipo como
        // si el servidor hubiera fallado, cuando es un rechazo correcto.
        callback(new ForbiddenException('Origen no permitido'), false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'DELETE', 'PATCH', 'PUT', 'OPTIONS'],
    // Idempotency-Key: el POS la manda en cada venta (boleta, factura, NC, ND
    // y NV) para que un reintento no la registre dos veces. Sin ella en esta
    // lista el navegador corta la petición en el preflight y no se emite nada.
    // X-Cliente-Tienda: sesión del comprador de la tienda (tienda/retencion).
    allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'Idempotency-Key', 'X-Cliente-Tienda'],
  });

  // Configurar límites de payload y middleware de seguridad
  app.use(httpSecurityHeaders(isProduction));
  app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '10mb' }));
  app.use(
    express.urlencoded({
      extended: true,
      limit: process.env.URLENCODED_BODY_LIMIT || '2mb',
    }),
  );
  app.use(authRateLimit());

  app.useGlobalPipes(
    new ValidationPipe({
      // whitelist descarta los campos no declarados en el DTO (protege contra
      // mass-assignment). forbidNonWhitelisted los RECHAZA con error 400; lo
      // dejamos desactivado por defecto porque el frontend envía campos de UI
      // (nombres de display, ids de relación) en sus payloads. Para validación
      // estricta, setear VALIDATION_FORBID_EXTRA_FIELDS=true.
      whitelist: true,
      forbidNonWhitelisted:
        process.env.VALIDATION_FORBID_EXTRA_FIELDS === 'true',
      transform: true,
      transformOptions: { enableImplicitConversion: true },
      validationError: { target: false, value: false },
    }),
  );
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());
  app.setGlobalPrefix('api');

  const PORT = process.env.PORT ? Number(process.env.PORT) : 4001;

  // Auto-initialize (Seed) if empty
  try {
    logger.log('Validando base de datos inicial...');
    const prismaService = app.get(PrismaService);
    await initializeDatabase(prismaService);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logger.warn(`Seed inicial omitido: ${message}`);
  }

  // Asegura el Catálogo 51 (tipos de operación SUNAT) en cada arranque: en bases
  // creadas antes de que existiera un código (ej. 0113 EXPORTACIÓN - ANTICIPOS)
  // la opción no aparecía en el POS hasta correr el seed a mano.
  try {
    const prismaService = app.get(PrismaService);
    const creados = await ensureTiposOperacion(prismaService);
    logger.log(
      `Tipos de operación (Catálogo 51) asegurados${creados ? ` (${creados} nuevos)` : ''}.`,
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logger.warn(`No se pudieron asegurar los tipos de operación: ${message}`);
  }

  // Permite que Nest ejecute onModuleDestroy (incluido PrismaService.$disconnect)
  // al recibir señales de apagado/recarga, evitando conexiones colgadas en la DB.
  app.enableShutdownHooks();

  await app.listen(PORT, '0.0.0.0');
  logger.log(`Vendify API lista en http://localhost:${PORT}/api`);
}
bootstrap();
