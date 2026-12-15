import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../s3/s3.service';
import { CreateBannerDto } from './dto/create-banner.dto';
import { UpdateBannerDto } from './dto/update-banner.dto';
import { FeaturesService } from '../features/features.service';
import {
  keyDeUrlS3,
  keyEsDeLaEmpresa,
} from '../common/utils/imagen-de-la-empresa';

@Injectable()
export class BannersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly featuresService: FeaturesService,
    private readonly s3Service: S3Service,
  ) {}

  /**
   * La key sale de la URL guardada, y la URL la pudo escribir el cliente: solo
   * se firma si cuelga de una carpeta de ESTA empresa.
   */
  private keyFirmable(imagenUrl: string, empresaId: number): string | null {
    const key = keyDeUrlS3(imagenUrl);
    return key && keyEsDeLaEmpresa(key, empresaId) ? key : null;
  }

  /** Para borrar se exige además la carpeta de banners de la empresa. */
  private keyBorrable(imagenUrl: string, empresaId: number): string | null {
    const key = keyDeUrlS3(imagenUrl)?.split('?')[0];
    return key && keyEsDeLaEmpresa(key, empresaId, 'banners') ? key : null;
  }

  /** En el cuerpo se acepta una URL externa, nunca un archivo de S3 ajeno. */
  private exigirImagenPropia(imagenUrl: unknown, empresaId: number) {
    const key = keyDeUrlS3(imagenUrl);
    if (key !== null && !keyEsDeLaEmpresa(key, empresaId))
      throw new BadRequestException(
        'La imagen no pertenece a tu empresa. Súbela de nuevo desde tu equipo.',
      );
  }

  async create(empresaId: number, createBannerDto: CreateBannerDto) {
    this.exigirImagenPropia(createBannerDto.imagenUrl, empresaId);

    // Validar si tiene feature activado
    await this.featuresService.validarFeature(empresaId, 'tieneBanners');

    // Validar límite
    const bannersCount = await this.prisma.banner.count({
      where: { empresaId },
    });
    await this.featuresService.validarLimite(
      empresaId,
      'banners',
      bannersCount,
    );

    const { productoId, ...rest } = createBannerDto; // Extract to ignore if present
    return this.prisma.banner.create({
      data: {
        ...rest,
        empresaId,
      },
    });
  }

  async uploadBanner(
    empresaId: number,
    file: Express.Multer.File,
    titulo: string,
    subtitulo?: string,
    linkUrl?: string,
    // productoId removed
    orden?: number,
  ) {
    // Validar si tiene feature activado
    await this.featuresService.validarFeature(empresaId, 'tieneBanners');

    // Validar límite
    const bannersCount = await this.prisma.banner.count({
      where: { empresaId },
    });
    await this.featuresService.validarLimite(
      empresaId,
      'banners',
      bannersCount,
    );

    // Upload to S3
    console.log(
      `[BannersService] Starting uploadBanner for empresa ${empresaId}, file: ${file.originalname}`,
    );
    const timestamp = Date.now();
    const extension = file.originalname.split('.').pop() || 'webp';
    const key = `banners/empresa-${empresaId}/banner-${timestamp}.${extension}`;

    const imageUrl = await this.s3Service.uploadImage(
      file.buffer,
      key,
      file.mimetype,
      1920,
    );
    console.log(`[BannersService] Image uploaded to S3: ${imageUrl}`);

    try {
      // Get next orden if not provided
      if (orden === undefined) {
        const maxOrden = await this.prisma.banner.findFirst({
          where: { empresaId },
          orderBy: { orden: 'desc' },
          select: { orden: true },
        });
        orden = (maxOrden?.orden ?? -1) + 1;
      }
      console.log(`[BannersService] Calculated orden: ${orden}`);

      // Create banner record
      const banner = await this.prisma.banner.create({
        data: {
          empresaId,
          titulo,
          subtitulo,
          imagenUrl: imageUrl,
          linkUrl,
          // productoId eliminada por error P2022 (no existe en DB prod)
          orden,
          activo: true,
        },
      });
      console.log(`[BannersService] Banner created in DB ID: ${banner.id}`);

      // Return with signed URL if needed
      console.log(
        `[BannersService] Checking for signing. ImageUrl: ${banner.imagenUrl}`,
      );
      if (banner.imagenUrl && banner.imagenUrl.includes('amazonaws.com')) {
        const key = this.keyFirmable(banner.imagenUrl, empresaId);
        if (key) {
          try {
            const signed = await this.s3Service.getSignedGetUrl(key);
            console.log(
              `✅ Banner signed successfully: ${signed.substring(0, 50)}...`,
            );
            banner.imagenUrl = signed;
          } catch (e) {
            console.error(`❌ Error signing banner URL in uploadBanner:`, e);
          }
        }
      }
      return banner;
    } catch (dbError) {
      console.error(
        '[BannersService] Database Error creating banner:',
        dbError,
      );
      throw dbError; // Rethrow so controller handles it
    }
  }

  async findAll(empresaId: number) {
    const banners = await this.prisma.banner.findMany({
      where: { empresaId },
      orderBy: { orden: 'asc' },
      select: {
        id: true,
        titulo: true,
        subtitulo: true,
        imagenUrl: true,
        linkUrl: true,
        orden: true,
        activo: true,
        creadoEn: true,
        empresaId: true,
        // productoId implicitly excluded
      },
    });

    // Enrich with signed URLs
    return Promise.all(
      banners.map(async (banner) => {
        if (banner.imagenUrl && banner.imagenUrl.includes('amazonaws.com')) {
          const key = this.keyFirmable(banner.imagenUrl, empresaId);
          if (key) {
            try {
              const signed = await this.s3Service.getSignedGetUrl(key);
              // console.log(`✅ Banner ${banner.id} signed: ${signed.substring(0, 30)}...`);
              banner.imagenUrl = signed;
            } catch (e) {
              console.error(
                `❌ Error signing banner ${banner.id} in findAll:`,
                e,
              );
              // Keep original if signing fails
            }
          }
        }
        return banner;
      }),
    );
  }

  async findOne(id: number, empresaId: number) {
    const banner = await this.prisma.banner.findFirst({
      where: { id, empresaId },
    });
    if (!banner) throw new NotFoundException('Banner no encontrado');

    if (banner.imagenUrl && banner.imagenUrl.includes('amazonaws.com')) {
      const key = this.keyFirmable(banner.imagenUrl, empresaId);
      if (key) {
        try {
          banner.imagenUrl = await this.s3Service.getSignedGetUrl(key);
        } catch (e) {
          // Keep original
        }
      }
    }
    return banner;
  }

  async update(
    id: number,
    empresaId: number,
    updateBannerDto: UpdateBannerDto,
    file?: Express.Multer.File,
  ) {
    const banner = await this.findOne(id, empresaId); // Verificar propiedad
    // productoId no existe en la tabla (igual que en create).
    const { productoId, ...rest } = updateBannerDto;
    this.exigirImagenPropia(rest.imagenUrl, empresaId);

    let imageUrl: string | undefined = undefined;
    if (file) {
      console.log(
        `[BannersService] Updating banner image for id ${id}, file: ${file.originalname}`,
      );
      const timestamp = Date.now();
      const extension = file.originalname.split('.').pop() || 'webp';
      const key = `banners/empresa-${empresaId}/banner-${timestamp}.${extension}`;
      imageUrl = await this.s3Service.uploadImage(
        file.buffer,
        key,
        file.mimetype,
        1920,
      );

      // Optionally delete old image if it's S3
      if (banner.imagenUrl && banner.imagenUrl.includes('amazonaws.com')) {
        try {
          const oldKey = this.keyBorrable(banner.imagenUrl, empresaId);
          if (oldKey) await this.s3Service.deleteFile(oldKey);
        } catch (e) {
          console.error('Error deleting old banner image:', e);
        }
      }
    }

    return this.prisma.banner.update({
      where: { id },
      data: {
        ...rest,
        ...(imageUrl ? { imagenUrl: imageUrl } : {}),
      },
    });
  }

  async remove(id: number, empresaId: number) {
    const banner = await this.findOne(id, empresaId); // Verificar propiedad

    // Optionally delete from S3
    if (banner.imagenUrl && banner.imagenUrl.includes('amazonaws.com')) {
      try {
        // Solo se borra lo que está en la carpeta de banners de esta empresa.
        const key = this.keyBorrable(banner.imagenUrl, empresaId);
        if (key) await this.s3Service.deleteFile(key);
      } catch (error) {
        console.error('Error deleting banner from S3:', error);
        // Continue with database deletion even if S3 deletion fails
      }
    }

    return this.prisma.banner.delete({
      where: { id },
    });
  }
}
