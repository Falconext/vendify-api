import { Module } from '@nestjs/common';
import { UsersService } from './usuarios.service';
import { UsersController } from './usuarios.controller';
import { AuthModule } from '../auth/auth.module';

@Module({
  // AuthService: renueva la sesión de quien cambia su propia contraseña.
  imports: [AuthModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
