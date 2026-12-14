import { Module } from '@nestjs/common';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { MathyuWebhookController } from './mathyu-webhook.controller';

@Module({
  imports: [SchedulerModule],
  controllers: [MathyuWebhookController],
})
export class MathyuWebhookModule {}
