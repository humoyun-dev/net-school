import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { AccountsController } from './accounts.controller.ts';
import { AccountsService } from './accounts.service.ts';
import { DeviceAccountsController } from './device-accounts.controller.ts';

@Module({
  controllers: [AccountsController, DeviceAccountsController],
  providers: [Access, AccountsService],
  exports: [AccountsService],
})
export class AccountsModule {}
