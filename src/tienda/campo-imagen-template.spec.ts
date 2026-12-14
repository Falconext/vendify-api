import { isTemplateImageField } from './tienda.service';

describe('isTemplateImageField', () => {
  it('acepta los banners para celular de Urbano', () => {
    expect(isTemplateImageField('urbanoHeroImgMobile')).toBe(true);
    expect(isTemplateImageField('urbanoSlide2ImgMobile')).toBe(true);
    expect(isTemplateImageField('urbanoSlide3ImgMobile')).toBe(true);
  });

  it('sigue aceptando los campos de escritorio', () => {
    expect(isTemplateImageField('urbanoHeroImg')).toBe(true);
    expect(isTemplateImageField('modaHeroImgMobile')).toBe(true);
  });

  it('no acepta cualquier clave que termine en Mobile', () => {
    expect(isTemplateImageField('urbanoHeroTitleMobile')).toBe(false);
    expect(isTemplateImageField('Mobile')).toBe(false);
    expect(isTemplateImageField('__proto__')).toBe(false);
  });
});
