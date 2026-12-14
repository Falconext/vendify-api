import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateCategoriaDto } from './dto/create-categoria.dto';

describe('Nombre de categoría', () => {
  it('se guarda sin espacios al inicio ni al final', () => {
    const dto = plainToInstance(CreateCategoriaDto, { nombre: '  Reparacion de Variadores de Frecuencia ' });
    expect(dto.nombre).toBe('Reparacion de Variadores de Frecuencia');
  });

  it('solo espacios cuenta como vacío', () => {
    const dto = plainToInstance(CreateCategoriaDto, { nombre: '   ' });
    expect(validateSync(dto).map((e) => e.property)).toContain('nombre');
  });
});
